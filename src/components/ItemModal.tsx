import { useEffect, useId, useMemo, useState } from "react";
import { X } from "lucide-react";
import { api } from "../api";
import { formatDateTimeRu } from "../dateUtils";
import {
  DEFAULT_QUANTITY_UNITS,
  hasUnitsField,
  readBooleanValue,
  readImageAttachments,
  readNumberUnitValue,
  readStringValue,
} from "../fieldUtils";
import type {
  Collection,
  CollectionItem,
  FieldDefinition,
  ImageAttachment,
  User,
} from "../types";
import { PhotoField, PhotoLightbox } from "./PhotoField";
import {
  btnPrimary,
  btnSecondary,
  ConfirmDeleteButton,
  inputClass,
  labelClass,
  selectClass,
  textareaClass,
} from "./ui";

interface ItemModalProps {
  open: boolean;
  collection: Collection;
  allCollections: Collection[];
  itemsByCollection: Record<number, CollectionItem[]>;
  item: CollectionItem | null;
  activeUser: User;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
  onDeleted: () => Promise<void> | void;
}

interface QuantityDraft {
  value: string;
  unit: string;
}

type DraftValue = string | boolean | QuantityDraft | ImageAttachment[];

function buildInitialDraft(
  fields: FieldDefinition[],
  item: CollectionItem | null,
): Record<string, DraftValue> {
  const draft: Record<string, DraftValue> = {};
  for (const field of fields) {
    const raw = item?.values[field.key];
    if (field.type === "boolean") {
      draft[field.key] = item ? readBooleanValue(raw) : false;
    } else if (field.type === "number" && hasUnitsField(field)) {
      if (item && raw !== undefined && raw !== null) {
        const q = readNumberUnitValue(raw, field);
        draft[field.key] = { value: String(q.value), unit: q.unit };
      } else {
        draft[field.key] = {
          value: field.stepper ? "1" : "",
          unit:
            field.defaultUnit ||
            field.units?.[0] ||
            DEFAULT_QUANTITY_UNITS[0] ||
            "шт",
        };
      }
    } else if (field.type === "number") {
      if (
        raw &&
        typeof raw === "object" &&
        !Array.isArray(raw) &&
        "value" in raw
      ) {
        const num = Number((raw as { value?: unknown }).value);
        draft[field.key] = Number.isFinite(num) ? String(num) : "";
      } else {
        draft[field.key] = readStringValue(raw);
      }
    } else if (field.type === "date") {
      const str = readStringValue(raw);
      const match = /^(\d{4}-\d{2}-\d{2})/.exec(str);
      draft[field.key] = match?.[1] ?? str;
    } else if (field.type === "image") {
      draft[field.key] = readImageAttachments(raw);
    } else if (field.type === "relation") {
      if (raw === null || raw === undefined || raw === "") {
        draft[field.key] = "";
      } else {
        draft[field.key] = String(raw);
      }
    } else {
      draft[field.key] = readStringValue(raw);
    }
  }
  return draft;
}

function serializeDraftValues(
  fields: FieldDefinition[],
  draft: Record<string, DraftValue>,
  existingValues: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...existingValues };

  for (const field of fields) {
    const raw = draft[field.key];
    if (field.type === "boolean") {
      result[field.key] = Boolean(raw);
      continue;
    }
    if (field.type === "number" && hasUnitsField(field)) {
      const q =
        raw && typeof raw === "object" && !Array.isArray(raw)
          ? raw
          : { value: "", unit: field.defaultUnit || field.units?.[0] || "шт" };
      const parsed = Number(q.value.trim().replace(",", "."));
      if (q.value.trim() === "" || !Number.isFinite(parsed)) {
        result[field.key] = null;
      } else {
        result[field.key] = {
          value: parsed,
          unit: q.unit.trim() || field.defaultUnit || field.units?.[0] || "шт",
        };
      }
      continue;
    }
    if (field.type === "image") {
      result[field.key] = readImageAttachments(raw);
      continue;
    }
    if (field.type === "number") {
      const str = typeof raw === "string" ? raw.trim() : "";
      if (!str) {
        result[field.key] = null;
      } else {
        const num = Number(str.replace(",", "."));
        result[field.key] = Number.isFinite(num) ? num : null;
      }
      continue;
    }
    if (field.type === "relation") {
      const str = typeof raw === "string" ? raw.trim() : "";
      if (!str) {
        result[field.key] = null;
      } else {
        const num = Number(str);
        result[field.key] = Number.isFinite(num) ? Math.floor(num) : null;
      }
      continue;
    }
    const str = typeof raw === "string" ? raw.trim() : "";
    result[field.key] = str ? str : null;
  }

  return result;
}

export function ItemModal({
  open,
  collection,
  allCollections,
  itemsByCollection,
  item,
  activeUser,
  onClose,
  onSaved,
  onDeleted,
}: ItemModalProps) {
  const formId = useId();
  const titleId = useId();
  const nameInputId = `${formId}-name`;

  const [name, setName] = useState("");
  const [draft, setDraft] = useState<Record<string, DraftValue>>({});
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<{
    photos: ImageAttachment[];
    index: number;
  } | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(item?.name ?? "");
    setDraft(buildInitialDraft(collection.fields, item));
    setError(null);
    setSaving(false);
    setDeleting(false);
    setLightbox(null);
  }, [open, item, collection]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !lightbox && !saving && !deleting) {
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
  }, [open, lightbox, saving, deleting, onClose]);

  const { regularFields, imageFields } = useMemo(() => {
    const regular: FieldDefinition[] = [];
    const images: FieldDefinition[] = [];
    for (const field of collection.fields) {
      if (field.type === "image") {
        images.push(field);
      } else {
        regular.push(field);
      }
    }
    return { regularFields: regular, imageFields: images };
  }, [collection.fields]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName || saving || deleting) return;

    for (const field of collection.fields) {
      if (!field.required) continue;
      const val = draft[field.key];
      if (field.type === "number" && hasUnitsField(field)) {
        const empty =
          !val ||
          typeof val !== "object" ||
          Array.isArray(val) ||
          !val.value.trim();
        if (empty) {
          setError(`Заполните поле «${field.label}».`);
          return;
        }
      } else if (field.type === "image") {
        if (!Array.isArray(val) || val.length === 0) {
          setError(`Заполните поле «${field.label}».`);
          return;
        }
      } else if (field.type !== "boolean") {
        if (typeof val !== "string" || !val.trim()) {
          setError(`Заполните поле «${field.label}».`);
          return;
        }
      }
    }

    setSaving(true);
    setError(null);
    try {
      const values = serializeDraftValues(
        collection.fields,
        draft,
        item?.values,
      );
      if (item) {
        await api.updateCollectionItem(collection.id, item.id, {
          name: trimmedName,
          values,
          updated_by: activeUser.name,
        });
      } else {
        await api.addCollectionItem(collection.id, {
          name: trimmedName,
          values,
          updated_by: activeUser.name,
        });
      }
      await onSaved();
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Не удалось сохранить запись.",
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!item || deleting || saving) return;
    setDeleting(true);
    setError(null);
    try {
      await api.deleteCollectionItem(collection.id, item.id);
      await onDeleted();
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Не удалось удалить запись.",
      );
    } finally {
      setDeleting(false);
    }
  };

  const updateField = (key: string, value: DraftValue) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const renderField = (field: FieldDefinition) => {
    const fieldId = `${formId}-${field.key}`;
    const raw = draft[field.key];

    if (field.type === "boolean") {
      return (
        <label
          key={field.key}
          htmlFor={fieldId}
          className="flex cursor-pointer items-center gap-2.5 rounded-md border border-[var(--border)] bg-[var(--bg-subtle)] px-3 py-2.5 text-[13.5px] text-[var(--ink)] transition-colors duration-150 hover:bg-[var(--bg-hover)]"
        >
          <input
            id={fieldId}
            type="checkbox"
            checked={Boolean(raw)}
            onChange={(e) => updateField(field.key, e.target.checked)}
            className="h-4 w-4 shrink-0 rounded border-[var(--border-strong)] accent-[var(--primary-bg)]"
          />
          <span>{field.label}</span>
        </label>
      );
    }

    if (field.type === "textarea") {
      return (
        <div key={field.key} className="flex flex-col gap-1.5">
          <label htmlFor={fieldId} className={labelClass}>
            {field.label}
          </label>
          <textarea
            id={fieldId}
            rows={3}
            value={typeof raw === "string" ? raw : ""}
            onChange={(e) => updateField(field.key, e.target.value)}
            required={Boolean(field.required)}
            className={textareaClass}
          />
        </div>
      );
    }

    if (field.type === "number" && hasUnitsField(field)) {
      const qDraft: QuantityDraft =
        raw && typeof raw === "object" && !Array.isArray(raw)
          ? raw
          : {
              value: "1",
              unit:
                field.defaultUnit ||
                field.units?.[0] ||
                DEFAULT_QUANTITY_UNITS[0] ||
                "шт",
            };
      const baseUnits =
        field.units && field.units.length > 0
          ? field.units
          : DEFAULT_QUANTITY_UNITS;
      const unitOptions =
        qDraft.unit && !baseUnits.includes(qDraft.unit)
          ? [qDraft.unit, ...baseUnits]
          : baseUnits;
      const unitSelectId = `${fieldId}-unit`;

      return (
        <div key={field.key} className="flex flex-col gap-1.5">
          <label htmlFor={fieldId} className={labelClass}>
            {field.label}
          </label>
          <div className="grid grid-cols-[1fr_112px] gap-2">
            <input
              id={fieldId}
              type="number"
              step={field.step ?? "any"}
              value={qDraft.value}
              onChange={(e) =>
                updateField(field.key, {
                  value: e.target.value,
                  unit: qDraft.unit,
                })
              }
              required={Boolean(field.required)}
              className={`${inputClass} tabular-nums`}
            />
            <select
              id={unitSelectId}
              aria-label={`${field.label}, единица`}
              value={qDraft.unit}
              onChange={(e) =>
                updateField(field.key, {
                  value: qDraft.value,
                  unit: e.target.value,
                })
              }
              className={selectClass}
            >
              {unitOptions.map((unit) => (
                <option key={unit} value={unit}>
                  {unit}
                </option>
              ))}
            </select>
          </div>
        </div>
      );
    }

    if (field.type === "select") {
      const value = typeof raw === "string" ? raw : "";
      const baseOptions = field.options ?? [];
      const options =
        value && !baseOptions.includes(value)
          ? [value, ...baseOptions]
          : baseOptions;

      return (
        <div key={field.key} className="flex flex-col gap-1.5">
          <label htmlFor={fieldId} className={labelClass}>
            {field.label}
          </label>
          <select
            id={fieldId}
            value={value}
            onChange={(e) => updateField(field.key, e.target.value)}
            required={Boolean(field.required)}
            className={selectClass}
          >
            <option value="">Не выбрано</option>
            {options.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
        </div>
      );
    }

    if (field.type === "relation") {
      const value = typeof raw === "string" ? raw : "";
      const targetCol = field.targetCollectionSlug
        ? allCollections.find((c) => c.slug === field.targetCollectionSlug)
        : undefined;
      const targetItems = targetCol
        ? (itemsByCollection[targetCol.id] ?? [])
        : [];
      const hasMissingSelected =
        Boolean(value) &&
        !targetItems.some((entry) => String(entry.id) === value);

      return (
        <div key={field.key} className="flex flex-col gap-1.5">
          <label htmlFor={fieldId} className={labelClass}>
            {field.label}
          </label>
          <select
            id={fieldId}
            value={value}
            onChange={(e) => updateField(field.key, e.target.value)}
            required={Boolean(field.required)}
            className={selectClass}
          >
            <option value="">Не выбрано</option>
            {hasMissingSelected && (
              <option value={value}>Удалённая запись</option>
            )}
            {targetItems.map((entry) => (
              <option key={entry.id} value={String(entry.id)}>
                {entry.name}
              </option>
            ))}
          </select>
          {!targetCol && (
            <p className="text-xs text-[var(--ink-muted)]">
              Целевой список не выбран в настройках поля.
            </p>
          )}
        </div>
      );
    }

    if (field.type === "number") {
      return (
        <div key={field.key} className="flex flex-col gap-1.5">
          <label htmlFor={fieldId} className={labelClass}>
            {field.label}
          </label>
          <input
            id={fieldId}
            type="number"
            step={field.step ?? "any"}
            value={typeof raw === "string" ? raw : ""}
            onChange={(e) => updateField(field.key, e.target.value)}
            required={Boolean(field.required)}
            className={`${inputClass} tabular-nums`}
          />
        </div>
      );
    }

    if (field.type === "date") {
      return (
        <div key={field.key} className="flex flex-col gap-1.5">
          <label htmlFor={fieldId} className={labelClass}>
            {field.label}
          </label>
          <input
            id={fieldId}
            type="date"
            value={typeof raw === "string" ? raw : ""}
            onChange={(e) => updateField(field.key, e.target.value)}
            required={Boolean(field.required)}
            className={`${inputClass} tabular-nums`}
          />
        </div>
      );
    }

    if (field.type === "image") {
      const photos = readImageAttachments(raw);
      return (
        <PhotoField
          key={field.key}
          id={fieldId}
          label={field.label}
          photos={photos}
          onChange={(next) => updateField(field.key, next)}
          onOpenLightbox={(group, index) =>
            setLightbox({ photos: group, index })
          }
        />
      );
    }

    return (
      <div key={field.key} className="flex flex-col gap-1.5">
        <label htmlFor={fieldId} className={labelClass}>
          {field.label}
        </label>
        <input
          id={fieldId}
          type="text"
          value={typeof raw === "string" ? raw : ""}
          onChange={(e) => updateField(field.key, e.target.value)}
          required={Boolean(field.required)}
          className={inputClass}
        />
      </div>
    );
  };

  const hasImages = imageFields.length > 0;
  const title = item ? item.name : "Новая запись";

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-0 md:p-6">
        <div
          className="fixed inset-0 bg-black/40"
          onClick={() => {
            if (!saving && !deleting) onClose();
          }}
          aria-hidden="true"
        />

        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          className="relative z-10 flex h-full w-full flex-col overflow-hidden bg-[var(--bg)] md:h-auto md:max-h-[85vh] md:max-w-3xl md:rounded-lg md:border md:border-[var(--border)] md:shadow-[var(--dialog-shadow)]"
        >
          {/* Header */}
          <div className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--bg)] px-5 md:h-14 md:px-6">
            <h2
              id={titleId}
              className="flex min-w-0 items-baseline gap-2.5 text-[16px] font-semibold tracking-[-0.015em] text-[var(--ink)]"
            >
              <span className="truncate">{title}</span>
              <span className="shrink-0 text-[13px] font-normal text-[var(--ink-muted)]">
                {collection.name}
              </span>
            </h2>
            <button
              type="button"
              onClick={() => {
                if (!saving && !deleting) onClose();
              }}
              aria-label="Закрыть"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--ink-muted)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-offset-2"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {/* Body */}
          <div className="min-h-0 flex-1 overflow-y-auto p-5 md:p-6">
            <form
              id={formId}
              onSubmit={(e) => void handleSubmit(e)}
              className="space-y-6"
            >
              {hasImages ? (
                <div className="grid grid-cols-1 gap-6 md:grid-cols-[1fr_280px]">
                  <div className="min-w-0 space-y-4">
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor={nameInputId} className={labelClass}>
                        Название
                      </label>
                      <input
                        id={nameInputId}
                        type="text"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        required
                        autoFocus={!item}
                        className={inputClass}
                      />
                    </div>
                    {regularFields.map((field) => renderField(field))}
                  </div>
                  <div className="min-w-0 space-y-4">
                    {imageFields.map((field) => renderField(field))}
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor={nameInputId} className={labelClass}>
                      Название
                    </label>
                    <input
                      id={nameInputId}
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      required
                      autoFocus={!item}
                      className={inputClass}
                    />
                  </div>
                  {regularFields.map((field) => renderField(field))}
                </div>
              )}

              {error && (
                <p
                  role="alert"
                  className="text-[13px] text-[var(--danger-ink)]"
                >
                  {error}
                </p>
              )}

              {item && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-[var(--border)] pt-4 text-xs text-[var(--ink-muted)]">
                  <span>Изменено: {item.updated_by}</span>
                  <span className="tabular-nums">
                    {formatDateTimeRu(item.updated_at)}
                  </span>
                </div>
              )}
            </form>
          </div>

          {/* Footer */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] bg-[var(--bg)] px-5 py-3.5 md:px-6">
            <div className="min-w-0">
              {item && (
                <ConfirmDeleteButton
                  itemName={item.name}
                  triggerLabel="Удалить"
                  onConfirm={() => void handleDelete()}
                />
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className={btnSecondary}
                disabled={saving || deleting}
              >
                Отмена
              </button>
              <button
                type="submit"
                form={formId}
                disabled={saving || deleting || !name.trim()}
                className={btnPrimary}
              >
                {saving ? "Сохранение…" : item ? "Сохранить" : "Добавить"}
              </button>
            </div>
          </div>
        </div>
      </div>

      {lightbox && (
        <PhotoLightbox
          photos={lightbox.photos}
          index={lightbox.index}
          onIndexChange={(nextIndex) =>
            setLightbox((prev) => (prev ? { ...prev, index: nextIndex } : null))
          }
          onClose={() => setLightbox(null)}
        />
      )}
    </>
  );
}
