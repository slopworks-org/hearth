import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import { ChevronRight, Link2, Plus, X } from "lucide-react";
import { api, ApiError } from "../api";
import { formatDateTimeRu, formatShortRuDate } from "../dateUtils";
import type {
  AdminUserRecord,
  CreateInviteResponse,
  InviteRecord,
  User,
  UserRole,
} from "../types";
import {
  btnGhostCompact,
  btnPrimary,
  btnSecondary,
  btnSecondaryCompact,
  ConfirmDeleteButton,
  CopyButton,
  EmptyState,
  inputClass,
  labelClass,
  SectionHeader,
  selectClass,
} from "./ui";

const INVITES_INITIAL_LIMIT = 10;

interface UsersViewProps {
  currentUser: User;
  onDataChanged: () => Promise<void> | void;
  onSessionExpired: () => void;
}

function AdminBadge() {
  return (
    <span className="inline-flex h-6 shrink-0 items-center rounded-md border border-[var(--border)] bg-[var(--bg-subtle)] px-2 text-xs font-medium whitespace-nowrap text-[var(--ink)]">
      Админ
    </span>
  );
}

interface UserModalProps {
  open: boolean;
  editingUser: AdminUserRecord | null;
  currentUser: User;
  adminCount: number;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onDeleted: () => Promise<void>;
  onSessionsRevoked: (userId: number, revoked: number) => Promise<void>;
}

function UserModal({
  open,
  editingUser,
  currentUser,
  adminCount,
  onClose,
  onSaved,
  onDeleted,
  onSessionsRevoked,
}: UserModalProps) {
  const formId = useId();
  const titleId = useId();
  const nameId = `${formId}-name`;
  const usernameId = `${formId}-username`;
  const passwordId = `${formId}-password`;
  const passwordHintId = `${formId}-password-hint`;
  const roleId = `${formId}-role`;
  const roleHintId = `${formId}-role-hint`;

  const [name, setName] = useState(editingUser?.name ?? "");
  const [username, setUsername] = useState(editingUser?.username ?? "");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<UserRole>(editingUser?.role ?? "member");
  const [saving, setSaving] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);

  const isEditing = editingUser !== null;
  const isSelf = editingUser !== null && editingUser.id === currentUser.id;
  const isLastAdmin =
    editingUser !== null && editingUser.role === "admin" && adminCount <= 1;

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !saving && !revoking) {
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
  }, [open, saving, revoking, onClose]);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving || revoking) return;

    const trimmedName = name.trim();
    const trimmedUsername = username.trim();

    if (!trimmedName) {
      setError("Укажите имя.");
      return;
    }

    if (!isEditing) {
      if (!trimmedUsername) {
        setError("Укажите логин.");
        return;
      }
      if (password.length < 8) {
        setError("Пароль должен содержать минимум 8 символов.");
        return;
      }
    } else if (password.length > 0 && password.length < 8) {
      setError("Новый пароль должен содержать минимум 8 символов.");
      return;
    }

    setSaving(true);
    setError(null);
    setSessionNotice(null);

    try {
      if (!editingUser) {
        await api.createAdminUser({
          name: trimmedName,
          username: trimmedUsername,
          password,
          role,
        });
      } else {
        const nameChanged = trimmedName !== editingUser.name;
        const roleChanged = !isLastAdmin && role !== editingUser.role;
        const passwordChanged = password.length > 0;

        if (!nameChanged && !roleChanged && !passwordChanged) {
          onClose();
          return;
        }

        const payload: {
          name?: string;
          role?: UserRole;
          password?: string;
        } = {
          ...(nameChanged ? { name: trimmedName } : {}),
          ...(roleChanged ? { role } : {}),
          ...(passwordChanged ? { password } : {}),
        };
        await api.updateAdminUser(editingUser.id, payload);
      }

      await onSaved();
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Не удалось сохранить участника.",
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!editingUser || isSelf || isLastAdmin || saving || revoking) return;
    setSaving(true);
    setError(null);
    try {
      await api.deleteAdminUser(editingUser.id);
      await onDeleted();
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Не удалось удалить участника.",
      );
    } finally {
      setSaving(false);
    }
  };

  const handleRevokeSessions = async () => {
    if (!editingUser || revoking || saving) return;
    setRevoking(true);
    setError(null);
    setSessionNotice(null);
    try {
      const res = await api.revokeUserSessions(editingUser.id);
      await onSessionsRevoked(editingUser.id, res.revoked);
      setSessionNotice(`Завершено сессий: ${res.revoked}`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Не удалось завершить сессии.",
      );
    } finally {
      setRevoking(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-6">
      <div
        className="fixed inset-0 bg-black/40"
        onClick={() => {
          if (!saving && !revoking) onClose();
        }}
        aria-hidden="true"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative z-10 flex h-full w-full flex-col overflow-hidden bg-[var(--bg)] sm:h-auto sm:max-w-lg sm:rounded-lg sm:border sm:border-[var(--border)] sm:shadow-[var(--dialog-shadow)]"
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[var(--border)] bg-[var(--bg)] px-5 py-4 sm:px-6">
          <div className="min-w-0 space-y-0.5">
            <h2
              id={titleId}
              className="text-[16px] font-semibold tracking-[-0.015em] text-[var(--ink)]"
            >
              {isEditing ? "Редактирование участника" : "Новый участник"}
            </h2>
            {editingUser && (
              <p className="truncate text-[13px] text-[var(--ink-muted)]">
                @{editingUser.username}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              if (!saving && !revoking) onClose();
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
              <label htmlFor={nameId} className={labelClass}>
                Имя
              </label>
              <input
                id={nameId}
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Мария"
                autoFocus
                required
                className={inputClass}
              />
            </div>

            {!isEditing && (
              <div className="flex flex-col gap-1.5">
                <label htmlFor={usernameId} className={labelClass}>
                  Логин
                </label>
                <input
                  id={usernameId}
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="maria"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  required
                  className={inputClass}
                />
              </div>
            )}

            <div className="flex flex-col gap-1.5">
              <label htmlFor={roleId} className={labelClass}>
                Роль
              </label>
              <select
                id={roleId}
                value={role}
                onChange={(e) => setRole(e.target.value as UserRole)}
                disabled={isLastAdmin}
                aria-describedby={isLastAdmin ? roleHintId : undefined}
                className={selectClass}
              >
                <option value="member">Участник</option>
                <option value="admin">Администратор</option>
              </select>
              {isLastAdmin && (
                <p
                  id={roleHintId}
                  className="text-[12px] text-[var(--ink-muted)]"
                >
                  Последний администратор
                </p>
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor={passwordId} className={labelClass}>
                {isEditing ? "Новый пароль" : "Пароль"}
              </label>
              <input
                id={passwordId}
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
                aria-describedby={passwordHintId}
                required={!isEditing}
                className={inputClass}
              />
              <p
                id={passwordHintId}
                className="text-[12px] text-[var(--ink-muted)]"
              >
                {isEditing
                  ? "Оставьте пустым, чтобы не менять"
                  : "Минимум 8 символов"}
              </p>
            </div>

            {editingUser && (
              <div className="space-y-2 border-t border-[var(--border)] pt-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="text-[13px] tabular-nums text-[var(--ink-muted)]">
                    Активные сессии: {editingUser.active_sessions}
                  </span>
                  <button
                    type="button"
                    disabled={revoking || saving}
                    onClick={() => void handleRevokeSessions()}
                    className={btnSecondaryCompact}
                  >
                    {revoking ? "Завершение…" : "Завершить все сессии"}
                  </button>
                </div>

                {sessionNotice && (
                  <p
                    role="status"
                    className="text-[12.5px] text-[var(--ink-muted)]"
                  >
                    {sessionNotice}
                  </p>
                )}
              </div>
            )}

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

        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--border)] bg-[var(--bg)] px-5 py-3.5 sm:px-6">
          <div>
            {editingUser && !isSelf && !isLastAdmin && (
              <ConfirmDeleteButton
                itemName={editingUser.name}
                triggerLabel="Удалить"
                promptLabel="Удалить?"
                onConfirm={() => void handleDelete()}
              />
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving || revoking}
              className={btnSecondary}
            >
              Отмена
            </button>
            <button
              type="submit"
              form={formId}
              disabled={saving || revoking}
              className={btnPrimary}
            >
              {saving ? "Сохранение…" : isEditing ? "Сохранить" : "Создать"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

interface InviteModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (invite: CreateInviteResponse) => Promise<void>;
}

function InviteModal({ open, onClose, onCreated }: InviteModalProps) {
  const formId = useId();
  const titleId = useId();
  const roleId = `${formId}-role`;
  const noteId = `${formId}-note`;

  const [role, setRole] = useState<UserRole>("member");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setRole("member");
    setNote("");
    setSaving(false);
    setError(null);
  }, [open]);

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

    setSaving(true);
    setError(null);

    try {
      const trimmedNote = note.trim();
      const created = await api.createAdminInvite({
        role,
        ...(trimmedNote ? { note: trimmedNote } : {}),
      });
      await onCreated(created);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Не удалось создать приглашение.",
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
        className="relative z-10 flex h-full w-full flex-col overflow-hidden bg-[var(--bg)] sm:h-auto sm:max-w-lg sm:rounded-lg sm:border sm:border-[var(--border)] sm:shadow-[var(--dialog-shadow)]"
      >
        <div className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--bg)] px-5 sm:h-14 sm:px-6">
          <h2
            id={titleId}
            className="text-[16px] font-semibold tracking-[-0.015em] text-[var(--ink)]"
          >
            Создать приглашение
          </h2>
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
              <label htmlFor={roleId} className={labelClass}>
                Роль
              </label>
              <select
                id={roleId}
                value={role}
                onChange={(e) => setRole(e.target.value as UserRole)}
                className={selectClass}
              >
                <option value="member">Участник</option>
                <option value="admin">Администратор</option>
              </select>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor={noteId} className={labelClass}>
                Заметка
              </label>
              <input
                id={noteId}
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Для Марии"
                autoFocus
                className={inputClass}
              />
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
            {saving ? "Создание…" : "Создать ссылку"}
          </button>
        </div>
      </div>
    </div>
  );
}

function getInviteStatusText(invite: InviteRecord): string {
  if (invite.used_at !== null) {
    return `Использовано: ${invite.used_by_name ?? "Участник"}`;
  }
  const expiresMs = new Date(invite.expires_at).getTime();
  if (!Number.isNaN(expiresMs) && expiresMs <= Date.now()) {
    return "Истекло";
  }
  return `До ${formatShortRuDate(invite.expires_at)}`;
}

export function UsersView({
  currentUser,
  onDataChanged,
  onSessionExpired,
}: UsersViewProps) {
  const [users, setUsers] = useState<AdminUserRecord[]>([]);
  const [invites, setInvites] = useState<InviteRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [createdInvite, setCreatedInvite] =
    useState<CreateInviteResponse | null>(null);
  const [userModalOpen, setUserModalOpen] = useState(false);
  const [editingUserId, setEditingUserId] = useState<number | null>(null);
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [showAllInvites, setShowAllInvites] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const [nextUsers, nextInvites] = await Promise.all([
        api.getAdminUsers(),
        api.getAdminInvites(),
      ]);
      setUsers(nextUsers);
      setInvites(nextInvites);
      setError(null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onSessionExpired();
        return;
      }
      setError(
        err instanceof Error ? err.message : "Не удалось загрузить участников.",
      );
    } finally {
      setLoading(false);
    }
  }, [onSessionExpired]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const adminCount = useMemo(
    () => users.filter((u) => u.role === "admin").length,
    [users],
  );

  const editingUser = useMemo(() => {
    if (editingUserId === null) return null;
    return users.find((u) => u.id === editingUserId) ?? null;
  }, [users, editingUserId]);

  const visibleInvites = showAllInvites
    ? invites
    : invites.slice(0, INVITES_INITIAL_LIMIT);

  const handleOpenCreateUser = () => {
    setEditingUserId(null);
    setUserModalOpen(true);
  };

  const handleOpenEditUser = (user: AdminUserRecord) => {
    setEditingUserId(user.id);
    setUserModalOpen(true);
  };

  const handleUserSaved = async () => {
    await loadData();
    await onDataChanged();
  };

  const handleUserDeleted = async () => {
    await loadData();
    await onDataChanged();
  };

  const handleSessionsRevoked = async (userId: number) => {
    if (userId === currentUser.id) {
      onSessionExpired();
      return;
    }
    await loadData();
  };

  const handleInviteCreated = async (invite: CreateInviteResponse) => {
    setCreatedInvite(invite);
    await loadData();
  };

  const handleDeleteInvite = async (inviteId: number) => {
    setError(null);
    try {
      await api.deleteAdminInvite(inviteId);
      await loadData();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onSessionExpired();
        return;
      }
      setError(
        err instanceof Error ? err.message : "Не удалось отозвать приглашение.",
      );
    }
  };

  return (
    <div className="space-y-8">
      <div className="space-y-4">
        <SectionHeader
          title="Участники"
          action={
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setInviteModalOpen(true)}
                className={btnSecondary}
              >
                <Link2 className="h-4 w-4" aria-hidden="true" />
                <span>Пригласить</span>
              </button>
              <button
                type="button"
                onClick={handleOpenCreateUser}
                className={btnPrimary}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Добавить участника</span>
              </button>
            </div>
          }
        />

        {createdInvite && (
          <div
            role="status"
            className="space-y-3 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] p-4"
          >
            <div className="flex items-start justify-between gap-3">
              <p className="text-[13px] text-[var(--ink)]">
                Ссылка-приглашение создана. Отправьте её участнику до истечения
                срока действия.
              </p>
              <button
                type="button"
                onClick={() => setCreatedInvite(null)}
                aria-label="Скрыть ссылку"
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--ink-muted)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--ink)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <code className="min-w-0 flex-1 overflow-x-auto rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 font-mono text-[12.5px] text-[var(--ink)]">
                {createdInvite.inviteUrl}
              </code>
              <CopyButton value={createdInvite.inviteUrl} />
            </div>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3.5 py-2.5 text-[13px] text-[var(--danger-ink)]"
          >
            {error}
          </div>
        )}
      </div>

      {/* Users */}
      <section className="space-y-3">
        <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--ink)]">
          Пользователи
        </h2>

        {loading ? (
          <div
            className="space-y-3 border-y border-[var(--border)] py-3"
            aria-busy="true"
          >
            <div className="h-10 w-full rounded bg-[var(--bg-subtle)]" />
            <div className="h-10 w-full rounded bg-[var(--bg-subtle)]" />
          </div>
        ) : (
          <ul className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
            {users.map((user) => (
              <li
                key={user.id}
                className="relative flex items-center gap-3 py-3 transition-colors duration-150 hover:bg-[var(--bg-subtle)]"
              >
                <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                  <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <button
                      type="button"
                      onClick={() => handleOpenEditUser(user)}
                      className="max-w-full truncate text-left text-[14px] font-medium text-[var(--ink)] after:absolute after:inset-0 after:content-[''] focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2"
                    >
                      {user.name}
                    </button>
                    <span className="text-[13px] text-[var(--ink-muted)]">
                      @{user.username}
                    </span>
                    {user.id === currentUser.id && (
                      <span className="text-[12px] text-[var(--ink-muted)]">
                        Вы
                      </span>
                    )}
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 sm:flex-nowrap">
                    {user.role === "admin" && <AdminBadge />}
                    <span className="text-[12.5px] tabular-nums whitespace-nowrap text-[var(--ink-muted)]">
                      Сессий: {user.active_sessions}
                    </span>
                    <span className="text-[12.5px] tabular-nums whitespace-nowrap text-[var(--ink-muted)]">
                      MCP: {user.oauth_clients}
                    </span>
                    <span className="text-[12.5px] tabular-nums whitespace-nowrap text-[var(--ink-muted)]">
                      {user.last_login_at
                        ? formatDateTimeRu(user.last_login_at)
                        : "Не входил"}
                    </span>
                  </div>
                </div>

                <ChevronRight
                  className="h-4 w-4 shrink-0 text-[var(--ink-muted)]"
                  aria-hidden="true"
                />
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Invites */}
      <section className="space-y-3">
        <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--ink)]">
          Приглашения
        </h2>

        {loading ? (
          <div
            className="space-y-3 border-y border-[var(--border)] py-3"
            aria-busy="true"
          >
            <div className="h-10 w-full rounded bg-[var(--bg-subtle)]" />
          </div>
        ) : invites.length === 0 ? (
          <EmptyState message="Создайте ссылку-приглашение, чтобы добавить участника без передачи пароля." />
        ) : (
          <div className="space-y-3">
            <ul className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
              {visibleInvites.map((invite) => (
                <li
                  key={invite.id}
                  className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <span className="text-[14px] font-medium text-[var(--ink)]">
                        {invite.note.trim() || "Приглашение"}
                      </span>
                      {invite.role === "admin" ? (
                        <AdminBadge />
                      ) : (
                        <span className="text-[12.5px] text-[var(--ink-muted)]">
                          Участник
                        </span>
                      )}
                    </div>
                    <p className="text-[12.5px] tabular-nums text-[var(--ink-muted)]">
                      {getInviteStatusText(invite)}
                    </p>
                  </div>

                  <ConfirmDeleteButton
                    itemName={invite.note.trim() || "приглашение"}
                    triggerLabel="Отозвать"
                    promptLabel="Отозвать?"
                    onConfirm={() => void handleDeleteInvite(invite.id)}
                  />
                </li>
              ))}
            </ul>

            {invites.length > INVITES_INITIAL_LIMIT && (
              <div>
                <button
                  type="button"
                  onClick={() => setShowAllInvites((v) => !v)}
                  className={btnGhostCompact}
                >
                  {showAllInvites
                    ? "Свернуть"
                    : `Показать ещё (${invites.length - INVITES_INITIAL_LIMIT})`}
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {userModalOpen && (
        <UserModal
          key={editingUserId ?? "new"}
          open={userModalOpen}
          editingUser={editingUser}
          currentUser={currentUser}
          adminCount={adminCount}
          onClose={() => {
            setUserModalOpen(false);
            setEditingUserId(null);
          }}
          onSaved={handleUserSaved}
          onDeleted={handleUserDeleted}
          onSessionsRevoked={handleSessionsRevoked}
        />
      )}

      <InviteModal
        open={inviteModalOpen}
        onClose={() => setInviteModalOpen(false)}
        onCreated={handleInviteCreated}
      />
    </div>
  );
}
