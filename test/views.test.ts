// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 The Fisher Slopworks Co

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tempDataDir = fs.mkdtempSync(
  path.join(os.tmpdir(), "hearth-views-test-"),
);
process.env.DATABASE_PATH = ":memory:";
process.env.DATA_DIR = tempDataDir;

const {
  createCollectionRecord,
  createCollectionViewRecord,
  db,
  deleteCollectionViewRecord,
  initDatabase,
  listAllViews,
  listCollectionViews,
  sanitizeViewConfig,
  sanitizeViewLayout,
  updateCollectionViewRecord,
} = await import("../server/db");
const { handleApiRequest } = await import("../server/routes");
const { handleMcpRequest } = await import("../server/mcp");
const { handleOAuthRequest } = await import("../server/oauth");

import type {
  Collection,
  CollectionItem,
  EvaluatedCollection,
  ViewConfig,
  ViewSortDir,
} from "../src/types";
import {
  applyViewFilters,
  applyViewGrouping,
  applyViewSort,
  cloneViewConfig,
  configsEqual,
  DEFAULT_VIEW_CONFIG,
  getBoardGroupableFields,
  getFilterOperatorsForField,
  getGroupableFields,
  getSortableFields,
  isDefaultViewState,
  resolveScriptSections,
  VIEW_LAYOUT_LABELS,
  type RelationContext,
} from "../src/viewUtils";

initDatabase();

function resetDatabase(): void {
  db.exec(`
    DELETE FROM oauth_codes;
    DELETE FROM oauth_tokens;
    DELETE FROM oauth_clients;
    DELETE FROM invites;
    DELETE FROM sessions;
    DELETE FROM mcp_activity;
    DELETE FROM action_logs;
    DELETE FROM collection_views;
    DELETE FROM collection_scripts;
    DELETE FROM collection_items;
    DELETE FROM collections;
    DELETE FROM users;
  `);
}

afterAll(() => {
  resetDatabase();
  fs.rmSync(tempDataDir, { recursive: true, force: true });
});

async function apiCall(
  method: string,
  pathname: string,
  opts?: {
    body?: unknown;
    cookie?: string | undefined;
  },
): Promise<{ status: number; json: Record<string, unknown>; res: Response }> {
  const url = new URL(`http://localhost:3100${pathname}`);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(opts?.cookie ? { Cookie: opts.cookie } : {}),
  };
  const req = new Request(url.toString(), {
    method,
    headers,
    ...(opts?.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
  });
  const res = await handleApiRequest(req, url);
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, json, res };
}

async function mcpCall(
  token: string,
  toolName: string,
  args: Record<string, unknown> = {},
): Promise<{
  status: number;
  isError: boolean;
  text: string;
}> {
  const url = new URL("http://localhost:3100/mcp");
  const req = new Request(url.toString(), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: toolName, arguments: args },
    }),
  });
  const res = await handleMcpRequest(req, url);
  const payload = (await res.json().catch(() => ({}))) as Record<
    string,
    unknown
  >;
  const result = payload.result as
    { isError?: boolean; content?: Array<{ text?: string }> } | undefined;
  return {
    status: res.status,
    isError: Boolean(result?.isError),
    text: result?.content?.[0]?.text ?? "",
  };
}

function extractCookiePair(setCookieHeader: string | null): string {
  const pair = (setCookieHeader ?? "").split(";")[0]?.trim() ?? "";
  expect(pair.startsWith("hearth_session=")).toBe(true);
  return pair;
}

async function issueOAuthAccessToken(
  cookie: string,
  clientName: string,
): Promise<string> {
  const redirectUri = "http://localhost:54321/cb";
  const regUrl = new URL("http://localhost:3100/oauth/register");
  const regRes = await handleOAuthRequest(
    new Request(regUrl.toString(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: clientName,
        redirect_uris: [redirectUri],
      }),
    }),
    regUrl,
  );
  const regJson = (await regRes!.json()) as { client_id: string };

  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto
    .createHash("sha256")
    .update(verifier)
    .digest("base64url");

  const approve = await apiCall("POST", "/api/oauth/decision", {
    cookie,
    body: {
      decision: "approve",
      client_id: regJson.client_id,
      redirect_uri: redirectUri,
      response_type: "code",
      code_challenge: challenge,
      code_challenge_method: "S256",
    },
  });
  const code =
    new URL(String(approve.json.redirectUrl)).searchParams.get("code") ?? "";

  const tokUrl = new URL("http://localhost:3100/oauth/token");
  const tokRes = await handleOAuthRequest(
    new Request(tokUrl.toString(), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        client_id: regJson.client_id,
        redirect_uri: redirectUri,
        code_verifier: verifier,
      }).toString(),
    }),
    tokUrl,
  );
  const tokJson = (await tokRes!.json()) as { access_token: string };
  return tokJson.access_token;
}

describe("Custom Views REST API & MCP Tools", () => {
  let adminCookie = "";
  let memberCookie = "";
  let adminToken = "";
  let memberToken = "";
  let collectionId = 0;

  beforeAll(async () => {
    resetDatabase();

    const setup = await apiCall("POST", "/api/auth/setup", {
      body: {
        username: "admin",
        name: "Админ",
        password: "admin-password-123",
      },
    });
    expect(setup.status).toBe(201);
    adminCookie = extractCookiePair(setup.res.headers.get("set-cookie"));

    const invite = await apiCall("POST", "/api/admin/invites", {
      cookie: adminCookie,
      body: { role: "member", note: "Тест" },
    });
    expect(invite.status).toBe(201);
    const inviteToken = String(invite.json.token);

    const accept = await apiCall("POST", `/api/auth/invite/${inviteToken}`, {
      body: {
        username: "member",
        name: "Участник",
        password: "member-password-123",
      },
    });
    expect(accept.status).toBe(201);
    memberCookie = extractCookiePair(accept.res.headers.get("set-cookie"));

    adminToken = await issueOAuthAccessToken(adminCookie, "Admin Client");
    memberToken = await issueOAuthAccessToken(memberCookie, "Member Client");

    const col = createCollectionRecord({
      name: "Задачи",
      slug: "tasks",
      fields: [
        {
          key: "status",
          label: "Статус",
          type: "select",
          showInList: true,
          options: ["Нужно", "В работе", "Готово"],
        },
        {
          key: "priority",
          label: "Приоритет",
          type: "number",
          showInList: true,
        },
        {
          key: "due",
          label: "Срок",
          type: "date",
          showInList: true,
        },
      ],
    });
    collectionId = col.id;
  });

  test("sanitizeViewLayout and sanitizeViewConfig validate and drop stale fields", () => {
    expect(sanitizeViewLayout("table")).toBe("table");
    expect(sanitizeViewLayout("board")).toBe("board");
    expect(sanitizeViewLayout("unknown")).toBe("list");
    expect(sanitizeViewLayout(null)).toBe("list");

    const colFields = [
      {
        key: "status",
        label: "Статус",
        type: "select" as const,
        showInList: true,
      },
    ];
    const sanitized = sanitizeViewConfig(
      {
        groupBy: "stale_field",
        sortBy: "__updated_at__",
        sortDir: "desc",
        filters: [
          { id: "  f1 ", field: " __name__ ", op: "contains", value: "abc" },
          { id: "", field: "status", op: "eq", value: "Готово" },
          { id: "bad_op", field: "status", op: "invalid_op", value: "x" },
          { id: "stale", field: "removed_field", op: "eq", value: "x" },
        ],
        visibleFields: ["status", "status", "removed_field", "__name__"],
        attentionOnly: true,
      },
      colFields,
    );

    expect(sanitized).toEqual({
      groupBy: null,
      sortBy: "__updated_at__",
      sortDir: "desc",
      filters: [
        { id: "f1", field: "__name__", op: "contains", value: "abc" },
        { id: "f_2", field: "status", op: "eq", value: "Готово" },
      ],
      visibleFields: ["status", "__name__"],
      attentionOnly: true,
    });

    const nullVisible = sanitizeViewConfig({ visibleFields: null }, colFields);
    expect(nullVisible.visibleFields).toBeNull();
  });

  test("REST API requires auth, supports member CRUD, validates inputs, and populates /api/state", async () => {
    const unauthGet = await apiCall(
      "GET",
      `/api/collections/${collectionId}/views`,
    );
    expect(unauthGet.status).toBe(401);

    const unauthPost = await apiCall(
      "POST",
      `/api/collections/${collectionId}/views`,
      { body: { name: "Test" } },
    );
    expect(unauthPost.status).toBe(401);

    const emptyState = await apiCall("GET", "/api/state", {
      cookie: memberCookie,
    });
    expect(emptyState.status).toBe(200);
    const initialViewsMap = emptyState.json.viewsByCollection as Record<
      string,
      unknown[]
    >;
    expect(initialViewsMap[String(collectionId)]).toEqual([]);

    const badName = await apiCall(
      "POST",
      `/api/collections/${collectionId}/views`,
      { cookie: memberCookie, body: { name: "   " } },
    );
    expect(badName.status).toBe(400);

    const longName = await apiCall(
      "POST",
      `/api/collections/${collectionId}/views`,
      { cookie: memberCookie, body: { name: "a".repeat(65) } },
    );
    expect(longName.status).toBe(400);

    const created = await apiCall(
      "POST",
      `/api/collections/${collectionId}/views`,
      {
        cookie: memberCookie,
        body: {
          name: "Доска задач",
          layout: "board",
          config: {
            groupBy: "status",
            sortBy: "priority",
            sortDir: "desc",
            filters: [{ id: "1", field: "status", op: "neq", value: "Готово" }],
            visibleFields: ["status", "due"],
            attentionOnly: true,
          },
        },
      },
    );
    expect(created.status).toBe(201);
    expect(created.json.name).toBe("Доска задач");
    expect(created.json.layout).toBe("board");
    expect(created.json.created_by).toBe("Участник");

    const viewId = Number(created.json.id);

    const listRes = await apiCall(
      "GET",
      `/api/collections/${collectionId}/views`,
      { cookie: memberCookie },
    );
    expect(listRes.status).toBe(200);
    expect(Array.isArray(listRes.json)).toBe(true);
    expect((listRes.json as unknown as unknown[]).length).toBe(1);

    const stateAfterCreate = await apiCall("GET", "/api/state", {
      cookie: adminCookie,
    });
    expect(stateAfterCreate.status).toBe(200);
    const viewsMap = stateAfterCreate.json.viewsByCollection as Record<
      string,
      Array<{ id: number; name: string }>
    >;
    expect(viewsMap[String(collectionId)]?.[0]?.name).toBe("Доска задач");

    const patched = await apiCall(
      "PATCH",
      `/api/collections/${collectionId}/views/${viewId}`,
      {
        cookie: memberCookie,
        body: {
          name: "Таблица задач",
          layout: "table",
          sort_order: 5,
        },
      },
    );
    expect(patched.status).toBe(200);
    expect(patched.json.name).toBe("Таблица задач");
    expect(patched.json.layout).toBe("table");
    expect(patched.json.sort_order).toBe(5);

    const missingPatch = await apiCall(
      "PATCH",
      `/api/collections/${collectionId}/views/999999`,
      { cookie: memberCookie, body: { name: "X" } },
    );
    expect(missingPatch.status).toBe(404);

    const deleted = await apiCall(
      "DELETE",
      `/api/collections/${collectionId}/views/${viewId}`,
      { cookie: memberCookie },
    );
    expect(deleted.status).toBe(200);
    expect(deleted.json).toEqual({ ok: true, id: viewId });

    const deletedAgain = await apiCall(
      "DELETE",
      `/api/collections/${collectionId}/views/${viewId}`,
      { cookie: memberCookie },
    );
    expect(deletedAgain.status).toBe(404);
  });

  test("MCP tools list_views, save_view, delete_view, and list_collections work for member and admin", async () => {
    const createViaMcp = await mcpCall(memberToken, "save_view", {
      collection: "tasks",
      name: "Срочные",
      layout: "table",
      sortBy: "due",
      sortDir: "asc",
      filters: [{ field: "status", op: "neq", value: "Готово" }],
      attentionOnly: true,
    });
    expect(createViaMcp.status).toBe(200);
    expect(createViaMcp.isError).toBe(false);
    expect(createViaMcp.text).toContain("Срочные");

    // Update by case-insensitive name match
    const updateByName = await mcpCall(adminToken, "save_view", {
      collection: "tasks",
      name: "срочные",
      layout: "board",
      groupBy: "status",
    });
    expect(updateByName.isError).toBe(false);
    expect(updateByName.text).toContain("обновлено");
    expect(updateByName.text).toContain("board");

    const listed = await mcpCall(memberToken, "list_views", {
      collection: "tasks",
    });
    expect(listed.isError).toBe(false);
    expect(listed.text).toContain("срочные");
    expect(listed.text).toContain('"groupBy":"status"');

    const collectionsRes = await mcpCall(memberToken, "list_collections");
    expect(collectionsRes.isError).toBe(false);
    expect(collectionsRes.text).toContain("представлений: 1");

    const views = listCollectionViews(collectionId);
    expect(views.length).toBe(1);
    const createdId = views[0]!.id;

    // Update by viewId
    const updateById = await mcpCall(memberToken, "save_view", {
      collection: "tasks",
      viewId: createdId,
      name: "По приоритету",
      sortBy: "priority",
      sortDir: "desc",
    });
    expect(updateById.isError).toBe(false);
    expect(updateById.text).toContain("По приоритету");

    const deletedViaMcp = await mcpCall(memberToken, "delete_view", {
      collection: "tasks",
      name: "по приоритету",
    });
    expect(deletedViaMcp.isError).toBe(false);
    expect(listCollectionViews(collectionId).length).toBe(0);
  });

  test("deleting a collection cascades to collection_views", async () => {
    const tempCol = createCollectionRecord({
      name: "Временная",
      fields: [{ key: "tag", label: "Тег", type: "text", showInList: true }],
    });
    const created = await apiCall(
      "POST",
      `/api/collections/${tempCol.id}/views`,
      {
        cookie: adminCookie,
        body: { name: "Вид временной", layout: "list" },
      },
    );
    expect(created.status).toBe(201);
    expect(listCollectionViews(tempCol.id).length).toBe(1);

    const delCol = await apiCall("DELETE", `/api/collections/${tempCol.id}`, {
      cookie: adminCookie,
    });
    expect(delCol.status).toBe(200);
    expect(listCollectionViews(tempCol.id).length).toBe(0);
    expect(listAllViews().some((v) => v.collection_id === tempCol.id)).toBe(
      false,
    );
  });
});

describe("Pure viewUtils evaluation", () => {
  const roomsCol: Collection = {
    id: 10,
    slug: "rooms",
    name: "Комнаты",
    icon: "",
    sort_order: 1,
    fields: [],
    created_at: "2026-01-01T00:00:00.000Z",
  };

  const pantryCol: Collection = {
    id: 20,
    slug: "pantry",
    name: "Кладовая",
    icon: "",
    sort_order: 2,
    fields: [
      { key: "note", label: "Заметка", type: "text", showInList: true },
      {
        key: "details",
        label: "Описание",
        type: "textarea",
        showInList: false,
      },
      {
        key: "qty",
        label: "Количество",
        type: "number",
        showInList: true,
        units: ["шт", "л"],
        defaultUnit: "шт",
      },
      { key: "price", label: "Цена", type: "number", showInList: true },
      { key: "expires", label: "Годен до", type: "date", showInList: true },
      {
        key: "status",
        label: "Статус",
        type: "select",
        showInList: true,
        options: ["В наличии", "Мало", "Закончилось"],
      },
      { key: "urgent", label: "Срочно", type: "boolean", showInList: true },
      { key: "photo", label: "Фото", type: "image", showInList: true },
      {
        key: "room",
        label: "Комната",
        type: "relation",
        showInList: true,
        targetCollectionSlug: "rooms",
      },
    ],
    created_at: "2026-01-01T00:00:00.000Z",
  };

  const roomKitchen: CollectionItem = {
    id: 101,
    collection_id: 10,
    name: "Кухня",
    values: {},
    updated_by: "Админ",
    updated_at: "2026-01-01T10:00:00.000Z",
  };

  const roomBalcony: CollectionItem = {
    id: 102,
    collection_id: 10,
    name: "Балкон",
    values: {},
    updated_by: "Админ",
    updated_at: "2026-01-01T10:00:00.000Z",
  };

  const itemMilk: CollectionItem = {
    id: 1,
    collection_id: 20,
    name: "Молоко",
    values: {
      note: "Домашнее",
      details: "Пастеризованное 3.2%",
      qty: { value: 2, unit: "л" },
      price: 120,
      expires: "2026-05-03",
      status: "Мало",
      urgent: true,
      photo: [
        {
          id: "11111111-1111-4111-8111-111111111111.jpg",
          url: "/api/uploads/11111111-1111-4111-8111-111111111111.jpg",
          filename: "milk.jpg",
          mimeType: "image/jpeg",
          size: 1024,
          uploadedAt: "2026-05-01T10:00:00.000Z",
        },
      ],
      room: 101,
    },
    updated_by: "Админ",
    updated_at: "2026-05-02T10:00:00.000Z",
  };

  const itemFlour: CollectionItem = {
    id: 2,
    collection_id: 20,
    name: "Мука",
    values: {
      note: "Пшеничная",
      details: "",
      qty: { value: 5, unit: "шт" },
      price: 85,
      expires: "2026-06-15",
      status: "В наличии",
      urgent: false,
      photo: [],
      room: 102,
    },
    updated_by: "Админ",
    updated_at: "2026-05-01T10:00:00.000Z",
  };

  const itemSalt: CollectionItem = {
    id: 3,
    collection_id: 20,
    name: "Соль",
    values: {
      note: null,
      details: null,
      qty: null,
      price: null,
      expires: null,
      status: null,
      urgent: false,
      photo: [],
      room: null,
    },
    updated_by: "Админ",
    updated_at: "2026-05-03T10:00:00.000Z",
  };

  const relationContext: RelationContext = {
    allCollections: [roomsCol, pantryCol],
    itemsByCollection: {
      10: [roomKitchen, roomBalcony],
      20: [itemMilk, itemFlour, itemSalt],
    },
  };

  const evaluated: EvaluatedCollection = {
    sidebarBadge: null,
    alerts: [],
    widgets: [],
    rowBadges: {
      1: { label: "Скоро истекает", tone: "warn" },
      2: { label: "ОК", tone: "neutral" },
    },
    rowActions: {},
    sections: null,
    sortOrder: [3, 1, 2],
    scriptErrors: [],
  };

  const items = [itemMilk, itemFlour, itemSalt];

  test("metadata helpers expose operators, groupable, board-groupable, and sortable fields", () => {
    expect(VIEW_LAYOUT_LABELS).toEqual({
      list: "Список",
      table: "Таблица",
      board: "Доска",
    });

    expect(getFilterOperatorsForField("__name__").map((o) => o.op)).toContain(
      "contains",
    );
    const boolField = pantryCol.fields.find((f) => f.key === "urgent")!;
    expect(getFilterOperatorsForField(boolField).map((o) => o.op)).toEqual([
      "is_true",
      "is_false",
    ]);

    expect(getGroupableFields(pantryCol).map((f) => f.key)).toEqual([
      "note",
      "expires",
      "status",
      "urgent",
      "room",
    ]);
    expect(getBoardGroupableFields(pantryCol).map((f) => f.key)).toEqual([
      "status",
      "urgent",
      "room",
    ]);
    expect(getSortableFields(pantryCol).map((s) => s.key)).toEqual([
      "__name__",
      "__updated_at__",
      "note",
      "qty",
      "price",
      "expires",
      "status",
      "urgent",
      "room",
    ]);
  });

  test("applyViewFilters handles search, attentionOnly, and all field types with AND semantics", () => {
    expect(
      applyViewFilters(
        items,
        pantryCol,
        DEFAULT_VIEW_CONFIG,
        relationContext,
        evaluated,
        "кухня",
      ).map((i) => i.id),
    ).toEqual([1]);

    expect(
      applyViewFilters(
        items,
        pantryCol,
        { ...DEFAULT_VIEW_CONFIG, attentionOnly: true },
        relationContext,
        evaluated,
      ).map((i) => i.id),
    ).toEqual([1]);

    expect(
      applyViewFilters(
        items,
        pantryCol,
        {
          ...DEFAULT_VIEW_CONFIG,
          filters: [
            { id: "1", field: "__name__", op: "contains", value: "мол" },
            { id: "2", field: "qty", op: "gte", value: 2 },
            { id: "3", field: "price", op: "lt", value: 150 },
            { id: "4", field: "expires", op: "before", value: "2026-05-10" },
            { id: "5", field: "status", op: "eq", value: "Мало" },
            { id: "6", field: "urgent", op: "is_true" },
            { id: "7", field: "photo", op: "is_not_empty" },
            { id: "8", field: "room", op: "eq", value: "101" },
          ],
        },
        relationContext,
        evaluated,
      ).map((i) => i.id),
    ).toEqual([1]);

    expect(
      applyViewFilters(
        items,
        pantryCol,
        {
          ...DEFAULT_VIEW_CONFIG,
          filters: [
            { id: "1", field: "photo", op: "is_empty" },
            { id: "2", field: "urgent", op: "is_false" },
            { id: "3", field: "room", op: "is_not_empty" },
          ],
        },
        relationContext,
      ).map((i) => i.id),
    ).toEqual([2]);

    expect(
      applyViewFilters(
        items,
        pantryCol,
        {
          ...DEFAULT_VIEW_CONFIG,
          filters: [
            { id: "1", field: "expires", op: "after", value: "2026-06-01" },
          ],
        },
        relationContext,
      ).map((i) => i.id),
    ).toEqual([2]);
  });

  test("applyViewSort sorts across types and always puts empty values last", () => {
    // Null sortBy preserves evaluated.sortOrder
    expect(
      applyViewSort(
        items,
        pantryCol,
        DEFAULT_VIEW_CONFIG,
        relationContext,
        evaluated,
      ).map((i) => i.id),
    ).toEqual([3, 1, 2]);

    // Number with units asc & desc: Salt (null) is always last
    expect(
      applyViewSort(
        items,
        pantryCol,
        { ...DEFAULT_VIEW_CONFIG, sortBy: "qty", sortDir: "asc" },
        relationContext,
      ).map((i) => i.id),
    ).toEqual([1, 2, 3]);

    expect(
      applyViewSort(
        items,
        pantryCol,
        { ...DEFAULT_VIEW_CONFIG, sortBy: "qty", sortDir: "desc" },
        relationContext,
      ).map((i) => i.id),
    ).toEqual([2, 1, 3]);

    // Plain number desc: Salt (null) still last
    expect(
      applyViewSort(
        items,
        pantryCol,
        { ...DEFAULT_VIEW_CONFIG, sortBy: "price", sortDir: "desc" },
        relationContext,
      ).map((i) => i.id),
    ).toEqual([1, 2, 3]);

    // Select follows field.options order (В наличии -> Мало), Salt (null) last
    expect(
      applyViewSort(
        items,
        pantryCol,
        { ...DEFAULT_VIEW_CONFIG, sortBy: "status", sortDir: "asc" },
        relationContext,
      ).map((i) => i.id),
    ).toEqual([2, 1, 3]);

    // Relation sorts by resolved target name (Балкон -> Кухня), Salt (null) last
    expect(
      applyViewSort(
        items,
        pantryCol,
        { ...DEFAULT_VIEW_CONFIG, sortBy: "room", sortDir: "asc" },
        relationContext,
      ).map((i) => i.id),
    ).toEqual([2, 1, 3]);

    // Boolean desc puts true first
    expect(
      applyViewSort(
        items,
        pantryCol,
        { ...DEFAULT_VIEW_CONFIG, sortBy: "urgent", sortDir: "desc" },
        relationContext,
      ).map((i) => i.id),
    ).toEqual([1, 2, 3]);

    // Built-in __updated_at__ desc
    expect(
      applyViewSort(
        items,
        pantryCol,
        { ...DEFAULT_VIEW_CONFIG, sortBy: "__updated_at__", sortDir: "desc" },
        relationContext,
      ).map((i) => i.id),
    ).toEqual([3, 1, 2]);
  });

  test("applyViewGrouping groups by select, boolean, relation, date, and text", () => {
    expect(
      applyViewGrouping(items, pantryCol, null, relationContext),
    ).toBeNull();
    expect(
      applyViewGrouping(items, pantryCol, "price", relationContext),
    ).toBeNull();

    // Select with includeEmptySchemaGroups: true includes empty "Закончилось"
    const selectBoard = applyViewGrouping(
      items,
      pantryCol,
      "status",
      relationContext,
      { includeEmptySchemaGroups: true },
    );
    expect(selectBoard?.map((g) => g.title)).toEqual([
      "В наличии",
      "Мало",
      "Закончилось",
      "Без значения",
    ]);
    expect(selectBoard?.[2]?.items).toEqual([]);
    expect(selectBoard?.[3]?.rawValue).toBeNull();

    // Boolean with includeEmptySchemaGroups: true
    const boolGroups = applyViewGrouping(
      [itemMilk],
      pantryCol,
      "urgent",
      relationContext,
      { includeEmptySchemaGroups: true },
    );
    expect(
      boolGroups?.map((g) => [g.title, g.rawValue, g.items.length]),
    ).toEqual([
      ["Срочно", true, 1],
      ["Не отмечено", false, 0],
    ]);

    // Relation with includeEmptySchemaGroups: true
    const relGroups = applyViewGrouping(
      [itemMilk, itemSalt],
      pantryCol,
      "room",
      relationContext,
      { includeEmptySchemaGroups: true },
    );
    expect(
      relGroups?.map((g) => [g.title, g.rawValue, g.items.length]),
    ).toEqual([
      ["Кухня", 101, 1],
      ["Балкон", 102, 0],
      ["Без связи", null, 1],
    ]);

    // Date grouping sorted chronologically + "Без даты"
    const dateGroups = applyViewGrouping(
      items,
      pantryCol,
      "expires",
      relationContext,
    );
    expect(dateGroups?.map((g) => g.rawValue)).toEqual([
      "2026-05-03",
      "2026-06-15",
      null,
    ]);
    expect(dateGroups?.[2]?.title).toBe("Без даты");

    // Text grouping sorted alphabetically + "Без значения"
    const textGroups = applyViewGrouping(
      items,
      pantryCol,
      "note",
      relationContext,
    );
    expect(textGroups?.map((g) => g.title)).toEqual([
      "Домашнее",
      "Пшеничная",
      "Без значения",
    ]);
  });

  test("configsEqual, isDefaultViewState, and cloneViewConfig behave accurately", () => {
    const sortDir: ViewSortDir = "desc";
    const cfg: ViewConfig = {
      groupBy: "status",
      sortBy: "qty",
      sortDir,
      filters: [{ id: "1", field: "status", op: "eq", value: "Мало" }],
      visibleFields: ["status", "qty"],
      attentionOnly: true,
    };
    const cloned = cloneViewConfig(cfg);
    expect(configsEqual(cfg, cloned)).toBe(true);
    cloned.filters[0]!.value = "Готово";
    expect(configsEqual(cfg, cloned)).toBe(false);

    expect(isDefaultViewState("list", DEFAULT_VIEW_CONFIG)).toBe(true);
    expect(isDefaultViewState("board", DEFAULT_VIEW_CONFIG)).toBe(false);
    expect(
      isDefaultViewState("list", {
        ...DEFAULT_VIEW_CONFIG,
        attentionOnly: true,
      }),
    ).toBe(false);
  });

  test("resolveScriptSections preserves script order when sortBy is null and applies sort order when sortBy is set", () => {
    const sections = [
      { title: "Основные", itemIds: [3, 1, 2] },
      { title: "Пустая", itemIds: [999] },
    ];

    const defaultSorted = applyViewSort(
      items,
      pantryCol,
      DEFAULT_VIEW_CONFIG,
      relationContext,
      evaluated,
    );
    const preserved = resolveScriptSections(sections, defaultSorted, null);
    expect(preserved?.map((s) => s.title)).toEqual(["Основные"]);
    expect(preserved?.[0]?.items.map((i) => i.id)).toEqual([3, 1, 2]);

    const sortedByPriceAsc = applyViewSort(
      items,
      pantryCol,
      { ...DEFAULT_VIEW_CONFIG, sortBy: "price", sortDir: "asc" },
      relationContext,
      evaluated,
    );
    const explicitSorted = resolveScriptSections(
      sections,
      sortedByPriceAsc,
      "price",
    );
    // Мука (85, id 2), Молоко (120, id 1), Соль (null -> last, id 3)
    expect(explicitSorted?.[0]?.items.map((i) => i.id)).toEqual([2, 1, 3]);
  });
});

describe("db.ts collection views CRUD", () => {
  test("creates, updates, lists, and deletes views in sort_order", () => {
    resetDatabase();
    const col = createCollectionRecord({
      name: "Склад",
      fields: [
        { key: "cat", label: "Категория", type: "text", showInList: true },
      ],
    });
    const v1 = createCollectionViewRecord({
      collectionId: col.id,
      name: "Первый",
      layout: "list",
      createdBy: "Админ",
    });
    const v2 = createCollectionViewRecord({
      collectionId: col.id,
      name: "Второй",
      layout: "table",
      createdBy: "Админ",
    });
    expect(v1.sort_order).toBe(0);
    expect(v2.sort_order).toBe(1);
    expect(listCollectionViews(col.id).map((v) => v.name)).toEqual([
      "Первый",
      "Второй",
    ]);

    const updated = updateCollectionViewRecord(col.id, v1.id, {
      name: "Обновлённый",
      layout: "board",
      sortOrder: 10,
    });
    expect(updated?.name).toBe("Обновлённый");
    expect(updated?.layout).toBe("board");
    expect(listCollectionViews(col.id).map((v) => v.name)).toEqual([
      "Второй",
      "Обновлённый",
    ]);

    expect(deleteCollectionViewRecord(col.id, v2.id)).toBe(true);
    expect(deleteCollectionViewRecord(col.id, v2.id)).toBe(false);
    expect(listCollectionViews(col.id).map((v) => v.name)).toEqual([
      "Обновлённый",
    ]);
  });
});
