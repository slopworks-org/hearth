import { useEffect, useId, useState, type FormEvent } from "react";
import { X } from "lucide-react";
import { api } from "../api";
import type { User } from "../types";
import { btnPrimary, btnSecondary, inputClass, labelClass } from "./ui";

interface ProfileModalProps {
  open: boolean;
  user: User;
  onClose: () => void;
  onUpdated: (user: User) => Promise<void> | void;
}

export function ProfileModal({
  open,
  user,
  onClose,
  onUpdated,
}: ProfileModalProps) {
  const formId = useId();
  const titleId = useId();
  const nameInputId = `${formId}-name`;
  const currentPasswordId = `${formId}-current-password`;
  const newPasswordId = `${formId}-new-password`;
  const newPasswordHintId = `${formId}-new-password-hint`;

  const [name, setName] = useState(user.name);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(user.name);
    setCurrentPassword("");
    setNewPassword("");
    setSaving(false);
    setError(null);
  }, [open, user.name]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !saving) {
        onClose();
      }
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, saving, onClose]);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;

    const trimmedName = name.trim();
    if (!trimmedName) {
      setError("Укажите имя.");
      return;
    }

    const changingPassword = newPassword.length > 0;
    if (changingPassword) {
      if (!currentPassword) {
        setError("Укажите текущий пароль.");
        return;
      }
      if (newPassword.length < 8) {
        setError("Новый пароль должен содержать минимум 8 символов.");
        return;
      }
    }

    const nameChanged = trimmedName !== user.name;
    if (!nameChanged && !changingPassword) {
      onClose();
      return;
    }

    setSaving(true);
    setError(null);

    try {
      const payload: {
        name?: string;
        currentPassword?: string;
        newPassword?: string;
      } = {
        ...(nameChanged ? { name: trimmedName } : {}),
        ...(changingPassword ? { currentPassword, newPassword } : {}),
      };
      const res = await api.updateMe(payload);
      await onUpdated(res.user);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Не удалось обновить профиль.",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-6">
      <div
        className="fixed inset-0 bg-black/40"
        onClick={() => {
          if (!saving) onClose();
        }}
        aria-hidden="true"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative z-10 flex h-full w-full flex-col overflow-hidden bg-[var(--bg)] sm:h-auto sm:max-w-md sm:rounded-lg sm:border sm:border-[var(--border)] sm:shadow-[var(--dialog-shadow)]"
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[var(--border)] bg-[var(--bg)] px-5 py-4 sm:px-6">
          <div className="min-w-0 space-y-0.5">
            <h2
              id={titleId}
              className="text-[16px] font-semibold tracking-[-0.015em] text-[var(--ink)]"
            >
              Профиль
            </h2>
            <p className="truncate text-[13px] text-[var(--ink-muted)]">
              @{user.username}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              if (!saving) onClose();
            }}
            aria-label="Закрыть"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--ink-muted)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-5 sm:p-6">
          <form
            id={formId}
            onSubmit={(e) => void handleSubmit(e)}
            className="space-y-4"
            noValidate
          >
            <div className="flex flex-col gap-1.5">
              <label htmlFor={nameInputId} className={labelClass}>
                Имя
              </label>
              <input
                id={nameInputId}
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoComplete="name"
                autoFocus
                required
                className={inputClass}
              />
            </div>

            <div className="flex flex-col gap-1.5 border-t border-[var(--border)] pt-4">
              <label htmlFor={currentPasswordId} className={labelClass}>
                Текущий пароль
              </label>
              <input
                id={currentPasswordId}
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                autoComplete="current-password"
                className={inputClass}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor={newPasswordId} className={labelClass}>
                Новый пароль
              </label>
              <input
                id={newPasswordId}
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                autoComplete="new-password"
                aria-describedby={newPasswordHintId}
                className={inputClass}
              />
              <p
                id={newPasswordHintId}
                className="text-[12px] text-[var(--ink-muted)]"
              >
                Минимум 8 символов
              </p>
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3.5 py-2.5 text-[13px] text-[var(--danger-ink)]"
              >
                {error}
              </div>
            )}
          </form>
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--border)] bg-[var(--bg)] px-5 py-3.5 sm:px-6">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className={btnSecondary}
          >
            Отмена
          </button>
          <button
            type="submit"
            form={formId}
            disabled={saving}
            className={btnPrimary}
          >
            {saving ? "Сохранение…" : "Сохранить"}
          </button>
        </div>
      </div>
    </div>
  );
}
