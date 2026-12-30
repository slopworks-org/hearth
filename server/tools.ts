import {
  createCollectionItemRecord,
  createCollectionRecord,
  createCollectionScriptRecord,
  createCollectionViewRecord,
  deleteCollectionItemRecord,
  deleteCollectionScriptRecord,
  deleteCollectionViewRecord,
  getCollectionViewById,
  listCollectionItems,
  listCollectionScripts,
  listCollectionViews,
  listCollections,
  resolveCollection,
  sanitizeFields,
  sanitizeViewConfig,
  sanitizeViewLayout,
  updateCollectionItemRecord,
  updateCollectionRecord,
  updateCollectionScriptRecord,
  updateCollectionViewRecord,
} from "./db.js";
import {
  buildScriptContextData,
  evaluateCollectionScripts,
  testScriptCode,
} from "./scriptRunner.js";
import type {
  Collection,
  CollectionItem,
  EvaluatedCollection,
  FieldDefinition,
  ImageAttachment,
  NumberUnitValue,
} from "./types.js";
import { readUploadAsBase64, saveBase64Upload } from "./uploads.js";

function normalizeRu(text: string): string {
  return text.toLowerCase().replace(/ё/g, "е").trim().replace(/\s+/g, " ");
}

function normalizeExact(text: string): string {
  return normalizeRu(text);
}

function stemRuWord(word: string): string {
  let w = normalizeRu(word).replace(/[^a-zа-я0-9]/gi, "");
  if (w === "яиц" || w === "яйцо" || w === "яйца" || w === "яичек")
    return "яйц";
  if (w.length <= 3) return w;
  w = w.replace(
    /(ями|ами|ого|ему|ыми|ими|ов|ев|ей|ой|ом|ем|ах|ях|ам|ям|ую|юю|ия|ие|ья|а|я|у|ю|ы|и|е|о)$/i,
    "",
  );
  return w.length >= 3 ? w : normalizeRu(word).slice(0, 3);
}

function findBestMatch<T extends { name: string }>(
  items: T[],
  query: string,
): T | null {
  const qNorm = normalizeRu(query);
  if (!qNorm) return null;

  for (const item of items) {
    if (normalizeRu(item.name) === qNorm) return item;
  }

  for (const item of items) {
    const cNorm = normalizeRu(item.name);
    if (cNorm.includes(qNorm)) return item;
  }

  const qTokens = Array.from(
    new Set(
      qNorm
        .split(/\s+/)
        .map(stemRuWord)
        .filter((t) => t.length >= 3),
    ),
  );
  if (qTokens.length === 0) return null;

  let best: T | null = null;
  let bestScore = 0;

  for (const item of items) {
    const cNorm = normalizeRu(item.name);
    const cTokens = cNorm
      .split(/\s+/)
      .map(stemRuWord)
      .filter((t) => t.length >= 3);

    let matchedTokens = 0;
    let score = 0;
    for (const qt of qTokens) {
      let tokenScore = 0;
      for (const ct of cTokens) {
        if (ct === qt) {
          tokenScore = Math.max(tokenScore, 3);
        } else if (ct.startsWith(qt) || qt.startsWith(ct)) {
          tokenScore = Math.max(tokenScore, 2);
        }
      }
      if (tokenScore === 0 && cNorm.includes(qt)) {
        tokenScore = 1;
      }
      if (tokenScore > 0) {
        matchedTokens += 1;
        score += tokenScore;
      }
    }

    if (matchedTokens < qTokens.length) continue;

    if (score > bestScore) {
      bestScore = score;
      best = item;
    }
  }

  return bestScore >= 2 ? best : null;
}

function findItemByIdOrName<T extends { id: number; name: string }>(
  items: T[],
  id?: number,
  name?: string,
): T | null {
  if (typeof id === "number" && Number.isFinite(id)) {
    const byId = items.find((item) => item.id === id);
    if (byId) return byId;
  }
  if (typeof name === "string" && name.trim()) {
    return findBestMatch(items, name);
  }
  return null;
}

type McpContentBlock =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string };

export interface ToolOutcome {
  text: string;
  summary: string;
  isError?: boolean;
  content?: McpContentBlock[];
}

// ---------------------------------------------------------------------------
// Value Formatting Helpers (Pure 8-Type Core)
// ---------------------------------------------------------------------------

function extractNumericValue(
  item: CollectionItem,
  field: FieldDefinition,
): { value: number; unit: string | null } | null {
  const raw = item.values[field.key];
  const hasUnits = Array.isArray(field.units) && field.units.length > 0;
  const defaultUnit = hasUnits
    ? field.defaultUnit || field.units![0] || null
    : null;

  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const obj = raw as Partial<NumberUnitValue>;
    const val = Number(obj.value);
    if (Number.isFinite(val)) {
      const unit =
        hasUnits && typeof obj.unit === "string" && obj.unit.trim()
          ? obj.unit.trim()
          : defaultUnit;
      return { value: val, unit };
    }
  }
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return { value: raw, unit: defaultUnit };
  }
  return null;
}

function formatFieldValue(
  val: unknown,
  field: FieldDefinition,
  relationLookup?: Map<string, Map<number, string>>,
): string | null {
  if (val === null || val === undefined || val === "") return null;
  if (field.type === "number") {
    const hasUnits = Array.isArray(field.units) && field.units.length > 0;
    if (typeof val === "object" && !Array.isArray(val)) {
      const obj = val as Partial<NumberUnitValue>;
      if (typeof obj.value === "number" && Number.isFinite(obj.value)) {
        const unit = hasUnits
          ? obj.unit || field.defaultUnit || field.units![0] || ""
          : "";
        return unit ? `${obj.value} ${unit}` : String(obj.value);
      }
    }
    if (typeof val === "number" && Number.isFinite(val)) {
      const unit = hasUnits ? field.defaultUnit || field.units![0] || "" : "";
      return unit ? `${val} ${unit}` : String(val);
    }
    return String(val);
  }
  if (field.type === "boolean") {
    return val ? "да" : "нет";
  }
  if (field.type === "image") {
    if (Array.isArray(val)) {
      return val.length > 0 ? `${val.length} фото` : null;
    }
    return null;
  }
  if (field.type === "relation") {
    const relId = Number(val);
    if (!Number.isFinite(relId)) return null;
    if (field.targetCollectionSlug && relationLookup) {
      const targetName = relationLookup
        .get(field.targetCollectionSlug)
        ?.get(relId);
      if (targetName) return `${targetName} [#${relId}]`;
    }
    return `#${relId}`;
  }
  return String(val);
}

function formatItemLine(
  item: CollectionItem,
  collection: Collection,
  relationLookup?: Map<string, Map<number, string>>,
): string {
  const parts: string[] = [];
  for (const field of collection.fields) {
    const formatted = formatFieldValue(
      item.values[field.key],
      field,
      relationLookup,
    );
    if (formatted !== null) {
      parts.push(`${field.label}: ${formatted}`);
    }
  }
  const details = parts.length > 0 ? ` (${parts.join(", ")})` : "";
  return `• [#${item.id}] ${item.name}${details} [обновил: ${item.updated_by}]`;
}

function buildRelationLookup(
  collection: Collection,
): Map<string, Map<number, string>> {
  const lookup = new Map<string, Map<number, string>>();
  for (const f of collection.fields) {
    if (
      f.type === "relation" &&
      f.targetCollectionSlug &&
      !lookup.has(f.targetCollectionSlug)
    ) {
      const targetCol = resolveCollection(f.targetCollectionSlug);
      if (targetCol) {
        const itemsMap = new Map<number, string>();
        for (const it of listCollectionItems(targetCol.id)) {
          itemsMap.set(it.id, it.name);
        }
        lookup.set(f.targetCollectionSlug, itemsMap);
      }
    }
  }
  return lookup;
}

function formatEvaluatedOutput(
  col: Collection,
  evaluated: EvaluatedCollection,
): string {
  const lines: string[] = [`Результат скриптов для «${col.name}»:`];

  if (evaluated.sidebarBadge) {
    lines.push(
      `Бейдж в меню: ${evaluated.sidebarBadge.count} (тон: ${evaluated.sidebarBadge.tone})`,
    );
  }

  if (evaluated.scriptErrors.length > 0) {
    lines.push("");
    lines.push(`Ошибки скриптов (${evaluated.scriptErrors.length}):`);
    for (const err of evaluated.scriptErrors) {
      lines.push(`• [${err.scriptName}] ${err.error}`);
    }
  }

  if (evaluated.alerts.length > 0) {
    lines.push("");
    lines.push("Предупреждения:");
    for (const a of evaluated.alerts) {
      lines.push(`• [${a.tone}] ${a.message}`);
    }
  }

  if (evaluated.widgets.length > 0) {
    lines.push("");
    lines.push(`Виджеты (${evaluated.widgets.length}):`);
    for (let i = 0; i < evaluated.widgets.length; i += 1) {
      const w = evaluated.widgets[i];
      if (!w) continue;
      const subtitle = w.subtitle ? ` — ${w.subtitle}` : "";
      const specs =
        w.specs && w.specs.length > 0 ? ` [${w.specs.join(", ")}]` : "";
      lines.push(`${i + 1}. ${w.title}${subtitle}${specs}`);
      if (w.body) lines.push(`   ${w.body}`);
      if (w.items && w.items.length > 0) {
        lines.push(`   Позиции: ${w.items.join(", ")}`);
      }
      if (w.warnings && w.warnings.length > 0) {
        for (const warn of w.warnings) {
          lines.push(`   ⚠️ ${warn}`);
        }
      }
      if (w.action) {
        lines.push(
          `   Действие: «${w.action.label}» (${w.action.ops.length} опер.)`,
        );
      }
    }
  }

  const badgeEntries = Object.entries(evaluated.rowBadges);
  if (badgeEntries.length > 0) {
    const itemsById = new Map(
      listCollectionItems(col.id).map((i) => [i.id, i.name]),
    );
    lines.push("");
    lines.push(`Бейджи строк (${badgeEntries.length}):`);
    for (const [idStr, b] of badgeEntries) {
      const name = itemsById.get(Number(idStr)) ?? `#${idStr}`;
      lines.push(`• ${name}: [${b.tone}] ${b.label}`);
    }
  }

  if (evaluated.sections && evaluated.sections.length > 0) {
    lines.push("");
    lines.push(
      `Секции: ${evaluated.sections.map((s) => `${s.title} (${s.itemIds.length})`).join(", ")}`,
    );
  }

  if (
    !evaluated.sidebarBadge &&
    evaluated.scriptErrors.length === 0 &&
    evaluated.alerts.length === 0 &&
    evaluated.widgets.length === 0 &&
    badgeEntries.length === 0 &&
    !evaluated.sections
  ) {
    lines.push(
      "Скрипты не вернули активных бейджей, предупреждений или виджетов.",
    );
  }

  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// 1-3: Collection & Schema Tools
// ---------------------------------------------------------------------------

export function listCollectionsTool(): ToolOutcome {
  const collections = listCollections();
  if (collections.length === 0) {
    return {
      text: "Коллекций пока нет.",
      summary: "Просмотрены коллекции (пусто)",
    };
  }

  const lines: string[] = [`Коллекции дома (${collections.length}):`];
  for (const col of collections) {
    const items = listCollectionItems(col.id);
    const scripts = listCollectionScripts(col.id);
    const views = listCollectionViews(col.id);
    const enabledCount = scripts.filter((s) => s.enabled).length;

    lines.push("");
    lines.push(
      `• ${col.name} (slug: "${col.slug}", id: ${col.id}${col.icon ? `, icon: "${col.icon}"` : ""}, записей: ${items.length}, скриптов: ${enabledCount}/${scripts.length}, представлений: ${views.length})`,
    );
    if (col.fields.length === 0) {
      lines.push("  Поля: только название (name)");
    } else {
      for (const f of col.fields) {
        const extra: string[] = [`type: ${f.type}`];
        if (f.options && f.options.length > 0)
          extra.push(`options: [${f.options.join(", ")}]`);
        if (f.units && f.units.length > 0)
          extra.push(`units: [${f.units.join(", ")}]`);
        if (f.defaultUnit) extra.push(`defaultUnit: ${f.defaultUnit}`);
        if (f.step) extra.push(`step: ${f.step}`);
        if (f.stepper) extra.push("stepper: true");
        if (f.targetCollectionSlug)
          extra.push(`targetCollectionSlug: ${f.targetCollectionSlug}`);
        extra.push(f.showInList ? "в списке" : "в карточке");
        lines.push(`  - ${f.key} ("${f.label}"): ${extra.join(", ")}`);
      }
    }
  }

  return {
    text: lines.join("\n"),
    summary: `Просмотрена структура коллекций (${collections.length})`,
  };
}

export function createCollectionTool(args: {
  name: string;
  slug?: string | undefined;
  icon?: string | undefined;
  fields?: unknown;
}): ToolOutcome {
  const name = args.name.trim();
  if (!name) {
    return {
      text: "Ошибка: укажите название коллекции (name).",
      summary: "Ошибка create_collection (нет name)",
      isError: true,
    };
  }

  const rawFields = args.fields ?? [];
  const { fields, error } = sanitizeFields(rawFields);
  if (error) {
    return {
      text: `Ошибка в схеме полей: ${error}`,
      summary: `Ошибка create_collection: ${error}`,
      isError: true,
    };
  }

  const created = createCollectionRecord({
    name,
    slug: args.slug,
    icon: args.icon,
    fields,
  });
  return {
    text: `Создана коллекция «${created.name}» (slug: "${created.slug}", id: ${created.id}${created.icon ? `, icon: "${created.icon}"` : ""}, полей: ${created.fields.length}).`,
    summary: `Создана коллекция: ${created.name} (${created.slug})`,
  };
}

export function addCollectionFieldTool(args: {
  collection: string;
  label: string;
  type: string;
  key?: string | undefined;
  showInList?: boolean | undefined;
  required?: boolean | undefined;
  options?: string[] | undefined;
  units?: string[] | undefined;
  defaultUnit?: string | undefined;
  step?: number | undefined;
  stepper?: boolean | undefined;
  targetCollectionSlug?: string | undefined;
}): ToolOutcome {
  const col = resolveCollection(args.collection);
  if (!col) {
    return {
      text: `Коллекция «${args.collection}» не найдена.`,
      summary: `Не найдена коллекция: ${args.collection}`,
      isError: true,
    };
  }

  const { fields, error } = sanitizeFields([
    ...col.fields,
    {
      key: args.key,
      label: args.label,
      type: args.type,
      showInList: args.showInList ?? true,
      required: args.required,
      options: args.options,
      units: args.units,
      defaultUnit: args.defaultUnit,
      step: args.step,
      stepper: args.stepper,
      targetCollectionSlug: args.targetCollectionSlug,
    },
  ]);

  if (error) {
    return {
      text: `Ошибка добавления поля: ${error}`,
      summary: `Ошибка add_collection_field: ${error}`,
      isError: true,
    };
  }

  const updated = updateCollectionRecord(col.id, { fields });
  const addedField = updated?.fields[updated.fields.length - 1];
  return {
    text: `В коллекцию «${col.name}» добавлено поле «${addedField?.label}» (key: ${addedField?.key}, type: ${addedField?.type}).`,
    summary: `Добавлено поле в ${col.name}: ${addedField?.label}`,
  };
}

// ---------------------------------------------------------------------------
// 4-7: Collection Items Tools
// ---------------------------------------------------------------------------

export function listItemsTool(args: {
  collection: string;
  search?: string | undefined;
}): ToolOutcome {
  const col = resolveCollection(args.collection);
  if (!col) {
    return {
      text: `Коллекция «${args.collection}» не найдена.`,
      summary: `Не найдена коллекция: ${args.collection}`,
      isError: true,
    };
  }

  let items = listCollectionItems(col.id);
  const searchNorm = args.search ? normalizeRu(args.search) : "";
  if (searchNorm) {
    items = items.filter((item) => {
      if (normalizeRu(item.name).includes(searchNorm)) return true;
      return Object.values(item.values).some(
        (v) => typeof v === "string" && normalizeRu(v).includes(searchNorm),
      );
    });
  }

  if (items.length === 0) {
    return {
      text: `В коллекции «${col.name}» подходящих записей не найдено.`,
      summary: `Просмотрена коллекция ${col.name} (пусто)`,
    };
  }

  const relLookup = buildRelationLookup(col);
  const lines = items.map((item) => formatItemLine(item, col, relLookup));
  return {
    text: `${col.name} (${items.length}):\n${lines.join("\n")}`,
    summary: `Просмотрено: ${col.name} (${items.length})`,
  };
}

export function upsertItemTool(
  args: {
    collection: string;
    name: string;
    values?: Record<string, unknown>;
  },
  userName: string,
): ToolOutcome {
  const col = resolveCollection(args.collection);
  if (!col) {
    return {
      text: `Коллекция «${args.collection}» не найдена.`,
      summary: `Не найдена коллекция: ${args.collection}`,
      isError: true,
    };
  }

  const name = args.name.trim();
  if (!name) {
    return {
      text: "Ошибка: укажите название элемента (name).",
      summary: "Ошибка upsert_item (нет name)",
      isError: true,
    };
  }

  const incomingValues =
    args.values &&
    typeof args.values === "object" &&
    !Array.isArray(args.values)
      ? { ...args.values }
      : {};

  const existingItems = listCollectionItems(col.id);
  const normalizedName = normalizeExact(name);
  const existing =
    existingItems.find((i) => normalizeExact(i.name) === normalizedName) ??
    null;
  const relLookup = buildRelationLookup(col);

  if (existing) {
    const updated = updateCollectionItemRecord({
      collection: col,
      item: existing,
      values: incomingValues,
      updatedBy: userName,
    });

    return {
      text: `Обновлено в «${col.name}»: ${formatItemLine(updated, col, relLookup)}`,
      summary: `Обновлено в ${col.name}: ${updated.name}`,
    };
  }

  const created = createCollectionItemRecord({
    collection: col,
    name,
    values: incomingValues,
    updatedBy: userName,
  });

  return {
    text: `Добавлено в «${col.name}»: ${formatItemLine(created, col, relLookup)}`,
    summary: `Добавлено в ${col.name}: ${created.name}`,
  };
}

export function adjustNumberFieldTool(
  args: {
    collection: string;
    id?: number | undefined;
    name?: string | undefined;
    field_key: string;
    delta: number;
    remove_if_empty?: boolean | undefined;
  },
  userName: string,
): ToolOutcome {
  const col = resolveCollection(args.collection);
  if (!col) {
    return {
      text: `Коллекция «${args.collection}» не найдена.`,
      summary: `Не найдена коллекция: ${args.collection}`,
      isError: true,
    };
  }

  const field = col.fields.find(
    (f) => f.key === args.field_key && f.type === "number",
  );
  if (!field) {
    return {
      text: `Числовое поле «${args.field_key}» не найдено в коллекции «${col.name}».`,
      summary: `Поле ${args.field_key} не найдено в ${col.name}`,
      isError: true,
    };
  }

  const items = listCollectionItems(col.id);
  const existing = findItemByIdOrName(items, args.id, args.name);
  const label = args.name?.trim() || `#${args.id ?? "?"}`;
  if (!existing) {
    return {
      text: `Запись «${label}» не найдена в коллекции «${col.name}».`,
      summary: `Не найдено в ${col.name}: ${label}`,
      isError: true,
    };
  }

  const current = extractNumericValue(existing, field);
  const currentVal = current?.value ?? 0;
  const hasUnits = Array.isArray(field.units) && field.units.length > 0;
  const unit = hasUnits
    ? current?.unit || field.defaultUnit || field.units![0] || "шт"
    : null;
  const nextVal = Number((currentVal + args.delta).toFixed(2));
  const shouldRemove = args.remove_if_empty === true;

  if (nextVal <= 0 && shouldRemove) {
    deleteCollectionItemRecord(col.id, existing.id);
    return {
      text: `Запись «${existing.name}» в «${col.name}» достигла ${nextVal} и удалена.`,
      summary: `Удалено (<=0) в ${col.name}: ${existing.name}`,
    };
  }

  const clampedVal = Math.max(0, nextVal);
  const nextFieldVal =
    hasUnits && unit ? { value: clampedVal, unit } : clampedVal;

  const updated = updateCollectionItemRecord({
    collection: col,
    item: existing,
    values: { [field.key]: nextFieldVal },
    updatedBy: userName,
  });

  const displayUnit = hasUnits && unit ? ` ${unit}` : "";
  return {
    text: `Обновлено в «${col.name}»: ${updated.name}, ${field.label}: ${clampedVal}${displayUnit}.`,
    summary: `${updated.name} (${field.key}): ${clampedVal}${displayUnit}`,
  };
}

export function removeItemTool(args: {
  collection: string;
  id?: number | undefined;
  name?: string | undefined;
}): ToolOutcome {
  const col = resolveCollection(args.collection);
  if (!col) {
    return {
      text: `Коллекция «${args.collection}» не найдена.`,
      summary: `Не найдена коллекция: ${args.collection}`,
      isError: true,
    };
  }

  const items = listCollectionItems(col.id);
  const existing = findItemByIdOrName(items, args.id, args.name);
  const label = args.name?.trim() || `#${args.id ?? "?"}`;
  if (!existing) {
    return {
      text: `Запись «${label}» не найдена в коллекции «${col.name}».`,
      summary: `Не найдено в ${col.name}: ${label}`,
      isError: true,
    };
  }

  deleteCollectionItemRecord(col.id, existing.id);
  return {
    text: `Удалено из «${col.name}»: ${existing.name}.`,
    summary: `Удалено из ${col.name}: ${existing.name}`,
  };
}

// ---------------------------------------------------------------------------
// 8-9: Photo / Image Tools
// ---------------------------------------------------------------------------

const MAX_MCP_IMAGES_PER_CALL = 6;

export function getItemImagesTool(args: {
  collection: string;
  name?: string | undefined;
  id?: number | undefined;
  field_key?: string | undefined;
}): ToolOutcome {
  const col = resolveCollection(args.collection);
  if (!col) {
    return {
      text: `Коллекция «${args.collection}» не найдена.`,
      summary: `Не найдена коллекция: ${args.collection}`,
      isError: true,
    };
  }

  if (args.id === undefined && (!args.name || !args.name.trim())) {
    return {
      text: "Ошибка: укажите id или name записи.",
      summary: "Ошибка get_item_images (нет id/name)",
      isError: true,
    };
  }

  const items = listCollectionItems(col.id);
  const item = findItemByIdOrName(items, args.id, args.name);
  const label = args.name?.trim() || `#${args.id ?? "?"}`;
  if (!item) {
    return {
      text: `Запись «${label}» не найдена в коллекции «${col.name}».`,
      summary: `Не найдено в ${col.name}: ${label}`,
      isError: true,
    };
  }

  let imageFields = col.fields.filter((f) => f.type === "image");
  if (args.field_key && args.field_key.trim()) {
    const targetKey = args.field_key.trim();
    const matched = imageFields.find((f) => f.key === targetKey);
    if (!matched) {
      return {
        text: `Поле фотографий «${targetKey}» не найдено в коллекции «${col.name}».`,
        summary: `Поле ${targetKey} не найдено в ${col.name}`,
        isError: true,
      };
    }
    imageFields = [matched];
  }

  if (imageFields.length === 0) {
    return {
      text: `В коллекции «${col.name}» нет полей типа «image».`,
      summary: `В ${col.name} нет фотополей`,
    };
  }

  const attachments: Array<{
    field: FieldDefinition;
    attachment: ImageAttachment;
  }> = [];
  for (const field of imageFields) {
    const raw = item.values[field.key];
    if (!Array.isArray(raw)) continue;
    for (const entry of raw) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      const att = entry as Partial<ImageAttachment>;
      if (typeof att.id === "string" && att.id.trim()) {
        attachments.push({
          field,
          attachment: {
            id: att.id.trim(),
            url:
              typeof att.url === "string"
                ? att.url
                : `/api/uploads/${att.id.trim()}`,
            filename:
              typeof att.filename === "string" ? att.filename : att.id.trim(),
            mimeType:
              typeof att.mimeType === "string" ? att.mimeType : "image/jpeg",
            size: typeof att.size === "number" ? att.size : 0,
            uploadedAt:
              typeof att.uploadedAt === "string" ? att.uploadedAt : "",
          },
        });
      }
    }
  }

  if (attachments.length === 0) {
    return {
      text: `У записи «${item.name}» в коллекции «${col.name}» пока нет фотографий.`,
      summary: `Фотографии ${item.name}: нет фото`,
    };
  }

  const selected = attachments.slice(0, MAX_MCP_IMAGES_PER_CALL);
  const imageBlocks: McpContentBlock[] = [];
  const loadedDescriptions: string[] = [];
  let missingCount = 0;

  for (const { field, attachment } of selected) {
    const loaded = readUploadAsBase64(attachment.id);
    if (!loaded) {
      missingCount += 1;
      continue;
    }
    imageBlocks.push({
      type: "image",
      data: loaded.dataBase64,
      mimeType: loaded.mimeType,
    });
    const kb =
      attachment.size > 0
        ? `, ${Math.max(1, Math.round(attachment.size / 1024))} КБ`
        : "";
    loadedDescriptions.push(
      `• ${field.label} (${field.key}): ${attachment.filename} [${attachment.id}${kb}]`,
    );
  }

  const lines: string[] = [
    `Фотографии для «${item.name}» (коллекция «${col.name}»): показано ${imageBlocks.length} из ${attachments.length}.`,
    ...loadedDescriptions,
  ];
  if (attachments.length > MAX_MCP_IMAGES_PER_CALL) {
    lines.push(
      `Примечание: показано максимум ${MAX_MCP_IMAGES_PER_CALL} фото за один вызов (используйте field_key для фильтрации).`,
    );
  }
  if (missingCount > 0) {
    lines.push(`Не найдено на диске файлов: ${missingCount}.`);
  }

  const summaryText = lines.join("\n");
  return {
    text: summaryText,
    summary: `Загружено фото для ${item.name}: ${imageBlocks.length} шт.`,
    content: [{ type: "text", text: summaryText }, ...imageBlocks],
  };
}

export function uploadImageTool(args: {
  data_base64: string;
  mime_type: string;
  filename?: string | undefined;
}): ToolOutcome {
  const res = saveBase64Upload({
    dataBase64: args.data_base64,
    mimeType: args.mime_type,
    filename: args.filename,
  });

  if (!res.ok) {
    return {
      text: `Ошибка загрузки изображения: ${res.error}`,
      summary: `Ошибка upload_image: ${res.error}`,
      isError: true,
    };
  }

  return {
    text: JSON.stringify(res.attachment, null, 2),
    summary: `Загружено фото через MCP: ${res.attachment.filename} (${res.attachment.id})`,
  };
}

// ---------------------------------------------------------------------------
// 10-15: Scripts & Universal Summary Tools
// ---------------------------------------------------------------------------

export function listScriptsTool(args: { collection: string }): ToolOutcome {
  const col = resolveCollection(args.collection);
  if (!col) {
    return {
      text: `Коллекция «${args.collection}» не найдена.`,
      summary: `Не найдена коллекция: ${args.collection}`,
      isError: true,
    };
  }

  const scripts = listCollectionScripts(col.id);
  if (scripts.length === 0) {
    return {
      text: `В коллекции «${col.name}» пока нет скриптов.`,
      summary: `Скрипты ${col.name}: пусто`,
    };
  }

  const blocks: string[] = [
    `Скрипты коллекции «${col.name}» (${scripts.length}):`,
  ];
  for (const s of scripts) {
    blocks.push("");
    blocks.push(
      `• [#${s.id}] ${s.name} (${s.enabled ? "включён" : "выключен"})`,
    );
    blocks.push("```ts");
    blocks.push(s.code);
    blocks.push("```");
  }

  return {
    text: blocks.join("\n"),
    summary: `Просмотрены скрипты ${col.name} (${scripts.length})`,
  };
}

export function saveScriptTool(args: {
  collection: string;
  name: string;
  code: string;
  enabled?: boolean | undefined;
}): ToolOutcome {
  const col = resolveCollection(args.collection);
  if (!col) {
    return {
      text: `Коллекция «${args.collection}» не найдена.`,
      summary: `Не найдена коллекция: ${args.collection}`,
      isError: true,
    };
  }

  const name = args.name.trim();
  if (!name) {
    return {
      text: "Ошибка: укажите название скрипта (name).",
      summary: "Ошибка save_script (нет name)",
      isError: true,
    };
  }

  if (typeof args.code !== "string" || !args.code.trim()) {
    return {
      text: "Ошибка: укажите код скрипта (code).",
      summary: "Ошибка save_script (нет code)",
      isError: true,
    };
  }

  // Test before saving so syntax/runtime/timeout errors are caught!
  const testRun = testScriptCode(col, args.code);
  if (!testRun.ok) {
    return {
      text: `Скрипт «${name}» не сохранён — ошибка при проверке (${testRun.durationMs} мс): ${testRun.error}`,
      summary: `Ошибка проверки скрипта ${name}: ${testRun.error}`,
      isError: true,
    };
  }

  const existingScripts = listCollectionScripts(col.id);
  const normName = normalizeExact(name);
  const existing =
    existingScripts.find((s) => normalizeExact(s.name) === normName) ?? null;

  if (existing) {
    const updated = updateCollectionScriptRecord(existing.id, {
      name,
      code: args.code,
      enabled: args.enabled,
    })!;
    return {
      text: `Скрипт «${updated.name}» [#${updated.id}] в «${col.name}» обновлён и проверен (${testRun.durationMs} мс, ${updated.enabled ? "включён" : "выключен"}).`,
      summary: `Обновлён скрипт ${col.name}: ${updated.name}`,
    };
  }

  const created = createCollectionScriptRecord({
    collectionId: col.id,
    name,
    code: args.code,
    enabled: args.enabled ?? true,
  });

  return {
    text: `Скрипт «${created.name}» [#${created.id}] создан в «${col.name}» и проверен (${testRun.durationMs} мс).`,
    summary: `Создан скрипт ${col.name}: ${created.name}`,
  };
}

export function deleteScriptTool(args: {
  collection: string;
  id?: number | undefined;
  name?: string | undefined;
}): ToolOutcome {
  const col = resolveCollection(args.collection);
  if (!col) {
    return {
      text: `Коллекция «${args.collection}» не найдена.`,
      summary: `Не найдена коллекция: ${args.collection}`,
      isError: true,
    };
  }

  const scripts = listCollectionScripts(col.id);
  const target = findItemByIdOrName(scripts, args.id, args.name);
  const label = args.name?.trim() || `#${args.id ?? "?"}`;
  if (!target) {
    return {
      text: `Скрипт «${label}» не найден в коллекции «${col.name}».`,
      summary: `Скрипт не найден в ${col.name}: ${label}`,
      isError: true,
    };
  }

  deleteCollectionScriptRecord(col.id, target.id);
  return {
    text: `Удалён скрипт «${target.name}» [#${target.id}] из «${col.name}».`,
    summary: `Удалён скрипт ${col.name}: ${target.name}`,
  };
}

export function testScriptTool(args: {
  collection: string;
  code: string;
}): ToolOutcome {
  const col = resolveCollection(args.collection);
  if (!col) {
    return {
      text: `Коллекция «${args.collection}» не найдена.`,
      summary: `Не найдена коллекция: ${args.collection}`,
      isError: true,
    };
  }

  const testRun = testScriptCode(col, args.code);
  if (!testRun.ok || !testRun.result) {
    return {
      text: `Ошибка выполнения скрипта (${testRun.durationMs} мс): ${testRun.error}`,
      summary: `Тест скрипта ${col.name}: ошибка`,
      isError: true,
    };
  }

  return {
    text: `Тест выполнен успешно (${testRun.durationMs} мс).\n\n${formatEvaluatedOutput(col, testRun.result)}`,
    summary: `Тест скрипта ${col.name}: ОК (${testRun.durationMs} мс)`,
  };
}

export function runCollectionScriptsTool(args: {
  collection: string;
}): ToolOutcome {
  const col = resolveCollection(args.collection);
  if (!col) {
    return {
      text: `Коллекция «${args.collection}» не найдена.`,
      summary: `Не найдена коллекция: ${args.collection}`,
      isError: true,
    };
  }

  const scripts = listCollectionScripts(col.id);
  const ctxData = buildScriptContextData();
  const evaluated = evaluateCollectionScripts(col, scripts, ctxData);

  return {
    text: formatEvaluatedOutput(col, evaluated),
    summary: `Выполнены скрипты ${col.name} (виджетов: ${evaluated.widgets.length}, ошибок: ${evaluated.scriptErrors.length})`,
  };
}

export function getHouseholdSummaryTool(): ToolOutcome {
  const ctxData = buildScriptContextData();
  const collections = ctxData.allCollections;

  if (collections.length === 0) {
    return {
      text: "Сводка по дому: коллекций пока нет.",
      summary: "Запрошена сводка по дому (пусто)",
    };
  }

  const lines: string[] = ["Сводка по дому (Hearth):"];
  const alertLines: string[] = [];

  for (const col of collections) {
    const items = ctxData.itemsByCollectionId.get(col.id) ?? [];
    const scripts = listCollectionScripts(col.id);
    const evaluated = evaluateCollectionScripts(col, scripts, ctxData);

    const badgeText = evaluated.sidebarBadge
      ? `, бейдж: ${evaluated.sidebarBadge.count} (${evaluated.sidebarBadge.tone})`
      : "";
    const widgetText =
      evaluated.widgets.length > 0
        ? `, виджетов: ${evaluated.widgets.length}`
        : "";
    const errorText =
      evaluated.scriptErrors.length > 0
        ? `, ошибок скриптов: ${evaluated.scriptErrors.length}`
        : "";

    lines.push(
      `• ${col.name} (${col.slug}): ${items.length} поз.${badgeText}${widgetText}${errorText}`,
    );

    for (const a of evaluated.alerts) {
      alertLines.push(`• [${col.name}] ${a.message}`);
    }
    for (const [itemIdStr, b] of Object.entries(evaluated.rowBadges)) {
      if (b.tone === "danger" || b.tone === "warn") {
        const item = items.find((i) => i.id === Number(itemIdStr));
        if (item) {
          alertLines.push(`• [${col.name}] ${item.name}: ${b.label}`);
        }
      }
    }
  }

  if (alertLines.length > 0) {
    lines.push("");
    lines.push("Активные уведомления и статусы:");
    lines.push(...alertLines);
  }

  return {
    text: lines.join("\n"),
    summary: `Запрошена сводка по дому (${collections.length} коллекц.)`,
  };
}

// ---------------------------------------------------------------------------
// 16-18: Custom Views Tools
// ---------------------------------------------------------------------------

/** List all saved views for a collection with id, name, layout, config, and sort_order. */
export function listViewsTool(args: { collection: string }): ToolOutcome {
  const col = resolveCollection(args.collection);
  if (!col) {
    return {
      text: `Коллекция «${args.collection}» не найдена.`,
      summary: `Не найдена коллекция: ${args.collection}`,
      isError: true,
    };
  }

  const views = listCollectionViews(col.id);
  if (views.length === 0) {
    return {
      text: `В коллекции «${col.name}» пока нет сохранённых представлений.`,
      summary: `Представления ${col.name}: пусто`,
    };
  }

  const lines: string[] = [
    `Представления коллекции «${col.name}» (${views.length}):`,
  ];
  for (const v of views) {
    lines.push(
      `• [#${v.id}] ${v.name} (layout: ${v.layout}, sort_order: ${v.sort_order}, автор: ${v.created_by || "—"})`,
    );
    lines.push(`  config: ${JSON.stringify(v.config)}`);
  }

  return {
    text: lines.join("\n"),
    summary: `Просмотрены представления ${col.name} (${views.length})`,
  };
}

/** Create or update a custom view for a collection (matched by viewId or exact case-insensitive name). */
export function saveViewTool(
  args: {
    collection: string;
    viewId?: number | undefined;
    name: string;
    layout?: string | undefined;
    groupBy?: string | null | undefined;
    sortBy?: string | null | undefined;
    sortDir?: string | undefined;
    filters?: unknown;
    visibleFields?: string[] | null | undefined;
    attentionOnly?: boolean | undefined;
  },
  userName: string,
): ToolOutcome {
  const col = resolveCollection(args.collection);
  if (!col) {
    return {
      text: `Коллекция «${args.collection}» не найдена.`,
      summary: `Не найдена коллекция: ${args.collection}`,
      isError: true,
    };
  }

  const name = args.name.trim();
  if (!name) {
    return {
      text: "Ошибка: укажите название представления (name).",
      summary: "Ошибка save_view (нет name)",
      isError: true,
    };
  }
  if (name.length > 64) {
    return {
      text: "Ошибка: название представления не должно превышать 64 символов.",
      summary: "Ошибка save_view (длинное name)",
      isError: true,
    };
  }

  let existing = null;
  if (args.viewId !== undefined) {
    existing = getCollectionViewById(col.id, args.viewId);
    if (!existing) {
      return {
        text: `Представление #${args.viewId} не найдено в коллекции «${col.name}».`,
        summary: `Представление #${args.viewId} не найдено в ${col.name}`,
        isError: true,
      };
    }
  } else {
    const normName = normalizeExact(name);
    existing =
      listCollectionViews(col.id).find(
        (v) => normalizeExact(v.name) === normName,
      ) ?? null;
  }

  const baseConfig = existing
    ? existing.config
    : {
        groupBy: null,
        sortBy: null,
        sortDir: "asc",
        filters: [],
        visibleFields: null,
        attentionOnly: false,
      };

  const mergedConfig = sanitizeViewConfig(
    {
      groupBy: args.groupBy !== undefined ? args.groupBy : baseConfig.groupBy,
      sortBy: args.sortBy !== undefined ? args.sortBy : baseConfig.sortBy,
      sortDir: args.sortDir !== undefined ? args.sortDir : baseConfig.sortDir,
      filters: args.filters !== undefined ? args.filters : baseConfig.filters,
      visibleFields:
        args.visibleFields !== undefined
          ? args.visibleFields
          : baseConfig.visibleFields,
      attentionOnly:
        args.attentionOnly !== undefined
          ? args.attentionOnly
          : baseConfig.attentionOnly,
    },
    col.fields,
  );

  const layout =
    args.layout !== undefined
      ? sanitizeViewLayout(args.layout)
      : existing
        ? existing.layout
        : "list";

  if (existing) {
    const updated = updateCollectionViewRecord(col.id, existing.id, {
      name,
      layout,
      config: mergedConfig,
    })!;
    return {
      text: `Представление «${updated.name}» [#${updated.id}] в «${col.name}» обновлено (layout: ${updated.layout}).\nconfig: ${JSON.stringify(updated.config)}`,
      summary: `Обновлено представление ${col.name}: ${updated.name}`,
    };
  }

  const created = createCollectionViewRecord({
    collectionId: col.id,
    name,
    layout,
    config: mergedConfig,
    createdBy: userName,
  });

  return {
    text: `Создано представление «${created.name}» [#${created.id}] в «${col.name}» (layout: ${created.layout}).\nconfig: ${JSON.stringify(created.config)}`,
    summary: `Создано представление ${col.name}: ${created.name}`,
  };
}

/** Delete a custom view from a collection by viewId or exact case-insensitive name. */
export function deleteViewTool(args: {
  collection: string;
  viewId?: number | undefined;
  name?: string | undefined;
}): ToolOutcome {
  const col = resolveCollection(args.collection);
  if (!col) {
    return {
      text: `Коллекция «${args.collection}» не найдена.`,
      summary: `Не найдена коллекция: ${args.collection}`,
      isError: true,
    };
  }

  const trimmedName = typeof args.name === "string" ? args.name.trim() : "";
  if (args.viewId === undefined && !trimmedName) {
    return {
      text: "Ошибка: укажите viewId или name представления для удаления.",
      summary: "Ошибка delete_view (нет viewId/name)",
      isError: true,
    };
  }

  let target = null;
  if (args.viewId !== undefined) {
    target = getCollectionViewById(col.id, args.viewId);
  } else if (trimmedName) {
    const normName = normalizeExact(trimmedName);
    target =
      listCollectionViews(col.id).find(
        (v) => normalizeExact(v.name) === normName,
      ) ?? null;
  }

  const label = trimmedName || `#${args.viewId ?? "?"}`;
  if (!target) {
    return {
      text: `Представление «${label}» не найдено в коллекции «${col.name}».`,
      summary: `Представление не найдено в ${col.name}: ${label}`,
      isError: true,
    };
  }

  deleteCollectionViewRecord(col.id, target.id);
  return {
    text: `Удалено представление «${target.name}» [#${target.id}] из «${col.name}».`,
    summary: `Удалено представление ${col.name}: ${target.name}`,
  };
}
