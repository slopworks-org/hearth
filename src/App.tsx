import { useCallback, useEffect, useMemo, useState } from "react";
import { api, ApiError } from "./api";
import { AuthScreen } from "./components/AuthScreen";
import { CollectionView } from "./components/CollectionView";
import { ItemModal } from "./components/ItemModal";
import { McpView } from "./components/McpView";
import { NewCollectionModal } from "./components/NewCollectionModal";
import { OAuthConsentScreen } from "./components/OAuthConsentScreen";
import { ProfileModal } from "./components/ProfileModal";
import { SchemaModal } from "./components/SchemaModal";
import { Sidebar, type ThemeMode } from "./components/Sidebar";
import { btnPrimary, btnSecondary } from "./components/ui";
import { UsersView } from "./components/UsersView";
import type {
  AppState,
  Collection,
  CollectionItem,
  ScriptAction,
  User,
  ViewLayout,
} from "./types";

const THEME_STORAGE_KEY = "hearth-theme";

function readInitialTheme(): ThemeMode {
  if (typeof document !== "undefined") {
    const attr = document.documentElement.dataset.theme;
    if (attr === "dark" || attr === "light") return attr;
  }
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "dark" || saved === "light") return saved;
  } catch {
    // ignore storage errors
  }
  return "light";
}

function readSectionFromUrl(): string | null {
  if (typeof window === "undefined") return null;
  const params = new URLSearchParams(window.location.search);
  const raw = params.get("section")?.trim();
  return raw ? raw : null;
}

function readViewIdFromUrl(): number | null {
  if (typeof window === "undefined") return null;
  const params = new URLSearchParams(window.location.search);
  const raw = params.get("view")?.trim();
  if (!raw || !/^\d+$/.test(raw)) return null;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function readInviteFromUrl(): string | null {
  if (typeof window === "undefined") return null;
  const params = new URLSearchParams(window.location.search);
  const raw = params.get("invite")?.trim();
  return raw ? raw : null;
}

function clearInviteFromUrl(): void {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  if (!url.searchParams.has("invite")) return;
  url.searchParams.delete("invite");
  window.history.replaceState({}, "", url.toString());
}

function writeNavigationToUrl(
  section: string | null,
  viewId: number | null,
  replace = false,
): void {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  let changed = false;

  if (!section) {
    if (url.searchParams.has("section")) {
      url.searchParams.delete("section");
      changed = true;
    }
  } else if (url.searchParams.get("section") !== section) {
    url.searchParams.set("section", section);
    changed = true;
  }

  const nextViewStr = viewId !== null ? String(viewId) : null;
  if (!nextViewStr) {
    if (url.searchParams.has("view")) {
      url.searchParams.delete("view");
      changed = true;
    }
  } else if (url.searchParams.get("view") !== nextViewStr) {
    url.searchParams.set("view", nextViewStr);
    changed = true;
  }

  if (!changed) return;
  if (replace) {
    window.history.replaceState({}, "", url.toString());
  } else {
    window.history.pushState({}, "", url.toString());
  }
}

type AuthPhase = "loading" | "unauthenticated" | "authenticated";

function App() {
  const isOAuthRoute =
    typeof window !== "undefined" &&
    window.location.pathname === "/oauth/authorize";
  const [authPhase, setAuthPhase] = useState<AuthPhase>("loading");
  const [needsSetup, setNeedsSetup] = useState(false);
  const [oauthUser, setOauthUser] = useState<User | null>(null);
  const [inviteToken, setInviteToken] = useState<string | null>(() =>
    readInviteFromUrl(),
  );
  const [state, setState] = useState<AppState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activeSection, setActiveSection] = useState<string>(
    () => readSectionFromUrl() ?? "",
  );
  const [activeViewId, setActiveViewId] = useState<number | null>(() =>
    readViewIdFromUrl(),
  );
  const [activeLayout, setActiveLayout] = useState<ViewLayout>("list");
  const [theme, setTheme] = useState<ThemeMode>(readInitialTheme);
  const [schemaModalOpen, setSchemaModalOpen] = useState(false);
  const [newCollectionOpen, setNewCollectionOpen] = useState(false);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [itemModalOpen, setItemModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<CollectionItem | null>(null);

  const handleSessionExpired = useCallback(() => {
    setState(null);
    setOauthUser(null);
    setSchemaModalOpen(false);
    setNewCollectionOpen(false);
    setProfileModalOpen(false);
    setItemModalOpen(false);
    setEditingItem(null);
    setError(null);
    setAuthPhase("unauthenticated");
  }, []);

  const refreshState = useCallback(async (): Promise<AppState | null> => {
    try {
      const next = await api.getState();
      setState(next);
      setError(null);
      return next;
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        handleSessionExpired();
        return null;
      }
      throw err;
    }
  }, [handleSessionExpired]);

  const boot = useCallback(async () => {
    try {
      const status = await api.getAuthStatus();
      setNeedsSetup(status.needsSetup);
      setError(null);

      if (status.needsSetup || !status.authenticated) {
        setState(null);
        setOauthUser(null);
        setAuthPhase("unauthenticated");
        return;
      }

      if (isOAuthRoute) {
        setOauthUser(status.user);
        setAuthPhase(status.user ? "authenticated" : "unauthenticated");
        return;
      }

      const next = await refreshState();
      if (next) {
        setAuthPhase("authenticated");
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Не удалось загрузить данные.",
      );
      setAuthPhase("loading");
    }
  }, [isOAuthRoute, refreshState]);

  useEffect(() => {
    void boot();
  }, [boot]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  useEffect(() => {
    if (isOAuthRoute) return;
    const handlePopState = () => {
      setInviteToken(readInviteFromUrl());
      setActiveViewId(readViewIdFromUrl());
      const fromUrl = readSectionFromUrl();
      if (fromUrl) {
        setActiveSection(fromUrl);
      } else if (state && state.collections.length > 0) {
        const firstCol = state.collections[0];
        if (firstCol) {
          setActiveSection(firstCol.slug);
        }
      } else {
        setActiveSection("");
      }
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [isOAuthRoute, state]);

  const activeUser = useMemo(() => {
    return state?.currentUser ?? null;
  }, [state]);

  const isAdmin = activeUser?.role === "admin";

  useEffect(() => {
    if (isOAuthRoute || !state) return;
    const isSpecial =
      activeSection === "mcp" || (activeSection === "users" && isAdmin);
    const matchesCollection = state.collections.some(
      (c) => c.slug === activeSection,
    );
    if (!isSpecial && !matchesCollection) {
      const fallback = state.collections[0]?.slug ?? "";
      setActiveSection(fallback);
      setActiveViewId(null);
      writeNavigationToUrl(fallback || null, null, true);
    }
  }, [isOAuthRoute, state, activeSection, isAdmin]);

  const activeCollection = useMemo<Collection | null>(() => {
    if (!state || activeSection === "mcp" || activeSection === "users") {
      return null;
    }
    return (
      state.collections.find((c) => c.slug === activeSection) ??
      state.collections[0] ??
      null
    );
  }, [state, activeSection]);

  useEffect(() => {
    if (isOAuthRoute || !state) return;
    if (!activeCollection) {
      setActiveLayout("list");
      if (activeViewId !== null) {
        setActiveViewId(null);
        writeNavigationToUrl(activeSection || null, null, true);
      }
      return;
    }
    if (activeViewId !== null) {
      const views = state.viewsByCollection[activeCollection.id] ?? [];
      if (!views.some((v) => v.id === activeViewId)) {
        setActiveViewId(null);
        writeNavigationToUrl(activeCollection.slug, null, true);
      }
    }
  }, [isOAuthRoute, state, activeCollection, activeSection, activeViewId]);

  const handleToggleTheme = useCallback(() => {
    setTheme((prev) => (prev === "light" ? "dark" : "light"));
  }, []);

  const handleAuthenticated = async (user: User) => {
    if (isOAuthRoute) {
      setNeedsSetup(false);
      setError(null);
      setOauthUser(user);
      setAuthPhase("authenticated");
      return;
    }
    clearInviteFromUrl();
    setInviteToken(null);
    setNeedsSetup(false);
    setError(null);
    const next = await refreshState();
    if (next) {
      setAuthPhase("authenticated");
    }
  };

  const handleDismissInvite = () => {
    clearInviteFromUrl();
    setInviteToken(null);
  };

  const handleLogout = async () => {
    try {
      await api.logout();
    } catch {
      // Clear local session view even if logout request fails.
    }
    setNeedsSetup(false);
    handleSessionExpired();
  };

  const handleSelectSection = (section: string) => {
    setActiveSection(section);
    setActiveViewId(null);
    setActiveLayout("list");
    setSchemaModalOpen(false);
    setItemModalOpen(false);
    setEditingItem(null);
    writeNavigationToUrl(section, null);
  };

  const handleSelectView = useCallback(
    (viewId: number | null) => {
      setActiveViewId(viewId);
      const sectionSlug = activeCollection?.slug ?? (activeSection || null);
      writeNavigationToUrl(sectionSlug, viewId);
    },
    [activeCollection, activeSection],
  );

  const handleRevokeOAuth = async (id: number) => {
    await api.revokeOAuthAuthorization(id);
    await refreshState();
  };

  const handleCollectionCreated = async (collection: Collection) => {
    await refreshState();
    setActiveSection(collection.slug);
    setActiveViewId(null);
    setActiveLayout("list");
    writeNavigationToUrl(collection.slug, null);
  };

  const handleSchemaSaved = async (updated: Collection) => {
    await refreshState();
    setActiveSection(updated.slug);
    writeNavigationToUrl(updated.slug, activeViewId, true);
  };

  const handleCollectionDeleted = async (deletedId: number) => {
    const next = await refreshState();
    if (!next) return;
    const remaining = next.collections.filter((c) => c.id !== deletedId);
    const fallbackSlug = remaining[0]?.slug ?? "";
    setActiveSection(fallbackSlug);
    setActiveViewId(null);
    setActiveLayout("list");
    writeNavigationToUrl(fallbackSlug || null, null, true);
  };

  const handleOpenItem = (item: CollectionItem) => {
    setEditingItem(item);
    setItemModalOpen(true);
  };

  const handleCreateItem = () => {
    setEditingItem(null);
    setItemModalOpen(true);
  };

  const handleUpdateItem = async (
    item: CollectionItem,
    patch: Record<string, unknown>,
  ) => {
    if (!activeCollection || !activeUser) return;
    await api.updateCollectionItem(activeCollection.id, item.id, {
      values: {
        ...item.values,
        ...patch,
      },
      updated_by: activeUser.name,
    });
    await refreshState();
  };

  const handleRunAction = async (action: ScriptAction) => {
    if (!activeUser) return;
    await api.runAction({
      ops: action.ops,
      userName: activeUser.name,
      ...(action.logMessage !== undefined
        ? { logMessage: action.logMessage }
        : {}),
    });
    await refreshState();
  };

  if (isOAuthRoute) {
    if (authPhase === "unauthenticated" || needsSetup) {
      return (
        <AuthScreen
          needsSetup={needsSetup}
          inviteToken={null}
          theme={theme}
          onThemeChange={setTheme}
          onAuthenticated={handleAuthenticated}
          onDismissInvite={handleDismissInvite}
        />
      );
    }

    if (error && !oauthUser) {
      return (
        <div className="flex min-h-dvh items-center justify-center bg-[var(--bg-subtle)] p-4">
          <div className="w-full max-w-md space-y-4 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-6 sm:p-8">
            <p role="alert" className="text-[14px] text-[var(--danger-ink)]">
              {error}
            </p>
            <button
              type="button"
              onClick={() => {
                setError(null);
                void boot();
              }}
              className={btnSecondary}
            >
              Повторить
            </button>
          </div>
        </div>
      );
    }

    if (authPhase === "loading" || !oauthUser) {
      return (
        <div className="flex min-h-dvh items-center justify-center bg-[var(--bg-subtle)] p-4">
          <main
            aria-busy="true"
            className="w-full max-w-md space-y-6 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-6 sm:p-8"
          >
            <div className="h-7 w-48 rounded bg-[var(--bg-hover)]" />
            <div className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
              <div className="h-11" />
              <div className="h-11" />
              <div className="h-11" />
            </div>
            <div className="space-y-2.5">
              <div className="h-4 w-32 rounded bg-[var(--bg-hover)]" />
              <div className="h-4 w-full rounded bg-[var(--bg-subtle)]" />
              <div className="h-4 w-5/6 rounded bg-[var(--bg-subtle)]" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <div className="h-9 w-24 rounded-md bg-[var(--bg-subtle)]" />
              <div className="h-9 w-36 rounded-md bg-[var(--bg-hover)]" />
            </div>
          </main>
        </div>
      );
    }

    return (
      <OAuthConsentScreen
        currentUser={oauthUser}
        theme={theme}
        onToggleTheme={handleToggleTheme}
        onLogout={handleLogout}
      />
    );
  }

  if (inviteToken !== null || authPhase === "unauthenticated" || needsSetup) {
    return (
      <AuthScreen
        needsSetup={needsSetup}
        inviteToken={inviteToken}
        theme={theme}
        onThemeChange={setTheme}
        onAuthenticated={handleAuthenticated}
        onDismissInvite={handleDismissInvite}
      />
    );
  }

  if (error && !state) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg)] p-6">
        <div className="max-w-sm space-y-4">
          <p role="alert" className="text-[14px] text-[var(--danger-ink)]">
            {error}
          </p>
          <button
            type="button"
            onClick={() => {
              setError(null);
              void boot();
            }}
            className={btnSecondary}
          >
            Повторить
          </button>
        </div>
      </div>
    );
  }

  if (!state || !activeUser) {
    return (
      <div className="flex min-h-screen flex-col bg-[var(--bg)] md:flex-row">
        <aside className="hidden w-56 shrink-0 border-r border-[var(--border)] bg-[var(--bg-subtle)] p-4 md:block">
          <div className="h-5 w-24 rounded bg-[var(--bg-hover)]" />
          <div className="mt-6 space-y-2">
            <div className="h-8 w-full rounded-md bg-[var(--bg-hover)]" />
            <div className="h-8 w-full rounded-md bg-[var(--bg-hover)]" />
            <div className="h-8 w-full rounded-md bg-[var(--bg-hover)]" />
          </div>
        </aside>
        <main className="flex-1 p-6 md:px-10 md:py-8">
          <div className="mx-auto max-w-4xl space-y-6">
            <div className="flex items-center justify-between gap-4">
              <div className="h-7 w-40 rounded bg-[var(--bg-hover)]" />
              <div className="h-9 w-28 rounded-md bg-[var(--bg-hover)]" />
            </div>
            <div className="space-y-3 border-t border-[var(--border)] pt-4">
              <div className="h-12 w-full rounded bg-[var(--bg-subtle)]" />
              <div className="h-12 w-full rounded bg-[var(--bg-subtle)]" />
              <div className="h-12 w-full rounded bg-[var(--bg-subtle)]" />
            </div>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg)] md:flex-row">
      <Sidebar
        collections={state.collections}
        evaluatedByCollection={state.evaluatedByCollection}
        activeSection={activeSection}
        onSelectSection={handleSelectSection}
        onOpenNewCollection={() => setNewCollectionOpen(true)}
        currentUser={activeUser}
        onOpenProfile={() => setProfileModalOpen(true)}
        onLogout={() => void handleLogout()}
        theme={theme}
        onThemeChange={setTheme}
      />

      <main className="min-w-0 flex-1 px-4 py-6 sm:px-6 md:px-10 md:py-8">
        <div
          className={`mx-auto ${
            activeCollection && activeLayout !== "list"
              ? "max-w-6xl"
              : "max-w-4xl"
          }`}
        >
          {activeSection === "users" && isAdmin ? (
            <UsersView
              currentUser={activeUser}
              onDataChanged={async () => {
                await refreshState();
              }}
              onSessionExpired={handleSessionExpired}
            />
          ) : activeSection === "mcp" ? (
            <McpView
              mcpEndpoint={state.mcpEndpoint}
              oauthAuthorizations={state.oauthAuthorizations}
              activity={state.mcpActivity}
              isAdmin={isAdmin}
              onRevokeOAuth={handleRevokeOAuth}
            />
          ) : activeCollection ? (
            (() => {
              const evaluated =
                state.evaluatedByCollection[activeCollection.id];
              return (
                <CollectionView
                  collection={activeCollection}
                  allCollections={state.collections}
                  items={state.itemsByCollection[activeCollection.id] ?? []}
                  itemsByCollection={state.itemsByCollection}
                  views={state.viewsByCollection[activeCollection.id] ?? []}
                  activeViewId={activeViewId}
                  {...(evaluated !== undefined ? { evaluated } : {})}
                  activeUser={activeUser}
                  isAdmin={isAdmin}
                  onSelectView={handleSelectView}
                  onViewsChanged={async () => {
                    await refreshState();
                  }}
                  onLayoutChange={setActiveLayout}
                  onOpenItem={handleOpenItem}
                  onCreateItem={handleCreateItem}
                  onOpenSchema={() => setSchemaModalOpen(true)}
                  onUpdateItem={handleUpdateItem}
                  onRunAction={handleRunAction}
                />
              );
            })()
          ) : state.collections.length === 0 ? (
            <div className="flex min-h-[60vh] flex-col items-start justify-center space-y-4">
              <div className="space-y-1.5">
                <h1 className="text-[22px] font-semibold leading-tight tracking-[-0.02em] text-[var(--ink)]">
                  Списков пока нет
                </h1>
                <p className="text-[14px] text-[var(--ink-muted)]">
                  {isAdmin
                    ? "Создайте первый список, чтобы начать."
                    : "Администратор ещё не создал списки."}
                </p>
              </div>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => setNewCollectionOpen(true)}
                  className={btnPrimary}
                >
                  Создать список
                </button>
              )}
            </div>
          ) : null}
        </div>
      </main>

      {activeCollection && (
        <ItemModal
          open={itemModalOpen}
          collection={activeCollection}
          allCollections={state.collections}
          itemsByCollection={state.itemsByCollection}
          item={editingItem}
          activeUser={activeUser}
          onClose={() => {
            setItemModalOpen(false);
            setEditingItem(null);
          }}
          onSaved={async () => {
            await refreshState();
          }}
          onDeleted={async () => {
            await refreshState();
          }}
        />
      )}

      {activeCollection && isAdmin && (
        <SchemaModal
          open={schemaModalOpen}
          collection={activeCollection}
          allCollections={state.collections}
          scripts={state.scriptsByCollection[activeCollection.id] ?? []}
          totalCollections={state.collections.length}
          onClose={() => setSchemaModalOpen(false)}
          onSaved={handleSchemaSaved}
          onDeleted={handleCollectionDeleted}
          onScriptsChanged={async () => {
            await refreshState();
          }}
        />
      )}

      {isAdmin && (
        <NewCollectionModal
          open={newCollectionOpen}
          onClose={() => setNewCollectionOpen(false)}
          onCreated={handleCollectionCreated}
        />
      )}

      <ProfileModal
        open={profileModalOpen}
        user={activeUser}
        onClose={() => setProfileModalOpen(false)}
        onUpdated={async () => {
          await refreshState();
        }}
      />
    </div>
  );
}

export default App;
