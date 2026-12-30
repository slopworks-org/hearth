import {
  LogOut,
  Moon,
  Plug,
  Plus,
  Sun,
  User as UserIcon,
  Users,
} from "lucide-react";
import { getSidebarBadgeMeta } from "../fieldUtils";
import type { Collection, EvaluatedCollection, User } from "../types";
import { CollectionIcon } from "./CollectionIcon";

export type ThemeMode = "light" | "dark";

interface SidebarProps {
  collections: Collection[];
  evaluatedByCollection: Record<number, EvaluatedCollection>;
  activeSection: string;
  onSelectSection: (section: string) => void;
  onOpenNewCollection: () => void;
  currentUser: User;
  onOpenProfile: () => void;
  onLogout: () => void;
  theme: ThemeMode;
  onThemeChange: (theme: ThemeMode) => void;
}

export function Sidebar({
  collections,
  evaluatedByCollection,
  activeSection,
  onSelectSection,
  onOpenNewCollection,
  currentUser,
  onOpenProfile,
  onLogout,
  theme,
  onThemeChange,
}: SidebarProps) {
  const isAdmin = currentUser.role === "admin";

  return (
    <>
      {/* Desktop Sidebar */}
      <aside className="hidden w-56 shrink-0 flex-col border-r border-[var(--border)] bg-[var(--bg-subtle)] md:sticky md:top-0 md:flex md:h-screen">
        <div className="px-4 pb-4 pt-5">
          <span className="text-[15px] font-semibold tracking-[-0.015em] text-[var(--ink)]">
            Hearth
          </span>
        </div>

        <nav aria-label="Разделы" className="flex-1 overflow-y-auto px-2 pb-3">
          <div className="space-y-1">
            {collections.map((collection) => {
              const active = activeSection === collection.slug;
              const badge = getSidebarBadgeMeta(
                evaluatedByCollection[collection.id],
              );
              return (
                <button
                  key={collection.id}
                  type="button"
                  aria-current={active ? "page" : undefined}
                  onClick={() => onSelectSection(collection.slug)}
                  className={`flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-[13.5px] font-medium outline-none transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-[-2px] ${
                    active
                      ? "bg-[var(--bg-hover)] text-[var(--ink)]"
                      : "text-[var(--ink-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink)]"
                  }`}
                >
                  <CollectionIcon name={collection.icon} size={16} />
                  <span className="min-w-0 flex-1 truncate text-left">
                    {collection.name}
                  </span>
                  {badge && (
                    <span
                      className={`text-[12px] font-medium tabular-nums ${badge.className}`}
                    >
                      {badge.value}
                    </span>
                  )}
                </button>
              );
            })}

            {isAdmin && (
              <button
                type="button"
                onClick={onOpenNewCollection}
                className="flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-[13px] font-medium text-[var(--ink-muted)] outline-none transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-[-2px]"
              >
                <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate text-left">
                  Новый список
                </span>
              </button>
            )}
          </div>

          <div className="my-3 border-t border-[var(--border)]" />

          <div className="space-y-1">
            {isAdmin && (
              <button
                type="button"
                aria-current={activeSection === "users" ? "page" : undefined}
                onClick={() => onSelectSection("users")}
                className={`flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-[13.5px] font-medium outline-none transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-[-2px] ${
                  activeSection === "users"
                    ? "bg-[var(--bg-hover)] text-[var(--ink)]"
                    : "text-[var(--ink-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink)]"
                }`}
              >
                <Users className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate text-left">
                  Участники
                </span>
              </button>
            )}

            <button
              type="button"
              aria-current={activeSection === "mcp" ? "page" : undefined}
              onClick={() => onSelectSection("mcp")}
              className={`flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-[13.5px] font-medium outline-none transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-[-2px] ${
                activeSection === "mcp"
                  ? "bg-[var(--bg-hover)] text-[var(--ink)]"
                  : "text-[var(--ink-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink)]"
              }`}
            >
              <Plug className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate text-left">
                Подключение MCP
              </span>
            </button>
          </div>
        </nav>

        <div className="mt-auto space-y-2 border-t border-[var(--border)] p-3">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onOpenProfile}
              className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-md px-2.5 text-left text-[13px] font-medium text-[var(--ink)] transition-colors duration-150 hover:bg-[var(--bg-hover)] focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
            >
              <UserIcon
                className="h-4 w-4 shrink-0 text-[var(--ink-muted)]"
                aria-hidden="true"
              />
              <span className="min-w-0 flex-1 truncate">
                {currentUser.name}
              </span>
              {isAdmin && (
                <span className="shrink-0 text-[11px] font-medium text-[var(--ink-muted)]">
                  Админ
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={onLogout}
              aria-label="Выйти"
              title="Выйти"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-[var(--ink-muted)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div
            role="group"
            aria-label="Тема оформления"
            className="grid grid-cols-2 rounded-md border border-[var(--border)] bg-[var(--bg-subtle)] p-0.5"
          >
            <button
              type="button"
              aria-pressed={theme === "light"}
              onClick={() => onThemeChange("light")}
              className={`inline-flex h-7 items-center justify-center gap-1.5 rounded-[4px] text-[12px] font-medium transition-colors duration-150 ${
                theme === "light"
                  ? "bg-[var(--bg)] text-[var(--ink)]"
                  : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
              }`}
            >
              <Sun className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Светлая</span>
            </button>
            <button
              type="button"
              aria-pressed={theme === "dark"}
              onClick={() => onThemeChange("dark")}
              className={`inline-flex h-7 items-center justify-center gap-1.5 rounded-[4px] text-[12px] font-medium transition-colors duration-150 ${
                theme === "dark"
                  ? "bg-[var(--bg)] text-[var(--ink)]"
                  : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
              }`}
            >
              <Moon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Тёмная</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Top Bar & Scrollable Navigation */}
      <div className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--bg-subtle)] md:hidden">
        <div className="flex h-12 items-center justify-between gap-2 px-4">
          <span className="text-[15px] font-semibold tracking-[-0.015em] text-[var(--ink)]">
            Hearth
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onOpenProfile}
              className="inline-flex h-8 max-w-[140px] items-center gap-1.5 rounded-md px-2 text-[13px] font-medium text-[var(--ink)] transition-colors duration-150 hover:bg-[var(--bg-hover)] focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
            >
              <UserIcon
                className="h-4 w-4 shrink-0 text-[var(--ink-muted)]"
                aria-hidden="true"
              />
              <span className="truncate">{currentUser.name}</span>
            </button>
            <button
              type="button"
              onClick={onLogout}
              aria-label="Выйти"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[var(--ink-muted)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() =>
                onThemeChange(theme === "light" ? "dark" : "light")
              }
              aria-label={
                theme === "light"
                  ? "Включить тёмную тему"
                  : "Включить светлую тему"
              }
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[var(--ink-muted)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
            >
              {theme === "light" ? (
                <Moon className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Sun className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        <nav
          aria-label="Разделы"
          className="flex w-full items-stretch gap-1 overflow-x-auto border-t border-[var(--border)] px-2"
        >
          {collections.map((collection) => {
            const active = activeSection === collection.slug;
            const badge = getSidebarBadgeMeta(
              evaluatedByCollection[collection.id],
            );
            return (
              <button
                key={collection.id}
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={() => onSelectSection(collection.slug)}
                className={`flex h-10 shrink-0 items-center justify-center gap-1.5 border-b-2 px-2.5 text-xs font-medium whitespace-nowrap outline-none transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-[-2px] ${
                  active
                    ? "border-[var(--ink)] text-[var(--ink)]"
                    : "border-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]"
                }`}
              >
                <CollectionIcon name={collection.icon} size={16} />
                <span>{collection.name}</span>
                {badge && (
                  <span
                    className={`text-xs font-medium tabular-nums ${badge.className}`}
                  >
                    {badge.value}
                  </span>
                )}
              </button>
            );
          })}

          {isAdmin && (
            <button
              type="button"
              onClick={onOpenNewCollection}
              aria-label="Новый список"
              className="flex h-10 w-8 shrink-0 items-center justify-center border-b-2 border-transparent text-[var(--ink-muted)] outline-none transition-colors duration-150 hover:text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-[-2px]"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
            </button>
          )}

          {isAdmin && (
            <button
              type="button"
              aria-current={activeSection === "users" ? "page" : undefined}
              onClick={() => onSelectSection("users")}
              className={`flex h-10 shrink-0 items-center justify-center border-b-2 px-2 text-xs font-medium whitespace-nowrap outline-none transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-[-2px] ${
                activeSection === "users"
                  ? "border-[var(--ink)] text-[var(--ink)]"
                  : "border-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]"
              }`}
            >
              <span>Участники</span>
            </button>
          )}

          <button
            type="button"
            aria-current={activeSection === "mcp" ? "page" : undefined}
            onClick={() => onSelectSection("mcp")}
            className={`flex h-10 shrink-0 items-center justify-center border-b-2 px-2 text-xs font-medium whitespace-nowrap outline-none transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-[-2px] ${
              activeSection === "mcp"
                ? "border-[var(--ink)] text-[var(--ink)]"
                : "border-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]"
            }`}
          >
            <span>MCP</span>
          </button>
        </nav>
      </div>
    </>
  );
}
