import { formatShortRuDate } from "./dateUtils";
import type {
  Collection,
  EvaluatedCollection,
  FieldDefinition,
  FieldType,
  ImageAttachment,
  NumberUnitValue,
} from "./types";

export const FIELD_TYPE_LABELS: Record<FieldType, string> = {
  text: "Текст",
  textarea: "Длинный текст",
  number: "Число",
  date: "Дата",
  select: "Выбор",
  boolean: "Флажок",
  image: "Фото",
  relation: "Связь",
};

export const FIELD_TYPE_ORDER: FieldType[] = [
  "text",
  "textarea",
  "number",
  "date",
  "select",
  "boolean",
  "image",
  "relation",
];

export const DEFAULT_NEW_SCRIPT_TEMPLATE = `// Available context:
// ctx.collection, ctx.items, ctx.allCollections
// ctx.getItems(slug), ctx.today, ctx.daysUntil(date), ctx.ops
export default function evaluate(ctx: ScriptContext): ScriptResult {
  const rowBadges: Record<number, ScriptBadge> = {};

  for (const item of ctx.items) {
    // Example: rowBadges[item.id] = { label: 'Важно', tone: 'warn' };
    void item;
  }

  return {
    sidebarBadge: null,
    alerts: [],
    widgets: [],
    rowBadges,
    rowActions: {},
    sections: null,
    sortOrder: null,
  };
}`;

export const DEFAULT_QUANTITY_UNITS = ["шт", "л", "кг", "г", "уп"];

export function generateFieldKey(existingKeys: Set<string>): string {
  const base = `field_${Date.now()}`;
  if (!existingKeys.has(base)) return base;
  let counter = 2;
  while (existingKeys.has(`${base}_${counter}`)) {
    counter += 1;
  }
  return `${base}_${counter}`;
}

export function parseCommaList(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

export function readBooleanValue(raw: unknown): boolean {
  if (typeof raw === "boolean") return raw;
  if (typeof raw === "number") return raw !== 0;
  if (typeof raw === "string") {
    const norm = raw.trim().toLowerCase();
    return norm === "true" || norm === "1" || norm === "да";
  }
  return false;
}

export function readNumberUnitValue(
  raw: unknown,
  field: FieldDefinition,
): NumberUnitValue {
  const fallbackUnit = field.defaultUnit || field.units?.[0] || "шт";
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const obj = raw as { value?: unknown; unit?: unknown };
    const num = Number(obj.value);
    const unit =
      typeof obj.unit === "string" && obj.unit.trim()
        ? obj.unit.trim()
        : fallbackUnit;
    return {
      value: Number.isFinite(num) ? num : 0,
      unit,
    };
  }
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return { value: raw, unit: fallbackUnit };
  }
  if (typeof raw === "string" && raw.trim()) {
    const parsed = Number(raw.replace(",", "."));
    if (Number.isFinite(parsed)) {
      return { value: parsed, unit: fallbackUnit };
    }
  }
  return { value: 0, unit: fallbackUnit };
}

export function readStringValue(raw: unknown): string {
  if (typeof raw === "string") return raw;
  if (typeof raw === "number" && Number.isFinite(raw)) return String(raw);
  return "";
}

export function readImageAttachments(raw: unknown): ImageAttachment[] {
  if (!Array.isArray(raw)) return [];
  const valid: ImageAttachment[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const obj = entry as Record<string, unknown>;
    const id = typeof obj.id === "string" ? obj.id.trim() : "";
    const url = typeof obj.url === "string" ? obj.url.trim() : "";
    if (!id || !url) continue;
    valid.push({
      id,
      url,
      filename:
        typeof obj.filename === "string" && obj.filename.trim()
          ? obj.filename.trim()
          : id,
      mimeType:
        typeof obj.mimeType === "string" && obj.mimeType.trim()
          ? obj.mimeType.trim()
          : "image/jpeg",
      size:
        typeof obj.size === "number" &&
        Number.isFinite(obj.size) &&
        obj.size >= 0
          ? Math.floor(obj.size)
          : 0,
      uploadedAt: typeof obj.uploadedAt === "string" ? obj.uploadedAt : "",
    });
  }
  return valid;
}

export function getNumberStep(
  unit: string | undefined,
  fieldStep?: number,
): number {
  if (
    typeof fieldStep === "number" &&
    Number.isFinite(fieldStep) &&
    fieldStep > 0
  ) {
    return fieldStep;
  }
  const normalized = (unit ?? "").trim().toLowerCase();
  if (normalized === "г" || normalized === "мл") return 50;
  if (normalized === "кг" || normalized === "л") return 0.5;
  return 1;
}

export function roundNumber(value: number): number {
  return Math.max(0, Math.round(value * 100) / 100);
}

export function hasUnitsField(field: FieldDefinition): boolean {
  return (
    field.type === "number" &&
    Array.isArray(field.units) &&
    field.units.length > 0
  );
}

function resolveRelationName(
  field: FieldDefinition,
  raw: unknown,
  allCollections: Collection[],
  itemsByCollection: Record<number, { id: number; name: string }[]>,
): string | null {
  if (field.type !== "relation" || !field.targetCollectionSlug) return null;
  if (raw === null || raw === undefined || raw === "") return null;
  const targetId = Number(raw);
  if (!Number.isFinite(targetId)) return null;
  const targetCol = allCollections.find(
    (c) => c.slug === field.targetCollectionSlug,
  );
  if (!targetCol) return null;
  const targetItems = itemsByCollection[targetCol.id] ?? [];
  const found = targetItems.find((entry) => entry.id === targetId);
  return found ? found.name : null;
}

export function formatFieldSummaryValue(
  field: FieldDefinition,
  raw: unknown,
  relationContext?: {
    allCollections: Collection[];
    itemsByCollection: Record<number, { id: number; name: string }[]>;
  },
): string | null {
  if (field.type === "boolean") {
    return readBooleanValue(raw) ? field.label : null;
  }
  if (raw === null || raw === undefined) return null;

  if (field.type === "relation") {
    if (relationContext) {
      return resolveRelationName(
        field,
        raw,
        relationContext.allCollections,
        relationContext.itemsByCollection,
      );
    }
    return null;
  }

  if (field.type === "number") {
    if (hasUnitsField(field)) {
      const qty = readNumberUnitValue(raw, field);
      return `${qty.value} ${qty.unit}`;
    }
    if (typeof raw === "number" && Number.isFinite(raw)) return String(raw);
    if (typeof raw === "object" && !Array.isArray(raw)) {
      const val = Number((raw as { value?: unknown }).value);
      return Number.isFinite(val) ? String(val) : null;
    }
    return String(raw);
  }
  if (field.type === "image") {
    const photos = readImageAttachments(raw);
    return photos.length > 0 ? `${photos.length} фото` : null;
  }

  const str = String(raw).trim();
  if (!str) return null;

  if (field.type === "date") {
    return formatShortRuDate(str);
  }
  return str;
}

export function findListToggleBoolField(
  collection: Collection,
): FieldDefinition | undefined {
  return collection.fields.find((f) => f.type === "boolean" && f.showInList);
}

export function findListDateField(
  collection: Collection,
): FieldDefinition | undefined {
  return collection.fields.find((f) => f.type === "date" && f.showInList);
}

export function findListStepperField(
  collection: Collection,
): FieldDefinition | undefined {
  return collection.fields.find(
    (f) => f.type === "number" && f.stepper && f.showInList,
  );
}

export function findListImageField(
  collection: Collection,
): FieldDefinition | undefined {
  return collection.fields.find((f) => f.type === "image" && f.showInList);
}

export function getSidebarBadgeMeta(
  evaluated?: EvaluatedCollection,
): { value: number; className: string } | null {
  const badge = evaluated?.sidebarBadge;
  if (!badge || badge.count <= 0) return null;
  const className =
    badge.tone === "danger"
      ? "text-[var(--danger-ink)]"
      : badge.tone === "warn"
        ? "text-[var(--warning-ink)]"
        : "text-[var(--ink-muted)]";
  return { value: badge.count, className };
}
