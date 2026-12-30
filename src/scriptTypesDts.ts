import type { Collection, FieldDefinition } from "./types";

const CORE_TYPES_BODY = `
interface ImageAttachment {
  id: string;
  url: string;
  filename: string;
  mimeType: string;
  size: number;
  uploadedAt: string;
}

interface NumberUnitValue {
  value: number;
  unit: string;
}

type FieldType =
  | 'text'
  | 'textarea'
  | 'number'
  | 'date'
  | 'select'
  | 'boolean'
  | 'image'
  | 'relation';

type FieldValue =
  | string
  | number
  | boolean
  | null
  | NumberUnitValue
  | ImageAttachment[];

interface FieldDefinition {
  key: string;
  label: string;
  type: FieldType;
  required?: boolean;
  showInList: boolean;
  options?: string[];
  units?: string[];
  defaultUnit?: string;
  step?: number;
  stepper?: boolean;
  targetCollectionSlug?: string;
}

interface ScriptItem<TValues = Record<string, FieldValue>> {
  id: number;
  collection_id: number;
  name: string;
  values: TValues;
  updated_by: string;
  updated_at: string;
}

type ScriptOperation =
  | {
      type: 'create_item';
      collectionSlug: string;
      name: string;
      values: Record<string, FieldValue>;
    }
  | {
      type: 'update_item';
      collectionSlug: string;
      itemId: number;
      patch?: Record<string, FieldValue>;
      name?: string;
    }
  | {
      type: 'upsert_item';
      collectionSlug: string;
      name: string;
      values: Record<string, FieldValue>;
      addToNumberField?: string;
    }
  | {
      type: 'delete_item';
      collectionSlug: string;
      itemId: number;
    };

interface ScriptAction {
  label: string;
  ops: ScriptOperation[];
  logMessage?: string;
}

interface ScriptWidget {
  id?: string;
  title: string;
  subtitle?: string;
  specs?: string[];
  body?: string;
  warnings?: string[];
  items?: string[];
  action?: ScriptAction;
}

interface ScriptBadge {
  label: string;
  tone: 'danger' | 'warn' | 'neutral';
}

interface ScriptAlert {
  message: string;
  tone: 'warn' | 'danger' | 'neutral';
}

interface ScriptSection {
  title: string;
  itemIds: number[];
}

interface ScriptResult {
  sidebarBadge?: { count: number; tone: 'danger' | 'warn' | 'neutral' } | null;
  alerts?: ScriptAlert[];
  widgets?: ScriptWidget[];
  rowBadges?: Record<number, ScriptBadge>;
  rowActions?: Record<number, ScriptAction>;
  sections?: ScriptSection[] | null;
  sortOrder?: number[] | null;
}
`.trim();

/**
 * Standalone ambient TypeScript declarations for Hearth collection scripts.
 * Suitable for Monaco's `addExtraLib` / `setExtraLibs` without any imports.
 */
export const SCRIPT_TYPES_DTS = `${CORE_TYPES_BODY}

interface ScriptCollection {
  id: number;
  slug: string;
  name: string;
  icon: string;
  sort_order: number;
  fields: FieldDefinition[];
  created_at: string;
}

interface ScriptOpsHelper {
  /** Create a new item in the target collection. */
  createItem(
    collectionSlug: string,
    name: string,
    values?: Record<string, FieldValue>
  ): ScriptOperation;
  /** Update fields and/or name of an existing item by ID. */
  updateItem(
    collectionSlug: string,
    itemId: number,
    patch?: Record<string, FieldValue>,
    name?: string
  ): ScriptOperation;
  /** Insert or update an item matched by normalized name, optionally incrementing a number field. */
  upsertItem(
    collectionSlug: string,
    name: string,
    values?: Record<string, FieldValue>,
    addToNumberField?: string
  ): ScriptOperation;
  /** Delete an item from the target collection by ID. */
  deleteItem(collectionSlug: string, itemId: number): ScriptOperation;
}

interface ScriptContext<TValues = Record<string, FieldValue>> {
  readonly collection: ScriptCollection;
  readonly items: ReadonlyArray<ScriptItem<TValues>>;
  readonly allCollections: ReadonlyArray<ScriptCollection>;
  getItems(slug: string): ReadonlyArray<ScriptItem<Record<string, FieldValue>>>;
  readonly today: string;
  daysUntil(dateStr: string | null | undefined): number | null;
  readonly ops: ScriptOpsHelper;
}

declare function defineScript<TValues = Record<string, FieldValue>>(
  fn: (ctx: ScriptContext<TValues>) => ScriptResult | void
): (ctx: ScriptContext<TValues>) => ScriptResult | void;
`;

function toSafeTypeIdentifier(slug: string, id: number): string {
  const cleaned = slug.replace(/[^a-zA-Z0-9_]/g, "_").replace(/^_+|_+$/g, "");
  const base = cleaned || `col_${id}`;
  return /^[a-zA-Z_]/.test(base)
    ? `CollectionValues_${base}`
    : `CollectionValues_${id}_${base}`;
}

function formatFieldType(field: FieldDefinition): string {
  switch (field.type) {
    case "boolean":
      return "boolean";
    case "number":
      return Array.isArray(field.units) && field.units.length > 0
        ? "NumberUnitValue | null"
        : "number | null";
    case "select": {
      const opts = Array.isArray(field.options)
        ? field.options.filter((o) => o.trim().length > 0)
        : [];
      if (opts.length > 0) {
        return `${opts.map((o) => JSON.stringify(o)).join(" | ")} | null`;
      }
      return "string | null";
    }
    case "image":
      return "ImageAttachment[]";
    case "relation":
      return "number | null";
    case "date":
    case "text":
    case "textarea":
    default:
      return "string | null";
  }
}

function renderValuesInterface(
  interfaceName: string,
  fields: FieldDefinition[],
): string {
  if (fields.length === 0) {
    return `interface ${interfaceName} {}`;
  }

  const lines: string[] = [`interface ${interfaceName} {`];
  for (const field of fields) {
    const propName = /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(field.key)
      ? field.key
      : JSON.stringify(field.key);
    const commentLabel = field.label.replace(/\*\//g, "* /");
    lines.push(`  /** ${commentLabel} (${field.type}) */`);
    lines.push(`  ${propName}?: ${formatFieldType(field)};`);
  }
  lines.push("}");
  return lines.join("\n");
}

/**
 * Generate a complete, self-contained ambient `.d.ts` string for Monaco Editor
 * with exact typed `CurrentItemValues` for `collection`, exact `getItems(slug)` overloads,
 * and exact `ctx.ops` overloads for all collections in the household.
 */
export function buildCollectionDts(
  collection: Collection,
  allCollections: Collection[],
): string {
  const seenNames = new Set<string>();
  const interfaceBlocks: string[] = [];
  const slugLiterals: string[] = [];
  const getItemsOverloads: string[] = [];
  const createItemOverloads: string[] = [];
  const updateItemOverloads: string[] = [];
  const upsertItemOverloads: string[] = [];
  let currentTypeName = "CurrentItemValues";

  const collectionsList = allCollections.some((c) => c.id === collection.id)
    ? allCollections
    : [collection, ...allCollections];

  for (const col of collectionsList) {
    let typeName = toSafeTypeIdentifier(col.slug, col.id);
    if (seenNames.has(typeName)) {
      typeName = `${typeName}_${col.id}`;
    }
    seenNames.add(typeName);

    if (col.id === collection.id) {
      currentTypeName = typeName;
    }

    const slugLiteral = JSON.stringify(col.slug);
    slugLiterals.push(slugLiteral);
    interfaceBlocks.push(renderValuesInterface(typeName, col.fields));
    getItemsOverloads.push(
      `  getItems(slug: ${slugLiteral}): ReadonlyArray<ScriptItem<${typeName}>>;`,
    );
    createItemOverloads.push(
      `  createItem(collectionSlug: ${slugLiteral}, name: string, values?: Partial<${typeName}>): ScriptOperation;`,
    );
    updateItemOverloads.push(
      `  updateItem(collectionSlug: ${slugLiteral}, itemId: number, patch?: Partial<${typeName}>, name?: string): ScriptOperation;`,
    );
    upsertItemOverloads.push(
      `  upsertItem(collectionSlug: ${slugLiteral}, name: string, values?: Partial<${typeName}>, addToNumberField?: keyof ${typeName} & string): ScriptOperation;`,
    );
  }

  const collectionSlugUnion = `type CollectionSlug = ${slugLiterals.join(" | ")};`;
  const currentValuesAlias = `type CurrentItemValues = ${currentTypeName};`;

  return `${CORE_TYPES_BODY}

${collectionSlugUnion}

interface ScriptCollection<TSlug extends string = CollectionSlug> {
  id: number;
  slug: TSlug;
  name: string;
  icon: string;
  sort_order: number;
  fields: FieldDefinition[];
  created_at: string;
}

${interfaceBlocks.join("\n\n")}

${currentValuesAlias}

interface ScriptOpsHelper {
  /** Create a new item in the target collection. */
${createItemOverloads.join("\n")}
  /** Update fields and/or name of an existing item by ID. */
${updateItemOverloads.join("\n")}
  /** Insert or update an item matched by normalized name, optionally incrementing a number field. */
${upsertItemOverloads.join("\n")}
  /** Delete an item from the target collection by ID. */
  deleteItem(collectionSlug: CollectionSlug, itemId: number): ScriptOperation;
}

interface ScriptContext<TValues = CurrentItemValues> {
  readonly collection: ScriptCollection<${JSON.stringify(collection.slug)}>;
  readonly items: ReadonlyArray<ScriptItem<TValues>>;
  readonly allCollections: ReadonlyArray<ScriptCollection>;
${getItemsOverloads.join("\n")}
  readonly today: string;
  daysUntil(dateStr: string | null | undefined): number | null;
  readonly ops: ScriptOpsHelper;
}

declare function defineScript<TValues = CurrentItemValues>(
  fn: (ctx: ScriptContext<TValues>) => ScriptResult | void
): (ctx: ScriptContext<TValues>) => ScriptResult | void;
`;
}
