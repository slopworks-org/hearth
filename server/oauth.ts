// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 The Fisher Slopworks Co

import crypto from "node:crypto";
import { constantTimeEqual, hashToken } from "./auth.js";
import {
  consumeOAuthCodeAndIssueTokens,
  createOAuthClient,
  createOAuthCode,
  getOAuthClientByClientId,
  getOAuthCodeByCodeHash,
  getOAuthRefreshTokenByHash,
  nowIso,
  revokeOAuthTokenByRawToken,
  rotateOAuthTokenPair,
} from "./db.js";
import { buildOrigin, jsonResponse, readJsonBody } from "./http.js";
import type {
  OAuthAuthorizeDetails,
  OAuthClientRecord,
  OAuthTokenAuthMethod,
  User,
  UserRole,
} from "./types.js";

const MAX_OAUTH_BODY_BYTES = 64 * 1024; // 64 KB
const OAUTH_CODE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const OAUTH_ACCESS_TTL_SECONDS = 60 * 60; // 1 hour
const OAUTH_REFRESH_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days

const SUPPORTED_SCOPES = ["mcp:read", "mcp:write", "mcp:admin"] as const;
const SUPPORTED_SCOPE_SET: ReadonlySet<string> = new Set(SUPPORTED_SCOPES);

const BLOCKED_REDIRECT_SCHEMES: ReadonlySet<string> = new Set([
  "javascript:",
  "data:",
  "vbscript:",
  "file:",
  "blob:",
  "about:",
]);

const CUSTOM_SCHEME_RE = /^[a-z][a-z0-9+.-]*:\/\//i;
const PKCE_CHALLENGE_RE = /^[A-Za-z0-9_-]{43,128}$/;
const PKCE_VERIFIER_RE = /^[A-Za-z0-9._~-]{43,128}$/;

const OAUTH_CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, MCP-Protocol-Version",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

const OAUTH_NO_STORE_HEADERS: Record<string, string> = {
  ...OAUTH_CORS_HEADERS,
  "Cache-Control": "no-store",
  Pragma: "no-cache",
};

function oauthJson(
  data: unknown,
  status = 200,
  extraHeaders?: Record<string, string>,
): Response {
  return jsonResponse(data, status, {
    ...OAUTH_CORS_HEADERS,
    ...extraHeaders,
  });
}

function oauthError(
  error:
    | "invalid_request"
    | "invalid_client"
    | "invalid_grant"
    | "invalid_scope"
    | "unsupported_grant_type"
    | "invalid_redirect_uri"
    | "invalid_client_metadata",
  errorDescription: string,
  status = 400,
): Response {
  return jsonResponse(
    { error, error_description: errorDescription },
    status,
    OAUTH_NO_STORE_HEADERS,
  );
}

function hasWhitespaceOrControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) return true;
  }
  return /\s/.test(value);
}

function validateRedirectUri(
  raw: unknown,
): { ok: true; uri: string; hostLabel: string } | { ok: false; error: string } {
  if (typeof raw !== "string") {
    return { ok: false, error: "redirect_uri must be a string" };
  }
  const uri = raw.trim();
  if (!uri || hasWhitespaceOrControlChar(uri)) {
    return { ok: false, error: "redirect_uri contains invalid characters" };
  }

  let parsed: URL;
  try {
    parsed = new URL(uri);
  } catch {
    return { ok: false, error: `Invalid redirect_uri: ${uri}` };
  }

  if (parsed.hash) {
    return { ok: false, error: "redirect_uri must not contain a fragment" };
  }

  const protocol = parsed.protocol.toLowerCase();
  if (BLOCKED_REDIRECT_SCHEMES.has(protocol)) {
    return {
      ok: false,
      error: `Disallowed redirect_uri scheme: ${protocol}`,
    };
  }

  if (protocol === "https:") {
    if (!parsed.hostname) {
      return { ok: false, error: "https redirect_uri must include a host" };
    }
    return { ok: true, uri, hostLabel: parsed.host };
  }

  if (protocol === "http:") {
    const host = parsed.hostname.toLowerCase();
    if (
      host !== "localhost" &&
      host !== "127.0.0.1" &&
      host !== "[::1]" &&
      host !== "::1"
    ) {
      return {
        ok: false,
        error:
          "Plain HTTP redirect_uri is only allowed for localhost, 127.0.0.1, or [::1]",
      };
    }
    return { ok: true, uri, hostLabel: parsed.host };
  }

  if (!CUSTOM_SCHEME_RE.test(uri)) {
    return {
      ok: false,
      error: `Unsupported redirect_uri format: ${uri}`,
    };
  }

  const hostLabel = parsed.host || protocol.replace(":", "");
  return { ok: true, uri, hostLabel };
}

function normalizeOAuthScopes(rawScope: unknown, userRole: UserRole): string[] {
  const defaultScopes =
    userRole === "admin"
      ? ["mcp:read", "mcp:write", "mcp:admin"]
      : ["mcp:read", "mcp:write"];

  if (typeof rawScope !== "string" || !rawScope.trim()) {
    return defaultScopes;
  }

  const requested = new Set(
    rawScope
      .trim()
      .split(/\s+/)
      .filter((s) => SUPPORTED_SCOPE_SET.has(s)),
  );

  if (requested.size === 0) {
    return defaultScopes;
  }

  if (userRole !== "admin") {
    requested.delete("mcp:admin");
  }

  const ordered = SUPPORTED_SCOPES.filter((s) => requested.has(s));
  if (ordered.length === 0) {
    return ["mcp:read", "mcp:write"];
  }
  return [...ordered];
}

function validateResourceParam(
  rawResource: string | null,
  expectedOrigin: string,
): { ok: true; resource: string | null } | { ok: false; error: string } {
  if (!rawResource || !rawResource.trim()) {
    return { ok: true, resource: null };
  }
  const trimmed = rawResource.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Некорректный параметр resource" };
  }
  if (
    parsed.origin !== expectedOrigin ||
    (parsed.pathname !== "/mcp" &&
      parsed.pathname !== "/" &&
      parsed.pathname !== "")
  ) {
    return {
      ok: false,
      error: "Параметр resource не соответствует адресу MCP-сервера Hearth",
    };
  }
  return { ok: true, resource: trimmed };
}

interface ValidatedAuthorizeRequest {
  client: OAuthClientRecord;
  redirectUri: string;
  redirectHost: string;
  codeChallenge: string;
  codeChallengeMethod: "S256";
  grantedScopes: string[];
  state: string | null;
  resource: string | null;
}

function validateAuthorizeInputs(
  inputs: {
    clientId: string;
    redirectUri: string;
    responseType: string;
    codeChallenge: string;
    codeChallengeMethod: string;
    scope: string | null;
    state: string | null;
    resource: string | null;
  },
  userRole: UserRole,
  expectedOrigin: string,
):
  { ok: true; data: ValidatedAuthorizeRequest } | { ok: false; error: string } {
  if (!inputs.clientId) {
    return { ok: false, error: "Не указан идентификатор клиента (client_id)" };
  }

  const client = getOAuthClientByClientId(inputs.clientId);
  if (!client) {
    return {
      ok: false,
      error: "Неизвестный или незарегистрированный OAuth-клиент",
    };
  }

  if (!inputs.redirectUri) {
    return { ok: false, error: "Не указан адрес возврата (redirect_uri)" };
  }
  if (!client.redirect_uris.includes(inputs.redirectUri)) {
    return {
      ok: false,
      error:
        "Адрес возврата (redirect_uri) не зарегистрирован для этого клиента",
    };
  }

  const redirectCheck = validateRedirectUri(inputs.redirectUri);
  if (!redirectCheck.ok) {
    return { ok: false, error: "Недопустимый адрес возврата (redirect_uri)" };
  }

  if (inputs.responseType !== "code") {
    return {
      ok: false,
      error: "Неподдерживаемый response_type (ожидается code)",
    };
  }

  if (inputs.codeChallengeMethod !== "S256") {
    return {
      ok: false,
      error: "Требуется метод PKCE S256 (code_challenge_method=S256)",
    };
  }

  if (!PKCE_CHALLENGE_RE.test(inputs.codeChallenge)) {
    return {
      ok: false,
      error: "Некорректный параметр PKCE code_challenge",
    };
  }

  const resourceCheck = validateResourceParam(inputs.resource, expectedOrigin);
  if (!resourceCheck.ok) {
    return { ok: false, error: resourceCheck.error };
  }

  const grantedScopes = normalizeOAuthScopes(inputs.scope, userRole);
  const state = inputs.state && inputs.state.length > 0 ? inputs.state : null;

  return {
    ok: true,
    data: {
      client,
      redirectUri: redirectCheck.uri,
      redirectHost: redirectCheck.hostLabel,
      codeChallenge: inputs.codeChallenge,
      codeChallengeMethod: "S256",
      grantedScopes,
      state,
      resource: resourceCheck.resource,
    },
  };
}

function readStringParam(val: unknown): string {
  return typeof val === "string" ? val.trim() : "";
}

async function parseFormOrJsonParams(
  req: Request,
): Promise<
  | { ok: true; params: Record<string, string> }
  | { ok: false; status: 400 | 413; error: string }
> {
  const contentType = (req.headers.get("content-type") ?? "")
    .split(";")[0]
    ?.trim()
    .toLowerCase();

  if (contentType === "application/x-www-form-urlencoded") {
    const contentLengthHeader = req.headers.get("content-length");
    if (contentLengthHeader) {
      const declared = Number(contentLengthHeader);
      if (Number.isFinite(declared) && declared > MAX_OAUTH_BODY_BYTES) {
        return { ok: false, status: 413, error: "Payload too large" };
      }
    }

    let buffer: ArrayBuffer;
    try {
      buffer = await req.arrayBuffer();
    } catch {
      return { ok: false, status: 400, error: "Failed to read request body" };
    }
    if (buffer.byteLength > MAX_OAUTH_BODY_BYTES) {
      return { ok: false, status: 413, error: "Payload too large" };
    }

    const text = new TextDecoder().decode(buffer);
    const search = new URLSearchParams(text);
    const params: Record<string, string> = {};
    for (const [k, v] of search.entries()) {
      params[k] = v;
    }
    return { ok: true, params };
  }

  const parsed = await readJsonBody(req, MAX_OAUTH_BODY_BYTES);
  if (!parsed.ok) {
    return parsed;
  }
  if (
    !parsed.data ||
    typeof parsed.data !== "object" ||
    Array.isArray(parsed.data)
  ) {
    return { ok: false, status: 400, error: "Request body must be an object" };
  }

  const params: Record<string, string> = {};
  for (const [k, v] of Object.entries(parsed.data as Record<string, unknown>)) {
    if (typeof v === "string") {
      params[k] = v;
    } else if (typeof v === "number" || typeof v === "boolean") {
      params[k] = String(v);
    }
  }
  return { ok: true, params };
}

function authenticateTokenClient(
  clientId: string,
  clientSecret: string,
): { ok: true; client: OAuthClientRecord } | { ok: false; response: Response } {
  if (!clientId) {
    return {
      ok: false,
      response: oauthError(
        "invalid_request",
        "Missing required parameter: client_id",
      ),
    };
  }

  const client = getOAuthClientByClientId(clientId);
  if (!client) {
    return {
      ok: false,
      response: oauthError("invalid_client", "Unknown client_id"),
    };
  }

  if (client.token_endpoint_auth_method === "client_secret_post") {
    if (
      !clientSecret ||
      !client.client_secret_hash ||
      !constantTimeEqual(hashToken(clientSecret), client.client_secret_hash)
    ) {
      return {
        ok: false,
        response: oauthError("invalid_client", "Invalid client_secret"),
      };
    }
  }

  return { ok: true, client };
}

function computePkceS256Challenge(verifier: string): string {
  return crypto.createHash("sha256").update(verifier).digest("base64url");
}

function addSecondsIso(seconds: number): string {
  return new Date(Date.now() + seconds * 1000).toISOString();
}

function filterScopesForRole(scopeStr: string, role: UserRole): string[] {
  const tokens = scopeStr
    .trim()
    .split(/\s+/)
    .filter((s) => SUPPORTED_SCOPE_SET.has(s));
  const filtered =
    role === "admin" ? tokens : tokens.filter((s) => s !== "mcp:admin");
  return filtered.length > 0 ? filtered : ["mcp:read"];
}

// ---------------------------------------------------------------------------
// Public OAuth 2.1 Discovery, Registration, Token & Revocation Endpoints
// ---------------------------------------------------------------------------

async function handleClientRegistration(req: Request): Promise<Response> {
  const parsed = await readJsonBody(req, MAX_OAUTH_BODY_BYTES);
  if (!parsed.ok) {
    return oauthError("invalid_client_metadata", parsed.error, parsed.status);
  }
  if (
    !parsed.data ||
    typeof parsed.data !== "object" ||
    Array.isArray(parsed.data)
  ) {
    return oauthError(
      "invalid_client_metadata",
      "Registration payload must be a JSON object",
    );
  }

  const body = parsed.data as Record<string, unknown>;
  if (!Array.isArray(body.redirect_uris) || body.redirect_uris.length === 0) {
    return oauthError(
      "invalid_redirect_uri",
      "redirect_uris must be a non-empty array",
    );
  }

  const redirectUris: string[] = [];
  for (const rawUri of body.redirect_uris) {
    const check = validateRedirectUri(rawUri);
    if (!check.ok) {
      return oauthError("invalid_redirect_uri", check.error);
    }
    if (!redirectUris.includes(check.uri)) {
      redirectUris.push(check.uri);
    }
  }

  let authMethod: OAuthTokenAuthMethod = "none";
  if (body.token_endpoint_auth_method !== undefined) {
    if (
      body.token_endpoint_auth_method !== "none" &&
      body.token_endpoint_auth_method !== "client_secret_post"
    ) {
      return oauthError(
        "invalid_client_metadata",
        "token_endpoint_auth_method must be 'none' or 'client_secret_post'",
      );
    }
    authMethod = body.token_endpoint_auth_method;
  }

  if (body.grant_types !== undefined) {
    if (
      !Array.isArray(body.grant_types) ||
      body.grant_types.length === 0 ||
      body.grant_types.some(
        (g) => g !== "authorization_code" && g !== "refresh_token",
      )
    ) {
      return oauthError(
        "invalid_client_metadata",
        "grant_types must only contain 'authorization_code' and 'refresh_token'",
      );
    }
  }

  if (body.response_types !== undefined) {
    if (
      !Array.isArray(body.response_types) ||
      body.response_types.length === 0 ||
      body.response_types.some((r) => r !== "code")
    ) {
      return oauthError(
        "invalid_client_metadata",
        "response_types must only contain 'code'",
      );
    }
  }

  const rawClientName =
    typeof body.client_name === "string" ? body.client_name.trim() : "";
  const clientName = (rawClientName || "MCP Client").slice(0, 120);

  const clientId = `hrt_client_${crypto.randomBytes(12).toString("hex")}`;
  const rawSecret =
    authMethod === "client_secret_post"
      ? `hrt_secret_${crypto.randomBytes(24).toString("hex")}`
      : null;

  const created = createOAuthClient({
    clientId,
    clientName,
    redirectUris,
    clientSecretHash: rawSecret ? hashToken(rawSecret) : null,
    tokenEndpointAuthMethod: authMethod,
  });

  return jsonResponse(
    {
      client_id: created.client_id,
      client_name: created.client_name,
      redirect_uris: created.redirect_uris,
      token_endpoint_auth_method: created.token_endpoint_auth_method,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      client_id_issued_at: Math.floor(Date.now() / 1000),
      ...(rawSecret
        ? { client_secret: rawSecret, client_secret_expires_at: 0 }
        : {}),
    },
    201,
    OAUTH_NO_STORE_HEADERS,
  );
}

async function handleTokenEndpoint(req: Request): Promise<Response> {
  const parsed = await parseFormOrJsonParams(req);
  if (!parsed.ok) {
    return oauthError("invalid_request", parsed.error, parsed.status);
  }
  const params = parsed.params;
  const grantType = readStringParam(params.grant_type);
  if (!grantType) {
    return oauthError(
      "invalid_request",
      "Missing required parameter: grant_type",
    );
  }

  if (grantType === "authorization_code") {
    const clientAuth = authenticateTokenClient(
      readStringParam(params.client_id),
      readStringParam(params.client_secret),
    );
    if (!clientAuth.ok) return clientAuth.response;

    const code = readStringParam(params.code);
    const redirectUri = readStringParam(params.redirect_uri);
    const codeVerifier = readStringParam(params.code_verifier);
    if (!code || !redirectUri || !codeVerifier) {
      return oauthError(
        "invalid_request",
        "Missing required parameters: code, redirect_uri, and code_verifier",
      );
    }

    if (!PKCE_VERIFIER_RE.test(codeVerifier)) {
      return oauthError("invalid_grant", "Malformed code_verifier");
    }

    const codeRecord = getOAuthCodeByCodeHash(hashToken(code));
    if (!codeRecord) {
      return oauthError("invalid_grant", "Invalid authorization code");
    }
    if (codeRecord.client_id !== clientAuth.client.client_id) {
      return oauthError(
        "invalid_grant",
        "Authorization code was not issued to this client",
      );
    }
    if (codeRecord.redirect_uri !== redirectUri) {
      return oauthError("invalid_grant", "redirect_uri mismatch");
    }
    if (codeRecord.used_at !== null) {
      return oauthError("invalid_grant", "Authorization code already used");
    }
    if (codeRecord.expires_at <= nowIso()) {
      return oauthError("invalid_grant", "Authorization code expired");
    }

    const expectedChallenge = computePkceS256Challenge(codeVerifier);
    if (!constantTimeEqual(expectedChallenge, codeRecord.code_challenge)) {
      return oauthError("invalid_grant", "PKCE code_verifier mismatch");
    }

    const effectiveScope = filterScopesForRole(
      codeRecord.scope,
      codeRecord.user_role,
    ).join(" ");

    const rawAccessToken = `hrt_oa_${crypto.randomBytes(16).toString("hex")}`;
    const rawRefreshToken = `hrt_or_${crypto.randomBytes(16).toString("hex")}`;

    const issued = consumeOAuthCodeAndIssueTokens({
      codeId: codeRecord.id,
      clientId: clientAuth.client.client_id,
      clientName: clientAuth.client.client_name,
      userId: codeRecord.user_id,
      userName: codeRecord.user_name,
      scope: effectiveScope,
      accessTokenHash: hashToken(rawAccessToken),
      refreshTokenHash: hashToken(rawRefreshToken),
      accessExpiresAt: addSecondsIso(OAUTH_ACCESS_TTL_SECONDS),
      refreshExpiresAt: addSecondsIso(OAUTH_REFRESH_TTL_SECONDS),
    });

    if (!issued) {
      return oauthError(
        "invalid_grant",
        "Authorization code already used or expired",
      );
    }

    return jsonResponse(
      {
        access_token: rawAccessToken,
        token_type: "Bearer",
        expires_in: OAUTH_ACCESS_TTL_SECONDS,
        refresh_token: rawRefreshToken,
        scope: effectiveScope,
      },
      200,
      OAUTH_NO_STORE_HEADERS,
    );
  }

  if (grantType === "refresh_token") {
    const clientAuth = authenticateTokenClient(
      readStringParam(params.client_id),
      readStringParam(params.client_secret),
    );
    if (!clientAuth.ok) return clientAuth.response;

    const refreshToken = readStringParam(params.refresh_token);
    if (!refreshToken) {
      return oauthError(
        "invalid_request",
        "Missing required parameter: refresh_token",
      );
    }

    const oldRefreshHash = hashToken(refreshToken);
    const tokenRecord = getOAuthRefreshTokenByHash(oldRefreshHash);
    if (!tokenRecord) {
      return oauthError("invalid_grant", "Invalid refresh_token");
    }
    if (tokenRecord.client_id !== clientAuth.client.client_id) {
      return oauthError(
        "invalid_grant",
        "Refresh token was not issued to this client",
      );
    }
    if (tokenRecord.revoked_at !== null) {
      return oauthError("invalid_grant", "Refresh token has been revoked");
    }
    if (tokenRecord.refresh_expires_at <= nowIso()) {
      return oauthError("invalid_grant", "Refresh token has expired");
    }

    const allowedScopes = filterScopesForRole(
      tokenRecord.scope,
      tokenRecord.user_role,
    );
    let nextScopes = allowedScopes;

    const requestedScopeStr = readStringParam(params.scope);
    if (requestedScopeStr) {
      const allowedSet = new Set(allowedScopes);
      const requestedTokens = requestedScopeStr.split(/\s+/).filter(Boolean);
      if (requestedTokens.some((s) => !allowedSet.has(s))) {
        return oauthError(
          "invalid_scope",
          "Requested scope exceeds originally granted scope",
        );
      }
      nextScopes = SUPPORTED_SCOPES.filter((s) => requestedTokens.includes(s));
    }

    const effectiveScope = nextScopes.join(" ");
    const rawAccessToken = `hrt_oa_${crypto.randomBytes(16).toString("hex")}`;
    const rawRefreshToken = `hrt_or_${crypto.randomBytes(16).toString("hex")}`;

    const rotated = rotateOAuthTokenPair({
      tokenId: tokenRecord.id,
      oldRefreshTokenHash: oldRefreshHash,
      userName: tokenRecord.user_name,
      scope: effectiveScope,
      newAccessTokenHash: hashToken(rawAccessToken),
      newRefreshTokenHash: hashToken(rawRefreshToken),
      accessExpiresAt: addSecondsIso(OAUTH_ACCESS_TTL_SECONDS),
      refreshExpiresAt: addSecondsIso(OAUTH_REFRESH_TTL_SECONDS),
    });

    if (!rotated) {
      return oauthError("invalid_grant", "Refresh token is no longer active");
    }

    return jsonResponse(
      {
        access_token: rawAccessToken,
        token_type: "Bearer",
        expires_in: OAUTH_ACCESS_TTL_SECONDS,
        refresh_token: rawRefreshToken,
        scope: effectiveScope,
      },
      200,
      OAUTH_NO_STORE_HEADERS,
    );
  }

  return oauthError(
    "unsupported_grant_type",
    `Unsupported grant_type: ${grantType}`,
  );
}

async function handleRevokeEndpoint(req: Request): Promise<Response> {
  const parsed = await parseFormOrJsonParams(req);
  if (!parsed.ok) {
    return oauthError("invalid_request", parsed.error, parsed.status);
  }

  const params = parsed.params;
  const token = readStringParam(params.token);
  const clientId = readStringParam(params.client_id);

  if (clientId) {
    const clientAuth = authenticateTokenClient(
      clientId,
      readStringParam(params.client_secret),
    );
    if (!clientAuth.ok) return clientAuth.response;
    if (token) {
      revokeOAuthTokenByRawToken(token, clientAuth.client.client_id);
    }
  } else if (token) {
    revokeOAuthTokenByRawToken(token);
  }

  return jsonResponse({ ok: true }, 200, OAUTH_NO_STORE_HEADERS);
}

export async function handleOAuthRequest(
  req: Request,
  url: URL,
): Promise<Response | null> {
  const pathname = url.pathname;
  const method = req.method.toUpperCase();

  if (
    pathname === "/.well-known/oauth-protected-resource" ||
    pathname === "/.well-known/oauth-protected-resource/mcp"
  ) {
    if (method === "OPTIONS") {
      return new Response(null, { status: 204, headers: OAUTH_CORS_HEADERS });
    }
    if (method !== "GET" && method !== "HEAD") {
      return oauthJson({ error: "Method Not Allowed" }, 405, {
        Allow: "GET, HEAD, OPTIONS",
      });
    }
    const origin = buildOrigin(req, url);
    return oauthJson({
      resource: `${origin}/mcp`,
      authorization_servers: [origin],
      bearer_methods_supported: ["header"],
      scopes_supported: [...SUPPORTED_SCOPES],
    });
  }

  if (pathname === "/.well-known/oauth-authorization-server") {
    if (method === "OPTIONS") {
      return new Response(null, { status: 204, headers: OAUTH_CORS_HEADERS });
    }
    if (method !== "GET" && method !== "HEAD") {
      return oauthJson({ error: "Method Not Allowed" }, 405, {
        Allow: "GET, HEAD, OPTIONS",
      });
    }
    const origin = buildOrigin(req, url);
    return oauthJson({
      issuer: origin,
      authorization_endpoint: `${origin}/oauth/authorize`,
      token_endpoint: `${origin}/oauth/token`,
      registration_endpoint: `${origin}/oauth/register`,
      revocation_endpoint: `${origin}/oauth/revoke`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none", "client_secret_post"],
      scopes_supported: [...SUPPORTED_SCOPES],
    });
  }

  if (pathname === "/oauth/register") {
    if (method === "OPTIONS") {
      return new Response(null, { status: 204, headers: OAUTH_CORS_HEADERS });
    }
    if (method !== "POST") {
      return oauthJson({ error: "Method Not Allowed" }, 405, {
        Allow: "POST, OPTIONS",
      });
    }
    return handleClientRegistration(req);
  }

  if (pathname === "/oauth/token") {
    if (method === "OPTIONS") {
      return new Response(null, { status: 204, headers: OAUTH_CORS_HEADERS });
    }
    if (method !== "POST") {
      return oauthJson({ error: "Method Not Allowed" }, 405, {
        Allow: "POST, OPTIONS",
      });
    }
    return handleTokenEndpoint(req);
  }

  if (pathname === "/oauth/revoke") {
    if (method === "OPTIONS") {
      return new Response(null, { status: 204, headers: OAUTH_CORS_HEADERS });
    }
    if (method !== "POST") {
      return oauthJson({ error: "Method Not Allowed" }, 405, {
        Allow: "POST, OPTIONS",
      });
    }
    return handleRevokeEndpoint(req);
  }

  return null;
}

// ---------------------------------------------------------------------------
// Authenticated UI Consent Endpoints (/api/oauth/*)
// ---------------------------------------------------------------------------

export function handleGetAuthorizeInfo(
  req: Request,
  url: URL,
  user: User,
): Response {
  const sp = url.searchParams;
  const origin = buildOrigin(req, url);

  const validated = validateAuthorizeInputs(
    {
      clientId: (sp.get("client_id") ?? "").trim(),
      redirectUri: (sp.get("redirect_uri") ?? "").trim(),
      responseType: (sp.get("response_type") ?? "").trim(),
      codeChallenge: (sp.get("code_challenge") ?? "").trim(),
      codeChallengeMethod: (sp.get("code_challenge_method") ?? "").trim(),
      scope: sp.get("scope"),
      state: sp.get("state"),
      resource: sp.get("resource"),
    },
    user.role,
    origin,
  );

  if (!validated.ok) {
    return jsonResponse({ error: validated.error }, 400);
  }

  const details: OAuthAuthorizeDetails = {
    client_id: validated.data.client.client_id,
    client_name: validated.data.client.client_name,
    redirect_uri: validated.data.redirectUri,
    redirect_host: validated.data.redirectHost,
    scope: validated.data.grantedScopes.join(" "),
    granted_scopes: validated.data.grantedScopes,
    state: validated.data.state,
  };

  return jsonResponse(details);
}

export function handlePostAuthorizeDecision(
  req: Request,
  url: URL,
  user: User,
  body: Record<string, unknown>,
): Response {
  const decision = body.decision;
  if (decision !== "approve" && decision !== "deny") {
    return jsonResponse(
      { error: "Некорректное решение (ожидается approve или deny)" },
      400,
    );
  }

  const origin = buildOrigin(req, url);
  const validated = validateAuthorizeInputs(
    {
      clientId: readStringParam(body.client_id),
      redirectUri: readStringParam(body.redirect_uri),
      responseType: readStringParam(body.response_type),
      codeChallenge: readStringParam(body.code_challenge),
      codeChallengeMethod: readStringParam(body.code_challenge_method),
      scope: typeof body.scope === "string" ? body.scope : null,
      state: typeof body.state === "string" ? body.state : null,
      resource: typeof body.resource === "string" ? body.resource : null,
    },
    user.role,
    origin,
  );

  if (!validated.ok) {
    return jsonResponse({ error: validated.error }, 400);
  }

  const redirectTarget = new URL(validated.data.redirectUri);

  if (decision === "deny") {
    redirectTarget.searchParams.set("error", "access_denied");
    redirectTarget.searchParams.set(
      "error_description",
      "Пользователь отклонил запрос доступа",
    );
    if (validated.data.state) {
      redirectTarget.searchParams.set("state", validated.data.state);
    }
    return jsonResponse({ redirectUrl: redirectTarget.toString() });
  }

  const rawCode = `hrt_code_${crypto.randomBytes(16).toString("hex")}`;
  const expiresAt = new Date(Date.now() + OAUTH_CODE_TTL_MS).toISOString();

  createOAuthCode({
    codeHash: hashToken(rawCode),
    clientId: validated.data.client.client_id,
    userId: user.id,
    redirectUri: validated.data.redirectUri,
    scope: validated.data.grantedScopes.join(" "),
    codeChallenge: validated.data.codeChallenge,
    codeChallengeMethod: validated.data.codeChallengeMethod,
    resource: validated.data.resource,
    expiresAt,
  });

  redirectTarget.searchParams.set("code", rawCode);
  if (validated.data.state) {
    redirectTarget.searchParams.set("state", validated.data.state);
  }

  return jsonResponse({ redirectUrl: redirectTarget.toString() });
}
