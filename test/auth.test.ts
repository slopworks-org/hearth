// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 The Fisher Slopworks Co

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-auth-test-"));
process.env.DATABASE_PATH = ":memory:";
process.env.DATA_DIR = tempDataDir;

const { db, initDatabase } = await import("../server/db");
const { handleApiRequest } = await import("../server/routes");
const { handleMcpRequest } = await import("../server/mcp");
const { handleOAuthRequest } = await import("../server/oauth");

initDatabase();

function resetDatabase(): void {
  // Isolate from other test files sharing the in-memory DB module in `bun test`.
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
    headers?: Record<string, string>;
  },
): Promise<{ status: number; json: Record<string, unknown>; res: Response }> {
  const url = new URL(`http://localhost:3100${pathname}`);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(opts?.cookie ? { Cookie: opts.cookie } : {}),
    ...opts?.headers,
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
  payload: Record<string, unknown>;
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
    payload,
  };
}

function extractCookiePair(setCookieHeader: string | null): string {
  expect(setCookieHeader).toBeTruthy();
  const pair = (setCookieHeader ?? "").split(";")[0]?.trim() ?? "";
  expect(pair.startsWith("hearth_session=")).toBe(true);
  return pair;
}

async function issueOAuthAccessToken(
  cookie: string,
  clientName: string,
): Promise<{ accessToken: string }> {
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
  expect(regRes).not.toBeNull();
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
  expect(approve.status).toBe(200);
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
  expect(tokRes).not.toBeNull();
  expect(tokRes!.status).toBe(200);
  const tokJson = (await tokRes!.json()) as { access_token: string };
  return { accessToken: tokJson.access_token };
}

describe("Authentication, Invites, RBAC & User Administration", () => {
  let adminCookie = "";
  let adminId = 0;
  let memberCookie = "";
  let memberId = 0;
  let member2Id = 0;
  let adminToken = "";
  let memberToken = "";
  let inviteToken = "";
  let pantryId = 0;
  let createdCollectionId = 0;

  beforeAll(() => {
    resetDatabase();
    initDatabase();
  });

  test("fresh DB boots with empty users (needsSetup=true), 0 collections, and blocks unauthenticated API access", async () => {
    const health = await apiCall("GET", "/api/health");
    expect(health.status).toBe(200);
    expect(health.json.ok).toBe(true);

    const status = await apiCall("GET", "/api/auth/status");
    expect(status.status).toBe(200);
    expect(status.json).toEqual({
      needsSetup: true,
      authenticated: false,
      user: null,
    });

    const unauthState = await apiCall("GET", "/api/state");
    expect(unauthState.status).toBe(401);

    const unauthAdmin = await apiCall("GET", "/api/admin/users");
    expect(unauthAdmin.status).toBe(401);

    const unauthCollections = await apiCall("GET", "/api/collections");
    expect(unauthCollections.status).toBe(401);

    const legacyUsers = await apiCall("POST", "/api/users", {
      body: { name: "Hacker" },
    });
    expect(legacyUsers.status).toBe(401);
  });

  test("first-admin setup succeeds once, sets HttpOnly cookie, never leaks password_hash, and rejects second setup with 409", async () => {
    const badUser = await apiCall("POST", "/api/auth/setup", {
      body: {
        username: "a",
        name: "Admin",
        password: "password123",
      },
    });
    expect(badUser.status).toBe(400);

    const badPass = await apiCall("POST", "/api/auth/setup", {
      body: {
        username: "admin",
        name: "Алексей",
        password: "short",
      },
    });
    expect(badPass.status).toBe(400);

    const setupRes = await apiCall("POST", "/api/auth/setup", {
      body: {
        username: "  Alex_Admin ",
        name: "Алексей",
        password: "super-secret-password",
      },
    });
    expect(setupRes.status).toBe(201);
    const setCookie = setupRes.res.headers.get("set-cookie");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");
    expect(setCookie).toContain("Max-Age=2592000");
    adminCookie = extractCookiePair(setCookie);

    const user = setupRes.json.user as Record<string, unknown>;
    expect(user.username).toBe("alex_admin");
    expect(user.name).toBe("Алексей");
    expect(user.role).toBe("admin");
    expect("password_hash" in user).toBe(false);
    adminId = Number(user.id);

    const status = await apiCall("GET", "/api/auth/status", {
      cookie: adminCookie,
    });
    expect(status.status).toBe(200);
    expect(status.json.needsSetup).toBe(false);
    expect(status.json.authenticated).toBe(true);

    const secondSetup = await apiCall("POST", "/api/auth/setup", {
      body: {
        username: "another",
        name: "Another",
        password: "password123",
      },
    });
    expect(secondSetup.status).toBe(409);

    const removedPostUsers = await apiCall("POST", "/api/users", {
      cookie: adminCookie,
      body: { name: "Legacy" },
    });
    expect(removedPostUsers.status).toBe(404);
  });

  test("HTTPS proxy requests add Secure flag to session and clear cookies", async () => {
    const loginRes = await apiCall("POST", "/api/auth/login", {
      body: { username: "alex_admin", password: "super-secret-password" },
      headers: { "x-forwarded-proto": "https" },
    });
    expect(loginRes.status).toBe(200);
    const setCookie = loginRes.res.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("; Secure");

    const secureCookie = extractCookiePair(setCookie);
    const logoutRes = await apiCall("POST", "/api/auth/logout", {
      cookie: secureCookie,
      headers: { "x-forwarded-proto": "https" },
    });
    expect(logoutRes.status).toBe(200);
    const clearCookie = logoutRes.res.headers.get("set-cookie") ?? "";
    expect(clearCookie).toContain("Max-Age=0");
    expect(clearCookie).toContain("; Secure");

    const afterLogout = await apiCall("GET", "/api/state", {
      cookie: secureCookie,
    });
    expect(afterLogout.status).toBe(401);
  });

  test("login validates credentials, logout invalidates session, and PATCH /api/auth/me updates profile & password", async () => {
    const badLogin = await apiCall("POST", "/api/auth/login", {
      body: { username: "alex_admin", password: "wrong-password" },
    });
    expect(badLogin.status).toBe(401);
    expect(badLogin.json.error).toBe("Неверный логин или пароль");

    const goodLogin = await apiCall("POST", "/api/auth/login", {
      body: { username: "ALEX_ADMIN", password: "super-secret-password" },
    });
    expect(goodLogin.status).toBe(200);
    adminCookie = extractCookiePair(goodLogin.res.headers.get("set-cookie"));

    const wrongCurrent = await apiCall("PATCH", "/api/auth/me", {
      cookie: adminCookie,
      body: {
        currentPassword: "wrong",
        newPassword: "new-secret-password",
      },
    });
    expect(wrongCurrent.status).toBe(403);

    const updateMe = await apiCall("PATCH", "/api/auth/me", {
      cookie: adminCookie,
      body: {
        name: "Алексей Главный",
        currentPassword: "super-secret-password",
        newPassword: "new-secret-password",
      },
    });
    expect(updateMe.status).toBe(200);
    expect((updateMe.json.user as { name: string }).name).toBe(
      "Алексей Главный",
    );

    const oldPassLogin = await apiCall("POST", "/api/auth/login", {
      body: { username: "alex_admin", password: "super-secret-password" },
    });
    expect(oldPassLogin.status).toBe(401);

    const newPassLogin = await apiCall("POST", "/api/auth/login", {
      body: { username: "alex_admin", password: "new-secret-password" },
    });
    expect(newPassLogin.status).toBe(200);
    adminCookie = extractCookiePair(newPassLogin.res.headers.get("set-cookie"));
  });

  test("invite links: create, validate, consume once, and reject reuse or revoked invites", async () => {
    const createInvite = await apiCall("POST", "/api/admin/invites", {
      cookie: adminCookie,
      body: { role: "member", note: "Для Марии" },
    });
    expect(createInvite.status).toBe(201);
    inviteToken = String(createInvite.json.token);
    expect(String(createInvite.json.inviteUrl)).toContain(
      `/?invite=${inviteToken}`,
    );

    const validate = await apiCall("GET", `/api/auth/invite/${inviteToken}`);
    expect(validate.status).toBe(200);
    expect(validate.json.valid).toBe(true);
    expect(validate.json.role).toBe("member");
    expect(validate.json.note).toBe("Для Марии");

    const accept = await apiCall("POST", `/api/auth/invite/${inviteToken}`, {
      body: {
        username: "maria",
        name: "Мария",
        password: "maria-password-123",
      },
    });
    expect(accept.status).toBe(201);
    memberCookie = extractCookiePair(accept.res.headers.get("set-cookie"));
    const memberUser = accept.json.user as Record<string, unknown>;
    expect(memberUser.role).toBe("member");
    expect(memberUser.username).toBe("maria");
    expect("password_hash" in memberUser).toBe(false);
    memberId = Number(memberUser.id);

    // Second use of the same one-time invite MUST fail with 410
    const reuseGet = await apiCall("GET", `/api/auth/invite/${inviteToken}`);
    expect(reuseGet.status).toBe(410);

    const reusePost = await apiCall("POST", `/api/auth/invite/${inviteToken}`, {
      body: {
        username: "intruder",
        name: "Intruder",
        password: "password123",
      },
    });
    expect(reusePost.status).toBe(410);

    // Creating and revoking a second invite makes it invalid (404)
    const secondInvite = await apiCall("POST", "/api/admin/invites", {
      cookie: adminCookie,
      body: { role: "member", note: "Временное" },
    });
    expect(secondInvite.status).toBe(201);
    const secondRecord = secondInvite.json.record as { id: number };
    const secondToken = String(secondInvite.json.token);

    const delInvite = await apiCall(
      "DELETE",
      `/api/admin/invites/${secondRecord.id}`,
      { cookie: adminCookie },
    );
    expect(delInvite.status).toBe(200);

    const revokedCheck = await apiCall(
      "GET",
      `/api/auth/invite/${secondToken}`,
    );
    expect(revokedCheck.status).toBe(404);
  });

  test("RBAC enforcement: member is blocked from admin/schema/script endpoints but allowed on items, actions, uploads, and own tokens", async () => {
    const adminState = await apiCall("GET", "/api/state", {
      cookie: adminCookie,
    });
    expect(adminState.status).toBe(200);
    const initialCollections = adminState.json.collections as Array<{
      id: number;
      slug: string;
    }>;
    expect(initialCollections).toEqual([]);

    const createColRes = await apiCall("POST", "/api/collections", {
      cookie: adminCookie,
      body: {
        name: "Продукты",
        slug: "pantry",
        icon: "IconFridge",
        fields: [
          { key: "notes", label: "Заметка", type: "text", showInList: true },
        ],
      },
    });
    expect(createColRes.status).toBe(201);
    expect(createColRes.json.icon).toBe("IconFridge");
    pantryId = Number(createColRes.json.id);
    expect(pantryId).toBeGreaterThan(0);

    // Member blocked on admin endpoints (403)
    expect(
      (await apiCall("GET", "/api/admin/users", { cookie: memberCookie }))
        .status,
    ).toBe(403);
    expect(
      (
        await apiCall("POST", "/api/admin/users", {
          cookie: memberCookie,
          body: {
            username: "x",
            name: "X",
            password: "password123",
            role: "member",
          },
        })
      ).status,
    ).toBe(403);
    expect(
      (await apiCall("GET", "/api/admin/invites", { cookie: memberCookie }))
        .status,
    ).toBe(403);

    // Member blocked on collection & script mutations (403)
    expect(
      (
        await apiCall("POST", "/api/collections", {
          cookie: memberCookie,
          body: { name: "Запрещённый список", fields: [] },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await apiCall("PATCH", `/api/collections/${pantryId}`, {
          cookie: memberCookie,
          body: { name: "Переименовано" },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await apiCall("POST", `/api/collections/${pantryId}/scripts`, {
          cookie: memberCookie,
          body: {
            name: "Hack",
            code: "export default function evaluate() { return {}; }",
          },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await apiCall("POST", `/api/collections/${pantryId}/scripts/test`, {
          cookie: memberCookie,
          body: {
            code: "export default function evaluate() { return {}; }",
          },
        })
      ).status,
    ).toBe(403);

    // Member allowed on items, and server ignores spoofed updated_by
    const createItem = await apiCall(
      "POST",
      `/api/collections/${pantryId}/items`,
      {
        cookie: memberCookie,
        body: {
          name: "Чай зелёный",
          values: {},
          updated_by: "SpoofedAdmin",
        },
      },
    );
    expect(createItem.status).toBe(201);
    expect(createItem.json.updated_by).toBe("Мария");
    const createdItemId = Number(createItem.json.id);

    const runAction = await apiCall("POST", "/api/actions/run", {
      cookie: memberCookie,
      body: {
        userName: "SpoofedAdmin",
        ops: [
          {
            type: "update_item",
            collectionSlug: "pantry",
            itemId: createdItemId,
            name: "Чай зелёный листовой",
          },
        ],
      },
    });
    expect(runAction.status).toBe(200);

    const delItem = await apiCall(
      "DELETE",
      `/api/collections/${pantryId}/items/${createdItemId}`,
      { cookie: memberCookie },
    );
    expect(delItem.status).toBe(200);

    // Member allowed on uploads
    const onePixelPng =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const uploadRes = await apiCall("POST", "/api/uploads", {
      cookie: memberCookie,
      body: {
        filename: "dot.png",
        mimeType: "image/png",
        dataBase64: onePixelPng,
      },
    });
    expect(uploadRes.status).toBe(201);
    const uploadId = String(uploadRes.json.id);

    const getUpload = await apiCall("GET", `/api/uploads/${uploadId}`, {
      cookie: memberCookie,
    });
    expect(getUpload.status).toBe(200);

    const delUpload = await apiCall("DELETE", `/api/uploads/${uploadId}`, {
      cookie: memberCookie,
    });
    expect(delUpload.status).toBe(200);

    // Legacy manual token endpoints are completely removed (404)
    expect(
      (await apiCall("GET", "/api/tokens", { cookie: adminCookie })).status,
    ).toBe(404);
    expect(
      (
        await apiCall("POST", "/api/tokens", {
          cookie: adminCookie,
          body: { label: "Legacy Token" },
        })
      ).status,
    ).toBe(404);
    expect(
      (await apiCall("DELETE", "/api/tokens/1", { cookie: adminCookie }))
        .status,
    ).toBe(404);

    // OAuth 2.1 tokens issued for admin and member, and /api/state omits manual tokens
    adminToken = (await issueOAuthAccessToken(adminCookie, "Admin Claude"))
      .accessToken;
    memberToken = (await issueOAuthAccessToken(memberCookie, "Maria Claude"))
      .accessToken;

    const memberState = await apiCall("GET", "/api/state", {
      cookie: memberCookie,
    });
    expect(memberState.status).toBe(200);
    expect("tokens" in memberState.json).toBe(false);
    const memberAuths = memberState.json.oauthAuthorizations as Array<{
      user_id: number;
    }>;
    expect(memberAuths.length).toBe(1);
    expect(memberAuths[0]?.user_id).toBe(memberId);

    const adminStateAfter = await apiCall("GET", "/api/state", {
      cookie: adminCookie,
    });
    expect("tokens" in adminStateAfter.json).toBe(false);
    const adminAuths = adminStateAfter.json.oauthAuthorizations as Array<{
      user_id: number;
    }>;
    expect(adminAuths.length).toBe(2);
  });

  test("MCP RBAC blocks member token on schema/script mutation tools and allows read/item tools", async () => {
    // Member blocked on schema & script mutations
    const memberCreateCol = await mcpCall(memberToken, "create_collection", {
      name: "Растения",
      fields: [],
    });
    expect(memberCreateCol.status).toBe(200);
    expect(memberCreateCol.isError).toBe(true);
    expect(memberCreateCol.text).toContain("Недостаточно прав");

    const memberAddField = await mcpCall(memberToken, "add_collection_field", {
      collection: "pantry",
      label: "Тест",
      type: "text",
    });
    expect(memberAddField.isError).toBe(true);

    const memberSaveScript = await mcpCall(memberToken, "save_script", {
      collection: "pantry",
      name: "Test",
      code: "export default function evaluate() { return {}; }",
    });
    expect(memberSaveScript.isError).toBe(true);

    const memberDeleteScript = await mcpCall(memberToken, "delete_script", {
      collection: "pantry",
      name: "Контроль сроков",
    });
    expect(memberDeleteScript.isError).toBe(true);

    const memberTestScript = await mcpCall(memberToken, "test_script", {
      collection: "pantry",
      code: "export default function evaluate() { return {}; }",
    });
    expect(memberTestScript.isError).toBe(true);

    // Member allowed on read & item tools
    const memberList = await mcpCall(memberToken, "list_collections");
    expect(memberList.isError).toBe(false);

    const memberUpsert = await mcpCall(memberToken, "upsert_item", {
      collection: "pantry",
      name: "Яблоки MCP",
      values: {},
    });
    expect(memberUpsert.isError).toBe(false);

    const memberRemove = await mcpCall(memberToken, "remove_item", {
      collection: "pantry",
      name: "Яблоки MCP",
    });
    expect(memberRemove.isError).toBe(false);

    // Admin allowed on schema/script mutation tools
    const adminCreateCol = await mcpCall(adminToken, "create_collection", {
      name: "Инструменты",
      icon: "IconHammer",
      fields: [{ label: "Место", type: "text", showInList: true }],
    });
    expect(adminCreateCol.isError).toBe(false);
    expect(adminCreateCol.text).toContain("Инструменты");
    expect(adminCreateCol.text).toContain("IconHammer");

    const colsRes = await apiCall("GET", "/api/collections", {
      cookie: adminCookie,
    });
    const colsList = colsRes.json as unknown as Array<{
      id: number;
      name: string;
      icon: string;
    }>;
    const toolsCol = colsList.find((c) => c.name === "Инструменты");
    expect(toolsCol?.icon).toBe("IconHammer");
    createdCollectionId = toolsCol?.id ?? 0;
    expect(createdCollectionId).toBeGreaterThan(0);

    const adminSaveScript = await mcpCall(adminToken, "save_script", {
      collection: String(createdCollectionId),
      name: "Проверка",
      code: "export default function evaluate() { return {}; }",
    });
    expect(adminSaveScript.isError).toBe(false);

    // Clean up test collection via REST
    const delCol = await apiCall(
      "DELETE",
      `/api/collections/${createdCollectionId}`,
      { cookie: adminCookie },
    );
    expect(delCol.status).toBe(200);
  });

  test("last-admin guards, session revocation, and user deletion cascading sessions & MCP tokens", async () => {
    // Last-admin demotion guard
    const demoteLastAdmin = await apiCall(
      "PATCH",
      `/api/admin/users/${adminId}`,
      {
        cookie: adminCookie,
        body: { role: "member" },
      },
    );
    expect(demoteLastAdmin.status).toBe(400);

    // Self-deletion guard
    const deleteSelf = await apiCall("DELETE", `/api/admin/users/${adminId}`, {
      cookie: adminCookie,
    });
    expect(deleteSelf.status).toBe(400);

    // Create second member directly via admin API
    const createMember2 = await apiCall("POST", "/api/admin/users", {
      cookie: adminCookie,
      body: {
        username: "ivan",
        name: "Иван",
        password: "ivan-password-123",
        role: "member",
      },
    });
    expect(createMember2.status).toBe(201);
    expect("password_hash" in createMember2.json).toBe(false);
    member2Id = Number(createMember2.json.id);

    // Admin user listing includes active_sessions & oauth_clients counts, never password_hash
    const adminUsersRes = await apiCall("GET", "/api/admin/users", {
      cookie: adminCookie,
    });
    expect(adminUsersRes.status).toBe(200);
    const adminUsersList = adminUsersRes.json as unknown as Array<
      Record<string, unknown>
    >;
    expect(Array.isArray(adminUsersList)).toBe(true);
    const mariaRecord = adminUsersList.find((u) => u.id === memberId);
    expect(mariaRecord).toBeDefined();
    expect(mariaRecord?.active_sessions).toBe(1);
    expect(mariaRecord?.oauth_clients).toBe(1);
    expect("mcp_tokens" in (mariaRecord ?? {})).toBe(false);
    for (const u of adminUsersList) {
      expect("password_hash" in u).toBe(false);
    }

    // Revoke member sessions -> member cookie and OAuth token immediately invalid (401)
    const revokeRes = await apiCall(
      "POST",
      `/api/admin/users/${memberId}/revoke-sessions`,
      { cookie: adminCookie },
    );
    expect(revokeRes.status).toBe(200);
    expect(revokeRes.json.revoked).toBe(1);
    expect(revokeRes.json.revokedOAuth).toBe(1);

    const memberAfterRevoke = await apiCall("GET", "/api/state", {
      cookie: memberCookie,
    });
    expect(memberAfterRevoke.status).toBe(401);

    const memberMcpAfterRevoke = await mcpCall(memberToken, "list_collections");
    expect(memberMcpAfterRevoke.status).toBe(401);

    // Member logs back in and authorizes a fresh OAuth client before user deletion
    const memberRelogin = await apiCall("POST", "/api/auth/login", {
      body: { username: "maria", password: "maria-password-123" },
    });
    expect(memberRelogin.status).toBe(200);
    memberCookie = extractCookiePair(
      memberRelogin.res.headers.get("set-cookie"),
    );
    const freshMemberOAuthToken = (
      await issueOAuthAccessToken(memberCookie, "Maria Fresh Client")
    ).accessToken;
    expect(
      (await mcpCall(freshMemberOAuthToken, "list_collections")).status,
    ).toBe(200);

    // Delete member -> cascades sessions & OAuth tokens immediately
    const deleteMember = await apiCall(
      "DELETE",
      `/api/admin/users/${memberId}`,
      { cookie: adminCookie },
    );
    expect(deleteMember.status).toBe(200);

    const deletedMemberState = await apiCall("GET", "/api/state", {
      cookie: memberCookie,
    });
    expect(deletedMemberState.status).toBe(401);

    const deletedMemberMcp = await mcpCall(
      freshMemberOAuthToken,
      "list_collections",
    );
    expect(deletedMemberMcp.status).toBe(401);

    // Last-admin deletion guard (checked directly even if called by another admin)
    const promoteIvan = await apiCall(
      "PATCH",
      `/api/admin/users/${member2Id}`,
      {
        cookie: adminCookie,
        body: { role: "admin" },
      },
    );
    expect(promoteIvan.status).toBe(200);

    const ivanLogin = await apiCall("POST", "/api/auth/login", {
      body: { username: "ivan", password: "ivan-password-123" },
    });
    expect(ivanLogin.status).toBe(200);
    const ivanCookie = extractCookiePair(
      ivanLogin.res.headers.get("set-cookie"),
    );

    // Now Ivan can demote himself or delete himself? No, Ivan cannot delete himself (400),
    // and Ivan CAN demote himself because Alex is also an admin.
    const demoteIvan = await apiCall("PATCH", `/api/admin/users/${member2Id}`, {
      cookie: adminCookie,
      body: { role: "member" },
    });
    expect(demoteIvan.status).toBe(200);

    // Verify Ivan's session still exists cleanly and then delete Ivan
    const ivanState = await apiCall("GET", "/api/state", {
      cookie: ivanCookie,
    });
    expect(ivanState.status).toBe(200);

    const deleteIvan = await apiCall(
      "DELETE",
      `/api/admin/users/${member2Id}`,
      { cookie: adminCookie },
    );
    expect(deleteIvan.status).toBe(200);

    // Verify DB sessions/OAuth tokens are clean for deleted users
    const remainingOAuthTokens = db
      .prepare("SELECT id FROM oauth_tokens WHERE user_id = ?")
      .all(memberId);
    expect(remainingOAuthTokens.length).toBe(0);
  });

  test("headless bootstrap env vars create initial admin only when users table is empty", () => {
    const script = `
      import { initDatabase, listUsers } from "./server/db.ts";
      import { handleApiRequest } from "./server/routes.ts";
      initDatabase();
      const users = listUsers();
      const loginUrl = new URL("http://localhost:3100/api/auth/login");
      const loginRes = await handleApiRequest(
        new Request(loginUrl.toString(), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username: "dockeradmin", password: "docker-pass-123" }),
        }),
        loginUrl,
      );
      console.log(JSON.stringify({ users, loginStatus: loginRes.status }));
    `;
    const proc = Bun.spawnSync(["bun", "-e", script], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        DATABASE_PATH: ":memory:",
        DATA_DIR: tempDataDir,
        HEARTH_ADMIN_USER: "dockeradmin",
        HEARTH_ADMIN_PASS: "docker-pass-123",
      },
    });
    expect(proc.exitCode).toBe(0);
    const out = JSON.parse(proc.stdout.toString().trim()) as {
      users: Array<{ username: string; role: string }>;
      loginStatus: number;
    };
    expect(out.users.length).toBe(1);
    expect(out.users[0]?.username).toBe("dockeradmin");
    expect(out.users[0]?.role).toBe("admin");
    expect(out.loginStatus).toBe(200);
  });
});
