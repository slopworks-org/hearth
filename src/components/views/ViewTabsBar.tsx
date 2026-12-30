// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 The Fisher Slopworks Co

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Copy,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
} from "lucide-react";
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
  return `relative inline-flex h-10 shrink-0 items-center whitespace-nowrap px-2.5 text-[13px] font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-[-2px] ${
    active
      ? "text-[var(--ink)] after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-[var(--ink)]"
      : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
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
  const popoverRef = useRef<HTMLDivElement>(null);
  const createLeftTriggerRef = useRef<HTMLButtonElement>(null);
  const createRightTriggerRef = useRef<HTMLButtonElement>(null);
  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  const activeTriggerRef = useRef<HTMLButtonElement | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const pendingKeyboardFocusRef = useRef(false);
  const hasMountedRef = useRef(false);

  const [popover, setPopover] = useState<ActivePopover>(null);
  const [nameDraft, setNameDraft] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const tabs = useMemo(
    () => [
      { id: null as number | null, label: "Все" },
      ...views.map((view) => ({
        id: view.id as number | null,
        label: view.name,
      })),
    ],
    [views],
  );

  const selectedIndex = useMemo(() => {
    const idx = tabs.findIndex((tab) => tab.id === activeViewId);
    return idx >= 0 ? idx : 0;
  }, [tabs, activeViewId]);

  const closePopover = useCallback(() => {
    setPopover(null);
    setFormError(null);
  }, []);

  useLayoutEffect(() => {
    if (popover?.kind === "create") {
      activeTriggerRef.current =
        popover.anchor === "right"
          ? createRightTriggerRef.current
          : createLeftTriggerRef.current;
    } else if (popover?.kind === "menu") {
      activeTriggerRef.current = menuTriggerRef.current;
    } else {
      activeTriggerRef.current = null;
    }
  }, [popover]);

  useDismissPopover(
    popoverRef,
    activeTriggerRef,
    popover !== null,
    closePopover,
  );

  useEffect(() => {
    setPopover(null);
    setFormError(null);
  }, [activeViewId]);

  useLayoutEffect(() => {
    const activeTabEl = tabRefs.current[selectedIndex];
    if (!activeTabEl) {
      pendingKeyboardFocusRef.current = false;
      return;
    }

    if (pendingKeyboardFocusRef.current) {
      pendingKeyboardFocusRef.current = false;
      activeTabEl.focus({ preventScroll: true });
    }

    if (!hasMountedRef.current) {
      hasMountedRef.current = true;
      if (activeViewId === null) return;
    }

    activeTabEl.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [activeViewId, selectedIndex]);

  const handleTabKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    const lastIndex = tabs.length - 1;
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") {
      nextIndex = index === lastIndex ? 0 : index + 1;
    } else if (event.key === "ArrowLeft") {
      nextIndex = index === 0 ? lastIndex : index - 1;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = lastIndex;
    }
    if (nextIndex === null) return;

    event.preventDefault();
    const targetTab = tabs[nextIndex];
    if (!targetTab) return;
    if (targetTab.id === activeViewId) {
      const targetEl = tabRefs.current[nextIndex];
      targetEl?.focus({ preventScroll: true });
      targetEl?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
      return;
    }
    pendingKeyboardFocusRef.current = true;
    onSelectView(targetTab.id);
  };

  const openCreatePopover = (anchor: "left" | "right") => {
    setNameDraft("");
    setFormError(null);
    activeTriggerRef.current =
      anchor === "right"
        ? createRightTriggerRef.current
        : createLeftTriggerRef.current;
    setPopover((prev) =>
      prev?.kind === "create" && prev.anchor === anchor
        ? null
        : { kind: "create", anchor },
    );
  };

  const toggleMenuPopover = () => {
    setFormError(null);
    activeTriggerRef.current = menuTriggerRef.current;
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

  const resetButtonClass =
    "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[13px] font-medium text-[var(--ink-muted)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50 sm:w-auto sm:px-2.5";

  return (
    <div className="relative">
      <div className="flex h-10 flex-nowrap items-center justify-between gap-2 shadow-[inset_0_-1px_0_var(--border)]">
        <div className="flex h-10 min-w-0 flex-1 items-center gap-1">
          <div
            role="tablist"
            aria-label="Представления списка"
            className="flex h-10 min-w-0 items-center gap-1 overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {tabs.map((tab, index) => {
              const isSelected = index === selectedIndex;
              return (
                <button
                  key={tab.id ?? "all"}
                  ref={(el) => {
                    tabRefs.current[index] = el;
                  }}
                  type="button"
                  role="tab"
                  tabIndex={isSelected ? 0 : -1}
                  aria-selected={isSelected}
                  onClick={() => onSelectView(tab.id)}
                  onKeyDown={(e) => handleTabKeyDown(e, index)}
                  className={tabClass(isSelected)}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <button
            ref={createLeftTriggerRef}
            type="button"
            disabled={isDisabled}
            aria-label="Новое представление"
            title="Новое представление"
            aria-expanded={
              popover?.kind === "create" && popover.anchor === "left"
            }
            onClick={() => openCreatePopover("left")}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center gap-1 rounded-md text-[13px] font-medium whitespace-nowrap text-[var(--ink-muted)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50 sm:w-auto sm:px-2"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Вид</span>
          </button>
        </div>

        {(activeView !== null || !isDefault) && (
          <div className="flex h-10 shrink-0 items-center gap-1 sm:gap-1.5">
            {activeView === null && !isDefault && (
              <>
                <button
                  ref={createRightTriggerRef}
                  type="button"
                  disabled={isDisabled}
                  aria-expanded={
                    popover?.kind === "create" && popover.anchor === "right"
                  }
                  onClick={() => openCreatePopover("right")}
                  className={btnSecondaryCompact}
                >
                  <span>
                    Сохранить
                    <span className="hidden sm:inline"> как вид</span>
                  </span>
                </button>
                <button
                  type="button"
                  disabled={isDisabled}
                  aria-label="Сбросить"
                  title="Сбросить"
                  onClick={onResetView}
                  className={resetButtonClass}
                >
                  <RotateCcw
                    className="h-3.5 w-3.5 sm:hidden"
                    aria-hidden="true"
                  />
                  <span className="hidden sm:inline">Сбросить</span>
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
                  aria-label="Сбросить"
                  title="Сбросить"
                  onClick={onResetView}
                  className={resetButtonClass}
                >
                  <RotateCcw
                    className="h-3.5 w-3.5 sm:hidden"
                    aria-hidden="true"
                  />
                  <span className="hidden sm:inline">Сбросить</span>
                </button>
              </>
            )}

            {activeView !== null && (
              <button
                ref={menuTriggerRef}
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
          ref={popoverRef}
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
        <div
          ref={popoverRef}
          className="absolute right-0 top-full z-30 mt-2 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] p-1.5 shadow-[var(--dialog-shadow)] sm:w-64"
        >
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
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-[13px] font-medium text-[var(--ink)] transition-colors duration-150 hover:bg-[var(--bg-hover)] focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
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
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-[13px] font-medium text-[var(--ink)] transition-colors duration-150 hover:bg-[var(--bg-hover)] focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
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
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-[13px] font-medium text-[var(--danger-ink)] transition-colors duration-150 hover:bg-[var(--danger-bg)] focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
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
                  className="inline-flex h-8 shrink-0 items-center justify-center rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-2.5 text-[13px] font-medium text-[var(--danger-ink)] transition-colors duration-150 hover:border-[var(--danger-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50"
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
