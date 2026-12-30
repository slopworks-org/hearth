import { useState } from "react";
import { formatDateTimeRu } from "../dateUtils";
import type { McpActivityItem, OAuthAuthorizationRecord } from "../types";
import {
  btnGhostCompact,
  btnSecondaryCompact,
  ConfirmDeleteButton,
  CopyButton,
  EmptyState,
  SectionHeader,
} from "./ui";

interface McpViewProps {
  mcpEndpoint: string;
  oauthAuthorizations: OAuthAuthorizationRecord[];
  activity: McpActivityItem[];
  isAdmin: boolean;
  onRevokeOAuth: (id: number) => Promise<void>;
}

const OAUTH_SHORT_SCOPE_LABELS: Record<string, string> = {
  "mcp:read": "Чтение",
  "mcp:write": "Запись",
  "mcp:admin": "Админ",
};

function formatOAuthScopes(scopeString: string): string {
  const labels = scopeString
    .trim()
    .split(/\s+/)
    .map((scope) => OAUTH_SHORT_SCOPE_LABELS[scope])
    .filter((label): label is string => Boolean(label));
  return labels.length > 0 ? labels.join(", ") : "Чтение";
}

const MCP_TOOLS: Array<{
  name: string;
  description: string;
  adminOnly?: boolean;
}> = [
  {
    name: "list_collections",
    description:
      "Список всех разделов дома с их идентификаторами, числом записей, числом скриптов и схемами из 8 универсальных типов полей.",
  },
  {
    name: "create_collection",
    adminOnly: true,
    description:
      "Создание нового списка на основе 8 базовых типов полей (text, textarea, number, date, select, boolean, image, relation).",
  },
  {
    name: "add_collection_field",
    adminOnly: true,
    description:
      "Добавление нового поля любого из 8 типов в существующий список без потери записей.",
  },
  {
    name: "list_items",
    description:
      "Список записей в любом разделе с возможностью поиска по названию и значениям.",
  },
  {
    name: "upsert_item",
    description:
      "Создание новой записи или обновление значений полей существующей записи.",
  },
  {
    name: "adjust_number_field",
    description:
      "Увеличение или уменьшение любого числового поля (с единицами или без) на заданную величину.",
  },
  {
    name: "remove_item",
    description: "Удаление записи из раздела по идентификатору или названию.",
  },
  {
    name: "get_item_images",
    description:
      "Загрузка прикреплённых фото записи (до 6 изображений за вызов) для визуального осмотра.",
  },
  {
    name: "upload_image",
    description:
      "Загрузка изображения в формате base64 в хранилище и возврат объекта для поля «Фото».",
  },
  {
    name: "list_scripts",
    description:
      "Список всех TypeScript-скриптов раздела, их статусов включения и исходного кода.",
  },
  {
    name: "save_script",
    adminOnly: true,
    description:
      "Создание или обновление TypeScript-скрипта раздела с автоматической проверкой в изолированной песочнице.",
  },
  {
    name: "delete_script",
    adminOnly: true,
    description: "Удаление скрипта из раздела по идентификатору или названию.",
  },
  {
    name: "test_script",
    adminOnly: true,
    description:
      "Тестовый запуск кода скрипта на текущих данных раздела с выводом результата или ошибки.",
  },
  {
    name: "run_collection_scripts",
    description:
      "Выполнение всех включённых скриптов раздела и возврат виджетов, уведомлений, бейджей и секций.",
  },
  {
    name: "get_household_summary",
    description:
      "Сводка по всем спискам дома, числу записей и активным сигналам скриптов.",
  },
];

const ACTIVITY_INITIAL_LIMIT = 10;

export function McpView({
  mcpEndpoint,
  oauthAuthorizations,
  activity,
  isAdmin,
  onRevokeOAuth,
}: McpViewProps) {
  const [oauthRevokeError, setOauthRevokeError] = useState<string | null>(null);
  const [showTools, setShowTools] = useState(false);
  const [showAllActivity, setShowAllActivity] = useState(false);

  const visibleTools = isAdmin
    ? MCP_TOOLS
    : MCP_TOOLS.filter((tool) => !tool.adminOnly);
  const visibleActivity = showAllActivity
    ? activity
    : activity.slice(0, ACTIVITY_INITIAL_LIMIT);

  const handleRevokeOAuth = async (id: number) => {
    setOauthRevokeError(null);
    try {
      await onRevokeOAuth(id);
    } catch (err) {
      setOauthRevokeError(
        err instanceof Error
          ? err.message
          : "Не удалось отозвать доступ клиента.",
      );
    }
  };

  return (
    <div className="space-y-8">
      <SectionHeader title="Подключение MCP" />

      {/* Endpoint */}
      <section className="space-y-3">
        <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--ink)]">
          Адрес сервера (OAuth 2.1)
        </h2>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <code className="min-w-0 flex-1 overflow-x-auto rounded-md border border-[var(--border)] bg-[var(--bg-subtle)] px-3 py-2 font-mono text-[13px] text-[var(--ink)]">
            {mcpEndpoint}
          </code>
          <CopyButton value={mcpEndpoint} />
        </div>
        <p className="text-[13px] text-[var(--ink-muted)]">
          Укажите этот адрес в Claude, ChatGPT или Cursor. Авторизация через
          OAuth 2.1 и PKCE настроится автоматически.
        </p>
      </section>

      {/* Connected OAuth Clients */}
      <section className="space-y-3">
        <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--ink)]">
          Подключённые клиенты
        </h2>

        {oauthRevokeError && (
          <p role="alert" className="text-[13px] text-[var(--danger-ink)]">
            {oauthRevokeError}
          </p>
        )}

        {oauthAuthorizations.length === 0 ? (
          <EmptyState message="Подключите ИИ-клиент по адресу сервера выше, чтобы выдать доступ через OAuth." />
        ) : (
          <ul className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
            {oauthAuthorizations.map((auth) => (
              <li
                key={auth.id}
                className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="text-[14px] font-medium text-[var(--ink)]">
                    {auth.client_name}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-0.5 text-[12.5px] text-[var(--ink-muted)]">
                    <span>{formatOAuthScopes(auth.scope)}</span>
                    {isAdmin && <span>{auth.user_name}</span>}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 sm:shrink-0 sm:justify-end">
                  <span className="text-[12.5px] tabular-nums whitespace-nowrap text-[var(--ink-muted)]">
                    {auth.last_used_at
                      ? formatDateTimeRu(auth.last_used_at)
                      : "Не использовался"}
                  </span>
                  <ConfirmDeleteButton
                    itemName={auth.client_name}
                    triggerLabel="Отозвать"
                    promptLabel="Отозвать?"
                    onConfirm={() => void handleRevokeOAuth(auth.id)}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Tools Reference */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--ink)]">
            Инструменты ({visibleTools.length})
          </h2>
          <button
            type="button"
            aria-expanded={showTools}
            onClick={() => setShowTools((v) => !v)}
            className={btnSecondaryCompact}
          >
            {showTools ? "Скрыть инструменты" : "Показать инструменты"}
          </button>
        </div>

        {showTools && (
          <ul className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
            {visibleTools.map((tool) => (
              <li
                key={tool.name}
                className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-baseline sm:gap-4"
              >
                <code className="shrink-0 font-mono text-[12.5px] text-[var(--ink)] sm:w-56">
                  {tool.name}
                </code>
                <span className="text-[13px] text-[var(--ink-muted)]">
                  {tool.description}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Recent Activity */}
      <section className="space-y-3">
        <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--ink)]">
          Последние вызовы
        </h2>

        {activity.length === 0 ? (
          <EmptyState message="Вызовов пока не было. Подключите клиент по адресу сервера выше." />
        ) : (
          <div className="space-y-3">
            <ul className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
              {visibleActivity.map((entry) => (
                <li
                  key={entry.id}
                  className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="text-[13.5px] text-[var(--ink)]">
                      {entry.summary}
                    </p>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-0.5 text-[12.5px] text-[var(--ink-muted)]">
                      <span>{entry.user_name}</span>
                      {entry.token_label && <span>{entry.token_label}</span>}
                      <code className="font-mono text-[12px]">
                        {entry.tool_name}
                      </code>
                    </div>
                  </div>
                  <span className="shrink-0 text-[12.5px] tabular-nums whitespace-nowrap text-[var(--ink-muted)]">
                    {formatDateTimeRu(entry.created_at)}
                  </span>
                </li>
              ))}
            </ul>

            {activity.length > ACTIVITY_INITIAL_LIMIT && (
              <div>
                <button
                  type="button"
                  onClick={() => setShowAllActivity((v) => !v)}
                  className={btnGhostCompact}
                >
                  {showAllActivity
                    ? "Свернуть"
                    : `Показать ещё (${activity.length - ACTIVITY_INITIAL_LIMIT})`}
                </button>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
