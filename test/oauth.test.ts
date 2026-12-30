// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 The Fisher Slopworks Co

import { afterAll, describe, expect, test } from "bun:test";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tempDataDir = fs.mkdtempSync(
  path.join(os.tmpdir(), "hearth-oauth-test-"),
);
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

function generatePkcePair(): { verifier: string; challenge: string } {
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto
    .createHash("sha256")
    .update(verifier)
    .digest("base64url");
  return { verifier, challenge };
}

function extractCookiePair(setCookieHeader: string | null): string {
  expect(setCookieHeader).toBeTruthy();
  const pair = (setCookieHeader ?? "").split(";")[0]?.trim() ?? "";
  expect(pair.startsWith("hearth_session=")).toBe(true);
  return pair;
}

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

async function oauthCall(
  method: string,
  pathname: string,
  opts?: {
    jsonBody?: unknown;
    formBody?: Record<string, string>;
    headers?: Record<string, string>;
  },
): Promise<{ status: number; json: Record<string, unknown>; res: Response }> {
  const url = new URL(`http://localhost:3100${pathname}`);
  const headers: Record<string, string> = { ...opts?.headers };
  let body: string | undefined;
  if (opts?.formBody !== undefined) {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    body = new URLSearchParams(opts.formBody).toString();
  } else if (opts?.jsonBody !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.jsonBody);
  }
  const req = new Request(url.toString(), {
    method,
    headers,
    ...(body !== undefined ? { body } : {}),
  });
  const res = await handleOAuthRequest(req, url);
  expect(res).not.toBeNull();
  const response = res!;
  const json = (await response.json().catch(() => ({}))) as Record<
    string,
    unknown
  >;
  return { status: response.status, json, res: response };
}

async function mcpCall(
  token: string | null,
  methodName: string,
  params: Record<string, unknown> = {},
): Promise<{
  status: number;
  res: Response;
  payload: Record<string, unknown>;
  isError: boolean;
  text: string;
}> {
  const url = new URL("http://localhost:3100/mcp");
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (token !== null) {
    headers.Authorization = `Bearer ${token}`;
  }
  const req = new Request(url.toString(), {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: methodName,
      params,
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
    res,
    payload,
    isError: Boolean(result?.isError),
    text: result?.content?.[0]?.text ?? "",
  };
}

describe("MCP OAuth 2.1 Authorization Specification", () => {
  let adminCookie = "";
  let memberCookie = "";
  let memberId = 0;
  let publicClientId = "";
  let confidentialClientId = "";
  let confidentialClientSecret = "";
  let adminAccessToken = "";
  let adminRefreshToken = "";
  let adminAuthId = 0;

  test("bootstrap admin and member accounts for OAuth tests", async () => {
    resetDatabase();
    initDatabase();

    const setup = await apiCall("POST", "/api/auth/setup", {
      body: {
        username: "oauthadmin",
        name: "Ольга Админ",
        password: "admin-password-123",
      },
    });
    expect(setup.status).toBe(201);
    adminCookie = extractCookiePair(setup.res.headers.get("set-cookie"));

    const createCol = await apiCall("POST", "/api/collections", {
      cookie: adminCookie,
      body: {
        name: "Продукты",
        slug: "pantry",
        icon: "IconFridge",
        fields: [],
      },
    });
    expect(createCol.status).toBe(201);

    const createMember = await apiCall("POST", "/api/admin/users", {
      cookie: adminCookie,
      body: {
        username: "oauthmember",
        name: "Борис Участник",
        password: "member-password-123",
        role: "member",
      },
    });
    expect(createMember.status).toBe(201);
    memberId = Number(createMember.json.id);

    const loginMember = await apiCall("POST", "/api/auth/login", {
      body: {
        username: "oauthmember",
        password: "member-password-123",
      },
    });
    expect(loginMember.status).toBe(200);
    memberCookie = extractCookiePair(loginMember.res.headers.get("set-cookie"));
  });

  test("POST /mcp unauthenticated or with non-OAuth tokens returns 401 with RFC 9728 WWW-Authenticate header", async () => {
    const missing = await mcpCall(null, "tools/list");
    expect(missing.status).toBe(401);
    expect(missing.res.headers.get("www-authenticate")).toBe(
      'Bearer realm="hearth", resource_metadata="http://localhost:3100/.well-known/oauth-protected-resource"',
    );

    const invalid = await mcpCall("hrt_oa_invalid_token_123", "tools/list");
    expect(invalid.status).toBe(401);
    expect(invalid.res.headers.get("www-authenticate")).toBe(
      'Bearer realm="hearth", resource_metadata="http://localhost:3100/.well-known/oauth-protected-resource", error="invalid_token"',
    );

    const nonOAuthBearer = await mcpCall(
      "hrt_manual_legacy_token",
      "tools/list",
    );
    expect(nonOAuthBearer.status).toBe(401);
    expect(nonOAuthBearer.res.headers.get("www-authenticate")).toBe(
      'Bearer realm="hearth", resource_metadata="http://localhost:3100/.well-known/oauth-protected-resource", error="invalid_token"',
    );

    // ?token= query parameter is rejected even without Authorization header
    const queryUrl = new URL(
      "http://localhost:3100/mcp?token=hrt_manual_legacy_token",
    );
    const queryRes = await handleMcpRequest(
      new Request(queryUrl.toString(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
      queryUrl,
    );
    expect(queryRes.status).toBe(401);
    expect(queryRes.headers.get("www-authenticate")).toBe(
      'Bearer realm="hearth", resource_metadata="http://localhost:3100/.well-known/oauth-protected-resource"',
    );
  });

  test("RFC 9728 & RFC 8414 discovery metadata endpoints include CORS and forwarded origin", async () => {
    const prm = await oauthCall(
      "GET",
      "/.well-known/oauth-protected-resource",
      {
        headers: {
          "X-Forwarded-Proto": "https",
          Host: "home.example.ts.net",
        },
      },
    );
    expect(prm.status).toBe(200);
    expect(prm.res.headers.get("access-control-allow-origin")).toBe("*");
    expect(prm.json).toEqual({
      resource: "https://home.example.ts.net/mcp",
      authorization_servers: ["https://home.example.ts.net"],
      bearer_methods_supported: ["header"],
      scopes_supported: ["mcp:read", "mcp:write", "mcp:admin"],
    });

    const prmSub = await oauthCall(
      "GET",
      "/.well-known/oauth-protected-resource/mcp",
    );
    expect(prmSub.status).toBe(200);
    expect(prmSub.json.resource).toBe("http://localhost:3100/mcp");

    const asMeta = await oauthCall(
      "GET",
      "/.well-known/oauth-authorization-server",
    );
    expect(asMeta.status).toBe(200);
    expect(asMeta.res.headers.get("access-control-allow-origin")).toBe("*");
    expect(asMeta.json).toEqual({
      issuer: "http://localhost:3100",
      authorization_endpoint: "http://localhost:3100/oauth/authorize",
      token_endpoint: "http://localhost:3100/oauth/token",
      registration_endpoint: "http://localhost:3100/oauth/register",
      revocation_endpoint: "http://localhost:3100/oauth/revoke",
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none", "client_secret_post"],
      scopes_supported: ["mcp:read", "mcp:write", "mcp:admin"],
    });

    const preflight = await oauthCall("OPTIONS", "/oauth/token");
    expect(preflight.status).toBe(204);
    expect(preflight.res.headers.get("access-control-allow-origin")).toBe("*");
    expect(preflight.res.headers.get("access-control-allow-headers")).toContain(
      "MCP-Protocol-Version",
    );
  });

  test("RFC 7591 dynamic client registration validates redirect_uris and supports public & confidential clients", async () => {
    // Reject dangerous redirect URI schemes & non-localhost plain HTTP
    for (const badUri of [
      "javascript:alert(1)",
      "data:text/html,<h1>x</h1>",
      "vbscript:msgbox(1)",
      "file:///etc/passwd",
      "http://evil.example.com/callback",
      "https://valid.example.com/cb#frag",
    ]) {
      const bad = await oauthCall("POST", "/oauth/register", {
        jsonBody: {
          client_name: "Bad Client",
          redirect_uris: [badUri],
        },
      });
      expect(bad.status).toBe(400);
      expect(bad.json.error).toBe("invalid_redirect_uri");
    }

    // Public PKCE client with localhost, loopback IPv4/IPv6, https, and native custom scheme
    const regPublic = await oauthCall("POST", "/oauth/register", {
      jsonBody: {
        client_name: "Cursor Desktop",
        redirect_uris: [
          "http://localhost:54321/callback?source=mcp",
          "http://127.0.0.1:54321/cb",
          "http://[::1]:54321/cb",
          "https://claude.ai/api/mcp/auth_callback",
          "cursor://anysphere.cursor-retrieval/oauth/callback",
        ],
      },
    });
    expect(regPublic.status).toBe(201);
    expect(String(regPublic.json.client_id)).toMatch(
      /^hrt_client_[0-9a-f]{24}$/,
    );
    expect(regPublic.json.token_endpoint_auth_method).toBe("none");
    expect("client_secret" in regPublic.json).toBe(false);
    publicClientId = String(regPublic.json.client_id);

    // Confidential client with client_secret_post
    const regConf = await oauthCall("POST", "/oauth/register", {
      jsonBody: {
        client_name: "Backend Connector",
        redirect_uris: ["https://connector.example.com/oauth/cb"],
        token_endpoint_auth_method: "client_secret_post",
      },
    });
    expect(regConf.status).toBe(201);
    expect(String(regConf.json.client_id)).toMatch(/^hrt_client_[0-9a-f]{24}$/);
    expect(String(regConf.json.client_secret)).toMatch(
      /^hrt_secret_[0-9a-f]{48}$/,
    );
    expect(regConf.json.token_endpoint_auth_method).toBe("client_secret_post");
    confidentialClientId = String(regConf.json.client_id);
    confidentialClientSecret = String(regConf.json.client_secret);
  });

  test("Full PKCE S256 flow: authorize -> deny & approve -> wrong code_verifier rejected -> token issued -> code replay rejected", async () => {
    const pkce = generatePkcePair();
    const redirectUri = "http://localhost:54321/callback?source=mcp";

    // Unauthenticated consent calls rejected
    const unauthInfo = await apiCall(
      "GET",
      `/api/oauth/authorize-info?client_id=${encodeURIComponent(publicClientId)}&redirect_uri=${encodeURIComponent(redirectUri)}&response_type=code&code_challenge=${pkce.challenge}&code_challenge_method=S256`,
    );
    expect(unauthInfo.status).toBe(401);

    // Authenticated authorize-info validates params
    const infoRes = await apiCall(
      "GET",
      `/api/oauth/authorize-info?client_id=${encodeURIComponent(publicClientId)}&redirect_uri=${encodeURIComponent(redirectUri)}&response_type=code&code_challenge=${pkce.challenge}&code_challenge_method=S256&state=xyz-123`,
      { cookie: adminCookie },
    );
    expect(infoRes.status).toBe(200);
    expect(infoRes.json).toEqual({
      client_id: publicClientId,
      client_name: "Cursor Desktop",
      redirect_uri: redirectUri,
      redirect_host: "localhost:54321",
      scope: "mcp:read mcp:write mcp:admin",
      granted_scopes: ["mcp:read", "mcp:write", "mcp:admin"],
      state: "xyz-123",
    });

    // Reject unregistered redirect_uri
    const badRedirect = await apiCall(
      "GET",
      `/api/oauth/authorize-info?client_id=${encodeURIComponent(publicClientId)}&redirect_uri=${encodeURIComponent("https://attacker.example/cb")}&response_type=code&code_challenge=${pkce.challenge}&code_challenge_method=S256`,
      { cookie: adminCookie },
    );
    expect(badRedirect.status).toBe(400);

    // User denies access -> preserves existing query params & adds error=access_denied
    const denyRes = await apiCall("POST", "/api/oauth/decision", {
      cookie: adminCookie,
      body: {
        decision: "deny",
        client_id: publicClientId,
        redirect_uri: redirectUri,
        response_type: "code",
        code_challenge: pkce.challenge,
        code_challenge_method: "S256",
        state: "xyz-123",
      },
    });
    expect(denyRes.status).toBe(200);
    const denyUrl = new URL(String(denyRes.json.redirectUrl));
    expect(denyUrl.searchParams.get("source")).toBe("mcp");
    expect(denyUrl.searchParams.get("error")).toBe("access_denied");
    expect(denyUrl.searchParams.get("state")).toBe("xyz-123");

    // User approves access -> single-use code issued
    const approveRes = await apiCall("POST", "/api/oauth/decision", {
      cookie: adminCookie,
      body: {
        decision: "approve",
        client_id: publicClientId,
        redirect_uri: redirectUri,
        response_type: "code",
        code_challenge: pkce.challenge,
        code_challenge_method: "S256",
        state: "xyz-123",
        resource: "http://localhost:3100/mcp",
      },
    });
    expect(approveRes.status).toBe(200);
    const approveUrl = new URL(String(approveRes.json.redirectUrl));
    expect(approveUrl.searchParams.get("source")).toBe("mcp");
    expect(approveUrl.searchParams.get("state")).toBe("xyz-123");
    const authCode = approveUrl.searchParams.get("code") ?? "";
    expect(authCode).toMatch(/^hrt_code_[0-9a-f]{32}$/);

    // Wrong code_verifier rejected
    const wrongVerifier = await oauthCall("POST", "/oauth/token", {
      formBody: {
        grant_type: "authorization_code",
        code: authCode,
        client_id: publicClientId,
        redirect_uri: redirectUri,
        code_verifier: crypto.randomBytes(32).toString("base64url"),
      },
    });
    expect(wrongVerifier.status).toBe(400);
    expect(wrongVerifier.json.error).toBe("invalid_grant");

    // Correct code_verifier issues access_token + refresh_token
    const tokenRes = await oauthCall("POST", "/oauth/token", {
      formBody: {
        grant_type: "authorization_code",
        code: authCode,
        client_id: publicClientId,
        redirect_uri: redirectUri,
        code_verifier: pkce.verifier,
      },
    });
    expect(tokenRes.status).toBe(200);
    expect(tokenRes.res.headers.get("cache-control")).toBe("no-store");
    expect(tokenRes.json.token_type).toBe("Bearer");
    expect(tokenRes.json.expires_in).toBe(3600);
    expect(tokenRes.json.scope).toBe("mcp:read mcp:write mcp:admin");
    adminAccessToken = String(tokenRes.json.access_token);
    adminRefreshToken = String(tokenRes.json.refresh_token);
    expect(adminAccessToken).toMatch(/^hrt_oa_[0-9a-f]{32}$/);
    expect(adminRefreshToken).toMatch(/^hrt_or_[0-9a-f]{32}$/);

    // Replay of the same authorization code is rejected
    const replayRes = await oauthCall("POST", "/oauth/token", {
      formBody: {
        grant_type: "authorization_code",
        code: authCode,
        client_id: publicClientId,
        redirect_uri: redirectUri,
        code_verifier: pkce.verifier,
      },
    });
    expect(replayRes.status).toBe(400);
    expect(replayRes.json.error).toBe("invalid_grant");
  });

  test("Confidential client authentication & JSON token requests", async () => {
    const pkce = generatePkcePair();
    const redirectUri = "https://connector.example.com/oauth/cb";

    const approveRes = await apiCall("POST", "/api/oauth/decision", {
      cookie: adminCookie,
      body: {
        decision: "approve",
        client_id: confidentialClientId,
        redirect_uri: redirectUri,
        response_type: "code",
        code_challenge: pkce.challenge,
        code_challenge_method: "S256",
        scope: "mcp:read",
      },
    });
    expect(approveRes.status).toBe(200);
    const code =
      new URL(String(approveRes.json.redirectUrl)).searchParams.get("code") ??
      "";

    // Wrong client_secret rejected
    const badSecret = await oauthCall("POST", "/oauth/token", {
      jsonBody: {
        grant_type: "authorization_code",
        code,
        client_id: confidentialClientId,
        client_secret: "hrt_secret_wrong",
        redirect_uri: redirectUri,
        code_verifier: pkce.verifier,
      },
    });
    expect(badSecret.status).toBe(400);
    expect(badSecret.json.error).toBe("invalid_client");

    // Valid client_secret succeeds
    const goodSecret = await oauthCall("POST", "/oauth/token", {
      jsonBody: {
        grant_type: "authorization_code",
        code,
        client_id: confidentialClientId,
        client_secret: confidentialClientSecret,
        redirect_uri: redirectUri,
        code_verifier: pkce.verifier,
      },
    });
    expect(goodSecret.status).toBe(200);
    expect(goodSecret.json.scope).toBe("mcp:read");

    const readOnlyToken = String(goodSecret.json.access_token);

    // Read tool allowed with mcp:read scope
    const summaryRes = await mcpCall(readOnlyToken, "tools/call", {
      name: "get_household_summary",
      arguments: {},
    });
    expect(summaryRes.status).toBe(200);
    expect(summaryRes.isError).toBe(false);

    // Write tool blocked with mcp:read-only scope
    const writeBlocked = await mcpCall(readOnlyToken, "tools/call", {
      name: "upsert_item",
      arguments: { collection: "pantry", name: "Хлеб", values: {} },
    });
    expect(writeBlocked.status).toBe(200);
    expect(writeBlocked.isError).toBe(true);
    expect(writeBlocked.text).toContain("mcp:write");

    // Admin tool blocked with mcp:read-only scope
    const adminBlocked = await mcpCall(readOnlyToken, "tools/call", {
      name: "create_collection",
      arguments: { name: "Запрещённая" },
    });
    expect(adminBlocked.status).toBe(200);
    expect(adminBlocked.isError).toBe(true);
    expect(adminBlocked.text).toContain("mcp:admin");
  });

  test("Authenticated MCP calls with OAuth token, query-token rejection, and member mcp:admin stripping", async () => {
    // OAuth admin token works for tools/list and get_household_summary
    const toolsList = await mcpCall(adminAccessToken, "tools/list");
    expect(toolsList.status).toBe(200);
    expect(
      Array.isArray((toolsList.payload.result as { tools?: unknown[] })?.tools),
    ).toBe(true);

    // Passing a valid OAuth token via ?token= query param is rejected with 401 + WWW-Authenticate
    const queryOAuthUrl = new URL(
      `http://localhost:3100/mcp?token=${encodeURIComponent(adminAccessToken)}`,
    );
    const queryOAuthRes = await handleMcpRequest(
      new Request(queryOAuthUrl.toString(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
      queryOAuthUrl,
    );
    expect(queryOAuthRes.status).toBe(401);
    expect(queryOAuthRes.headers.get("www-authenticate")).toBe(
      'Bearer realm="hearth", resource_metadata="http://localhost:3100/.well-known/oauth-protected-resource"',
    );

    const summary = await mcpCall(adminAccessToken, "tools/call", {
      name: "get_household_summary",
      arguments: {},
    });
    expect(summary.status).toBe(200);
    expect(summary.isError).toBe(false);
    expect(summary.text).toContain("Продукты");

    // Activity logged with "(OAuth)" label
    const activityRes = await apiCall("GET", "/api/mcp/activity", {
      cookie: adminCookie,
    });
    expect(activityRes.status).toBe(200);
    const activityList = activityRes.json as unknown as Array<{
      token_label: string;
      tool_name: string;
    }>;
    expect(
      activityList.some(
        (a) =>
          a.token_label === "Cursor Desktop (OAuth)" &&
          a.tool_name === "get_household_summary",
      ),
    ).toBe(true);

    // Member requesting mcp:admin has mcp:admin stripped server-side and is blocked from admin tools
    const pkce = generatePkcePair();
    const redirectUri = "cursor://anysphere.cursor-retrieval/oauth/callback";
    const memberInfo = await apiCall(
      "GET",
      `/api/oauth/authorize-info?client_id=${encodeURIComponent(publicClientId)}&redirect_uri=${encodeURIComponent(redirectUri)}&response_type=code&code_challenge=${pkce.challenge}&code_challenge_method=S256&scope=${encodeURIComponent("mcp:read mcp:write mcp:admin")}`,
      { cookie: memberCookie },
    );
    expect(memberInfo.status).toBe(200);
    expect(memberInfo.json.granted_scopes).toEqual(["mcp:read", "mcp:write"]);

    const memberApprove = await apiCall("POST", "/api/oauth/decision", {
      cookie: memberCookie,
      body: {
        decision: "approve",
        client_id: publicClientId,
        redirect_uri: redirectUri,
        response_type: "code",
        code_challenge: pkce.challenge,
        code_challenge_method: "S256",
        scope: "mcp:read mcp:write mcp:admin",
      },
    });
    expect(memberApprove.status).toBe(200);
    const memberCode =
      new URL(String(memberApprove.json.redirectUrl)).searchParams.get(
        "code",
      ) ?? "";

    const memberTokenRes = await oauthCall("POST", "/oauth/token", {
      formBody: {
        grant_type: "authorization_code",
        code: memberCode,
        client_id: publicClientId,
        redirect_uri: redirectUri,
        code_verifier: pkce.verifier,
      },
    });
    expect(memberTokenRes.status).toBe(200);
    expect(memberTokenRes.json.scope).toBe("mcp:read mcp:write");
    const memberAccessToken = String(memberTokenRes.json.access_token);

    // Member allowed on read/write tools
    const memberRead = await mcpCall(memberAccessToken, "tools/call", {
      name: "get_household_summary",
      arguments: {},
    });
    expect(memberRead.status).toBe(200);
    expect(memberRead.isError).toBe(false);

    // Member blocked from admin tools
    const memberAdminBlocked = await mcpCall(memberAccessToken, "tools/call", {
      name: "create_collection",
      arguments: { name: "Запрещено участнику" },
    });
    expect(memberAdminBlocked.status).toBe(200);
    expect(memberAdminBlocked.isError).toBe(true);
  });

  test("Refresh token rotation invalidates old refresh token and issues working new tokens", async () => {
    const oldAccess = adminAccessToken;
    const oldRefresh = adminRefreshToken;

    const refreshRes = await oauthCall("POST", "/oauth/token", {
      formBody: {
        grant_type: "refresh_token",
        refresh_token: oldRefresh,
        client_id: publicClientId,
      },
    });
    expect(refreshRes.status).toBe(200);
    const newAccess = String(refreshRes.json.access_token);
    const newRefresh = String(refreshRes.json.refresh_token);
    expect(newAccess).not.toBe(oldAccess);
    expect(newRefresh).not.toBe(oldRefresh);
    adminAccessToken = newAccess;
    adminRefreshToken = newRefresh;

    // Old refresh token is immediately rejected
    const replayRefresh = await oauthCall("POST", "/oauth/token", {
      formBody: {
        grant_type: "refresh_token",
        refresh_token: oldRefresh,
        client_id: publicClientId,
      },
    });
    expect(replayRefresh.status).toBe(400);
    expect(replayRefresh.json.error).toBe("invalid_grant");

    // Old access token is immediately invalidated (replaced by rotated hash)
    const oldAccessMcp = await mcpCall(oldAccess, "tools/list");
    expect(oldAccessMcp.status).toBe(401);

    // New access token works
    const newAccessMcp = await mcpCall(adminAccessToken, "tools/call", {
      name: "get_household_summary",
      arguments: {},
    });
    expect(newAccessMcp.status).toBe(200);
    expect(newAccessMcp.isError).toBe(false);
  });

  test("Revocation via POST /oauth/revoke, DELETE /api/oauth/tokens/:id, and admin session revocation", async () => {
    // AppState exposes oauthAuthorizations scoped by role
    const adminState = await apiCall("GET", "/api/state", {
      cookie: adminCookie,
    });
    expect(adminState.status).toBe(200);
    const adminOAuthList = adminState.json.oauthAuthorizations as Array<{
      id: number;
      user_id: number;
      client_name: string;
    }>;
    expect(adminOAuthList.length).toBeGreaterThanOrEqual(3);
    adminAuthId =
      adminOAuthList.find(
        (a) => a.client_name === "Cursor Desktop" && a.user_id !== memberId,
      )?.id ?? 0;
    expect(adminAuthId).toBeGreaterThan(0);

    const memberState = await apiCall("GET", "/api/state", {
      cookie: memberCookie,
    });
    expect(memberState.status).toBe(200);
    const memberOAuthList = memberState.json.oauthAuthorizations as Array<{
      id: number;
      user_id: number;
    }>;
    expect(memberOAuthList.every((a) => a.user_id === memberId)).toBe(true);
    const memberAuthId = memberOAuthList[0]?.id ?? 0;
    expect(memberAuthId).toBeGreaterThan(0);

    // Member cannot revoke admin's OAuth authorization
    const forbidRevoke = await apiCall(
      "DELETE",
      `/api/oauth/tokens/${adminAuthId}`,
      { cookie: memberCookie },
    );
    expect(forbidRevoke.status).toBe(403);

    // Revoke admin's OAuth token via RFC 7009 POST /oauth/revoke
    const revokeEndpointRes = await oauthCall("POST", "/oauth/revoke", {
      formBody: {
        token: adminAccessToken,
        client_id: publicClientId,
      },
    });
    expect(revokeEndpointRes.status).toBe(200);

    const afterRevokeMcp = await mcpCall(adminAccessToken, "tools/list");
    expect(afterRevokeMcp.status).toBe(401);
    expect(afterRevokeMcp.res.headers.get("www-authenticate")).toContain(
      'error="invalid_token"',
    );

    const afterRevokeRefresh = await oauthCall("POST", "/oauth/token", {
      formBody: {
        grant_type: "refresh_token",
        refresh_token: adminRefreshToken,
        client_id: publicClientId,
      },
    });
    expect(afterRevokeRefresh.status).toBe(400);
    expect(afterRevokeRefresh.json.error).toBe("invalid_grant");

    // Admin revokes member's OAuth authorization via DELETE /api/oauth/tokens/:id
    const adminRevokeMemberAuth = await apiCall(
      "DELETE",
      `/api/oauth/tokens/${memberAuthId}`,
      { cookie: adminCookie },
    );
    expect(adminRevokeMemberAuth.status).toBe(200);

    // Re-issue a fresh member OAuth token and verify POST /api/admin/users/:id/revoke-sessions revokes it too
    const pkce = generatePkcePair();
    const redirectUri = "http://127.0.0.1:54321/cb";
    const approve2 = await apiCall("POST", "/api/oauth/decision", {
      cookie: memberCookie,
      body: {
        decision: "approve",
        client_id: publicClientId,
        redirect_uri: redirectUri,
        response_type: "code",
        code_challenge: pkce.challenge,
        code_challenge_method: "S256",
      },
    });
    const code2 =
      new URL(String(approve2.json.redirectUrl)).searchParams.get("code") ?? "";
    const tok2 = await oauthCall("POST", "/oauth/token", {
      formBody: {
        grant_type: "authorization_code",
        code: code2,
        client_id: publicClientId,
        redirect_uri: redirectUri,
        code_verifier: pkce.verifier,
      },
    });
    const memberAccess2 = String(tok2.json.access_token);

    const beforeSessionRevoke = await mcpCall(memberAccess2, "tools/list");
    expect(beforeSessionRevoke.status).toBe(200);

    const revokeSessionsRes = await apiCall(
      "POST",
      `/api/admin/users/${memberId}/revoke-sessions`,
      { cookie: adminCookie },
    );
    expect(revokeSessionsRes.status).toBe(200);
    expect(Number(revokeSessionsRes.json.revokedOAuth)).toBeGreaterThanOrEqual(
      1,
    );

    const afterSessionRevoke = await mcpCall(memberAccess2, "tools/list");
    expect(afterSessionRevoke.status).toBe(401);
  });
});
