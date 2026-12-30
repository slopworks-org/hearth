import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  Code,
  Eye,
  EyeOff,
  GripVertical,
  Plus,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import { api } from "../api";
import {
  DEFAULT_NEW_SCRIPT_TEMPLATE,
  FIELD_TYPE_LABELS,
  FIELD_TYPE_ORDER,
  generateFieldKey,
  parseCommaList,
} from "../fieldUtils";
import type {
  Collection,
  CollectionScript,
  FieldDefinition,
  FieldType,
  ScriptTestResult,
} from "../types";
import { IconPicker } from "./CollectionIcon";
import { ScriptEditor } from "./ScriptEditor";
import {
  btnPrimary,
  btnSecondary,
  ConfirmDeleteButton,
  inputClass,
  labelClass,
  selectClass,
} from "./ui";

interface SchemaModalProps {
  open: boolean;
  collection: Collection;
  allCollections: Collection[];
  scripts: CollectionScript[];
  totalCollections: number;
  onClose: () => void;
  onSaved: (collection: Collection) => Promise<void> | void;
  onDeleted: (deletedId: number) => Promise<void> | void;
  onScriptsChanged: () => Promise<void>;
}

const GENERAL_KEY = "__general__";
const NEW_SCRIPT_KEY = "__script_new__";
const SCRIPT_PREFIX = "__script__:";
const STARTER_SELECT_OPTIONS = ["Вариант 1", "Вариант 2"];

function isScriptSelection(key: string): boolean {
  return key === NEW_SCRIPT_KEY || key.startsWith(SCRIPT_PREFIX);
}

function getSelectedScriptId(key: string): number | null {
  if (!key.startsWith(SCRIPT_PREFIX)) return null;
  const parsed = Number(key.slice(SCRIPT_PREFIX.length));
  return Number.isFinite(parsed) ? parsed : null;
}

function isMonacoPopupVisible(): boolean {
  const candidates = document.querySelectorAll<HTMLElement>(
    ".monaco-editor .suggest-widget.visible, .monaco-editor .find-widget.visible, .monaco-editor .parameter-hints-widget.visible, .monaco-editor .rename-box.visible, .monaco-editor .monaco-hover",
  );
  for (const el of candidates) {
    if (el.classList.contains("hidden")) continue;
    const style = window.getComputedStyle(el);
    if (
      style.display !== "none" &&
      style.visibility !== "hidden" &&
      el.getClientRects().length > 0
    ) {
      return true;
    }
  }
  return false;
}

type DropPosition = "before" | "after";

interface DropIndicator {
  key: string;
  position: DropPosition;
}

interface DeletedFieldEntry {
  field: FieldDefinition;
  index: number;
}

function cloneField(field: FieldDefinition): FieldDefinition {
  return {
    ...field,
    ...(field.options ? { options: [...field.options] } : {}),
    ...(field.units ? { units: [...field.units] } : {}),
  };
}

interface SwitchRowProps {
  id: string;
  title: string;
  description?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}

function SwitchRow({
  id,
  title,
  description,
  checked,
  onChange,
}: SwitchRowProps) {
  const titleId = `${id}-title`;
  const descId = description ? `${id}-desc` : undefined;

  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-labelledby={titleId}
      aria-describedby={descId}
      onClick={() => onChange(!checked)}
      className="flex w-full items-center justify-between gap-4 py-3.5 text-left transition-colors duration-150 focus-visible:rounded-md focus-visible:outline-2 focus-visible:outline-offset-2"
    >
      <span className="min-w-0 flex-1 space-y-0.5">
        <span
          id={titleId}
          className="block text-sm font-medium text-[var(--ink)]"
        >
          {title}
        </span>
        {description && (
          <span
            id={descId}
            className="block text-xs leading-relaxed text-[var(--ink-muted)]"
          >
            {description}
          </span>
        )}
      </span>
      <span
        aria-hidden="true"
        className={`relative inline-flex h-5 w-[34px] shrink-0 items-center rounded-full p-0.5 transition-colors duration-150 ${
          checked ? "bg-[var(--primary-bg)]" : "bg-[var(--switch-off)]"
        }`}
      >
        <span
          className={`block h-4 w-4 rounded-full transition-transform duration-150 ${
            checked
              ? "translate-x-[14px] bg-[var(--switch-knob-on)]"
              : "translate-x-0 bg-[var(--switch-knob)]"
          }`}
        />
      </span>
    </button>
  );
}

interface ChipListEditorProps {
  inputId: string;
  label: string;
  values: string[];
  defaultValue?: string | undefined;
  isUnitEditor?: boolean;
  draft: string;
  placeholder: string;
  addAriaLabel: string;
  removeLabelPrefix: string;
  emptyHint: string;
  onDraftChange: (next: string) => void;
  onAddRaw: (raw: string) => void;
  onRemove: (value: string) => void;
  onSelectDefault?: (value: string) => void;
}

function ChipListEditor({
  inputId,
  label,
  values,
  defaultValue,
  isUnitEditor = false,
  draft,
  placeholder,
  addAriaLabel,
  removeLabelPrefix,
  emptyHint,
  onDraftChange,
  onAddRaw,
  onRemove,
  onSelectDefault,
}: ChipListEditorProps) {
  const commitDraft = () => {
    if (!draft.trim()) return;
    onAddRaw(draft);
    onDraftChange("");
  };

  return (
    <div className="space-y-2">
      <label htmlFor={inputId} className={labelClass}>
        {label}
      </label>

      <div className="flex flex-wrap items-center gap-1.5">
        {values.map((val) => {
          const isDefault = isUnitEditor && val === defaultValue;
          return (
            <span
              key={val}
              className={`inline-flex items-center gap-1 rounded border py-1 pl-2.5 pr-1 text-xs transition-colors duration-150 ${
                isDefault
                  ? "border-[var(--ink)] bg-[var(--bg-hover)] font-medium text-[var(--ink)]"
                  : "border-[var(--border)] bg-[var(--bg-subtle)] font-normal text-[var(--ink)]"
              }`}
            >
              {isUnitEditor && onSelectDefault ? (
                <button
                  type="button"
                  onClick={() => onSelectDefault(val)}
                  aria-pressed={isDefault}
                  title="Сделать единицей по умолчанию"
                  className="inline-flex items-center rounded-sm text-left focus-visible:outline-2 focus-visible:outline-offset-2"
                >
                  {val}
                </button>
              ) : (
                <span>{val}</span>
              )}
              <button
                type="button"
                onClick={() => onRemove(val)}
                aria-label={`${removeLabelPrefix} ${val}`}
                className="inline-flex h-4 w-4 items-center justify-center rounded text-[var(--ink-muted)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-offset-1"
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            </span>
          );
        })}

        <div className="inline-flex items-center gap-1">
          <input
            id={inputId}
            type="text"
            value={draft}
            onChange={(e) => onDraftChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                e.stopPropagation();
                commitDraft();
              }
            }}
            onPaste={(e) => {
              const pasted = e.clipboardData.getData("text");
              if (pasted.includes(",")) {
                e.preventDefault();
                const merged = draft.trim() ? `${draft}, ${pasted}` : pasted;
                onAddRaw(merged);
                onDraftChange("");
              }
            }}
            placeholder={placeholder}
            className="h-7 w-32 rounded border border-dashed border-[var(--border-strong)] bg-[var(--bg)] px-2 text-xs text-[var(--ink)] placeholder:text-[var(--ink-muted)] transition-colors duration-150 focus:border-solid focus:border-[var(--ink-muted)] focus:outline-none"
          />
          <button
            type="button"
            onClick={commitDraft}
            aria-label={addAriaLabel}
            className="inline-flex h-7 w-7 items-center justify-center rounded border border-[var(--border)] bg-[var(--bg)] text-[var(--ink-muted)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-offset-1"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {isUnitEditor && values.length > 0 && defaultValue ? (
        <p className="text-xs text-[var(--ink-muted)]">
          По умолчанию: {defaultValue}
        </p>
      ) : values.length === 0 ? (
        <p className="text-xs text-[var(--ink-muted)]">{emptyHint}</p>
      ) : null}
    </div>
  );
}

export function SchemaModal({
  open,
  collection,
  allCollections,
  scripts,
  totalCollections,
  onClose,
  onSaved,
  onDeleted,
  onScriptsChanged,
}: SchemaModalProps) {
  const formId = useId();
  const titleId = useId();

  const [name, setName] = useState("");
  const [icon, setIcon] = useState("list");
  const [fields, setFields] = useState<FieldDefinition[]>([]);
  const [selectedKey, setSelectedKey] = useState<string>(GENERAL_KEY);
  const [mobileView, setMobileView] = useState<"list" | "inspector">("list");

  const [chipDrafts, setChipDrafts] = useState<Record<string, string>>({});
  const [undoDeleted, setUndoDeleted] = useState<DeletedFieldEntry | null>(
    null,
  );

  const [dragKey, setDragKey] = useState<string | null>(null);
  const [dropIndicator, setDropIndicator] = useState<DropIndicator | null>(
    null,
  );

  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Script inspector state
  const [scriptName, setScriptName] = useState("");
  const [scriptCode, setScriptCode] = useState("");
  const [scriptEnabled, setScriptEnabled] = useState(true);
  const [scriptTesting, setScriptTesting] = useState(false);
  const [scriptSaving, setScriptSaving] = useState(false);
  const [scriptDeleting, setScriptDeleting] = useState(false);
  const [scriptTestResult, setScriptTestResult] =
    useState<ScriptTestResult | null>(null);
  const [scriptError, setScriptError] = useState<string | null>(null);
  const [scriptNotice, setScriptNotice] = useState<string | null>(null);

  const labelInputRef = useRef<HTMLInputElement | null>(null);
  const scriptNameInputRef = useRef<HTMLInputElement | null>(null);
  const pendingFocusKeyRef = useRef<string | null>(null);
  const gripDownKeyRef = useRef<string | null>(null);
  const railScrollRef = useRef<HTMLDivElement | null>(null);
  const prevOpenCollectionRef = useRef<string>("");

  useEffect(() => {
    if (!open) {
      prevOpenCollectionRef.current = "";
      return;
    }
    const token = `${collection.id}:${open}`;
    if (prevOpenCollectionRef.current === token) return;
    prevOpenCollectionRef.current = token;

    setName(collection.name);
    setIcon(collection.icon || "list");
    const nextFields = collection.fields.map(cloneField);
    setFields(nextFields);
    setSelectedKey(nextFields[0]?.key ?? GENERAL_KEY);
    setMobileView("list");
    setChipDrafts({});
    setUndoDeleted(null);
    gripDownKeyRef.current = null;
    setDragKey(null);
    setDropIndicator(null);
    setSaving(false);
    setDeleting(false);
    setError(null);
    pendingFocusKeyRef.current = null;
    setScriptTestResult(null);
    setScriptError(null);
    setScriptNotice(null);
  }, [open, collection]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (saving || deleting || scriptSaving || scriptDeleting) return;
      const activeEl = document.activeElement;
      if (
        activeEl instanceof HTMLElement &&
        activeEl.closest(".monaco-editor")
      ) {
        return;
      }
      if (isMonacoPopupVisible()) {
        return;
      }
      onClose();
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, onClose, saving, deleting, scriptSaving, scriptDeleting]);

  useEffect(() => {
    const clearGrip = () => {
      gripDownKeyRef.current = null;
    };
    window.addEventListener("pointerup", clearGrip);
    window.addEventListener("pointercancel", clearGrip);
    return () => {
      window.removeEventListener("pointerup", clearGrip);
      window.removeEventListener("pointercancel", clearGrip);
    };
  }, []);

  useEffect(() => {
    const targetKey = pendingFocusKeyRef.current;
    if (!targetKey || selectedKey !== targetKey) return;
    pendingFocusKeyRef.current = null;
    requestAnimationFrame(() => {
      if (targetKey === NEW_SCRIPT_KEY) {
        scriptNameInputRef.current?.focus();
      } else {
        labelInputRef.current?.focus();
      }
    });
  }, [selectedKey, fields, mobileView]);

  const draftCollection = useMemo<Collection>(
    () => ({
      ...collection,
      name: name.trim() || collection.name,
      icon,
      fields,
    }),
    [collection, name, icon, fields],
  );

  const draftAllCollections = useMemo<Collection[]>(
    () =>
      allCollections.map((c) => (c.id === collection.id ? draftCollection : c)),
    [allCollections, collection.id, draftCollection],
  );

  if (!open) return null;

  const editingScript = isScriptSelection(selectedKey);
  const selectedScriptId = getSelectedScriptId(selectedKey);
  const selectedScript =
    selectedScriptId !== null
      ? (scripts.find((s) => s.id === selectedScriptId) ?? null)
      : null;
  const selectedField =
    selectedKey === GENERAL_KEY || editingScript
      ? null
      : (fields.find((f) => f.key === selectedKey) ?? null);

  const updateField = (
    key: string,
    patch: { [K in keyof FieldDefinition]?: FieldDefinition[K] | undefined },
  ) => {
    setFields((prev) =>
      prev.map((f) => {
        if (f.key !== key) return f;
        const next: FieldDefinition = { ...f };
        for (const [k, v] of Object.entries(patch) as Array<
          [keyof FieldDefinition, unknown]
        >) {
          if (v === undefined) {
            delete next[k];
          } else {
            (next as unknown as Record<string, unknown>)[k] = v;
          }
        }
        return next;
      }),
    );
  };

  const handleSelectKey = (key: string) => {
    setSelectedKey(key);
    setMobileView("inspector");
    setError(null);
    setScriptError(null);
    setScriptNotice(null);
    setScriptTestResult(null);
  };

  const handleSelectExistingScript = (script: CollectionScript) => {
    setScriptName(script.name);
    setScriptCode(script.code);
    setScriptEnabled(script.enabled);
    handleSelectKey(`${SCRIPT_PREFIX}${script.id}`);
  };

  const handleNewScript = () => {
    setScriptName("");
    setScriptCode(DEFAULT_NEW_SCRIPT_TEMPLATE);
    setScriptEnabled(true);
    pendingFocusKeyRef.current = NEW_SCRIPT_KEY;
    handleSelectKey(NEW_SCRIPT_KEY);
  };

  const handleTypeChange = (field: FieldDefinition, nextType: FieldType) => {
    if (field.type === nextType) return;
    const patch: Partial<FieldDefinition> = { type: nextType };
    if (
      nextType === "select" &&
      (!field.options || field.options.length === 0)
    ) {
      patch.options = [...STARTER_SELECT_OPTIONS];
    }
    if (nextType === "relation" && !field.targetCollectionSlug) {
      const other = allCollections.find((c) => c.id !== collection.id);
      if (other) patch.targetCollectionSlug = other.slug;
    }
    updateField(field.key, patch);
    setError(null);
  };

  const handleAddField = () => {
    const existingKeys = new Set(fields.map((f) => f.key));
    const key = generateFieldKey(existingKeys);
    const nextField: FieldDefinition = {
      key,
      label: "",
      type: "text",
      showInList: true,
    };
    setFields((prev) => [...prev, nextField]);
    setSelectedKey(key);
    setMobileView("inspector");
    setError(null);
    setScriptError(null);
    setScriptNotice(null);
    setScriptTestResult(null);
    pendingFocusKeyRef.current = key;
    requestAnimationFrame(() => {
      if (railScrollRef.current) {
        railScrollRef.current.scrollTop = 0;
      }
    });
  };

  const handleRemoveField = (key: string) => {
    const index = fields.findIndex((f) => f.key === key);
    if (index === -1) return;
    const removed = fields[index];
    if (!removed) return;
    const nextFields = fields.filter((f) => f.key !== key);
    setFields(nextFields);
    setUndoDeleted({ field: removed, index });
    setError(null);

    if (selectedKey === key) {
      const neighbor = nextFields[index] ?? nextFields[index - 1];
      setSelectedKey(neighbor ? neighbor.key : GENERAL_KEY);
    }
  };

  const handleUndoDelete = () => {
    if (!undoDeleted) return;
    const { field, index } = undoDeleted;
    setFields((prev) => {
      const copy = [...prev];
      const restoreAt = Math.min(index, copy.length);
      copy.splice(restoreAt, 0, field);
      return copy;
    });
    setSelectedKey(field.key);
    setUndoDeleted(null);
    setError(null);
  };

  const handleAddChips = (
    field: FieldDefinition,
    raw: string,
    kind: "options" | "units",
  ) => {
    const incoming = parseCommaList(raw);
    if (incoming.length === 0) return;

    if (kind === "options") {
      const current = field.options ?? [];
      const existing = new Set(current);
      const next = [...current];
      for (const val of incoming) {
        if (!existing.has(val)) {
          existing.add(val);
          next.push(val);
        }
      }
      updateField(field.key, { options: next });
      setError(null);
      return;
    }

    const current = field.units ?? [];
    const existing = new Set(current);
    const next = [...current];
    for (const val of incoming) {
      if (!existing.has(val)) {
        existing.add(val);
        next.push(val);
      }
    }
    updateField(field.key, {
      units: next,
      defaultUnit:
        field.defaultUnit && next.includes(field.defaultUnit)
          ? field.defaultUnit
          : next[0],
    });
    setError(null);
  };

  const handleRemoveOption = (field: FieldDefinition, target: string) => {
    const next = (field.options ?? []).filter((opt) => opt !== target);
    updateField(field.key, { options: next });
  };

  const handleRemoveUnit = (field: FieldDefinition, target: string) => {
    const current = field.units ?? [];
    const next = current.filter((u) => u !== target);
    if (next.length === 0) {
      updateField(field.key, { units: [], defaultUnit: undefined });
      return;
    }
    const nextDefault =
      field.defaultUnit && next.includes(field.defaultUnit)
        ? field.defaultUnit
        : next[0];
    updateField(field.key, { units: next, defaultUnit: nextDefault });
  };

  const reorderFields = (
    sourceKey: string,
    targetKey: string,
    position: DropPosition,
  ) => {
    if (sourceKey === targetKey) return;
    setFields((prev) => {
      const fromIdx = prev.findIndex((f) => f.key === sourceKey);
      const targetIdx = prev.findIndex((f) => f.key === targetKey);
      if (fromIdx === -1 || targetIdx === -1) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(fromIdx, 1);
      if (!moved) return prev;
      const nextTargetIdx = copy.findIndex((f) => f.key === targetKey);
      const insertAt = position === "after" ? nextTargetIdx + 1 : nextTargetIdx;
      copy.splice(insertAt, 0, moved);
      return copy;
    });
  };

  const clearDragState = () => {
    gripDownKeyRef.current = null;
    setDragKey(null);
    setDropIndicator(null);
  };

  const handleSaveSchema = async () => {
    if (saving || deleting) return;
    const trimmedName = name.trim();
    if (!trimmedName) {
      handleSelectKey(GENERAL_KEY);
      setError("Укажите название списка.");
      return;
    }

    const preparedFields: FieldDefinition[] = [];
    for (const field of fields) {
      const cleanLabel = field.label.trim();
      if (!cleanLabel) {
        if (selectedKey === field.key) {
          requestAnimationFrame(() => labelInputRef.current?.focus());
        } else {
          setSelectedKey(field.key);
          pendingFocusKeyRef.current = field.key;
        }
        setMobileView("inspector");
        setError("Укажите название поля.");
        return;
      }

      if (field.type === "select") {
        const cleanOptions = parseCommaList((field.options ?? []).join(", "));
        if (cleanOptions.length === 0) {
          handleSelectKey(field.key);
          setError(`Добавьте хотя бы один вариант для поля «${cleanLabel}».`);
          return;
        }
        preparedFields.push({
          key: field.key,
          label: cleanLabel,
          type: field.type,
          required: Boolean(field.required),
          showInList: field.showInList,
          options: cleanOptions,
        });
        continue;
      }

      if (field.type === "number") {
        const parsedUnits = parseCommaList((field.units ?? []).join(", "));
        const defaultUnit =
          parsedUnits.length > 0 &&
          field.defaultUnit &&
          parsedUnits.includes(field.defaultUnit)
            ? field.defaultUnit
            : parsedUnits[0];
        preparedFields.push({
          key: field.key,
          label: cleanLabel,
          type: field.type,
          required: Boolean(field.required),
          showInList: field.showInList,
          ...(parsedUnits.length > 0
            ? { units: parsedUnits, defaultUnit }
            : {}),
          ...(typeof field.step === "number" ? { step: field.step } : {}),
          ...(field.stepper ? { stepper: true } : {}),
        });
        continue;
      }

      if (field.type === "relation") {
        preparedFields.push({
          key: field.key,
          label: cleanLabel,
          type: field.type,
          required: Boolean(field.required),
          showInList: field.showInList,
          ...(field.targetCollectionSlug
            ? { targetCollectionSlug: field.targetCollectionSlug }
            : {}),
        });
        continue;
      }

      preparedFields.push({
        key: field.key,
        label: cleanLabel,
        type: field.type,
        required: Boolean(field.required),
        showInList: field.showInList,
      });
    }

    setSaving(true);
    setError(null);
    try {
      const updated = await api.updateCollection(collection.id, {
        name: trimmedName,
        icon,
        fields: preparedFields,
      });
      await onSaved(updated);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Не удалось сохранить схему.",
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCollection = async () => {
    if (deleting || saving || totalCollections <= 1) return;
    setDeleting(true);
    setError(null);
    try {
      await api.deleteCollection(collection.id);
      await onDeleted(collection.id);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Не удалось удалить список.",
      );
    } finally {
      setDeleting(false);
    }
  };

  const handleTestScript = async () => {
    if (scriptTesting) return;
    if (!scriptCode.trim()) {
      setScriptTestResult(null);
      setScriptError("Введите код скрипта.");
      return;
    }
    setScriptTesting(true);
    setScriptError(null);
    setScriptNotice(null);
    try {
      const res = await api.testScript(collection.id, { code: scriptCode });
      setScriptTestResult(res);
    } catch (err) {
      setScriptTestResult(null);
      setScriptError(
        err instanceof Error ? err.message : "Не удалось проверить скрипт.",
      );
    } finally {
      setScriptTesting(false);
    }
  };

  const handleSaveScript = async () => {
    if (scriptSaving || scriptDeleting) return;
    const trimmedName = scriptName.trim();
    if (!trimmedName) {
      scriptNameInputRef.current?.focus();
      setScriptError("Укажите название скрипта.");
      return;
    }
    if (!scriptCode.trim()) {
      setScriptError("Введите код скрипта.");
      return;
    }

    setScriptSaving(true);
    setScriptError(null);
    setScriptNotice(null);
    try {
      if (selectedScript) {
        await api.updateScript(collection.id, selectedScript.id, {
          name: trimmedName,
          code: scriptCode,
          enabled: scriptEnabled,
        });
        await onScriptsChanged();
      } else {
        const created = await api.createScript(collection.id, {
          name: trimmedName,
          code: scriptCode,
          enabled: scriptEnabled,
        });
        await onScriptsChanged();
        setSelectedKey(`${SCRIPT_PREFIX}${created.id}`);
      }
      setScriptNotice("Сохранено");
    } catch (err) {
      setScriptError(
        err instanceof Error ? err.message : "Не удалось сохранить скрипт.",
      );
    } finally {
      setScriptSaving(false);
    }
  };

  const handleDeleteScript = async () => {
    if (!selectedScript || scriptDeleting || scriptSaving) return;
    setScriptDeleting(true);
    setScriptError(null);
    setScriptNotice(null);
    try {
      await api.deleteScript(collection.id, selectedScript.id);
      const remaining = scripts.filter((s) => s.id !== selectedScript.id);
      await onScriptsChanged();
      setScriptTestResult(null);
      if (remaining[0]) {
        setScriptName(remaining[0].name);
        setScriptCode(remaining[0].code);
        setScriptEnabled(remaining[0].enabled);
        setSelectedKey(`${SCRIPT_PREFIX}${remaining[0].id}`);
      } else {
        setSelectedKey(fields[0]?.key ?? GENERAL_KEY);
      }
    } catch (err) {
      setScriptError(
        err instanceof Error ? err.message : "Не удалось удалить скрипт.",
      );
    } finally {
      setScriptDeleting(false);
    }
  };

  const testResultData = scriptTestResult?.ok
    ? scriptTestResult.result
    : undefined;
  const testWidgetCount = testResultData?.widgets.length ?? 0;
  const testBadgeCount = testResultData
    ? Object.keys(testResultData.rowBadges).length
    : 0;
  const testAlertCount = testResultData?.alerts.length ?? 0;
  const testSectionCount = testResultData?.sections?.length ?? 0;
  const testPreviewTitles = testResultData
    ? [
        ...testResultData.widgets.map((w) => w.title),
        ...(testResultData.sections?.map((s) => s.title) ?? []),
        ...testResultData.alerts.map((a) => a.message),
      ].slice(0, 6)
    : [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-6">
      <div
        className="fixed inset-0 bg-black/40"
        onClick={() => {
          if (!saving && !deleting && !scriptSaving && !scriptDeleting)
            onClose();
        }}
        aria-hidden="true"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative z-10 flex h-full w-full flex-col overflow-hidden bg-[var(--bg)] sm:h-[84vh] sm:max-h-[820px] sm:min-h-[min(540px,100%)] sm:max-w-5xl sm:rounded-lg sm:border sm:border-[var(--border)] sm:shadow-[var(--dialog-shadow)]"
      >
        {/* Header */}
        <div className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--bg)] px-5 sm:h-14 sm:px-6">
          <h2
            id={titleId}
            className="flex min-w-0 items-baseline gap-2.5 text-[16px] font-semibold tracking-[-0.015em] text-[var(--ink)]"
          >
            <span className="truncate">{name.trim() || collection.name}</span>
            <span className="shrink-0 text-[13px] font-normal text-[var(--ink-muted)]">
              Настройка
            </span>
          </h2>
          <button
            type="button"
            onClick={() => {
              if (!saving && !deleting && !scriptSaving && !scriptDeleting)
                onClose();
            }}
            aria-label="Закрыть"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--ink-muted)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Two-column body */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Left Rail */}
          <aside
            aria-label="Навигация по настройкам"
            className={`min-h-0 w-full shrink-0 flex-col bg-[var(--bg-subtle)] md:w-80 md:border-r md:border-[var(--border)] ${
              mobileView === "list" ? "flex" : "hidden md:flex"
            }`}
          >
            <div className="shrink-0 border-b border-[var(--border)] p-2.5">
              <button
                type="button"
                aria-current={selectedKey === GENERAL_KEY ? "true" : undefined}
                onClick={() => handleSelectKey(GENERAL_KEY)}
                className={`flex min-h-10 w-full items-center gap-2.5 rounded-md border px-3 py-2 text-left text-sm font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-[-2px] ${
                  selectedKey === GENERAL_KEY
                    ? "border-[var(--border)] bg-[var(--active-card-bg)] text-[var(--ink)] shadow-[var(--active-card-shadow)]"
                    : "border-transparent text-[var(--ink)] hover:bg-[var(--bg-hover)]"
                }`}
              >
                <SlidersHorizontal
                  className="h-[15px] w-[15px] shrink-0 text-[var(--ink-muted)]"
                  aria-hidden="true"
                />
                <span className="truncate">Общие настройки</span>
              </button>
            </div>

            <div ref={railScrollRef} className="min-h-0 flex-1 overflow-y-auto">
              {/* Fields */}
              <div className="flex items-center justify-between px-4 pb-1 pt-3 text-xs font-medium text-[var(--ink-muted)]">
                <span>Поля</span>
                <span className="tabular-nums">{fields.length}</span>
              </div>

              <div className="space-y-0.5 px-2.5 pb-2">
                {fields.length === 0 ? (
                  <p className="px-3 py-4 text-xs text-[var(--ink-muted)]">
                    Полей пока нет.
                  </p>
                ) : (
                  fields.map((field) => {
                    const isSelected = selectedKey === field.key;
                    const isDragging = dragKey === field.key;
                    const indicator =
                      dropIndicator?.key === field.key
                        ? dropIndicator.position
                        : null;

                    return (
                      <div
                        key={field.key}
                        draggable
                        onDragStart={(e) => {
                          if (gripDownKeyRef.current !== field.key) {
                            e.preventDefault();
                            return;
                          }
                          setDragKey(field.key);
                          if (e.dataTransfer) {
                            e.dataTransfer.effectAllowed = "move";
                            try {
                              e.dataTransfer.setData("text/plain", field.key);
                            } catch {
                              // Safari fallback
                            }
                          }
                        }}
                        onDragOver={(e) => {
                          if (!dragKey || dragKey === field.key) {
                            if (dropIndicator?.key === field.key)
                              setDropIndicator(null);
                            return;
                          }
                          e.preventDefault();
                          if (e.dataTransfer)
                            e.dataTransfer.dropEffect = "move";
                          const rect = e.currentTarget.getBoundingClientRect();
                          const position: DropPosition =
                            e.clientY < rect.top + rect.height / 2
                              ? "before"
                              : "after";
                          if (
                            dropIndicator?.key !== field.key ||
                            dropIndicator.position !== position
                          ) {
                            setDropIndicator({ key: field.key, position });
                          }
                        }}
                        onDrop={(e) => {
                          if (!dragKey) return;
                          e.preventDefault();
                          const position =
                            dropIndicator?.key === field.key
                              ? dropIndicator.position
                              : "before";
                          reorderFields(dragKey, field.key, position);
                          clearDragState();
                        }}
                        onDragEnd={clearDragState}
                        onClick={() => handleSelectKey(field.key)}
                        className={`relative flex min-h-10 cursor-pointer select-none items-center gap-1.5 rounded-md border px-2 py-2 transition-colors duration-150 ${
                          isSelected
                            ? "border-[var(--border)] bg-[var(--active-card-bg)] shadow-[var(--active-card-shadow)]"
                            : "border-transparent hover:bg-[var(--bg-hover)]"
                        } ${isDragging ? "opacity-40" : ""}`}
                      >
                        {indicator === "before" && (
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-x-1.5 -top-[1px] z-10 h-[2px] rounded-full bg-[var(--ink)]"
                          />
                        )}
                        {indicator === "after" && (
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-x-1.5 -bottom-[1px] z-10 h-[2px] rounded-full bg-[var(--ink)]"
                          />
                        )}

                        <span
                          onPointerDown={() => {
                            gripDownKeyRef.current = field.key;
                          }}
                          onClick={(e) => e.stopPropagation()}
                          title="Перетащить для изменения порядка"
                          aria-hidden="true"
                          className="inline-flex h-6 w-5 shrink-0 cursor-grab items-center justify-center rounded text-[var(--ink-muted)] hover:text-[var(--ink)] active:cursor-grabbing"
                        >
                          <GripVertical className="h-3.5 w-3.5" />
                        </span>

                        <span
                          className={`min-w-0 flex-1 truncate text-sm text-[var(--ink)] ${
                            isSelected ? "font-medium" : "font-normal"
                          }`}
                        >
                          {field.label.trim() || "Без названия"}
                        </span>

                        <span className="shrink-0 whitespace-nowrap text-xs text-[var(--ink-muted)]">
                          {FIELD_TYPE_LABELS[field.type]}
                        </span>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            updateField(field.key, {
                              showInList: !field.showInList,
                            });
                          }}
                          aria-label={
                            field.showInList
                              ? "Скрыть из списка"
                              : "Показывать в списке"
                          }
                          aria-pressed={field.showInList}
                          title={
                            field.showInList
                              ? "Показывается в списке"
                              : "Скрыто из списка"
                          }
                          className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded transition-colors duration-150 hover:bg-[var(--bg-hover)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] ${
                            field.showInList
                              ? "text-[var(--ink)]"
                              : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                          }`}
                        >
                          {field.showInList ? (
                            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <EyeOff
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                          )}
                        </button>
                      </div>
                    );
                  })
                )}

                <button
                  type="button"
                  onClick={handleAddField}
                  className="flex h-9 w-full items-center gap-2 rounded-md px-3 text-sm font-medium text-[var(--ink-muted)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
                >
                  <Plus
                    className="h-[15px] w-[15px] shrink-0"
                    aria-hidden="true"
                  />
                  <span>Добавить поле</span>
                </button>
              </div>

              {/* Scripts */}
              <div className="border-t border-[var(--border)] px-2.5 pb-3 pt-1">
                <div className="flex items-center justify-between px-3 pb-1 pt-3 text-xs font-medium text-[var(--ink-muted)]">
                  <span>Скрипты</span>
                  <span className="tabular-nums">{scripts.length}</span>
                </div>

                <div className="space-y-0.5">
                  {scripts.map((script) => {
                    const key = `${SCRIPT_PREFIX}${script.id}`;
                    const isSelected = selectedKey === key;
                    return (
                      <button
                        key={script.id}
                        type="button"
                        aria-current={isSelected ? "true" : undefined}
                        onClick={() => handleSelectExistingScript(script)}
                        className={`flex min-h-10 w-full items-center gap-2.5 rounded-md border px-3 py-2 text-left transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-[-2px] ${
                          isSelected
                            ? "border-[var(--border)] bg-[var(--active-card-bg)] shadow-[var(--active-card-shadow)]"
                            : "border-transparent hover:bg-[var(--bg-hover)]"
                        }`}
                      >
                        <Code
                          className="h-3.5 w-3.5 shrink-0 text-[var(--ink-muted)]"
                          aria-hidden="true"
                        />
                        <span
                          className={`min-w-0 flex-1 truncate text-sm text-[var(--ink)] ${
                            isSelected ? "font-medium" : "font-normal"
                          }`}
                        >
                          {script.name}
                        </span>
                        {!script.enabled && (
                          <span className="shrink-0 whitespace-nowrap text-xs text-[var(--ink-muted)]">
                            Выкл
                          </span>
                        )}
                      </button>
                    );
                  })}

                  <button
                    type="button"
                    aria-current={
                      selectedKey === NEW_SCRIPT_KEY ? "true" : undefined
                    }
                    onClick={handleNewScript}
                    className={`flex h-9 w-full items-center gap-2 rounded-md border px-3 text-sm font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-[-2px] ${
                      selectedKey === NEW_SCRIPT_KEY
                        ? "border-[var(--border)] bg-[var(--active-card-bg)] text-[var(--ink)] shadow-[var(--active-card-shadow)]"
                        : "border-transparent text-[var(--ink-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink)]"
                    }`}
                  >
                    <Plus
                      className="h-[15px] w-[15px] shrink-0"
                      aria-hidden="true"
                    />
                    <span>Новый скрипт</span>
                  </button>
                </div>
              </div>
            </div>
          </aside>

          {/* Right Inspector */}
          <div
            className={`min-w-0 flex-1 overflow-y-auto bg-[var(--bg)] p-6 md:p-8 ${
              mobileView === "inspector"
                ? "flex flex-col"
                : "hidden md:flex md:flex-col"
            }`}
          >
            <button
              type="button"
              onClick={() => setMobileView("list")}
              className="-ml-2 mb-5 inline-flex h-8 shrink-0 items-center gap-1 self-start rounded-md px-2 text-sm font-medium text-[var(--ink-muted)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--ink)] md:hidden"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              <span>Назад</span>
            </button>

            {selectedKey === GENERAL_KEY ? (
              <div className="space-y-6">
                <h3 className="text-sm font-semibold text-[var(--ink)]">
                  Общие настройки
                </h3>

                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor={`${formId}-collection-name`}
                    className={labelClass}
                  >
                    Название списка
                  </label>
                  <input
                    id={`${formId}-collection-name`}
                    type="text"
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="Продукты"
                    className={inputClass}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <span
                    id={`${formId}-collection-icon-label`}
                    className={labelClass}
                  >
                    Иконка
                  </span>
                  <IconPicker
                    value={icon}
                    onChange={(nextIcon) => {
                      setIcon(nextIcon);
                      if (error) setError(null);
                    }}
                    ariaLabelledBy={`${formId}-collection-icon-label`}
                  />
                </div>
              </div>
            ) : editingScript ? (
              <div className="flex min-h-0 flex-1 flex-col gap-5">
                <div className="grid shrink-0 grid-cols-1 gap-4 sm:grid-cols-[1fr_auto] sm:items-end">
                  <div className="flex flex-col gap-1.5">
                    <label
                      htmlFor={`${formId}-script-name`}
                      className={labelClass}
                    >
                      Название скрипта
                    </label>
                    <input
                      ref={scriptNameInputRef}
                      id={`${formId}-script-name`}
                      type="text"
                      value={scriptName}
                      onChange={(e) => {
                        setScriptName(e.target.value);
                        if (scriptError) setScriptError(null);
                        if (scriptNotice) setScriptNotice(null);
                      }}
                      placeholder="Контроль сроков"
                      className={inputClass}
                    />
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={scriptEnabled}
                    onClick={() => {
                      setScriptEnabled((v) => !v);
                      if (scriptNotice) setScriptNotice(null);
                    }}
                    className="inline-flex h-9 items-center gap-2.5 self-start rounded-md border border-[var(--border)] bg-[var(--bg-subtle)] px-3 text-sm font-medium text-[var(--ink)] transition-colors duration-150 hover:bg-[var(--bg-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 sm:self-auto"
                  >
                    <span>Включён</span>
                    <span
                      aria-hidden="true"
                      className={`relative inline-flex h-5 w-[34px] shrink-0 items-center rounded-full p-0.5 transition-colors duration-150 ${
                        scriptEnabled
                          ? "bg-[var(--primary-bg)]"
                          : "bg-[var(--switch-off)]"
                      }`}
                    >
                      <span
                        className={`block h-4 w-4 rounded-full transition-transform duration-150 ${
                          scriptEnabled
                            ? "translate-x-[14px] bg-[var(--switch-knob-on)]"
                            : "translate-x-0 bg-[var(--switch-knob)]"
                        }`}
                      />
                    </span>
                  </button>
                </div>

                <div className="flex min-h-0 flex-1 flex-col gap-1.5">
                  <span className={labelClass}>Код скрипта</span>
                  <ScriptEditor
                    id={`${formId}-script-code`}
                    value={scriptCode}
                    scriptKey={selectedKey}
                    collection={draftCollection}
                    allCollections={draftAllCollections}
                    onChange={(nextCode) => {
                      setScriptCode(nextCode);
                      if (scriptError) setScriptError(null);
                      if (scriptNotice) setScriptNotice(null);
                    }}
                    onSave={() => void handleSaveScript()}
                    onTest={() => void handleTestScript()}
                    ariaLabel="Код скрипта"
                    className="flex-1"
                  />
                </div>

                <div className="flex shrink-0 flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleTestScript()}
                      disabled={scriptTesting || scriptSaving || scriptDeleting}
                      className={btnSecondary}
                    >
                      {scriptTesting ? "Проверка…" : "Проверить"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSaveScript()}
                      disabled={scriptSaving || scriptDeleting}
                      className={btnPrimary}
                    >
                      {scriptSaving ? "Сохранение…" : "Сохранить скрипт"}
                    </button>
                    {scriptNotice && (
                      <span
                        role="status"
                        className="text-xs text-[var(--ink-muted)]"
                      >
                        {scriptNotice}
                      </span>
                    )}
                  </div>

                  {selectedScript && (
                    <ConfirmDeleteButton
                      key={selectedScript.id}
                      itemName={selectedScript.name}
                      triggerLabel="Удалить скрипт"
                      promptLabel="Удалить?"
                      onConfirm={() => void handleDeleteScript()}
                    />
                  )}
                </div>

                {scriptError && (
                  <p
                    role="alert"
                    className="shrink-0 rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3.5 py-2.5 text-[13px] text-[var(--danger-ink)]"
                  >
                    {scriptError}
                  </p>
                )}

                {scriptTestResult && !scriptTestResult.ok && (
                  <p
                    role="alert"
                    className="shrink-0 rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3.5 py-2.5 font-mono text-xs leading-5 text-[var(--danger-ink)]"
                  >
                    {scriptTestResult.error || "Ошибка выполнения скрипта."}
                  </p>
                )}

                {scriptTestResult && scriptTestResult.ok && testResultData && (
                  <div
                    role="status"
                    className="shrink-0 space-y-2 rounded-md border border-[var(--border)] bg-[var(--bg-subtle)] px-3.5 py-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[var(--ink)]">
                      <span className="font-medium tabular-nums">
                        {scriptTestResult.durationMs} мс
                      </span>
                      <span className="tabular-nums text-[var(--ink-muted)]">
                        Виджеты: {testWidgetCount}
                      </span>
                      <span className="tabular-nums text-[var(--ink-muted)]">
                        Бейджи: {testBadgeCount}
                      </span>
                      <span className="tabular-nums text-[var(--ink-muted)]">
                        Уведомления: {testAlertCount}
                      </span>
                      <span className="tabular-nums text-[var(--ink-muted)]">
                        Секции: {testSectionCount}
                      </span>
                    </div>
                    {testResultData.sidebarBadge && (
                      <p className="text-[var(--ink-muted)] tabular-nums">
                        Счётчик в меню: {testResultData.sidebarBadge.count}
                      </p>
                    )}
                    {testPreviewTitles.length > 0 && (
                      <p className="text-[var(--ink-muted)]">
                        {testPreviewTitles.join(", ")}
                      </p>
                    )}
                  </div>
                )}
              </div>
            ) : selectedField ? (
              <div className="space-y-6">
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold text-[var(--ink)]">
                    {selectedField.label.trim() || "Новое поле"}
                  </h3>
                  <p className="text-xs text-[var(--ink-muted)]">
                    {FIELD_TYPE_LABELS[selectedField.type]}
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="flex flex-col gap-1.5">
                    <label
                      htmlFor={`${formId}-label-${selectedField.key}`}
                      className={labelClass}
                    >
                      Название
                    </label>
                    <input
                      ref={labelInputRef}
                      id={`${formId}-label-${selectedField.key}`}
                      type="text"
                      value={selectedField.label}
                      onChange={(e) => {
                        updateField(selectedField.key, {
                          label: e.target.value,
                        });
                        if (error) setError(null);
                      }}
                      placeholder="Срок хранения"
                      className={inputClass}
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label
                      htmlFor={`${formId}-type-${selectedField.key}`}
                      className={labelClass}
                    >
                      Тип
                    </label>
                    <select
                      id={`${formId}-type-${selectedField.key}`}
                      value={selectedField.type}
                      onChange={(e) =>
                        handleTypeChange(
                          selectedField,
                          e.target.value as FieldType,
                        )
                      }
                      className={selectClass}
                    >
                      {FIELD_TYPE_ORDER.map((t) => (
                        <option key={t} value={t}>
                          {FIELD_TYPE_LABELS[t]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {selectedField.type === "select" && (
                  <ChipListEditor
                    inputId={`${formId}-options-${selectedField.key}`}
                    label="Варианты"
                    values={selectedField.options ?? []}
                    draft={chipDrafts[selectedField.key] ?? ""}
                    placeholder="+ Добавить"
                    addAriaLabel="Добавить вариант"
                    removeLabelPrefix="Удалить вариант"
                    emptyHint="Добавьте хотя бы один вариант."
                    onDraftChange={(next) =>
                      setChipDrafts((prev) => ({
                        ...prev,
                        [selectedField.key]: next,
                      }))
                    }
                    onAddRaw={(raw) =>
                      handleAddChips(selectedField, raw, "options")
                    }
                    onRemove={(val) => handleRemoveOption(selectedField, val)}
                  />
                )}

                {selectedField.type === "number" && (
                  <>
                    <ChipListEditor
                      inputId={`${formId}-units-${selectedField.key}`}
                      label="Единицы измерения"
                      values={selectedField.units ?? []}
                      defaultValue={
                        selectedField.defaultUnit ?? selectedField.units?.[0]
                      }
                      isUnitEditor
                      draft={chipDrafts[selectedField.key] ?? ""}
                      placeholder="+ Добавить"
                      addAriaLabel="Добавить единицу"
                      removeLabelPrefix="Удалить единицу"
                      emptyHint="Без единиц хранится обычное число."
                      onDraftChange={(next) =>
                        setChipDrafts((prev) => ({
                          ...prev,
                          [selectedField.key]: next,
                        }))
                      }
                      onAddRaw={(raw) =>
                        handleAddChips(selectedField, raw, "units")
                      }
                      onRemove={(val) => handleRemoveUnit(selectedField, val)}
                      onSelectDefault={(val) =>
                        updateField(selectedField.key, { defaultUnit: val })
                      }
                    />
                    <SwitchRow
                      id={`${formId}-stepper-${selectedField.key}`}
                      title="Кнопки −/+ в списке"
                      description="Показывать кнопки уменьшения и увеличения прямо в строке."
                      checked={Boolean(selectedField.stepper)}
                      onChange={(next) =>
                        updateField(selectedField.key, { stepper: next })
                      }
                    />
                  </>
                )}

                {selectedField.type === "relation" && (
                  <div className="flex flex-col gap-1.5">
                    <label
                      htmlFor={`${formId}-target-${selectedField.key}`}
                      className={labelClass}
                    >
                      Целевой список
                    </label>
                    <select
                      id={`${formId}-target-${selectedField.key}`}
                      value={selectedField.targetCollectionSlug ?? ""}
                      onChange={(e) =>
                        updateField(selectedField.key, {
                          targetCollectionSlug: e.target.value || undefined,
                        })
                      }
                      className={selectClass}
                    >
                      <option value="">Не выбрано</option>
                      {allCollections.map((col) => (
                        <option key={col.id} value={col.slug}>
                          {col.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
                  <SwitchRow
                    id={`${formId}-show-${selectedField.key}`}
                    title="Показывать в списке"
                    description="Значение отображается в строке и участвует в поиске."
                    checked={selectedField.showInList}
                    onChange={(next) =>
                      updateField(selectedField.key, { showInList: next })
                    }
                  />
                  <SwitchRow
                    id={`${formId}-req-${selectedField.key}`}
                    title="Обязательное"
                    description="Потребуется заполнить при создании или изменении записи."
                    checked={Boolean(selectedField.required)}
                    onChange={(next) =>
                      updateField(selectedField.key, { required: next })
                    }
                  />
                </div>

                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => handleRemoveField(selectedField.key)}
                    className="inline-flex h-8 items-center gap-2 rounded-md px-2.5 text-sm font-medium text-[var(--danger-ink)] transition-colors duration-150 hover:bg-[var(--danger-bg)] focus-visible:outline-2 focus-visible:outline-offset-2"
                  >
                    <Trash2 className="h-[15px] w-[15px]" aria-hidden="true" />
                    <span>Удалить поле</span>
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>

        {!editingScript && error && (
          <div
            role="alert"
            className="shrink-0 border-t border-[var(--danger-border)] bg-[var(--danger-bg)] px-5 py-2 text-[13px] text-[var(--danger-ink)] sm:px-6"
          >
            {error}
          </div>
        )}

        {/* Footer */}
        {editingScript ? (
          <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--border)] bg-[var(--bg)] px-5 py-3 sm:px-6">
            <button
              type="button"
              onClick={onClose}
              className={btnSecondary}
              disabled={scriptSaving || scriptDeleting}
            >
              Закрыть
            </button>
          </div>
        ) : (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] bg-[var(--bg)] px-5 py-3 sm:px-6">
            <div className="flex min-w-0 items-center gap-2.5">
              {undoDeleted ? (
                <>
                  <span className="truncate text-[13px] text-[var(--ink-muted)]">
                    Удалено «{undoDeleted.field.label.trim() || "Без названия"}»
                  </span>
                  <button
                    type="button"
                    onClick={handleUndoDelete}
                    className="shrink-0 text-[13px] font-medium text-[var(--ink)] underline underline-offset-4 transition-colors duration-150 hover:text-[var(--ink-muted)] focus-visible:outline-2 focus-visible:outline-offset-2"
                  >
                    Вернуть
                  </button>
                </>
              ) : totalCollections > 1 ? (
                <ConfirmDeleteButton
                  itemName={collection.name}
                  triggerLabel="Удалить список"
                  promptLabel="Удалить?"
                  onConfirm={() => void handleDeleteCollection()}
                />
              ) : null}
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className={btnSecondary}
                disabled={saving || deleting}
              >
                Отмена
              </button>
              <button
                type="button"
                onClick={() => void handleSaveSchema()}
                disabled={saving || deleting}
                className={btnPrimary}
              >
                {saving ? "Сохранение…" : "Сохранить"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
