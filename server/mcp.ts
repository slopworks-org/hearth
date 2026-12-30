import {
  findActiveOAuthAccessToken,
  logMcpActivity,
  touchOAuthTokenLastUsed,
} from "./db.js";
import { buildOrigin, jsonResponse, readJsonBody } from "./http.js";
import {
  addCollectionFieldTool,
  adjustNumberFieldTool,
  createCollectionTool,
  deleteScriptTool,
  deleteViewTool,
  getHouseholdSummaryTool,
  getItemImagesTool,
  listCollectionsTool,
  listItemsTool,
  listScriptsTool,
  listViewsTool,
  removeItemTool,
  runCollectionScriptsTool,
  saveScriptTool,
  saveViewTool,
  testScriptTool,
  uploadImageTool,
  upsertItemTool,
  type ToolOutcome,
} from "./tools.js";
import type { FieldType, UserRole } from "./types.js";

const MAX_MCP_JSON_BYTES = 18 * 1024 * 1024; // 18 MB

const MCP_CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, Accept, Mcp-Session-Id, MCP-Protocol-Version",
  "Access-Control-Expose-Headers": "Mcp-Session-Id",
};

interface JsonRpcRequest {
  jsonrpc?: unknown;
  id?: string | number | null;
  method?: unknown;
  params?: unknown;
}

interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const FIELD_TYPES: FieldType[] = [
  "text",
  "textarea",
  "number",
  "date",
  "select",
  "boolean",
  "image",
  "relation",
];

const MCP_TOOLS: McpToolDefinition[] = [
  {
    name: "list_collections",
    description:
      "List all household collections with their IDs, slugs, item counts, script counts, view counts, and complete 8-type field schemas (keys, labels, types, options, units, stepper, targetCollectionSlug). Always call this first to inspect available collections and field keys.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "create_collection",
    description:
      "Create a new custom household collection using the 8 universal field types (text, textarea, number, date, select, boolean, image, relation).",
    inputSchema: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description: 'Collection display name (e.g. "Растения").',
        },
        slug: {
          type: "string",
          description: "Optional URL slug (auto-generated if omitted).",
        },
        icon: {
          type: "string",
          description:
            "Optional Tabler icon name (e.g. 'IconFridge', 'IconPlant') or short icon identifier (max 64 chars).",
        },
        fields: {
          type: "array",
          description: "Array of universal field definitions.",
          items: {
            type: "object",
            properties: {
              key: {
                type: "string",
                description: "Optional snake_case field key.",
              },
              label: {
                type: "string",
                description: "Display label for the field.",
              },
              type: {
                type: "string",
                enum: FIELD_TYPES,
                description: "Universal field type.",
              },
              required: { type: "boolean" },
              showInList: {
                type: "boolean",
                description:
                  "Show this field in compact list rows (default true).",
              },
              options: {
                type: "array",
                items: { type: "string" },
                description: 'Choices for "select" fields.',
              },
              units: {
                type: "array",
                items: { type: "string" },
                description:
                  'Optional units list for "number" fields. If non-empty, stores { value, unit }; if omitted, stores plain number.',
              },
              defaultUnit: {
                type: "string",
                description: 'Default unit for "number" fields with units.',
              },
              step: {
                type: "number",
                description: 'Optional step for "number" fields.',
              },
              stepper: {
                type: "boolean",
                description:
                  'Show quick -/+ stepper right in the list row for "number" fields.',
              },
              targetCollectionSlug: {
                type: "string",
                description:
                  'Referenced collection slug for "relation" fields.',
              },
            },
            required: ["label", "type"],
          },
        },
      },
      required: ["name"],
      additionalProperties: false,
    },
  },
  {
    name: "add_collection_field",
    description:
      "Add a new field (any of the 8 universal types) to an existing collection schema without losing existing items.",
    inputSchema: {
      type: "object",
      properties: {
        collection: {
          type: "string",
          description:
            'Collection slug, name, or numeric ID (e.g. "pantry" or "Растения").',
        },
        key: { type: "string", description: "Optional unique field key." },
        label: { type: "string", description: "Field display label." },
        type: {
          type: "string",
          enum: FIELD_TYPES,
          description: "Universal field data type.",
        },
        showInList: {
          type: "boolean",
          description: "Show in compact list rows (default true).",
        },
        required: { type: "boolean" },
        options: {
          type: "array",
          items: { type: "string" },
          description: 'Options if type is "select".',
        },
        units: {
          type: "array",
          items: { type: "string" },
          description: 'Optional units if type is "number".',
        },
        defaultUnit: { type: "string" },
        step: { type: "number" },
        stepper: { type: "boolean" },
        targetCollectionSlug: {
          type: "string",
          description: 'Target collection slug if type is "relation".',
        },
      },
      required: ["collection", "label", "type"],
      additionalProperties: false,
    },
  },
  {
    name: "list_items",
    description:
      "List items in any collection (by slug, name, or ID), with optional search query.",
    inputSchema: {
      type: "object",
      properties: {
        collection: {
          type: "string",
          description: "Collection slug, name, or numeric ID.",
        },
        search: {
          type: "string",
          description: "Optional search substring across name and values.",
        },
      },
      required: ["collection"],
      additionalProperties: false,
    },
  },
  {
    name: "upsert_item",
    description:
      "Create or update an item in any collection by exact normalized name matching. Pass dynamic field values matching the collection schema.",
    inputSchema: {
      type: "object",
      properties: {
        collection: {
          type: "string",
          description: "Collection slug, name, or numeric ID.",
        },
        name: { type: "string", description: "Item name." },
        values: {
          type: "object",
          description:
            "Field values keyed by FieldDefinition.key (number with units: { value, unit }, plain number: number, relation: itemId, boolean: true/false, date: YYYY-MM-DD, image: ImageAttachment[]).",
        },
      },
      required: ["collection", "name"],
      additionalProperties: false,
    },
  },
  {
    name: "adjust_number_field",
    description:
      'Increment or decrement any "number" field (with or without units) on an item by signed delta. Optionally deletes item if value <= 0 when remove_if_empty is true.',
    inputSchema: {
      type: "object",
      properties: {
        collection: {
          type: "string",
          description: "Collection slug, name, or numeric ID.",
        },
        id: { type: "integer", description: "Optional item ID." },
        name: {
          type: "string",
          description: "Item name (fuzzy Russian matching supported).",
        },
        field_key: {
          type: "string",
          description: 'Key of the "number" field to adjust.',
        },
        delta: {
          type: "number",
          description: "Signed change (e.g. -2 or +1).",
        },
        remove_if_empty: {
          type: "boolean",
          description: "Delete item if value becomes <= 0 (default false).",
        },
      },
      required: ["collection", "field_key", "delta"],
      additionalProperties: false,
    },
  },
  {
    name: "remove_item",
    description: "Delete an item from a collection by numeric id or name.",
    inputSchema: {
      type: "object",
      properties: {
        collection: {
          type: "string",
          description: "Collection slug, name, or numeric ID.",
        },
        id: { type: "integer", description: "Numeric item ID." },
        name: { type: "string", description: "Item name." },
      },
      required: ["collection"],
      additionalProperties: false,
    },
  },
  {
    name: "get_item_images",
    description:
      "Fetch attached photos for an item as native MCP image blocks so you can visually inspect them. Returns up to 6 images per call.",
    inputSchema: {
      type: "object",
      properties: {
        collection: {
          type: "string",
          description: "Collection slug, name, or numeric ID.",
        },
        name: {
          type: "string",
          description: "Item name (fuzzy Russian matching supported).",
        },
        id: {
          type: "integer",
          description: "Optional numeric item ID.",
        },
        field_key: {
          type: "string",
          description: "Optional specific image field key.",
        },
      },
      required: ["collection"],
      additionalProperties: false,
    },
  },
  {
    name: "upload_image",
    description:
      'Upload a base64-encoded image to Hearth self-hosted storage and return an ImageAttachment JSON object ready to attach to any "image" field via upsert_item.',
    inputSchema: {
      type: "object",
      properties: {
        data_base64: {
          type: "string",
          description:
            "Base64-encoded image bytes (with or without data:image/...;base64, prefix).",
        },
        mime_type: {
          type: "string",
          enum: [
            "image/jpeg",
            "image/png",
            "image/webp",
            "image/gif",
            "image/avif",
          ],
          description: "Image MIME type.",
        },
        filename: {
          type: "string",
          description: "Optional original filename.",
        },
      },
      required: ["data_base64", "mime_type"],
      additionalProperties: false,
    },
  },
  {
    name: "list_scripts",
    description:
      "List all TypeScript scripts attached to a collection, including their IDs, enabled status, and full source code.",
    inputSchema: {
      type: "object",
      properties: {
        collection: {
          type: "string",
          description: "Collection slug, name, or numeric ID.",
        },
      },
      required: ["collection"],
      additionalProperties: false,
    },
  },
  {
    name: "save_script",
    description:
      "Create or update a sandboxed TypeScript script on a collection (matched by name). Automatically transpiles TypeScript and dry-runs the code first so syntax/runtime/timeout errors are rejected before saving. Recommended module format: `export default function evaluate(ctx: ScriptContext): ScriptResult { ... }`. Context `ctx` provides `collection`, `items`, `allCollections`, `getItems(slugOrId)`, `today`, `daysUntil(dateStr)`, and `ctx.ops` helpers (`createItem`, `updateItem`, `upsertItem`, `deleteItem`). Returns `{ sidebarBadge, alerts, widgets, rowBadges, rowActions, sections, sortOrder }`.",
    inputSchema: {
      type: "object",
      properties: {
        collection: {
          type: "string",
          description: "Collection slug, name, or numeric ID.",
        },
        name: { type: "string", description: "Script display name." },
        code: {
          type: "string",
          description:
            "TypeScript module exporting `export default function evaluate(ctx: ScriptContext): ScriptResult` (also supports `export function evaluate` or `defineScript`).",
        },
        enabled: {
          type: "boolean",
          description:
            "Whether the script is enabled (default true on create).",
        },
      },
      required: ["collection", "name", "code"],
      additionalProperties: false,
    },
  },
  {
    name: "delete_script",
    description: "Delete a script from a collection by numeric id or name.",
    inputSchema: {
      type: "object",
      properties: {
        collection: {
          type: "string",
          description: "Collection slug, name, or numeric ID.",
        },
        id: { type: "integer", description: "Numeric script ID." },
        name: { type: "string", description: "Script name." },
      },
      required: ["collection"],
      additionalProperties: false,
    },
  },
  {
    name: "test_script",
    description:
      "Dry-run TypeScript script code against live collection data in the isolated VM sandbox (150ms timeout) and return computed badges, alerts, widgets, sections, or error. Recommended module format: `export default function evaluate(ctx: ScriptContext): ScriptResult` with `ctx.ops` helpers.",
    inputSchema: {
      type: "object",
      properties: {
        collection: {
          type: "string",
          description: "Collection slug, name, or numeric ID.",
        },
        code: {
          type: "string",
          description:
            "TypeScript module exporting `export default function evaluate(ctx: ScriptContext): ScriptResult`.",
        },
      },
      required: ["collection", "code"],
      additionalProperties: false,
    },
  },
  {
    name: "run_collection_scripts",
    description:
      "Execute all enabled scripts on a collection and return their merged computed output (alerts, widgets, rowBadges, rowActions, sections, sidebarBadge, scriptErrors) so you can read wash plans, expiry alerts, shopping suggestions, or custom computed views.",
    inputSchema: {
      type: "object",
      properties: {
        collection: {
          type: "string",
          description: "Collection slug, name, or numeric ID.",
        },
      },
      required: ["collection"],
      additionalProperties: false,
    },
  },
  {
    name: "get_household_summary",
    description:
      "Get an overview across ALL household collections, item counts, and active script alerts/badges.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "list_views",
    description:
      "List all saved custom views (list, table, board) for a collection with their IDs, names, layouts, sort_order, and filter/sort/group configs.",
    inputSchema: {
      type: "object",
      properties: {
        collection: {
          type: "string",
          description: "Collection slug, name, or numeric ID.",
        },
      },
      required: ["collection"],
      additionalProperties: false,
    },
  },
  {
    name: "save_view",
    description:
      "Create or update a saved custom view on a collection (matched by viewId or exact case-insensitive name). Supports list, table, and board layouts, grouping, sorting, structured filters, visibleFields, and attentionOnly.",
    inputSchema: {
      type: "object",
      properties: {
        collection: {
          type: "string",
          description: "Collection slug, name, or numeric ID.",
        },
        viewId: {
          type: "integer",
          description: "Optional view ID to update directly.",
        },
        name: {
          type: "string",
          description: "View display name (1-64 chars).",
        },
        layout: {
          type: "string",
          enum: ["list", "table", "board"],
          description: 'View layout mode ("list", "table", or "board").',
        },
        groupBy: {
          type: ["string", "null"],
          description: "Field key to group items by, or null.",
        },
        sortBy: {
          type: ["string", "null"],
          description:
            'Field key, "__name__", or "__updated_at__" to sort by, or null.',
        },
        sortDir: {
          type: "string",
          enum: ["asc", "desc"],
          description: 'Sort direction ("asc" or "desc").',
        },
        filters: {
          type: "array",
          description: "Structured filter rules.",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              field: { type: "string" },
              op: {
                type: "string",
                enum: [
                  "contains",
                  "not_contains",
                  "eq",
                  "neq",
                  "gt",
                  "gte",
                  "lt",
                  "lte",
                  "before",
                  "after",
                  "is_true",
                  "is_false",
                  "is_empty",
                  "is_not_empty",
                ],
              },
              value: {
                type: ["string", "number", "boolean", "null"],
              },
            },
            required: ["field", "op"],
          },
        },
        visibleFields: {
          type: ["array", "null"],
          items: { type: "string" },
          description: "Visible field keys (or null for default).",
        },
        attentionOnly: {
          type: "boolean",
          description: "Show only items with danger/warn script badges.",
        },
      },
      required: ["collection", "name"],
      additionalProperties: false,
    },
  },
  {
    name: "delete_view",
    description:
      "Delete a saved custom view from a collection by viewId or exact case-insensitive name.",
    inputSchema: {
      type: "object",
      properties: {
        collection: {
          type: "string",
          description: "Collection slug, name, or numeric ID.",
        },
        viewId: { type: "integer", description: "Numeric view ID." },
        name: { type: "string", description: "Exact view name." },
      },
      required: ["collection"],
      additionalProperties: false,
    },
  },
];

function mcpJsonResponse(
  data: unknown,
  status = 200,
  extraHeaders?: Record<string, string>,
): Response {
  return jsonResponse(data, status, {
    ...MCP_CORS_HEADERS,
    ...extraHeaders,
  });
}

function extractBearerToken(req: Request): string {
  const auth = req.headers.get("authorization");
  if (!auth) return "";
  const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
  return match && match[1] ? match[1].trim() : "";
}

const READ_MCP_TOOLS: ReadonlySet<string> = new Set([
  "list_collections",
  "list_items",
  "get_item_images",
  "list_scripts",
  "run_collection_scripts",
  "get_household_summary",
  "list_views",
]);

const WRITE_MCP_TOOLS: ReadonlySet<string> = new Set([
  "upsert_item",
  "adjust_number_field",
  "remove_item",
  "upload_image",
  "save_view",
  "delete_view",
]);

const ADMIN_ONLY_MCP_TOOLS: ReadonlySet<string> = new Set([
  "create_collection",
  "add_collection_field",
  "save_script",
  "delete_script",
  "test_script",
]);

interface McpAuthContext {
  userName: string;
  userRole: UserRole;
  tokenLabel: string;
  scopes: ReadonlySet<string>;
}

function requiredScopeForTool(
  toolName: string,
): "mcp:read" | "mcp:write" | "mcp:admin" | null {
  if (READ_MCP_TOOLS.has(toolName)) return "mcp:read";
  if (WRITE_MCP_TOOLS.has(toolName)) return "mcp:write";
  if (ADMIN_ONLY_MCP_TOOLS.has(toolName)) return "mcp:admin";
  return null;
}

function authenticateOAuthAccessToken(req: Request): McpAuthContext | null {
  const rawToken = extractBearerToken(req);
  if (!rawToken) return null;

  const oauthRecord = findActiveOAuthAccessToken(rawToken);
  if (!oauthRecord) return null;

  touchOAuthTokenLastUsed(oauthRecord.id);
  const scopes = new Set(oauthRecord.scope.trim().split(/\s+/).filter(Boolean));
  return {
    userName: oauthRecord.user_name,
    userRole: oauthRecord.user_role,
    tokenLabel: `${oauthRecord.client_name} (OAuth)`,
    scopes,
  };
}

function executeToolCall(
  toolName: string,
  args: Record<string, unknown>,
  auth: McpAuthContext,
): { outcome: ToolOutcome; unknownTool?: boolean } {
  const requiredScope = requiredScopeForTool(toolName);
  if (requiredScope !== null && !auth.scopes.has(requiredScope)) {
    return {
      outcome: {
        text: `Недостаточно прав (OAuth scope): для инструмента «${toolName}» требуется разрешение ${requiredScope}.`,
        summary: `Отказано в доступе к ${toolName} (требуется scope ${requiredScope})`,
        isError: true,
      },
    };
  }
  if (ADMIN_ONLY_MCP_TOOLS.has(toolName) && auth.userRole !== "admin") {
    return {
      outcome: {
        text: `Недостаточно прав: инструмент «${toolName}» доступен только администратору дома.`,
        summary: `Отказано в доступе к ${toolName} (требуется роль admin)`,
        isError: true,
      },
    };
  }
  const userName = auth.userName;
  switch (toolName) {
    case "list_collections": {
      return { outcome: listCollectionsTool() };
    }
    case "create_collection": {
      const name = typeof args.name === "string" ? args.name.trim() : "";
      const slug = typeof args.slug === "string" ? args.slug.trim() : undefined;
      const icon = typeof args.icon === "string" ? args.icon : undefined;
      return {
        outcome: createCollectionTool({
          name,
          slug,
          icon,
          fields: args.fields,
        }),
      };
    }
    case "add_collection_field": {
      const collection =
        typeof args.collection === "string" ? args.collection.trim() : "";
      const label = typeof args.label === "string" ? args.label.trim() : "";
      const type = typeof args.type === "string" ? args.type.trim() : "";
      if (!collection || !label || !type) {
        return {
          outcome: {
            text: "Ошибка: укажите collection, label и type.",
            summary: "Ошибка add_collection_field (не хватает параметров)",
            isError: true,
          },
        };
      }
      return {
        outcome: addCollectionFieldTool({
          collection,
          label,
          type,
          key: typeof args.key === "string" ? args.key : undefined,
          showInList:
            typeof args.showInList === "boolean" ? args.showInList : undefined,
          required:
            typeof args.required === "boolean" ? args.required : undefined,
          options: Array.isArray(args.options)
            ? args.options.map(String)
            : undefined,
          units: Array.isArray(args.units) ? args.units.map(String) : undefined,
          defaultUnit:
            typeof args.defaultUnit === "string" ? args.defaultUnit : undefined,
          step: typeof args.step === "number" ? args.step : undefined,
          stepper: typeof args.stepper === "boolean" ? args.stepper : undefined,
          targetCollectionSlug:
            typeof args.targetCollectionSlug === "string"
              ? args.targetCollectionSlug
              : undefined,
        }),
      };
    }
    case "list_items": {
      const collection =
        typeof args.collection === "string" ? args.collection.trim() : "";
      if (!collection) {
        return {
          outcome: {
            text: "Ошибка: укажите коллекцию (collection).",
            summary: "Ошибка list_items (нет collection)",
            isError: true,
          },
        };
      }
      return {
        outcome: listItemsTool({
          collection,
          search: typeof args.search === "string" ? args.search : undefined,
        }),
      };
    }
    case "upsert_item": {
      const collection =
        typeof args.collection === "string" ? args.collection.trim() : "";
      const name = typeof args.name === "string" ? args.name.trim() : "";
      if (!collection || !name) {
        return {
          outcome: {
            text: "Ошибка: укажите collection и name.",
            summary: "Ошибка upsert_item (нет collection/name)",
            isError: true,
          },
        };
      }
      const values =
        args.values &&
        typeof args.values === "object" &&
        !Array.isArray(args.values)
          ? (args.values as Record<string, unknown>)
          : {};
      return {
        outcome: upsertItemTool({ collection, name, values }, userName),
      };
    }
    case "adjust_number_field": {
      const collection =
        typeof args.collection === "string" ? args.collection.trim() : "";
      const fieldKey =
        typeof args.field_key === "string" ? args.field_key.trim() : "";
      const id = typeof args.id === "number" ? args.id : undefined;
      const name = typeof args.name === "string" ? args.name.trim() : undefined;
      if (!collection || !fieldKey) {
        return {
          outcome: {
            text: "Ошибка: укажите collection и field_key.",
            summary: "Ошибка adjust_number_field (нет параметров)",
            isError: true,
          },
        };
      }
      if (typeof args.delta !== "number" || !Number.isFinite(args.delta)) {
        return {
          outcome: {
            text: "Ошибка: укажите числовое изменение delta.",
            summary: "Ошибка adjust_number_field (некорректный delta)",
            isError: true,
          },
        };
      }
      if (id === undefined && !name) {
        return {
          outcome: {
            text: "Ошибка: укажите id или name элемента.",
            summary: "Ошибка adjust_number_field (нет id/name)",
            isError: true,
          },
        };
      }
      return {
        outcome: adjustNumberFieldTool(
          {
            collection,
            id,
            name,
            field_key: fieldKey,
            delta: args.delta,
            remove_if_empty:
              typeof args.remove_if_empty === "boolean"
                ? args.remove_if_empty
                : false,
          },
          userName,
        ),
      };
    }
    case "remove_item": {
      const collection =
        typeof args.collection === "string" ? args.collection.trim() : "";
      const id = typeof args.id === "number" ? args.id : undefined;
      const name = typeof args.name === "string" ? args.name.trim() : undefined;
      if (!collection || (id === undefined && !name)) {
        return {
          outcome: {
            text: "Ошибка: укажите collection и id или name элемента для удаления.",
            summary: "Ошибка remove_item (нет параметров)",
            isError: true,
          },
        };
      }
      return { outcome: removeItemTool({ collection, id, name }) };
    }
    case "get_item_images": {
      const collection =
        typeof args.collection === "string" ? args.collection.trim() : "";
      const id = typeof args.id === "number" ? args.id : undefined;
      const name = typeof args.name === "string" ? args.name.trim() : undefined;
      const fieldKey =
        typeof args.field_key === "string" ? args.field_key.trim() : undefined;
      if (!collection) {
        return {
          outcome: {
            text: "Ошибка: укажите коллекцию (collection).",
            summary: "Ошибка get_item_images (нет collection)",
            isError: true,
          },
        };
      }
      return {
        outcome: getItemImagesTool({
          collection,
          id,
          name,
          field_key: fieldKey,
        }),
      };
    }
    case "upload_image": {
      const dataBase64 =
        typeof args.data_base64 === "string" ? args.data_base64 : "";
      const mimeType = typeof args.mime_type === "string" ? args.mime_type : "";
      const filename =
        typeof args.filename === "string" ? args.filename : undefined;
      return {
        outcome: uploadImageTool({
          data_base64: dataBase64,
          mime_type: mimeType,
          filename,
        }),
      };
    }
    case "list_scripts": {
      const collection =
        typeof args.collection === "string" ? args.collection.trim() : "";
      if (!collection) {
        return {
          outcome: {
            text: "Ошибка: укажите коллекцию (collection).",
            summary: "Ошибка list_scripts (нет collection)",
            isError: true,
          },
        };
      }
      return { outcome: listScriptsTool({ collection }) };
    }
    case "save_script": {
      const collection =
        typeof args.collection === "string" ? args.collection.trim() : "";
      const name = typeof args.name === "string" ? args.name.trim() : "";
      const code = typeof args.code === "string" ? args.code : "";
      if (!collection || !name || !code.trim()) {
        return {
          outcome: {
            text: "Ошибка: укажите collection, name и code.",
            summary: "Ошибка save_script (нет параметров)",
            isError: true,
          },
        };
      }
      return {
        outcome: saveScriptTool({
          collection,
          name,
          code,
          enabled: typeof args.enabled === "boolean" ? args.enabled : undefined,
        }),
      };
    }
    case "delete_script": {
      const collection =
        typeof args.collection === "string" ? args.collection.trim() : "";
      const id = typeof args.id === "number" ? args.id : undefined;
      const name = typeof args.name === "string" ? args.name.trim() : undefined;
      if (!collection || (id === undefined && !name)) {
        return {
          outcome: {
            text: "Ошибка: укажите collection и id или name скрипта.",
            summary: "Ошибка delete_script (нет параметров)",
            isError: true,
          },
        };
      }
      return { outcome: deleteScriptTool({ collection, id, name }) };
    }
    case "test_script": {
      const collection =
        typeof args.collection === "string" ? args.collection.trim() : "";
      const code = typeof args.code === "string" ? args.code : "";
      if (!collection || !code.trim()) {
        return {
          outcome: {
            text: "Ошибка: укажите collection и code.",
            summary: "Ошибка test_script (нет параметров)",
            isError: true,
          },
        };
      }
      return { outcome: testScriptTool({ collection, code }) };
    }
    case "run_collection_scripts": {
      const collection =
        typeof args.collection === "string" ? args.collection.trim() : "";
      if (!collection) {
        return {
          outcome: {
            text: "Ошибка: укажите коллекцию (collection).",
            summary: "Ошибка run_collection_scripts (нет collection)",
            isError: true,
          },
        };
      }
      return { outcome: runCollectionScriptsTool({ collection }) };
    }
    case "get_household_summary": {
      return { outcome: getHouseholdSummaryTool() };
    }
    case "list_views": {
      const collection =
        typeof args.collection === "string" ? args.collection.trim() : "";
      if (!collection) {
        return {
          outcome: {
            text: "Ошибка: укажите коллекцию (collection).",
            summary: "Ошибка list_views (нет collection)",
            isError: true,
          },
        };
      }
      return { outcome: listViewsTool({ collection }) };
    }
    case "save_view": {
      const collection =
        typeof args.collection === "string" ? args.collection.trim() : "";
      const name = typeof args.name === "string" ? args.name.trim() : "";
      if (!collection || !name) {
        return {
          outcome: {
            text: "Ошибка: укажите collection и name.",
            summary: "Ошибка save_view (нет collection/name)",
            isError: true,
          },
        };
      }
      const viewId =
        typeof args.viewId === "number" && Number.isFinite(args.viewId)
          ? Math.floor(args.viewId)
          : undefined;
      const groupBy =
        args.groupBy === null
          ? null
          : typeof args.groupBy === "string"
            ? args.groupBy
            : undefined;
      const sortBy =
        args.sortBy === null
          ? null
          : typeof args.sortBy === "string"
            ? args.sortBy
            : undefined;
      const visibleFields =
        args.visibleFields === null
          ? null
          : Array.isArray(args.visibleFields)
            ? args.visibleFields.map(String)
            : undefined;
      return {
        outcome: saveViewTool(
          {
            collection,
            viewId,
            name,
            layout: typeof args.layout === "string" ? args.layout : undefined,
            groupBy,
            sortBy,
            sortDir:
              typeof args.sortDir === "string" ? args.sortDir : undefined,
            filters: args.filters,
            visibleFields,
            attentionOnly:
              typeof args.attentionOnly === "boolean"
                ? args.attentionOnly
                : undefined,
          },
          userName,
        ),
      };
    }
    case "delete_view": {
      const collection =
        typeof args.collection === "string" ? args.collection.trim() : "";
      const viewId =
        typeof args.viewId === "number" && Number.isFinite(args.viewId)
          ? Math.floor(args.viewId)
          : undefined;
      const name = typeof args.name === "string" ? args.name.trim() : undefined;
      if (!collection || (viewId === undefined && !name)) {
        return {
          outcome: {
            text: "Ошибка: укажите collection и viewId или name представления.",
            summary: "Ошибка delete_view (нет параметров)",
            isError: true,
          },
        };
      }
      return { outcome: deleteViewTool({ collection, viewId, name }) };
    }
    default:
      return {
        unknownTool: true,
        outcome: {
          text: `Неизвестный инструмент: ${toolName}`,
          summary: `Неизвестный инструмент: ${toolName}`,
          isError: true,
        },
      };
  }
}

function handleRpcMessage(
  rpc: JsonRpcRequest,
  auth: McpAuthContext,
): { isNotification: boolean; payload?: Record<string, unknown> } {
  const hasId =
    Object.prototype.hasOwnProperty.call(rpc, "id") && rpc.id !== undefined;
  const id = hasId ? (rpc.id as string | number | null) : null;

  if (rpc.jsonrpc !== "2.0" || typeof rpc.method !== "string" || !rpc.method) {
    return {
      isNotification: false,
      payload: {
        jsonrpc: "2.0",
        id,
        error: { code: -32600, message: "Invalid Request" },
      },
    };
  }

  const method = rpc.method;
  const params =
    rpc.params && typeof rpc.params === "object" && !Array.isArray(rpc.params)
      ? (rpc.params as Record<string, unknown>)
      : {};

  if (!hasId || method.startsWith("notifications/")) {
    return { isNotification: true };
  }

  if (method === "initialize") {
    const requestedVersion =
      typeof params.protocolVersion === "string" ? params.protocolVersion : "";
    const protocolVersion =
      requestedVersion === "2024-11-05" || requestedVersion === "2025-03-26"
        ? requestedVersion
        : "2025-03-26";

    return {
      isNotification: false,
      payload: {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion,
          capabilities: {
            tools: { listChanged: false },
          },
          serverInfo: {
            name: "hearth",
            version: "0.1.0",
          },
          instructions:
            "Hearth — универсальный конструктор коллекций (8 базовых типов полей: text, textarea, number, date, select, boolean, image, relation) и движок TypeScript-скриптов (export default function evaluate(ctx: ScriptContext): ScriptResult с помощниками ctx.ops). Вызовите list_collections для просмотра схем, list_scripts / save_script / test_script для автоматизации, и run_collection_scripts для чтения вычисленных планов и алертов.",
        },
      },
    };
  }

  if (method === "ping") {
    return {
      isNotification: false,
      payload: { jsonrpc: "2.0", id, result: {} },
    };
  }

  if (method === "tools/list") {
    return {
      isNotification: false,
      payload: {
        jsonrpc: "2.0",
        id,
        result: { tools: MCP_TOOLS },
      },
    };
  }

  if (method === "tools/call") {
    const toolName = typeof params.name === "string" ? params.name : "";
    const toolArgs =
      params.arguments &&
      typeof params.arguments === "object" &&
      !Array.isArray(params.arguments)
        ? (params.arguments as Record<string, unknown>)
        : {};

    if (!toolName) {
      return {
        isNotification: false,
        payload: {
          jsonrpc: "2.0",
          id,
          error: { code: -32602, message: "Invalid params: missing tool name" },
        },
      };
    }

    const { outcome, unknownTool } = executeToolCall(toolName, toolArgs, auth);
    if (unknownTool) {
      return {
        isNotification: false,
        payload: {
          jsonrpc: "2.0",
          id,
          error: { code: -32602, message: `Unknown tool: ${toolName}` },
        },
      };
    }

    logMcpActivity({
      userName: auth.userName,
      tokenLabel: auth.tokenLabel,
      toolName,
      summary: outcome.summary,
    });

    return {
      isNotification: false,
      payload: {
        jsonrpc: "2.0",
        id,
        result: {
          content: outcome.content ?? [{ type: "text", text: outcome.text }],
          isError: Boolean(outcome.isError),
        },
      },
    };
  }

  return {
    isNotification: false,
    payload: {
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    },
  };
}

export async function handleMcpRequest(
  req: Request,
  url: URL,
): Promise<Response> {
  const method = req.method.toUpperCase();

  if (method === "OPTIONS") {
    return new Response(null, { status: 204, headers: MCP_CORS_HEADERS });
  }

  if (method === "GET") {
    return mcpJsonResponse(
      {
        jsonrpc: "2.0",
        id: null,
        error: {
          code: -32000,
          message:
            "Method Not Allowed. Use POST /mcp for MCP Streamable HTTP JSON-RPC 2.0.",
        },
      },
      405,
      { Allow: "POST, OPTIONS" },
    );
  }

  if (method !== "POST") {
    return mcpJsonResponse(
      {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32000, message: "Method Not Allowed" },
      },
      405,
      { Allow: "POST, OPTIONS" },
    );
  }

  const parsed = await readJsonBody(req, MAX_MCP_JSON_BYTES);
  if (!parsed.ok) {
    if (parsed.status === 413) {
      return mcpJsonResponse(
        {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32600, message: "Payload too large (max 18mb)" },
        },
        413,
      );
    }
    return mcpJsonResponse(
      {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error: invalid JSON" },
      },
      400,
    );
  }

  const body = parsed.data;
  const fallbackId =
    body && typeof body === "object" && !Array.isArray(body) && "id" in body
      ? ((body as JsonRpcRequest).id ?? null)
      : null;

  const rawBearerToken = extractBearerToken(req);
  const authContext = authenticateOAuthAccessToken(req);
  if (!authContext) {
    const origin = buildOrigin(req, url);
    const resourceMetadataUrl = `${origin}/.well-known/oauth-protected-resource`;
    const suppliedToken = Boolean(
      rawBearerToken || req.headers.get("authorization")?.trim(),
    );
    const wwwAuthenticate = suppliedToken
      ? `Bearer realm="hearth", resource_metadata="${resourceMetadataUrl}", error="invalid_token"`
      : `Bearer realm="hearth", resource_metadata="${resourceMetadataUrl}"`;
    return mcpJsonResponse(
      {
        jsonrpc: "2.0",
        id: fallbackId,
        error: {
          code: -32001,
          message: "Unauthorized: missing or invalid OAuth 2.1 access token",
        },
      },
      401,
      { "WWW-Authenticate": wwwAuthenticate },
    );
  }

  if (Array.isArray(body)) {
    if (body.length === 0) {
      return mcpJsonResponse(
        {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32600, message: "Invalid Request: empty batch" },
        },
        400,
      );
    }

    const responses: Record<string, unknown>[] = [];
    for (const item of body) {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        responses.push({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32600, message: "Invalid Request" },
        });
        continue;
      }
      const handled = handleRpcMessage(item as JsonRpcRequest, authContext);
      if (!handled.isNotification && handled.payload) {
        responses.push(handled.payload);
      }
    }

    if (responses.length === 0) {
      return new Response(null, { status: 202, headers: MCP_CORS_HEADERS });
    }
    return mcpJsonResponse(responses);
  }

  if (!body || typeof body !== "object") {
    return mcpJsonResponse(
      {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32600, message: "Invalid Request" },
      },
      400,
    );
  }

  const handled = handleRpcMessage(body as JsonRpcRequest, authContext);
  if (handled.isNotification) {
    return new Response(null, { status: 202, headers: MCP_CORS_HEADERS });
  }
  return mcpJsonResponse(handled.payload);
}
