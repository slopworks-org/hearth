// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 The Fisher Slopworks Co

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Copy, MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";
import type { CollectionViewRecord } from "../../types";
import {
  btnGhostCompact,
  btnSecondaryCompact,
  inputClass,
  labelClass,
} from "../ui";
import { useDismissPopover } from "./viewHelpers";

interface ViewTabsBarProps {
  views: CollectionViewRecord[];
  activeViewId: number | null;
  activeView: CollectionViewRecord | null;
  isDirty: boolean;
  isDefault: boolean;
  busy: boolean;
  onSelectView: (viewId: number | null) => void;
  onCreateView: (name: string) => Promise<void>;
  onSaveActiveView: () => Promise<void>;
  onResetView: () => void;
  onRenameView: (view: CollectionViewRecord, nextName: string) => Promise<void>;
  onDuplicateView: (view: CollectionViewRecord) => Promise<void>;
  onDeleteView: (view: CollectionViewRecord) => Promise<void>;
}

type ActivePopover =
  | { kind: "create"; anchor: "left" | "right" }
  | { kind: "menu"; mode: "actions" | "rename" | "confirm-delete" }
  | null;

function tabClass(active: boolean): string {
  return `shrink-0 whitespace-nowrap border-b-2 -mb-px px-2.5 pb-2.5 pt-1 text-[13px] font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-[-2px] ${
    active
      ? "border-[var(--ink)] text-[var(--ink)]"
      : "border-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]"
  }`;
}

export function ViewTabsBar({
  views,
  activeViewId,
  activeView,
  isDirty,
  isDefault,
  busy,
  onSelectView,
  onCreateView,
  onSaveActiveView,
  onResetView,
  onRenameView,
  onDuplicateView,
  onDeleteView,
}: ViewTabsBarProps) {
  const createInputId = useId();
  const renameInputId = useId();
  const barRef = useRef<HTMLDivElement>(null);

  const [popover, setPopover] = useState<ActivePopover>(null);
  const [nameDraft, setNameDraft] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const closePopover = useCallback(() => {
    setPopover(null);
    setFormError(null);
  }, []);

  useDismissPopover(barRef, popover !== null, closePopover);

  useEffect(() => {
    setPopover(null);
    setFormError(null);
  }, [activeViewId]);

  const openCreatePopover = (anchor: "left" | "right") => {
    setNameDraft("");
    setFormError(null);
    setPopover((prev) =>
      prev?.kind === "create" && prev.anchor === anchor
        ? null
        : { kind: "create", anchor },
    );
  };

  const toggleMenuPopover = () => {
    setFormError(null);
    setPopover((prev) =>
      prev?.kind === "menu" ? null : { kind: "menu", mode: "actions" },
    );
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = nameDraft.trim();
    if (!trimmed) {
      setFormError("Введите название представления.");
      return;
    }
    if (submitting) return;
    setSubmitting(true);
    setFormError(null);
    try {
      await onCreateView(trimmed);
      setPopover(null);
      setNameDraft("");
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : "Не удалось сохранить представление.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeView) return;
    const trimmed = nameDraft.trim();
    if (!trimmed) {
      setFormError("Введите название представления.");
      return;
    }
    if (trimmed === activeView.name) {
      closePopover();
      return;
    }
    if (submitting) return;
    setSubmitting(true);
    setFormError(null);
    try {
      await onRenameView(activeView, trimmed);
      setPopover(null);
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : "Не удалось переименовать представление.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleDuplicate = async () => {
    if (!activeView || submitting) return;
    setSubmitting(true);
    setFormError(null);
    try {
      await onDuplicateView(activeView);
      setPopover(null);
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : "Не удалось дублировать представление.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!activeView || submitting) return;
    setSubmitting(true);
    setFormError(null);
    try {
      await onDeleteView(activeView);
      setPopover(null);
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : "Не удалось удалить представление.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const isDisabled = busy || submitting;

  return (
    <div ref={barRef} className="relative">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2 border-b border-[var(--border)]">
        <div className="flex min-w-0 max-w-full items-center gap-1">
          <div
            role="tablist"
            aria-label="Представления списка"
            className="flex min-w-0 items-center gap-1 overflow-x-auto"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeViewId === null}
              onClick={() => onSelectView(null)}
              className={tabClass(activeViewId === null)}
            >
              Все
            </button>

            {views.map((view) => (
              <button
                key={view.id}
                type="button"
                role="tab"
                aria-selected={activeViewId === view.id}
                onClick={() => onSelectView(view.id)}
                className={tabClass(activeViewId === view.id)}
              >
                {view.name}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={isDisabled}
            aria-expanded={
              popover?.kind === "create" && popover.anchor === "left"
            }
            onClick={() => openCreatePopover("left")}
            className="mb-1 inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-[13px] font-medium whitespace-nowrap text-[var(--ink-muted)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Вид</span>
          </button>
        </div>

        {(activeView !== null || !isDefault) && (
          <div className="flex shrink-0 items-center gap-1.5 pb-1.5">
            {activeView === null && !isDefault && (
              <>
                <button
                  type="button"
                  disabled={isDisabled}
                  aria-expanded={
                    popover?.kind === "create" && popover.anchor === "right"
                  }
                  onClick={() => openCreatePopover("right")}
                  className={btnSecondaryCompact}
                >
                  Сохранить как вид
                </button>
                <button
                  type="button"
                  disabled={isDisabled}
                  onClick={onResetView}
                  className={btnGhostCompact}
                >
                  Сбросить
                </button>
              </>
            )}

            {activeView !== null && isDirty && (
              <>
                <button
                  type="button"
                  disabled={isDisabled}
                  onClick={() => void onSaveActiveView()}
                  className={btnSecondaryCompact}
                >
                  Сохранить
                </button>
                <button
                  type="button"
                  disabled={isDisabled}
                  onClick={onResetView}
                  className={btnGhostCompact}
                >
                  Сбросить
                </button>
              </>
            )}

            {activeView !== null && (
              <button
                type="button"
                disabled={isDisabled}
                aria-label="Действия с представлением"
                aria-expanded={popover?.kind === "menu"}
                onClick={toggleMenuPopover}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--ink-muted)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50"
              >
                <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        )}
      </div>

      {popover?.kind === "create" && (
        <div
          className={`absolute top-full z-30 mt-2 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3 shadow-[var(--dialog-shadow)] sm:w-72 ${
            popover.anchor === "right" ? "right-0" : "left-0"
          }`}
        >
          <form
            onSubmit={(e) => void handleCreateSubmit(e)}
            className="space-y-3"
          >
            <div className="space-y-1.5">
              <label htmlFor={createInputId} className={labelClass}>
                Название представления
              </label>
              <input
                id={createInputId}
                type="text"
                maxLength={64}
                autoFocus
                value={nameDraft}
                onChange={(e) => {
                  setNameDraft(e.target.value);
                  if (formError) setFormError(null);
                }}
                placeholder="Например, По категориям"
                className={inputClass}
              />
            </div>

            {formError && (
              <p role="alert" className="text-[12px] text-[var(--danger-ink)]">
                {formError}
              </p>
            )}

            <div className="flex items-center justify-end gap-1.5">
              <button
                type="button"
                onClick={closePopover}
                className={btnGhostCompact}
              >
                Отмена
              </button>
              <button
                type="submit"
                disabled={submitting}
                className={btnSecondaryCompact}
              >
                {submitting ? "Сохранение…" : "Сохранить"}
              </button>
            </div>
          </form>
        </div>
      )}

      {popover?.kind === "menu" && activeView && (
        <div className="absolute right-0 top-full z-30 mt-2 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] p-1.5 shadow-[var(--dialog-shadow)] sm:w-64">
          {popover.mode === "actions" && (
            <div className="space-y-0.5">
              <button
                type="button"
                disabled={submitting}
                onClick={() => {
                  setNameDraft(activeView.name);
                  setFormError(null);
                  setPopover({ kind: "menu", mode: "rename" });
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-[13px] font-medium text-[var(--ink)] transition-colors duration-150 hover:bg-[var(--bg-hover)]"
              >
                <Pencil
                  className="h-3.5 w-3.5 text-[var(--ink-muted)]"
                  aria-hidden="true"
                />
                <span>Переименовать</span>
              </button>

              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleDuplicate()}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-[13px] font-medium text-[var(--ink)] transition-colors duration-150 hover:bg-[var(--bg-hover)]"
              >
                <Copy
                  className="h-3.5 w-3.5 text-[var(--ink-muted)]"
                  aria-hidden="true"
                />
                <span>Дублировать</span>
              </button>

              <div className="my-1 border-t border-[var(--border)]" />

              <button
                type="button"
                disabled={submitting}
                onClick={() => {
                  setFormError(null);
                  setPopover({ kind: "menu", mode: "confirm-delete" });
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-[13px] font-medium text-[var(--danger-ink)] transition-colors duration-150 hover:bg-[var(--danger-bg)]"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Удалить</span>
              </button>

              {formError && (
                <p
                  role="alert"
                  className="px-2.5 py-1 text-[12px] text-[var(--danger-ink)]"
                >
                  {formError}
                </p>
              )}
            </div>
          )}

          {popover.mode === "rename" && (
            <form
              onSubmit={(e) => void handleRenameSubmit(e)}
              className="space-y-3 p-1.5"
            >
              <div className="space-y-1.5">
                <label htmlFor={renameInputId} className={labelClass}>
                  Новое название
                </label>
                <input
                  id={renameInputId}
                  type="text"
                  maxLength={64}
                  autoFocus
                  value={nameDraft}
                  onChange={(e) => {
                    setNameDraft(e.target.value);
                    if (formError) setFormError(null);
                  }}
                  className={inputClass}
                />
              </div>

              {formError && (
                <p
                  role="alert"
                  className="text-[12px] text-[var(--danger-ink)]"
                >
                  {formError}
                </p>
              )}

              <div className="flex items-center justify-end gap-1.5">
                <button
                  type="button"
                  onClick={closePopover}
                  className={btnGhostCompact}
                >
                  Отмена
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className={btnSecondaryCompact}
                >
                  {submitting ? "Сохранение…" : "Сохранить"}
                </button>
              </div>
            </form>
          )}

          {popover.mode === "confirm-delete" && (
            <div className="space-y-3 p-1.5">
              <p className="text-[13px] text-[var(--ink)]">
                Удалить представление «{activeView.name}»?
              </p>

              {formError && (
                <p
                  role="alert"
                  className="text-[12px] text-[var(--danger-ink)]"
                >
                  {formError}
                </p>
              )}

              <div className="flex items-center justify-end gap-1.5">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setPopover({ kind: "menu", mode: "actions" })}
                  className={btnGhostCompact}
                >
                  Отмена
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleDelete()}
                  className="inline-flex h-8 shrink-0 items-center justify-center rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-2.5 text-[12px] font-medium text-[var(--danger-ink)] transition-colors duration-150 hover:border-[var(--danger-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50"
                >
                  {submitting ? "Удаление…" : "Удалить"}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
