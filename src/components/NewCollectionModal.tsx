import { useEffect, useId, useState } from "react";
import { X } from "lucide-react";
import { api } from "../api";
import type { Collection } from "../types";
import { IconPicker } from "./CollectionIcon";
import { btnPrimary, btnSecondary, inputClass, labelClass } from "./ui";

interface NewCollectionModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (collection: Collection) => Promise<void> | void;
}

export function NewCollectionModal({
  open,
  onClose,
  onCreated,
}: NewCollectionModalProps) {
  const formId = useId();
  const titleId = useId();
  const nameInputId = `${formId}-name`;
  const iconLabelId = `${formId}-icon-label`;

  const [name, setName] = useState("");
  const [icon, setIcon] = useState("list");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName("");
    setIcon("list");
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    setError(null);
    try {
      const created = await api.createCollection({
        name: trimmed,
        icon,
        fields: [],
      });
      await onCreated(created);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Не удалось создать список.",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6">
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
        className="relative z-10 flex max-h-full w-full max-w-lg flex-col overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg)] shadow-[var(--dialog-shadow)]"
      >
        <div className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--bg)] px-5 sm:h-14 sm:px-6">
          <h2
            id={titleId}
            className="text-[16px] font-semibold tracking-[-0.015em] text-[var(--ink)]"
          >
            Новый список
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
            className="space-y-5"
          >
            <div className="flex flex-col gap-1.5">
              <label htmlFor={nameInputId} className={labelClass}>
                Название списка
              </label>
              <input
                id={nameInputId}
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Например, Продукты"
                required
                autoFocus
                className={inputClass}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <span id={iconLabelId} className={labelClass}>
                Иконка
              </span>
              <IconPicker
                value={icon}
                onChange={setIcon}
                ariaLabelledBy={iconLabelId}
              />
            </div>

            {error && (
              <p role="alert" className="text-[13px] text-[var(--danger-ink)]">
                {error}
              </p>
            )}
          </form>
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--border)] bg-[var(--bg)] px-5 py-3.5 sm:px-6">
          <button
            type="button"
            onClick={onClose}
            className={btnSecondary}
            disabled={saving}
          >
            Отмена
          </button>
          <button
            type="submit"
            form={formId}
            disabled={saving || !name.trim()}
            className={btnPrimary}
          >
            {saving ? "Создание…" : "Создать"}
          </button>
        </div>
      </div>
    </div>
  );
}
