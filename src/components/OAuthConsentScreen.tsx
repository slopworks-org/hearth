import { useEffect, useState } from "react";
import { Check, Moon, Sun } from "lucide-react";
import { api } from "../api";
import type { OAuthAuthorizeDetails, User } from "../types";
import type { ThemeMode } from "./Sidebar";
import { btnPrimary, btnSecondary } from "./ui";

interface OAuthConsentScreenProps {
  currentUser: User;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onLogout: () => Promise<void> | void;
}

const OAUTH_SCOPE_DESCRIPTIONS: Record<string, string> = {
  "mcp:read": "Чтение списков, записей, фото и результатов скриптов",
  "mcp:write": "Добавление, изменение и удаление записей, загрузка фото",
  "mcp:admin": "Управление списками, полями и скриптами",
};

type LoadState =
  | { status: "loading" }
  | { status: "error"; error: string }
  | { status: "ready"; details: OAuthAuthorizeDetails };

export function OAuthConsentScreen({
  currentUser,
  theme,
  onToggleTheme,
  onLogout,
}: OAuthConsentScreenProps) {
  const [loadState, setLoadState] = useState<LoadState>({ status: "loading" });
  const [submitting, setSubmitting] = useState<"approve" | "deny" | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [switchingAccount, setSwitchingAccount] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoadState({ status: "loading" });
    setSubmitError(null);

    void api
      .getOAuthAuthorizeInfo(window.location.search)
      .then((details) => {
        if (cancelled) return;
        setLoadState({ status: "ready", details });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setLoadState({
          status: "error",
          error:
            err instanceof Error
              ? err.message
              : "Не удалось проверить запрос авторизации.",
        });
      });

    return () => {
      cancelled = true;
    };
  }, [currentUser.id]);

  const handleDecision = async (decision: "approve" | "deny") => {
    if (submitting !== null || switchingAccount || loadState.status !== "ready")
      return;

    setSubmitting(decision);
    setSubmitError(null);

    const params = new URLSearchParams(window.location.search);

    try {
      const res = await api.submitOAuthDecision({
        decision,
        client_id: params.get("client_id") ?? "",
        redirect_uri: params.get("redirect_uri") ?? "",
        response_type: params.get("response_type") ?? "",
        code_challenge: params.get("code_challenge") ?? "",
        code_challenge_method: params.get("code_challenge_method") ?? "",
        state: params.get("state"),
        scope: params.get("scope"),
        resource: params.get("resource"),
      });
      window.location.assign(res.redirectUrl);
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : "Не удалось сохранить решение.",
      );
      setSubmitting(null);
    }
  };

  const handleSwitchAccount = async () => {
    if (switchingAccount || submitting !== null) return;
    setSwitchingAccount(true);
    try {
      await onLogout();
    } finally {
      setSwitchingAccount(false);
    }
  };

  const scopeDescriptions =
    loadState.status === "ready"
      ? loadState.details.granted_scopes
          .map((scope) => OAUTH_SCOPE_DESCRIPTIONS[scope])
          .filter((label): label is string => Boolean(label))
      : [];

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-[var(--bg-subtle)] p-4">
      <button
        type="button"
        onClick={onToggleTheme}
        aria-label={
          theme === "light" ? "Включить тёмную тему" : "Включить светлую тему"
        }
        className="fixed right-4 top-4 inline-flex h-9 w-9 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--bg)] text-[var(--ink-muted)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        {theme === "light" ? (
          <Moon className="h-4 w-4" aria-hidden="true" />
        ) : (
          <Sun className="h-4 w-4" aria-hidden="true" />
        )}
      </button>

      <main className="w-full max-w-md rounded-lg border border-[var(--border)] bg-[var(--bg)] p-6 sm:p-8">
        <div className="space-y-6">
          <h1 className="text-[22px] font-semibold leading-tight tracking-[-0.02em] text-[var(--ink)]">
            Доступ к Hearth
          </h1>

          {loadState.status === "loading" ? (
            <div className="space-y-6" aria-busy="true">
              <div className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
                <div className="flex items-center justify-between gap-4 py-3">
                  <div className="h-4 w-16 rounded bg-[var(--bg-hover)]" />
                  <div className="h-4 w-36 rounded bg-[var(--bg-subtle)]" />
                </div>
                <div className="flex items-center justify-between gap-4 py-3">
                  <div className="h-4 w-24 rounded bg-[var(--bg-hover)]" />
                  <div className="h-4 w-32 rounded bg-[var(--bg-subtle)]" />
                </div>
                <div className="flex items-center justify-between gap-4 py-3">
                  <div className="h-4 w-16 rounded bg-[var(--bg-hover)]" />
                  <div className="h-4 w-40 rounded bg-[var(--bg-subtle)]" />
                </div>
              </div>

              <div className="space-y-3">
                <div className="h-4 w-32 rounded bg-[var(--bg-hover)]" />
                <div className="space-y-2">
                  <div className="h-4 w-full rounded bg-[var(--bg-subtle)]" />
                  <div className="h-4 w-5/6 rounded bg-[var(--bg-subtle)]" />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <div className="h-9 w-24 rounded-md bg-[var(--bg-subtle)]" />
                <div className="h-9 w-36 rounded-md bg-[var(--bg-hover)]" />
              </div>
            </div>
          ) : loadState.status === "error" ? (
            <div className="space-y-4">
              <div
                role="alert"
                className="rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3.5 py-2.5 text-[13px] text-[var(--danger-ink)]"
              >
                {loadState.error}
              </div>
              <button
                type="button"
                onClick={() => window.location.assign("/")}
                className={`${btnSecondary} w-full`}
              >
                На главную
              </button>
            </div>
          ) : (
            <div className="space-y-6">
              <dl className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
                <div className="flex flex-col gap-1 py-3 sm:flex-row sm:items-baseline sm:gap-4">
                  <dt className="w-32 shrink-0 text-[13px] text-[var(--ink-muted)]">
                    Клиент
                  </dt>
                  <dd className="min-w-0 flex-1 break-words text-[13.5px] font-medium text-[var(--ink)]">
                    {loadState.details.client_name}
                  </dd>
                </div>

                <div className="flex flex-col gap-1 py-3 sm:flex-row sm:items-baseline sm:gap-4">
                  <dt className="w-32 shrink-0 text-[13px] text-[var(--ink-muted)]">
                    Адрес возврата
                  </dt>
                  <dd className="min-w-0 flex-1 break-all font-mono text-xs text-[var(--ink-muted)]">
                    {loadState.details.redirect_host}
                  </dd>
                </div>

                <div className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:gap-4">
                  <dt className="w-32 shrink-0 text-[13px] text-[var(--ink-muted)]">
                    Аккаунт
                  </dt>
                  <dd className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-1">
                    <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                      <span className="text-[13.5px] font-medium text-[var(--ink)]">
                        {currentUser.name}
                      </span>
                      <span className="text-[12.5px] text-[var(--ink-muted)]">
                        @{currentUser.username}
                      </span>
                    </span>
                    <button
                      type="button"
                      disabled={submitting !== null || switchingAccount}
                      onClick={() => void handleSwitchAccount()}
                      className="inline-flex min-h-7 shrink-0 items-center rounded-sm text-[12.5px] font-medium text-[var(--ink-muted)] underline decoration-[var(--border-strong)] underline-offset-4 transition-colors duration-150 hover:text-[var(--ink)] hover:decoration-[var(--ink-muted)] focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50"
                    >
                      {switchingAccount ? "Выход…" : "Сменить аккаунт"}
                    </button>
                  </dd>
                </div>
              </dl>

              <section className="space-y-3">
                <h2 className="text-[13px] font-medium text-[var(--ink-muted)]">
                  Запрашиваемые права
                </h2>
                {scopeDescriptions.length > 0 ? (
                  <ul className="space-y-2.5">
                    {scopeDescriptions.map((description) => (
                      <li
                        key={description}
                        className="flex items-start gap-2.5 text-[13.5px] leading-snug text-[var(--ink)]"
                      >
                        <Check
                          className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ink-muted)]"
                          aria-hidden="true"
                        />
                        <span>{description}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-[13.5px] text-[var(--ink-muted)]">
                    Базовый доступ к MCP-серверу.
                  </p>
                )}
              </section>

              {submitError && (
                <div
                  role="alert"
                  className="rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3.5 py-2.5 text-[13px] text-[var(--danger-ink)]"
                >
                  {submitError}
                </div>
              )}

              <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:items-center sm:justify-end">
                <button
                  type="button"
                  disabled={submitting !== null || switchingAccount}
                  onClick={() => void handleDecision("deny")}
                  className={btnSecondary}
                >
                  {submitting === "deny" ? "Отклонение…" : "Отклонить"}
                </button>
                <button
                  type="button"
                  disabled={submitting !== null || switchingAccount}
                  onClick={() => void handleDecision("approve")}
                  className={btnPrimary}
                >
                  {submitting === "approve"
                    ? "Подтверждение…"
                    : "Разрешить доступ"}
                </button>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
