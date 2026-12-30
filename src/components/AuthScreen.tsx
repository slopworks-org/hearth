import { useEffect, useId, useState, type FormEvent } from "react";
import { Moon, Sun } from "lucide-react";
import { api } from "../api";
import type { InviteValidation, User } from "../types";
import type { ThemeMode } from "./Sidebar";
import { btnPrimary, btnSecondary, inputClass, labelClass } from "./ui";

interface AuthScreenProps {
  needsSetup: boolean;
  inviteToken: string | null;
  theme: ThemeMode;
  onThemeChange: (theme: ThemeMode) => void;
  onAuthenticated: (user: User) => Promise<void> | void;
  onDismissInvite: () => void;
}

function clearInviteFromUrl(): void {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  if (!url.searchParams.has("invite")) return;
  url.searchParams.delete("invite");
  window.history.replaceState({}, "", url.toString());
}

type InviteState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "valid"; data: InviteValidation }
  | { status: "invalid"; error: string };

export function AuthScreen({
  needsSetup,
  inviteToken,
  theme,
  onThemeChange,
  onAuthenticated,
  onDismissInvite,
}: AuthScreenProps) {
  const formId = useId();
  const nameInputId = `${formId}-name`;
  const usernameInputId = `${formId}-username`;
  const passwordInputId = `${formId}-password`;
  const passwordHintId = `${formId}-password-hint`;

  const [inviteState, setInviteState] = useState<InviteState>({
    status: inviteToken ? "loading" : "idle",
  });
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    setPassword("");

    if (!inviteToken) {
      setInviteState({ status: "idle" });
      return;
    }

    let cancelled = false;
    setInviteState({ status: "loading" });

    void api
      .validateInvite(inviteToken)
      .then((data) => {
        if (cancelled) return;
        if (!data.valid) {
          setInviteState({
            status: "invalid",
            error: "Приглашение недействительно или истекло.",
          });
          return;
        }
        setInviteState({ status: "valid", data });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setInviteState({
          status: "invalid",
          error:
            err instanceof Error
              ? err.message
              : "Не удалось проверить приглашение.",
        });
      });

    return () => {
      cancelled = true;
    };
  }, [inviteToken, needsSetup]);

  const isInviteMode = inviteToken !== null;
  const isSetupMode = !isInviteMode && needsSetup;

  const handleDismissInvite = () => {
    clearInviteFromUrl();
    setError(null);
    onDismissInvite();
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    const trimmedUsername = username.trim();
    const trimmedName = name.trim();

    if ((isInviteMode || isSetupMode) && !trimmedName) {
      setError("Укажите имя.");
      return;
    }
    if (!trimmedUsername) {
      setError("Укажите логин.");
      return;
    }
    if (!password) {
      setError("Укажите пароль.");
      return;
    }
    if ((isInviteMode || isSetupMode) && password.length < 8) {
      setError("Пароль должен содержать минимум 8 символов.");
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      if (isInviteMode && inviteToken) {
        const res = await api.acceptInvite(inviteToken, {
          name: trimmedName,
          username: trimmedUsername,
          password,
        });
        clearInviteFromUrl();
        await onAuthenticated(res.user);
      } else if (isSetupMode) {
        const res = await api.setupAdmin({
          name: trimmedName,
          username: trimmedUsername,
          password,
        });
        await onAuthenticated(res.user);
      } else {
        const res = await api.login({
          username: trimmedUsername,
          password,
        });
        await onAuthenticated(res.user);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Не удалось выполнить запрос.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const heading = isInviteMode
    ? "Приглашение в Hearth"
    : isSetupMode
      ? "Создание администратора"
      : "Вход в Hearth";

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-[var(--bg-subtle)] p-4">
      <button
        type="button"
        onClick={() => onThemeChange(theme === "light" ? "dark" : "light")}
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

      <main className="w-full max-w-sm rounded-lg border border-[var(--border)] bg-[var(--bg)] p-6 sm:p-8">
        <div className="space-y-6">
          <div className="space-y-2">
            <h1 className="text-[22px] font-semibold leading-tight tracking-[-0.02em] text-[var(--ink)]">
              {heading}
            </h1>

            {isInviteMode && inviteState.status === "valid" && (
              <div className="space-y-1 text-[13px] text-[var(--ink-muted)]">
                <p>
                  {inviteState.data.role === "admin"
                    ? "Роль: Администратор"
                    : "Роль: Участник"}
                </p>
                {inviteState.data.note.trim() && (
                  <p className="text-[var(--ink)]">{inviteState.data.note}</p>
                )}
              </div>
            )}
          </div>

          {isInviteMode && inviteState.status === "loading" ? (
            <div className="space-y-4" aria-busy="true">
              <div className="space-y-1.5">
                <div className="h-3.5 w-16 rounded bg-[var(--bg-hover)]" />
                <div className="h-9 w-full rounded-md bg-[var(--bg-subtle)]" />
              </div>
              <div className="space-y-1.5">
                <div className="h-3.5 w-20 rounded bg-[var(--bg-hover)]" />
                <div className="h-9 w-full rounded-md bg-[var(--bg-subtle)]" />
              </div>
              <div className="h-9 w-full rounded-md bg-[var(--bg-hover)]" />
            </div>
          ) : isInviteMode && inviteState.status === "invalid" ? (
            <div className="space-y-4">
              <div
                role="alert"
                className="rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3.5 py-2.5 text-[13px] text-[var(--danger-ink)]"
              >
                {inviteState.error}
              </div>
              <button
                type="button"
                onClick={handleDismissInvite}
                className={`${btnSecondary} w-full`}
              >
                Перейти ко входу
              </button>
            </div>
          ) : (
            <form
              id={formId}
              onSubmit={(e) => void handleSubmit(e)}
              className="space-y-4"
              noValidate
            >
              {(isInviteMode || isSetupMode) && (
                <div className="flex flex-col gap-1.5">
                  <label htmlFor={nameInputId} className={labelClass}>
                    Имя
                  </label>
                  <input
                    id={nameInputId}
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Мария"
                    autoComplete="name"
                    autoFocus
                    required
                    className={inputClass}
                  />
                </div>
              )}

              <div className="flex flex-col gap-1.5">
                <label htmlFor={usernameInputId} className={labelClass}>
                  Логин
                </label>
                <input
                  id={usernameInputId}
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="maria"
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  autoFocus={!isInviteMode && !isSetupMode}
                  required
                  className={inputClass}
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor={passwordInputId} className={labelClass}>
                  Пароль
                </label>
                <input
                  id={passwordInputId}
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete={
                    isInviteMode || isSetupMode
                      ? "new-password"
                      : "current-password"
                  }
                  aria-describedby={
                    isInviteMode || isSetupMode ? passwordHintId : undefined
                  }
                  required
                  className={inputClass}
                />
                {(isInviteMode || isSetupMode) && (
                  <p
                    id={passwordHintId}
                    className="text-[12px] text-[var(--ink-muted)]"
                  >
                    Минимум 8 символов
                  </p>
                )}
              </div>

              {error && (
                <div
                  role="alert"
                  className="rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3.5 py-2.5 text-[13px] text-[var(--danger-ink)]"
                >
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className={`${btnPrimary} w-full`}
              >
                {submitting
                  ? isInviteMode
                    ? "Регистрация…"
                    : isSetupMode
                      ? "Создание…"
                      : "Вход…"
                  : isInviteMode
                    ? "Зарегистрироваться"
                    : isSetupMode
                      ? "Создать и войти"
                      : "Войти"}
              </button>
            </form>
          )}
        </div>
      </main>
    </div>
  );
}
