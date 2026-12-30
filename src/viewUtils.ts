// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 The Fisher Slopworks Co

import { formatShortRuDate } from "./dateUtils";
import {
  formatFieldSummaryValue,
  readBooleanValue,
  readImageAttachments,
  readStringValue,
} from "./fieldUtils";
import type {
  Collection,
  CollectionItem,
  EvaluatedCollection,
  FieldDefinition,
  ViewConfig,
  ViewFilter,
  ViewFilterOp,
  ViewLayout,
} from "./types";

export interface RelationContext {
  allCollections: Collection[];
  itemsByCollection: Record<number, CollectionItem[]>;
}

export interface ViewGroup {
  key: string;
  title: string;
  rawValue: string | number | boolean | null;
  items: CollectionItem[];
}

export const DEFAULT_VIEW_CONFIG: ViewConfig = {
  groupBy: null,
  sortBy: null,
  sortDir: "asc",
  filters: [],
  visibleFields: null,
  attentionOnly: false,
};

export const VIEW_LAYOUT_LABELS: Record<ViewLayout, string> = {
  list: "Список",
  table: "Таблица",
  board: "Доска",
};

const TEXT_FILTER_OPS: Array<{
  op: ViewFilterOp;
  label: string;
  needsValue: boolean;
}> = [
  { op: "contains", label: "содержит", needsValue: true },
  { op: "not_contains", label: "не содержит", needsValue: true },
  { op: "eq", label: "равно", needsValue: true },
  { op: "neq", label: "не равно", needsValue: true },
  { op: "is_empty", label: "пусто", needsValue: false },
  { op: "is_not_empty", label: "не пусто", needsValue: false },
];

const NUMBER_FILTER_OPS: Array<{
  op: ViewFilterOp;
  label: string;
  needsValue: boolean;
}> = [
  { op: "eq", label: "равно (=)", needsValue: true },
  { op: "neq", label: "не равно (≠)", needsValue: true },
  { op: "gt", label: "больше (>)", needsValue: true },
  { op: "gte", label: "не меньше (≥)", needsValue: true },
  { op: "lt", label: "меньше (<)", needsValue: true },
  { op: "lte", label: "не больше (≤)", needsValue: true },
  { op: "is_empty", label: "пусто", needsValue: false },
  { op: "is_not_empty", label: "не пусто", needsValue: false },
];

const DATE_FILTER_OPS: Array<{
  op: ViewFilterOp;
  label: string;
  needsValue: boolean;
}> = [
  { op: "eq", label: "равно", needsValue: true },
  { op: "before", label: "раньше", needsValue: true },
  { op: "after", label: "позже", needsValue: true },
  { op: "is_empty", label: "пусто", needsValue: false },
  { op: "is_not_empty", label: "не пусто", needsValue: false },
];

const SELECT_FILTER_OPS: Array<{
  op: ViewFilterOp;
  label: string;
  needsValue: boolean;
}> = [
  { op: "eq", label: "равно", needsValue: true },
  { op: "neq", label: "не равно", needsValue: true },
  { op: "contains", label: "содержит", needsValue: true },
  { op: "is_empty", label: "пусто", needsValue: false },
  { op: "is_not_empty", label: "не пусто", needsValue: false },
];

const BOOLEAN_FILTER_OPS: Array<{
  op: ViewFilterOp;
  label: string;
  needsValue: boolean;
}> = [
  { op: "is_true", label: "отмечено", needsValue: false },
  { op: "is_false", label: "не отмечено", needsValue: false },
];

const RELATION_FILTER_OPS: Array<{
  op: ViewFilterOp;
  label: string;
  needsValue: boolean;
}> = [
  { op: "eq", label: "равно", needsValue: true },
  { op: "neq", label: "не равно", needsValue: true },
  { op: "is_empty", label: "пусто", needsValue: false },
  { op: "is_not_empty", label: "не пусто", needsValue: false },
];

const IMAGE_FILTER_OPS: Array<{
  op: ViewFilterOp;
  label: string;
  needsValue: boolean;
}> = [
  { op: "is_not_empty", label: "есть фото", needsValue: false },
  { op: "is_empty", label: "нет фото", needsValue: false },
];

const GROUPABLE_TYPES: ReadonlySet<FieldDefinition["type"]> = new Set([
  "select",
  "boolean",
  "relation",
  "date",
  "text",
]);

const BOARD_GROUPABLE_TYPES: ReadonlySet<FieldDefinition["type"]> = new Set([
  "select",
  "boolean",
  "relation",
]);

const SORTABLE_TYPES: ReadonlySet<FieldDefinition["type"]> = new Set([
  "text",
  "number",
  "date",
  "select",
  "boolean",
  "relation",
]);

/** Return available filter operators and labels for a given field or "__name__". */
export function getFilterOperatorsForField(
  field: FieldDefinition | "__name__",
): Array<{ op: ViewFilterOp; label: string; needsValue: boolean }> {
  if (field === "__name__") {
    return TEXT_FILTER_OPS;
  }
  switch (field.type) {
    case "number":
      return NUMBER_FILTER_OPS;
    case "date":
      return DATE_FILTER_OPS;
    case "select":
      return SELECT_FILTER_OPS;
    case "boolean":
      return BOOLEAN_FILTER_OPS;
    case "relation":
      return RELATION_FILTER_OPS;
    case "image":
      return IMAGE_FILTER_OPS;
    case "text":
    case "textarea":
      return TEXT_FILTER_OPS;
  }
}

/** Return collection fields eligible for grouping in list/table views. */
export function getGroupableFields(collection: Collection): FieldDefinition[] {
  return collection.fields.filter((f) => GROUPABLE_TYPES.has(f.type));
}

/** Return collection fields eligible for board (kanban) columns. */
export function getBoardGroupableFields(
  collection: Collection,
): FieldDefinition[] {
  return collection.fields.filter((f) => BOARD_GROUPABLE_TYPES.has(f.type));
}

/** Return sortable descriptors including built-in item name and updated timestamp. */
export function getSortableFields(
  collection: Collection,
): Array<{ key: string; label: string; field?: FieldDefinition }> {
  const out: Array<{ key: string; label: string; field?: FieldDefinition }> = [
    { key: "__name__", label: "Название" },
    { key: "__updated_at__", label: "Обновлено" },
  ];
  for (const field of collection.fields) {
    if (SORTABLE_TYPES.has(field.type)) {
      out.push({ key: field.key, label: field.label, field });
    }
  }
  return out;
}

function extractNumericValue(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw === "object" && !Array.isArray(raw)) {
    const obj = raw as { value?: unknown };
    if (obj.value === null || obj.value === undefined || obj.value === "") {
      return null;
    }
    const parsed = Number(obj.value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed.replace(",", "."));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function extractRelationId(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw === "number") {
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : null;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

function extractDateKey(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(trimmed);
  return match?.[1] ?? trimmed;
}

function resolveRelationTargetName(
  field: FieldDefinition,
  raw: unknown,
  relationContext?: RelationContext,
): string | null {
  const id = extractRelationId(raw);
  if (id === null || !field.targetCollectionSlug || !relationContext) {
    return null;
  }
  const targetCol = relationContext.allCollections.find(
    (c) => c.slug === field.targetCollectionSlug,
  );
  if (!targetCol) return null;
  const targetItems = relationContext.itemsByCollection[targetCol.id] ?? [];
  const found = targetItems.find((item) => item.id === id);
  return found ? found.name : null;
}

function matchesTextOp(
  actual: string,
  op: ViewFilterOp,
  filterValue: ViewFilter["value"],
): boolean {
  if (op === "is_empty") return actual === "";
  if (op === "is_not_empty") return actual !== "";
  const target =
    filterValue === null || filterValue === undefined
      ? ""
      : String(filterValue).trim();
  if (target === "") return true;

  const actualLower = actual.toLowerCase();
  const targetLower = target.toLowerCase();

  switch (op) {
    case "contains":
      return actualLower.includes(targetLower);
    case "not_contains":
      return !actualLower.includes(targetLower);
    case "eq":
      return actualLower === targetLower;
    case "neq":
      return actualLower !== targetLower;
    default:
      return true;
  }
}

function matchesDateOp(
  actual: string | null,
  op: ViewFilterOp,
  filterValue: ViewFilter["value"],
): boolean {
  if (op === "is_empty") return actual === null;
  if (op === "is_not_empty") return actual !== null;
  const target = extractDateKey(filterValue);
  if (!target) return true;

  switch (op) {
    case "eq":
      return actual === target;
    case "neq":
      return actual !== target;
    case "before":
    case "lt":
      return actual !== null && actual < target;
    case "lte":
      return actual !== null && actual <= target;
    case "after":
    case "gt":
      return actual !== null && actual > target;
    case "gte":
      return actual !== null && actual >= target;
    default:
      return true;
  }
}

function matchesNumberOp(
  actual: number | null,
  op: ViewFilterOp,
  filterValue: ViewFilter["value"],
): boolean {
  if (op === "is_empty") return actual === null;
  if (op === "is_not_empty") return actual !== null;
  const target = extractNumericValue(filterValue);
  if (target === null) return true;

  switch (op) {
    case "eq":
      return actual !== null && actual === target;
    case "neq":
      return actual !== target;
    case "gt":
      return actual !== null && actual > target;
    case "gte":
      return actual !== null && actual >= target;
    case "lt":
      return actual !== null && actual < target;
    case "lte":
      return actual !== null && actual <= target;
    default:
      return true;
  }
}

function matchesFilter(
  item: CollectionItem,
  collection: Collection,
  filter: ViewFilter,
  relationContext?: RelationContext,
): boolean {
  if (filter.field === "__name__") {
    return matchesTextOp(item.name.trim(), filter.op, filter.value);
  }
  if (filter.field === "__updated_at__") {
    return matchesDateOp(
      extractDateKey(item.updated_at),
      filter.op,
      filter.value,
    );
  }

  const field = collection.fields.find((f) => f.key === filter.field);
  if (!field) {
    // Gracefully ignore filters referencing removed fields.
    return true;
  }

  const raw = item.values[field.key];

  switch (field.type) {
    case "number":
      return matchesNumberOp(extractNumericValue(raw), filter.op, filter.value);
    case "date":
      return matchesDateOp(extractDateKey(raw), filter.op, filter.value);
    case "boolean": {
      const boolVal = readBooleanValue(raw);
      switch (filter.op) {
        case "is_true":
        case "is_not_empty":
          return boolVal === true;
        case "is_false":
        case "is_empty":
          return boolVal === false;
        case "eq":
          return boolVal === readBooleanValue(filter.value);
        case "neq":
          return boolVal !== readBooleanValue(filter.value);
        default:
          return true;
      }
    }
    case "image": {
      const count = readImageAttachments(raw).length;
      if (filter.op === "is_empty") return count === 0;
      if (filter.op === "is_not_empty") return count > 0;
      return true;
    }
    case "relation": {
      const relId = extractRelationId(raw);
      if (filter.op === "is_empty") return relId === null;
      if (filter.op === "is_not_empty") return relId !== null;
      if (
        filter.value === null ||
        filter.value === undefined ||
        String(filter.value).trim() === ""
      ) {
        return true;
      }
      const filterId = extractRelationId(filter.value);
      if (filterId !== null && (filter.op === "eq" || filter.op === "neq")) {
        return filter.op === "eq" ? relId === filterId : relId !== filterId;
      }
      const resolved =
        resolveRelationTargetName(field, raw, relationContext) ??
        (relId !== null ? String(relId) : "");
      return matchesTextOp(resolved, filter.op, filter.value);
    }
    case "text":
    case "textarea":
    case "select":
      return matchesTextOp(
        readStringValue(raw).trim(),
        filter.op,
        filter.value,
      );
  }
}

function itemMatchesSearch(
  item: CollectionItem,
  collection: Collection,
  query: string,
  relationContext?: RelationContext,
): boolean {
  if (item.name.toLowerCase().includes(query)) return true;

  for (const field of collection.fields) {
    const raw = item.values[field.key];
    const formatted = formatFieldSummaryValue(field, raw, relationContext);
    if (formatted && formatted.toLowerCase().includes(query)) {
      return true;
    }
    const rawStr = readStringValue(raw).trim();
    if (rawStr && rawStr.toLowerCase().includes(query)) {
      return true;
    }
  }
  return false;
}

/** Filter items using searchQuery, attentionOnly, and structured ViewConfig filters (AND semantics). */
export function applyViewFilters(
  items: CollectionItem[],
  collection: Collection,
  config: ViewConfig,
  relationContext?: RelationContext,
  evaluated?: EvaluatedCollection,
  searchQuery?: string,
): CollectionItem[] {
  const query = (searchQuery ?? "").trim().toLowerCase();

  return items.filter((item) => {
    if (config.attentionOnly) {
      const badge = evaluated?.rowBadges[item.id];
      if (!badge || (badge.tone !== "danger" && badge.tone !== "warn")) {
        return false;
      }
    }

    if (query && !itemMatchesSearch(item, collection, query, relationContext)) {
      return false;
    }

    for (const filter of config.filters) {
      if (!matchesFilter(item, collection, filter, relationContext)) {
        return false;
      }
    }

    return true;
  });
}

function compareWithEmptyLast<T>(
  aVal: T | null,
  bVal: T | null,
  aItem: CollectionItem,
  bItem: CollectionItem,
  dir: 1 | -1,
  compareNonEmpty: (a: T, b: T) => number,
): number {
  if (aVal === null && bVal === null) {
    return aItem.name.localeCompare(bItem.name, "ru");
  }
  if (aVal === null) return 1;
  if (bVal === null) return -1;
  const cmp = compareNonEmpty(aVal, bVal) * dir;
  return cmp !== 0 ? cmp : aItem.name.localeCompare(bItem.name, "ru");
}

/** Sort items according to ViewConfig, keeping empty values last and preserving script sortOrder when sortBy is null. */
export function applyViewSort(
  items: CollectionItem[],
  collection: Collection,
  config: ViewConfig,
  relationContext?: RelationContext,
  evaluated?: EvaluatedCollection,
): CollectionItem[] {
  const sorted = [...items];

  if (!config.sortBy) {
    const sortOrder = evaluated?.sortOrder;
    if (sortOrder && sortOrder.length > 0) {
      const rank = new Map<number, number>();
      sortOrder.forEach((id, idx) => rank.set(id, idx));
      sorted.sort((a, b) => {
        const ra = rank.get(a.id);
        const rb = rank.get(b.id);
        if (ra !== undefined && rb !== undefined) return ra - rb;
        if (ra !== undefined) return -1;
        if (rb !== undefined) return 1;
        return a.name.localeCompare(b.name, "ru");
      });
    } else {
      sorted.sort((a, b) => a.name.localeCompare(b.name, "ru"));
    }
    return sorted;
  }

  const dir: 1 | -1 = config.sortDir === "desc" ? -1 : 1;

  if (config.sortBy === "__name__") {
    sorted.sort((a, b) => {
      const aName = a.name.trim() || null;
      const bName = b.name.trim() || null;
      return compareWithEmptyLast(aName, bName, a, b, dir, (va, vb) =>
        va.localeCompare(vb, "ru"),
      );
    });
    return sorted;
  }

  if (config.sortBy === "__updated_at__") {
    sorted.sort((a, b) => {
      const aTs = a.updated_at.trim() || null;
      const bTs = b.updated_at.trim() || null;
      return compareWithEmptyLast(aTs, bTs, a, b, dir, (va, vb) =>
        va.localeCompare(vb),
      );
    });
    return sorted;
  }

  const field = collection.fields.find((f) => f.key === config.sortBy);
  if (!field) {
    sorted.sort((a, b) => a.name.localeCompare(b.name, "ru"));
    return sorted;
  }

  switch (field.type) {
    case "number": {
      sorted.sort((a, b) =>
        compareWithEmptyLast(
          extractNumericValue(a.values[field.key]),
          extractNumericValue(b.values[field.key]),
          a,
          b,
          dir,
          (va, vb) => va - vb,
        ),
      );
      return sorted;
    }
    case "date": {
      sorted.sort((a, b) =>
        compareWithEmptyLast(
          extractDateKey(a.values[field.key]),
          extractDateKey(b.values[field.key]),
          a,
          b,
          dir,
          (va, vb) => va.localeCompare(vb),
        ),
      );
      return sorted;
    }
    case "select": {
      const optionIndex = new Map<string, number>();
      (field.options ?? []).forEach((opt, idx) => optionIndex.set(opt, idx));
      sorted.sort((a, b) => {
        const aStr = readStringValue(a.values[field.key]).trim() || null;
        const bStr = readStringValue(b.values[field.key]).trim() || null;
        return compareWithEmptyLast(aStr, bStr, a, b, dir, (va, vb) => {
          const ia = optionIndex.get(va);
          const ib = optionIndex.get(vb);
          if (ia !== undefined && ib !== undefined) return ia - ib;
          if (ia !== undefined) return -1;
          if (ib !== undefined) return 1;
          return va.localeCompare(vb, "ru");
        });
      });
      return sorted;
    }
    case "boolean": {
      sorted.sort((a, b) => {
        const va = readBooleanValue(a.values[field.key]) ? 1 : 0;
        const vb = readBooleanValue(b.values[field.key]) ? 1 : 0;
        const cmp = (va - vb) * dir;
        return cmp !== 0 ? cmp : a.name.localeCompare(b.name, "ru");
      });
      return sorted;
    }
    case "relation": {
      sorted.sort((a, b) => {
        const aName = resolveRelationTargetName(
          field,
          a.values[field.key],
          relationContext,
        );
        const bName = resolveRelationTargetName(
          field,
          b.values[field.key],
          relationContext,
        );
        return compareWithEmptyLast(aName, bName, a, b, dir, (va, vb) =>
          va.localeCompare(vb, "ru"),
        );
      });
      return sorted;
    }
    case "image": {
      sorted.sort((a, b) => {
        const aCount = readImageAttachments(a.values[field.key]).length;
        const bCount = readImageAttachments(b.values[field.key]).length;
        return compareWithEmptyLast(
          aCount > 0 ? aCount : null,
          bCount > 0 ? bCount : null,
          a,
          b,
          dir,
          (va, vb) => va - vb,
        );
      });
      return sorted;
    }
    case "text":
    case "textarea": {
      sorted.sort((a, b) => {
        const aStr = readStringValue(a.values[field.key]).trim() || null;
        const bStr = readStringValue(b.values[field.key]).trim() || null;
        return compareWithEmptyLast(aStr, bStr, a, b, dir, (va, vb) =>
          va.localeCompare(vb, "ru"),
        );
      });
      return sorted;
    }
  }
}

/** Group items by a groupable field, returning null when groupBy is unset or invalid. */
export function applyViewGrouping(
  items: CollectionItem[],
  collection: Collection,
  groupBy: string | null,
  relationContext?: RelationContext,
  options?: { includeEmptySchemaGroups?: boolean },
): ViewGroup[] | null {
  if (!groupBy) return null;
  const field = collection.fields.find((f) => f.key === groupBy);
  if (!field || !GROUPABLE_TYPES.has(field.type)) return null;

  const includeEmpty = Boolean(options?.includeEmptySchemaGroups);

  switch (field.type) {
    case "select": {
      const schemaOptions = field.options ?? [];
      const schemaSet = new Set(schemaOptions);
      const buckets = new Map<string, ViewGroup>();

      if (includeEmpty) {
        for (const opt of schemaOptions) {
          buckets.set(opt, {
            key: `select:${opt}`,
            title: opt,
            rawValue: opt,
            items: [],
          });
        }
      }

      const emptyItems: CollectionItem[] = [];
      for (const item of items) {
        const val = readStringValue(item.values[field.key]).trim();
        if (!val) {
          emptyItems.push(item);
          continue;
        }
        let group = buckets.get(val);
        if (!group) {
          group = {
            key: `select:${val}`,
            title: val,
            rawValue: val,
            items: [],
          };
          buckets.set(val, group);
        }
        group.items.push(item);
      }

      const groups: ViewGroup[] = [];
      for (const opt of schemaOptions) {
        const g = buckets.get(opt);
        if (g && (includeEmpty || g.items.length > 0)) {
          groups.push(g);
        }
      }

      const extraGroups = Array.from(buckets.entries())
        .filter(([val]) => !schemaSet.has(val))
        .map(([, group]) => group);
      extraGroups.sort((a, b) => a.title.localeCompare(b.title, "ru"));
      groups.push(...extraGroups);

      if (emptyItems.length > 0) {
        groups.push({
          key: "__empty__",
          title: "Без значения",
          rawValue: null,
          items: emptyItems,
        });
      }
      return groups;
    }

    case "boolean": {
      const trueItems: CollectionItem[] = [];
      const falseItems: CollectionItem[] = [];
      for (const item of items) {
        if (readBooleanValue(item.values[field.key])) {
          trueItems.push(item);
        } else {
          falseItems.push(item);
        }
      }
      const groups: ViewGroup[] = [];
      if (includeEmpty || trueItems.length > 0) {
        groups.push({
          key: "bool:true",
          title: field.label,
          rawValue: true,
          items: trueItems,
        });
      }
      if (includeEmpty || falseItems.length > 0) {
        groups.push({
          key: "bool:false",
          title: "Не отмечено",
          rawValue: false,
          items: falseItems,
        });
      }
      return groups;
    }

    case "relation": {
      const targetCol =
        field.targetCollectionSlug && relationContext
          ? relationContext.allCollections.find(
              (c) => c.slug === field.targetCollectionSlug,
            )
          : undefined;
      const targetItems = targetCol
        ? (relationContext?.itemsByCollection[targetCol.id] ?? [])
        : [];
      const targetNameById = new Map<number, string>();
      for (const target of targetItems) {
        targetNameById.set(target.id, target.name);
      }

      const buckets = new Map<number, ViewGroup>();
      if (includeEmpty) {
        for (const target of targetItems) {
          buckets.set(target.id, {
            key: `rel:${target.id}`,
            title: target.name,
            rawValue: target.id,
            items: [],
          });
        }
      }

      const emptyItems: CollectionItem[] = [];
      for (const item of items) {
        const relId = extractRelationId(item.values[field.key]);
        if (relId === null) {
          emptyItems.push(item);
          continue;
        }
        let group = buckets.get(relId);
        if (!group) {
          const title = targetNameById.get(relId) ?? `#${relId}`;
          group = {
            key: `rel:${relId}`,
            title,
            rawValue: relId,
            items: [],
          };
          buckets.set(relId, group);
        }
        group.items.push(item);
      }

      const groups: ViewGroup[] = [];
      const seenIds = new Set<number>();
      for (const target of targetItems) {
        const g = buckets.get(target.id);
        seenIds.add(target.id);
        if (g && (includeEmpty || g.items.length > 0)) {
          groups.push(g);
        }
      }

      const extraGroups = Array.from(buckets.entries())
        .filter(([id]) => !seenIds.has(id))
        .map(([, group]) => group);
      extraGroups.sort((a, b) => a.title.localeCompare(b.title, "ru"));
      groups.push(...extraGroups);

      if (emptyItems.length > 0) {
        groups.push({
          key: "__empty__",
          title: "Без связи",
          rawValue: null,
          items: emptyItems,
        });
      }
      return groups;
    }

    case "date": {
      const buckets = new Map<string, ViewGroup>();
      const emptyItems: CollectionItem[] = [];

      for (const item of items) {
        const dateKey = extractDateKey(item.values[field.key]);
        if (!dateKey) {
          emptyItems.push(item);
          continue;
        }
        let group = buckets.get(dateKey);
        if (!group) {
          group = {
            key: `date:${dateKey}`,
            title: formatShortRuDate(dateKey),
            rawValue: dateKey,
            items: [],
          };
          buckets.set(dateKey, group);
        }
        group.items.push(item);
      }

      const entries = Array.from(buckets.entries());
      entries.sort(([aKey], [bKey]) => aKey.localeCompare(bKey));
      const groups = entries.map(([, group]) => group);

      if (emptyItems.length > 0) {
        groups.push({
          key: "__empty__",
          title: "Без даты",
          rawValue: null,
          items: emptyItems,
        });
      }
      return groups;
    }

    case "text": {
      const buckets = new Map<string, ViewGroup>();
      const emptyItems: CollectionItem[] = [];

      for (const item of items) {
        const val = readStringValue(item.values[field.key]).trim();
        if (!val) {
          emptyItems.push(item);
          continue;
        }
        let group = buckets.get(val);
        if (!group) {
          group = {
            key: `text:${val}`,
            title: val,
            rawValue: val,
            items: [],
          };
          buckets.set(val, group);
        }
        group.items.push(item);
      }

      const groups = Array.from(buckets.values());
      groups.sort((a, b) => a.title.localeCompare(b.title, "ru"));

      if (emptyItems.length > 0) {
        groups.push({
          key: "__empty__",
          title: "Без значения",
          rawValue: null,
          items: emptyItems,
        });
      }
      return groups;
    }

    default:
      return null;
  }
}

/** Compare two ViewConfig objects for structural equality. */
export function configsEqual(a: ViewConfig, b: ViewConfig): boolean {
  if (a.groupBy !== b.groupBy) return false;
  if (a.sortBy !== b.sortBy) return false;
  if (a.sortDir !== b.sortDir) return false;
  if (Boolean(a.attentionOnly) !== Boolean(b.attentionOnly)) return false;

  if (a.visibleFields === null || b.visibleFields === null) {
    if (a.visibleFields !== b.visibleFields) return false;
  } else {
    if (a.visibleFields.length !== b.visibleFields.length) return false;
    for (let i = 0; i < a.visibleFields.length; i += 1) {
      if (a.visibleFields[i] !== b.visibleFields[i]) return false;
    }
  }

  if (a.filters.length !== b.filters.length) return false;
  for (let i = 0; i < a.filters.length; i += 1) {
    const fa = a.filters[i];
    const fb = b.filters[i];
    if (!fa || !fb) return false;
    if (fa.id !== fb.id || fa.field !== fb.field || fa.op !== fb.op) {
      return false;
    }
    if (fa.value !== fb.value) return false;
  }

  return true;
}

/** Return true if layout and config match the default unmodified view state. */
export function isDefaultViewState(
  layout: ViewLayout,
  config: ViewConfig,
): boolean {
  return layout === "list" && configsEqual(config, DEFAULT_VIEW_CONFIG);
}

/** Create a deep clone of a ViewConfig object. */
export function cloneViewConfig(config: ViewConfig): ViewConfig {
  return {
    groupBy: config.groupBy,
    sortBy: config.sortBy,
    sortDir: config.sortDir,
    filters: config.filters.map((f) =>
      f.value !== undefined
        ? { id: f.id, field: f.field, op: f.op, value: f.value }
        : { id: f.id, field: f.field, op: f.op },
    ),
    visibleFields: config.visibleFields ? [...config.visibleFields] : null,
    ...(config.attentionOnly !== undefined
      ? { attentionOnly: config.attentionOnly }
      : {}),
  };
}

/** Resolve scripted list sections while respecting explicit sort order when sortBy is active. */
export function resolveScriptSections(
  sections: EvaluatedCollection["sections"] | undefined,
  sortedItems: CollectionItem[],
  sortBy: string | null,
): Array<{ title: string; items: CollectionItem[] }> | null {
  if (!sections || sections.length === 0) return null;

  const sortedById = new Map<number, CollectionItem>();
  const rankById = new Map<number, number>();
  sortedItems.forEach((item, index) => {
    sortedById.set(item.id, item);
    rankById.set(item.id, index);
  });

  return sections
    .map((sec) => {
      const sectionItems = sec.itemIds
        .map((id) => sortedById.get(id))
        .filter((entry): entry is CollectionItem => Boolean(entry));
      if (sortBy !== null) {
        sectionItems.sort(
          (a, b) =>
            (rankById.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
            (rankById.get(b.id) ?? Number.MAX_SAFE_INTEGER),
        );
      }
      return {
        title: sec.title,
        items: sectionItems,
      };
    })
    .filter((sec) => sec.items.length > 0);
}
