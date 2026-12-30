import vm from "node:vm";
import {
  createCollectionItemRecord,
  db,
  deleteCollectionItemRecord,
  insertActionLog,
  listCollectionItems,
  listCollections,
  resolveCollection,
  todayIso,
  updateCollectionItemRecord,
} from "./db.js";
import type {
  Collection,
  CollectionItem,
  CollectionScript,
  EvaluatedCollection,
  NumberUnitValue,
  ScriptAction,
  ScriptBadge,
  ScriptOperation,
  ScriptSection,
  ScriptWidget,
} from "./types.js";

const SCRIPT_TIMEOUT_MS = 150;

const TONE_PRIORITY: Record<"neutral" | "warn" | "danger", number> = {
  neutral: 1,
  warn: 2,
  danger: 3,
};

const tsTranspiler = new Bun.Transpiler({
  loader: "ts",
  target: "browser",
});

const VM_RUNNER_SCRIPT = new vm.Script(
  `(function() {
    'use strict';
    const rawJson = __rawDataJson;
    const userCode = __userCode;
    delete globalThis.__rawDataJson;
    delete globalThis.__userCode;

    const __data = JSON.parse(rawJson);
    const __deepFreeze = (obj) => {
      if (obj && typeof obj === 'object') {
        Object.freeze(obj);
        const keys = Object.keys(obj);
        for (let i = 0; i < keys.length; i += 1) {
          __deepFreeze(obj[keys[i]]);
        }
      }
      return obj;
    };
    __deepFreeze(__data);

    const __todayParts = /^(\\d{4})-(\\d{2})-(\\d{2})$/.exec(__data.today);
    const __todayMs = __todayParts
      ? Date.UTC(Number(__todayParts[1]), Number(__todayParts[2]) - 1, Number(__todayParts[3]))
      : Date.now();

    const __daysUntil = (dateStr) => {
      if (typeof dateStr !== 'string') return null;
      const m = /^(\\d{4})-(\\d{2})-(\\d{2})/.exec(dateStr.trim());
      if (!m) return null;
      const targetMs = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
      return Math.round((targetMs - __todayMs) / 86400000);
    };

    const __getItems = (slugOrId) => {
      const key = String(slugOrId == null ? '' : slugOrId).trim().toLowerCase();
      if (!key) return __data.emptyList;
      return __data.itemsByRef[key] || __data.emptyList;
    };

    const __ops = Object.freeze({
      createItem: (collectionSlug, name, values) => ({
        type: 'create_item',
        collectionSlug,
        name,
        values: values && typeof values === 'object' ? values : {},
      }),
      updateItem: (collectionSlug, itemId, patch, name) => {
        const op = { type: 'update_item', collectionSlug, itemId };
        if (patch && typeof patch === 'object') op.patch = patch;
        if (typeof name === 'string' && name.trim()) op.name = name.trim();
        return op;
      },
      upsertItem: (collectionSlug, name, values, addToNumberField) => {
        const op = {
          type: 'upsert_item',
          collectionSlug,
          name,
          values: values && typeof values === 'object' ? values : {},
        };
        if (typeof addToNumberField === 'string' && addToNumberField.trim()) {
          op.addToNumberField = addToNumberField.trim();
        }
        return op;
      },
      deleteItem: (collectionSlug, itemId) => ({
        type: 'delete_item',
        collectionSlug,
        itemId,
      }),
    });

    const ctx = Object.freeze({
      collection: __data.collection,
      items: __data.items,
      allCollections: __data.allCollections,
      getItems: __getItems,
      today: __data.today,
      daysUntil: __daysUntil,
      ops: __ops,
    });

    let __definedScript = null;
    const defineScript = (fn) => {
      __definedScript = fn;
      return fn;
    };

    const __fn = new Function('ctx', 'defineScript', "'use strict';\\n" + userCode);
    let __res = __fn(ctx, defineScript);
    if (__res === undefined && typeof __definedScript === 'function') {
      __res = __definedScript(ctx);
    }
    if (__res === undefined || __res === null) return null;
    const __json = JSON.stringify(__res);
    return typeof __json === 'string' ? __json : null;
  })()`,
  { filename: "hearth-sandbox.js" },
);

/**
 * Transpile a TypeScript Hearth script module into executable sandbox JS.
 * Supports `export default function evaluate(ctx)`, `export function evaluate(ctx)`,
 * `export default defineScript(...)`, and `defineScript(...)`.
 */
function compileScriptToSandboxJs(source: string): string {
  const transpiled = tsTranspiler.transformSync(source);

  if (/^\s*import\s+/m.test(transpiled)) {
    throw new Error(
      "Импорты модулей в песочнице не поддерживаются — типы ScriptContext и ScriptResult уже глобальны.",
    );
  }

  const hasDefaultExport = /^([ \t]*)export\s+default\b/m.test(transpiled);
  const hasNamedEvaluate =
    /^([ \t]*)export\s+(?:function|const|let|var)\s+evaluate\b/m.test(
      transpiled,
    );
  const hasDefineScript = /\bdefineScript\s*\(/.test(transpiled);

  let js = transpiled.replace(
    /^([ \t]*)export\s+(?!default\b)(function|const|let|var|class)\b/gm,
    "$1$2",
  );

  if (hasDefaultExport) {
    js = js.replace(
      /^([ \t]*)export\s+default\s+/m,
      "$1const __hearthDefaultExport = ",
    );
    js +=
      '\nreturn typeof __hearthDefaultExport === "function" ? __hearthDefaultExport(ctx) : __hearthDefaultExport;';
    return js;
  }

  if (hasNamedEvaluate) {
    js += '\nif (typeof evaluate === "function") return evaluate(ctx);';
    return js;
  }

  if (hasDefineScript) {
    return js;
  }

  throw new Error(
    "Скрипт должен экспортировать функцию (export default function evaluate(ctx), export function evaluate(ctx) или defineScript).",
  );
}

function normalizeTone(
  raw: unknown,
  fallback: "danger" | "warn" | "neutral" = "neutral",
): "danger" | "warn" | "neutral" {
  if (raw === "danger" || raw === "warn" || raw === "neutral") return raw;
  return fallback;
}

function sanitizeOperation(raw: unknown): ScriptOperation | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const type = obj.type;
  const collectionSlug =
    typeof obj.collectionSlug === "string" ? obj.collectionSlug.trim() : "";
  if (!collectionSlug) return null;

  if (type === "create_item") {
    const name = typeof obj.name === "string" ? obj.name.trim() : "";
    if (!name) return null;
    const values =
      obj.values && typeof obj.values === "object" && !Array.isArray(obj.values)
        ? (obj.values as Record<string, unknown>)
        : {};
    return { type: "create_item", collectionSlug, name, values };
  }

  if (type === "update_item") {
    const itemId = Number(obj.itemId);
    if (!Number.isFinite(itemId) || itemId <= 0) return null;
    const op: ScriptOperation = {
      type: "update_item",
      collectionSlug,
      itemId: Math.floor(itemId),
    };
    if (
      obj.patch &&
      typeof obj.patch === "object" &&
      !Array.isArray(obj.patch)
    ) {
      op.patch = obj.patch as Record<string, unknown>;
    }
    if (typeof obj.name === "string" && obj.name.trim()) {
      op.name = obj.name.trim();
    }
    return op;
  }

  if (type === "upsert_item") {
    const name = typeof obj.name === "string" ? obj.name.trim() : "";
    if (!name) return null;
    const values =
      obj.values && typeof obj.values === "object" && !Array.isArray(obj.values)
        ? (obj.values as Record<string, unknown>)
        : {};
    const op: ScriptOperation = {
      type: "upsert_item",
      collectionSlug,
      name,
      values,
    };
    if (
      typeof obj.addToNumberField === "string" &&
      obj.addToNumberField.trim()
    ) {
      op.addToNumberField = obj.addToNumberField.trim();
    }
    return op;
  }

  if (type === "delete_item") {
    const itemId = Number(obj.itemId);
    if (!Number.isFinite(itemId) || itemId <= 0) return null;
    return { type: "delete_item", collectionSlug, itemId: Math.floor(itemId) };
  }

  return null;
}

function sanitizeAction(raw: unknown): ScriptAction | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const label = typeof obj.label === "string" ? obj.label.trim() : "";
  if (!label || !Array.isArray(obj.ops)) return undefined;
  const ops = obj.ops
    .map(sanitizeOperation)
    .filter((o): o is ScriptOperation => o !== null);
  const action: ScriptAction = { label, ops };
  if (typeof obj.logMessage === "string" && obj.logMessage.trim()) {
    action.logMessage = obj.logMessage.trim();
  }
  return action;
}

function sanitizeStringArray(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out = raw.map((x) => String(x)).filter((s) => s.length > 0);
  return out.length > 0 ? out : undefined;
}

function sanitizeWidget(raw: unknown, index: number): ScriptWidget | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const title = typeof obj.title === "string" ? obj.title.trim() : "";
  if (!title) return null;
  const id =
    typeof obj.id === "string" && obj.id.trim()
      ? obj.id.trim()
      : `widget-${index + 1}`;
  const widget: ScriptWidget = { id, title };
  if (typeof obj.subtitle === "string" && obj.subtitle.trim()) {
    widget.subtitle = obj.subtitle.trim();
  }
  const specs = sanitizeStringArray(obj.specs);
  if (specs) widget.specs = specs;
  if (typeof obj.body === "string" && obj.body.trim()) {
    widget.body = obj.body.trim();
  }
  const warnings = sanitizeStringArray(obj.warnings);
  if (warnings) widget.warnings = warnings;
  const items = sanitizeStringArray(obj.items);
  if (items) widget.items = items;
  const action = sanitizeAction(obj.action);
  if (action) widget.action = action;
  return widget;
}

function sanitizeSingleOutput(
  raw: unknown,
): Omit<EvaluatedCollection, "scriptErrors"> {
  const empty: Omit<EvaluatedCollection, "scriptErrors"> = {
    sidebarBadge: null,
    alerts: [],
    widgets: [],
    rowBadges: {},
    rowActions: {},
    sections: null,
    sortOrder: null,
  };

  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return empty;
  }

  const obj = raw as Record<string, unknown>;

  if (
    obj.sidebarBadge &&
    typeof obj.sidebarBadge === "object" &&
    !Array.isArray(obj.sidebarBadge)
  ) {
    const sb = obj.sidebarBadge as Record<string, unknown>;
    const count = Number(sb.count);
    if (Number.isFinite(count) && count > 0) {
      empty.sidebarBadge = {
        count: Math.floor(count),
        tone: normalizeTone(sb.tone, "neutral"),
      };
    }
  }

  if (Array.isArray(obj.alerts)) {
    for (const entry of obj.alerts) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      const a = entry as Record<string, unknown>;
      const message = typeof a.message === "string" ? a.message.trim() : "";
      if (!message) continue;
      empty.alerts.push({
        message,
        tone: normalizeTone(a.tone, "warn"),
      });
    }
  }

  if (Array.isArray(obj.widgets)) {
    obj.widgets.forEach((w, idx) => {
      const sanitized = sanitizeWidget(w, idx);
      if (sanitized) empty.widgets.push(sanitized);
    });
  }

  if (
    obj.rowBadges &&
    typeof obj.rowBadges === "object" &&
    !Array.isArray(obj.rowBadges)
  ) {
    for (const [key, val] of Object.entries(
      obj.rowBadges as Record<string, unknown>,
    )) {
      const itemId = Number(key);
      if (
        !Number.isFinite(itemId) ||
        !val ||
        typeof val !== "object" ||
        Array.isArray(val)
      ) {
        continue;
      }
      const b = val as Record<string, unknown>;
      const label = typeof b.label === "string" ? b.label.trim() : "";
      if (!label) continue;
      empty.rowBadges[itemId] = {
        label,
        tone: normalizeTone(b.tone, "neutral"),
      };
    }
  }

  if (
    obj.rowActions &&
    typeof obj.rowActions === "object" &&
    !Array.isArray(obj.rowActions)
  ) {
    for (const [key, val] of Object.entries(
      obj.rowActions as Record<string, unknown>,
    )) {
      const itemId = Number(key);
      if (!Number.isFinite(itemId)) continue;
      const action = sanitizeAction(val);
      if (action) empty.rowActions[itemId] = action;
    }
  }

  if (Array.isArray(obj.sections)) {
    const sections: ScriptSection[] = [];
    for (const entry of obj.sections) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      const s = entry as Record<string, unknown>;
      const title = typeof s.title === "string" ? s.title.trim() : "";
      if (!title || !Array.isArray(s.itemIds)) continue;
      const itemIds = s.itemIds
        .map((id) => Number(id))
        .filter((id) => Number.isFinite(id));
      sections.push({ title, itemIds });
    }
    empty.sections = sections;
  }

  if (Array.isArray(obj.sortOrder)) {
    empty.sortOrder = obj.sortOrder
      .map((id) => Number(id))
      .filter((id) => Number.isFinite(id));
  }

  return empty;
}

export interface ScriptExecutionContextData {
  allCollections: Collection[];
  itemsByCollectionId: Map<number, CollectionItem[]>;
  today: string;
}

export function buildScriptContextData(): ScriptExecutionContextData {
  const allCollections = listCollections();
  const itemsByCollectionId = new Map<number, CollectionItem[]>();
  for (const col of allCollections) {
    itemsByCollectionId.set(col.id, listCollectionItems(col.id));
  }
  return {
    allCollections,
    itemsByCollectionId,
    today: todayIso(),
  };
}

function buildSerializedContext(
  collection: Collection,
  ctxData: ScriptExecutionContextData,
): string {
  const items = ctxData.itemsByCollectionId.get(collection.id) ?? [];
  const itemsByRef: Record<string, CollectionItem[]> = {};
  for (const col of ctxData.allCollections) {
    const colItems = ctxData.itemsByCollectionId.get(col.id) ?? [];
    itemsByRef[String(col.id)] = colItems;
    itemsByRef[col.slug.toLowerCase()] = colItems;
    itemsByRef[col.name.trim().toLowerCase()] = colItems;
  }

  return JSON.stringify({
    collection,
    items,
    allCollections: ctxData.allCollections,
    itemsByRef,
    emptyList: [],
    today: ctxData.today,
  });
}

function executeInSandbox(
  serializedContext: string,
  code: string,
):
  | {
      ok: true;
      output: Omit<EvaluatedCollection, "scriptErrors">;
      durationMs: number;
    }
  | {
      ok: false;
      error: string;
      durationMs: number;
    } {
  const start = performance.now();
  try {
    const compiledJs = compileScriptToSandboxJs(code);
    const sandbox: Record<string, unknown> = {
      __rawDataJson: serializedContext,
      __userCode: compiledJs,
    };
    const rawResult = VM_RUNNER_SCRIPT.runInNewContext(sandbox, {
      timeout: SCRIPT_TIMEOUT_MS,
    }) as string | null;

    const durationMs = Math.round((performance.now() - start) * 100) / 100;
    const parsed =
      typeof rawResult === "string" ? (JSON.parse(rawResult) as unknown) : null;
    return {
      ok: true,
      output: sanitizeSingleOutput(parsed),
      durationMs,
    };
  } catch (err: unknown) {
    const durationMs = Math.round((performance.now() - start) * 100) / 100;
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      error: message,
      durationMs,
    };
  }
}

export function testScriptCode(
  collection: Collection,
  code: string,
  ctxData?: ScriptExecutionContextData,
): {
  ok: boolean;
  result?: EvaluatedCollection;
  error?: string;
  durationMs: number;
} {
  if (typeof code !== "string" || !code.trim()) {
    return {
      ok: false,
      error: "Код скрипта не может быть пустым.",
      durationMs: 0,
    };
  }

  const resolvedCtx = ctxData ?? buildScriptContextData();
  const serialized = buildSerializedContext(collection, resolvedCtx);
  const run = executeInSandbox(serialized, code);
  if (!run.ok) {
    return {
      ok: false,
      error: run.error,
      durationMs: run.durationMs,
    };
  }

  return {
    ok: true,
    result: {
      ...run.output,
      scriptErrors: [],
    },
    durationMs: run.durationMs,
  };
}

export function evaluateCollectionScripts(
  collection: Collection,
  scripts: CollectionScript[],
  ctxData?: ScriptExecutionContextData,
): EvaluatedCollection {
  const merged: EvaluatedCollection = {
    sidebarBadge: null,
    alerts: [],
    widgets: [],
    rowBadges: {},
    rowActions: {},
    sections: null,
    sortOrder: null,
    scriptErrors: [],
  };

  const enabledScripts = scripts.filter((s) => s.enabled);
  if (enabledScripts.length === 0) {
    return merged;
  }

  const resolvedCtx = ctxData ?? buildScriptContextData();
  const serialized = buildSerializedContext(collection, resolvedCtx);

  let badgeCount = 0;
  let badgeTone: "danger" | "warn" | "neutral" = "neutral";

  for (const script of enabledScripts) {
    const run = executeInSandbox(serialized, script.code);
    if (!run.ok) {
      merged.scriptErrors.push({
        scriptId: script.id,
        scriptName: script.name,
        error: run.error,
      });
      continue;
    }

    const out = run.output;
    if (out.sidebarBadge && out.sidebarBadge.count > 0) {
      badgeCount += out.sidebarBadge.count;
      if (TONE_PRIORITY[out.sidebarBadge.tone] > TONE_PRIORITY[badgeTone]) {
        badgeTone = out.sidebarBadge.tone;
      }
    }

    if (out.alerts.length > 0) {
      merged.alerts.push(...out.alerts);
    }
    if (out.widgets.length > 0) {
      merged.widgets.push(...out.widgets);
    }
    for (const [itemIdStr, badge] of Object.entries(out.rowBadges)) {
      merged.rowBadges[Number(itemIdStr)] = badge as ScriptBadge;
    }
    for (const [itemIdStr, action] of Object.entries(out.rowActions)) {
      merged.rowActions[Number(itemIdStr)] = action as ScriptAction;
    }
    if (out.sections !== null) {
      merged.sections = out.sections;
    }
    if (out.sortOrder !== null) {
      merged.sortOrder = out.sortOrder;
    }
  }

  if (badgeCount > 0) {
    merged.sidebarBadge = { count: badgeCount, tone: badgeTone };
  }

  return merged;
}

// ---------------------------------------------------------------------------
// Atomic Script Operation Executor
// ---------------------------------------------------------------------------

function normalizeExactName(text: string): string {
  return text.toLowerCase().replace(/ё/g, "е").trim().replace(/\s+/g, " ");
}

function readNumericFromUnknown(
  raw: unknown,
  fallbackUnit: string,
): { value: number; unit: string } | null {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return { value: raw, unit: fallbackUnit };
  }
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const obj = raw as Partial<NumberUnitValue>;
    const num = Number(obj.value);
    if (Number.isFinite(num)) {
      const unit =
        typeof obj.unit === "string" && obj.unit.trim()
          ? obj.unit.trim()
          : fallbackUnit;
      return { value: num, unit };
    }
  }
  if (
    typeof raw === "string" &&
    raw.trim() !== "" &&
    Number.isFinite(Number(raw))
  ) {
    return { value: Number(raw), unit: fallbackUnit };
  }
  return null;
}

export function runScriptOperations(
  rawOps: ScriptOperation[],
  userName: string,
  logMessage?: string | undefined,
): { ok: true; count: number; firstCollectionId: number | null } {
  const sanitizedOps = Array.isArray(rawOps)
    ? rawOps
        .map(sanitizeOperation)
        .filter((o): o is ScriptOperation => o !== null)
    : [];

  let appliedCount = 0;
  let firstCollectionId: number | null = null;

  db.exec("BEGIN IMMEDIATE");
  try {
    for (const op of sanitizedOps) {
      const col = resolveCollection(op.collectionSlug);
      if (!col) {
        throw new Error(`Коллекция «${op.collectionSlug}» не найдена`);
      }
      if (firstCollectionId === null) {
        firstCollectionId = col.id;
      }

      if (op.type === "create_item") {
        createCollectionItemRecord({
          collection: col,
          name: op.name,
          values: op.values,
          updatedBy: userName,
        });
        appliedCount += 1;
      } else if (op.type === "update_item") {
        const items = listCollectionItems(col.id);
        const existing = items.find((i) => i.id === op.itemId);
        if (!existing) {
          throw new Error(`Элемент #${op.itemId} не найден в «${col.name}»`);
        }
        updateCollectionItemRecord({
          collection: col,
          item: existing,
          name: op.name,
          values: op.patch,
          updatedBy: userName,
        });
        appliedCount += 1;
      } else if (op.type === "upsert_item") {
        const items = listCollectionItems(col.id);
        const targetNorm = normalizeExactName(op.name);
        const existing = items.find(
          (i) => normalizeExactName(i.name) === targetNorm,
        );

        if (existing) {
          const mergedValues: Record<string, unknown> = { ...op.values };
          if (op.addToNumberField) {
            const field = col.fields.find(
              (f) => f.key === op.addToNumberField && f.type === "number",
            );
            if (
              field &&
              Object.prototype.hasOwnProperty.call(op.values, field.key)
            ) {
              const hasUnits =
                Array.isArray(field.units) && field.units.length > 0;
              const defaultUnit = field.defaultUnit || field.units?.[0] || "шт";
              const cur = readNumericFromUnknown(
                existing.values[field.key],
                defaultUnit,
              );
              const inc = readNumericFromUnknown(
                op.values[field.key],
                cur?.unit || defaultUnit,
              );
              const total = Number(
                ((cur?.value ?? 0) + (inc?.value ?? 0)).toFixed(2),
              );
              const unit = inc?.unit || cur?.unit || defaultUnit;
              mergedValues[field.key] = hasUnits
                ? { value: total, unit }
                : total;
            }
          }

          updateCollectionItemRecord({
            collection: col,
            item: existing,
            values: mergedValues,
            updatedBy: userName,
          });
        } else {
          createCollectionItemRecord({
            collection: col,
            name: op.name,
            values: op.values,
            updatedBy: userName,
          });
        }
        appliedCount += 1;
      } else if (op.type === "delete_item") {
        const deleted = deleteCollectionItemRecord(col.id, op.itemId);
        if (deleted) {
          appliedCount += 1;
        }
      }
    }

    const finalMessage =
      typeof logMessage === "string" && logMessage.trim()
        ? logMessage.trim()
        : `Выполнено операций: ${appliedCount}`;

    insertActionLog({
      collectionId: firstCollectionId,
      message: finalMessage,
      userName,
    });

    db.exec("COMMIT");
    return { ok: true, count: appliedCount, firstCollectionId };
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}
