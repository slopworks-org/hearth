import path from "node:path";
import {
  authenticateSession,
  buildClearSessionCookie,
  buildSessionCookie,
  extractSessionToken,
  extractUserAgent,
  generateInviteToken,
  generateSessionToken,
  getInviteExpirationIso,
  getSessionExpirationIso,
  hashPassword,
  hashToken,
  issueSessionCookie,
  normalizeUsername,
  validateAvatarColor,
  validateDisplayName,
  validatePassword,
  validateUserRole,
  verifyPassword,
} from "./auth.js";
import {
  consumeInviteAndCreateUser,
  countAdmins,
  countUsers,
  createCollectionItemRecord,
  createCollectionRecord,
  createCollectionScriptRecord,
  createCollectionViewRecord,
  createInviteRecord,
  createUserRecord,
  deleteCollectionItemRecord,
  deleteCollectionRecord,
  deleteCollectionScriptRecord,
  deleteCollectionViewRecord,
  deleteInviteRecord,
  deleteSessionByTokenHash,
  deleteUserRecord,
  findInviteByTokenHash,
  getAdminUserById,
  getCollectionById,
  getCollectionItemById,
  getCollectionScriptById,
  getCollectionViewById,
  getOAuthAuthorizationById,
  getUserAuthByUsername,
  getUserById,
  getUserPasswordHashById,
  listActionLogs,
  listAdminUsers,
  listAllScripts,
  listAllViews,
  listCollectionItems,
  listCollectionScripts,
  listCollectionViews,
  listCollections,
  listInvites,
  listMcpActivity,
  listOAuthAuthorizations,
  listUsers,
  nowIso,
  revokeOAuthAuthorizationById,
  revokeUserOAuthTokens,
  revokeUserSessions,
  sanitizeFields,
  sanitizeViewConfig,
  sanitizeViewLayout,
  setupFirstAdmin,
  updateAdminUser,
  updateCollectionItemRecord,
  updateCollectionRecord,
  updateCollectionScriptRecord,
  updateCollectionViewRecord,
  updateUserLastLogin,
  updateUserProfile,
} from "./db.js";
import { buildOrigin, jsonResponse, readJsonBody } from "./http.js";
import {
  handleGetAuthorizeInfo,
  handlePostAuthorizeDecision,
} from "./oauth.js";
import {
  buildScriptContextData,
  evaluateCollectionScripts,
  runScriptOperations,
  testScriptCode,
} from "./scriptRunner.js";
import type {
  AuthStatus,
  CollectionItem,
  CollectionScript,
  CollectionViewRecord,
  EvaluatedCollection,
  ScriptOperation,
} from "./types.js";
import {
  deleteUploadFile,
  getUploadFileInfo,
  saveBase64Upload,
} from "./uploads.js";

const MAX_API_JSON_BYTES = 1 * 1024 * 1024; // 1 MB
const MAX_UPLOAD_JSON_BYTES = 18 * 1024 * 1024; // 18 MB

function buildMcpEndpoint(req: Request, url: URL): string {
  return `${buildOrigin(req, url)}/mcp`;
}

function parsePositiveId(raw: string | undefined): number | null {
  if (!raw || !/^\d+$/.test(raw)) return null;
  const num = Number(raw);
  return Number.isSafeInteger(num) && num > 0 ? num : null;
}

function forbidNonAdmin(): Response {
  return jsonResponse(
    { error: "Доступ запрещён: требуются права администратора" },
    403,
  );
}

async function parseApiObjectBody(
  req: Request,
  maxBytes = MAX_API_JSON_BYTES,
): Promise<
  | { ok: true; body: Record<string, unknown> }
  | { ok: false; response: Response }
> {
  const parsed = await readJsonBody(req, maxBytes);
  if (!parsed.ok) {
    if (parsed.status === 413) {
      return {
        ok: false,
        response: jsonResponse(
          { error: "Файл слишком большой. Максимальный размер — 12 МБ." },
          413,
        ),
      };
    }
    return {
      ok: false,
      response: jsonResponse(
        { error: "Некорректный JSON в теле запроса" },
        400,
      ),
    };
  }

  const body =
    parsed.data &&
    typeof parsed.data === "object" &&
    !Array.isArray(parsed.data)
      ? (parsed.data as Record<string, unknown>)
      : {};
  return { ok: true, body };
}

export async function handleApiRequest(
  req: Request,
  url: URL,
): Promise<Response> {
  const method = req.method.toUpperCase();
  const pathname = url.pathname;

  // -------------------------------------------------------------------------
  // Public Health & Authentication Routes
  // -------------------------------------------------------------------------

  if (method === "GET" && pathname === "/api/health") {
    return jsonResponse({ ok: true });
  }

  if (method === "GET" && pathname === "/api/auth/status") {
    const needsSetup = countUsers() === 0;
    const session = authenticateSession(req);
    const status: AuthStatus = {
      needsSetup,
      authenticated: Boolean(session),
      user: session ? session.user : null,
    };
    return jsonResponse(status);
  }

  if (method === "POST" && pathname === "/api/auth/setup") {
    if (countUsers() > 0) {
      return jsonResponse({ error: "Первичная настройка уже выполнена" }, 409);
    }

    const parsed = await parseApiObjectBody(req);
    if (!parsed.ok) return parsed.response;

    const usernameRes = normalizeUsername(parsed.body.username);
    if (!usernameRes.ok) {
      return jsonResponse({ error: usernameRes.error }, 400);
    }

    const nameRes = validateDisplayName(parsed.body.name);
    if (!nameRes.ok) {
      return jsonResponse({ error: nameRes.error }, 400);
    }

    const passwordRes = validatePassword(parsed.body.password);
    if (!passwordRes.ok) {
      return jsonResponse({ error: passwordRes.error }, 400);
    }

    const avatarColor = validateAvatarColor(parsed.body.avatar_color);
    const passwordHash = await hashPassword(passwordRes.password);
    const sessionToken = generateSessionToken();
    const sessionExpiresAt = getSessionExpirationIso();
    const userAgent = extractUserAgent(req);

    const setupResult = setupFirstAdmin({
      username: usernameRes.username,
      name: nameRes.name,
      passwordHash,
      avatarColor,
      sessionTokenHash: hashToken(sessionToken),
      userAgent,
      sessionExpiresAt,
    });

    if (!setupResult.ok) {
      return jsonResponse({ error: "Первичная настройка уже выполнена" }, 409);
    }

    return jsonResponse({ user: setupResult.user }, 201, {
      "Set-Cookie": buildSessionCookie(sessionToken, req),
    });
  }

  if (method === "POST" && pathname === "/api/auth/login") {
    const parsed = await parseApiObjectBody(req);
    if (!parsed.ok) return parsed.response;

    const rawUsername =
      typeof parsed.body.username === "string"
        ? parsed.body.username.trim().toLowerCase()
        : "";
    const rawPassword =
      typeof parsed.body.password === "string" ? parsed.body.password : "";

    if (!rawUsername || !rawPassword) {
      return jsonResponse({ error: "Неверный логин или пароль" }, 401);
    }

    const authRecord = getUserAuthByUsername(rawUsername);
    if (!authRecord) {
      return jsonResponse({ error: "Неверный логин или пароль" }, 401);
    }

    const valid = await verifyPassword(rawPassword, authRecord.passwordHash);
    if (!valid) {
      return jsonResponse({ error: "Неверный логин или пароль" }, 401);
    }

    updateUserLastLogin(authRecord.user.id);
    const user = getUserById(authRecord.user.id) ?? authRecord.user;
    const cookie = issueSessionCookie(user.id, req);

    return jsonResponse({ user }, 200, { "Set-Cookie": cookie });
  }

  if (method === "POST" && pathname === "/api/auth/logout") {
    const token = extractSessionToken(req);
    if (token) {
      deleteSessionByTokenHash(hashToken(token));
    }
    return jsonResponse({ ok: true }, 200, {
      "Set-Cookie": buildClearSessionCookie(req),
    });
  }

  const publicInviteMatch = /^\/api\/auth\/invite\/([^/]+)$/.exec(pathname);
  if (publicInviteMatch) {
    const rawInviteToken = decodeURIComponent(publicInviteMatch[1] ?? "");
    const invite = rawInviteToken
      ? findInviteByTokenHash(hashToken(rawInviteToken))
      : null;

    if (!invite) {
      return jsonResponse({ error: "Приглашение не найдено" }, 404);
    }
    if (invite.used_at !== null) {
      return jsonResponse({ error: "Приглашение уже использовано" }, 410);
    }
    if (invite.expires_at <= nowIso()) {
      return jsonResponse({ error: "Срок действия приглашения истёк" }, 410);
    }

    if (method === "GET") {
      return jsonResponse({
        valid: true,
        role: invite.role,
        note: invite.note,
        expires_at: invite.expires_at,
      });
    }

    if (method === "POST") {
      const parsed = await parseApiObjectBody(req);
      if (!parsed.ok) return parsed.response;

      const usernameRes = normalizeUsername(parsed.body.username);
      if (!usernameRes.ok) {
        return jsonResponse({ error: usernameRes.error }, 400);
      }

      const nameRes = validateDisplayName(parsed.body.name);
      if (!nameRes.ok) {
        return jsonResponse({ error: nameRes.error }, 400);
      }

      const passwordRes = validatePassword(parsed.body.password);
      if (!passwordRes.ok) {
        return jsonResponse({ error: passwordRes.error }, 400);
      }

      const avatarColor = validateAvatarColor(parsed.body.avatar_color);
      const passwordHash = await hashPassword(passwordRes.password);
      const sessionToken = generateSessionToken();
      const sessionExpiresAt = getSessionExpirationIso();
      const userAgent = extractUserAgent(req);

      const consumed = consumeInviteAndCreateUser({
        inviteId: invite.id,
        username: usernameRes.username,
        name: nameRes.name,
        passwordHash,
        role: invite.role,
        avatarColor,
        sessionTokenHash: hashToken(sessionToken),
        userAgent,
        sessionExpiresAt,
      });

      if (!consumed.ok) {
        if (consumed.reason === "username_taken") {
          return jsonResponse(
            { error: "Пользователь с таким логином уже существует" },
            409,
          );
        }
        return jsonResponse(
          { error: "Приглашение уже использовано или истекло" },
          410,
        );
      }

      return jsonResponse({ user: consumed.user }, 201, {
        "Set-Cookie": buildSessionCookie(sessionToken, req),
      });
    }
  }

  // -------------------------------------------------------------------------
  // Session Authentication Gate (All Routes Below Require Valid Session)
  // -------------------------------------------------------------------------

  const session = authenticateSession(req);
  if (!session) {
    return jsonResponse({ error: "Требуется авторизация" }, 401);
  }

  const isAdmin = session.user.role === "admin";

  // -------------------------------------------------------------------------
  // Current User Profile
  // -------------------------------------------------------------------------

  if (method === "PATCH" && pathname === "/api/auth/me") {
    const parsed = await parseApiObjectBody(req);
    if (!parsed.ok) return parsed.response;

    let nextName: string | undefined;
    if (parsed.body.name !== undefined) {
      const nameRes = validateDisplayName(parsed.body.name);
      if (!nameRes.ok) {
        return jsonResponse({ error: nameRes.error }, 400);
      }
      nextName = nameRes.name;
    }

    let nextPasswordHash: string | undefined;
    if (parsed.body.newPassword !== undefined) {
      const currentPassword =
        typeof parsed.body.currentPassword === "string"
          ? parsed.body.currentPassword
          : "";
      if (!currentPassword) {
        return jsonResponse({ error: "Укажите текущий пароль" }, 400);
      }

      const newPassRes = validatePassword(parsed.body.newPassword);
      if (!newPassRes.ok) {
        return jsonResponse({ error: newPassRes.error }, 400);
      }

      const currentHash = getUserPasswordHashById(session.user.id);
      if (
        !currentHash ||
        !(await verifyPassword(currentPassword, currentHash))
      ) {
        return jsonResponse({ error: "Текущий пароль указан неверно" }, 403);
      }

      nextPasswordHash = await hashPassword(newPassRes.password);
    }

    if (nextName === undefined && nextPasswordHash === undefined) {
      return jsonResponse(
        { error: "Укажите имя или новый пароль для обновления" },
        400,
      );
    }

    const updated = updateUserProfile(session.user.id, {
      name: nextName,
      passwordHash: nextPasswordHash,
    });
    if (!updated) {
      return jsonResponse({ error: "Пользователь не найден" }, 404);
    }
    return jsonResponse({ user: updated });
  }

  // -------------------------------------------------------------------------
  // Self-Hosted Image Uploads (Authenticated: admin & member)
  // -------------------------------------------------------------------------

  if (method === "POST" && pathname === "/api/uploads") {
    const parsed = await parseApiObjectBody(req, MAX_UPLOAD_JSON_BYTES);
    if (!parsed.ok) return parsed.response;

    const mimeType =
      typeof parsed.body.mimeType === "string" ? parsed.body.mimeType : "";
    const dataBase64 =
      typeof parsed.body.dataBase64 === "string" ? parsed.body.dataBase64 : "";
    const filename =
      typeof parsed.body.filename === "string"
        ? parsed.body.filename
        : undefined;

    const result = saveBase64Upload({ filename, mimeType, dataBase64 });
    if (!result.ok) {
      return jsonResponse({ error: result.error }, result.status);
    }
    return jsonResponse(result.attachment, 201);
  }

  const uploadMatch = /^\/api\/uploads\/([^/]+)$/.exec(pathname);
  if (uploadMatch) {
    const uploadId = decodeURIComponent(uploadMatch[1] ?? "");
    if (method === "GET" || method === "HEAD") {
      const info = getUploadFileInfo(uploadId);
      if (!info) {
        return jsonResponse({ error: "Файл не найден" }, 404);
      }
      const file = Bun.file(path.join(info.uploadsDir, info.id));
      return new Response(method === "HEAD" ? null : file, {
        status: 200,
        headers: {
          "Content-Type": info.mimeType,
          "Cache-Control": "public, max-age=31536000, immutable",
        },
      });
    }

    if (method === "DELETE") {
      const result = deleteUploadFile(uploadId);
      if (!result.valid) {
        return jsonResponse({ error: "Некорректный идентификатор файла" }, 400);
      }
      return jsonResponse({ ok: true });
    }
  }

  // -------------------------------------------------------------------------
  // Full State (Collections + Items + Scripts + Evaluated Outputs)
  // -------------------------------------------------------------------------

  if (method === "GET" && pathname === "/api/state") {
    const ctxData = buildScriptContextData();
    const collections = ctxData.allCollections;
    const allScripts = listAllScripts();
    const allViews = listAllViews();

    const itemsByCollection: Record<number, CollectionItem[]> = {};
    const scriptsByCollection: Record<number, CollectionScript[]> = {};
    const viewsByCollection: Record<number, CollectionViewRecord[]> = {};
    const evaluatedByCollection: Record<number, EvaluatedCollection> = {};

    for (const col of collections) {
      itemsByCollection[col.id] = ctxData.itemsByCollectionId.get(col.id) ?? [];
      scriptsByCollection[col.id] = [];
      viewsByCollection[col.id] = [];
    }

    for (const script of allScripts) {
      const list = (scriptsByCollection[script.collection_id] ??= []);
      list.push(script);
    }

    for (const view of allViews) {
      const list = (viewsByCollection[view.collection_id] ??= []);
      list.push(view);
    }

    for (const col of collections) {
      evaluatedByCollection[col.id] = evaluateCollectionScripts(
        col,
        scriptsByCollection[col.id] ?? [],
        ctxData,
      );
    }

    const oauthAuthorizations = isAdmin
      ? listOAuthAuthorizations()
      : listOAuthAuthorizations(session.user.id);

    return jsonResponse({
      currentUser: session.user,
      users: listUsers(),
      collections,
      itemsByCollection,
      scriptsByCollection,
      viewsByCollection,
      evaluatedByCollection,
      oauthAuthorizations,
      mcpActivity: listMcpActivity(50),
      mcpEndpoint: buildMcpEndpoint(req, url),
    });
  }

  if (method === "GET" && pathname === "/api/users") {
    return jsonResponse(listUsers());
  }

  // -------------------------------------------------------------------------
  // Admin User & Invite Management (Admin Only)
  // -------------------------------------------------------------------------

  if (pathname === "/api/admin/users") {
    if (!isAdmin) return forbidNonAdmin();

    if (method === "GET") {
      return jsonResponse(listAdminUsers());
    }

    if (method === "POST") {
      const parsed = await parseApiObjectBody(req);
      if (!parsed.ok) return parsed.response;

      const usernameRes = normalizeUsername(parsed.body.username);
      if (!usernameRes.ok) {
        return jsonResponse({ error: usernameRes.error }, 400);
      }

      const nameRes = validateDisplayName(parsed.body.name);
      if (!nameRes.ok) {
        return jsonResponse({ error: nameRes.error }, 400);
      }

      const passwordRes = validatePassword(parsed.body.password);
      if (!passwordRes.ok) {
        return jsonResponse({ error: passwordRes.error }, 400);
      }

      const roleRes = validateUserRole(parsed.body.role, "member");
      if (!roleRes.ok) {
        return jsonResponse({ error: roleRes.error }, 400);
      }

      if (getUserAuthByUsername(usernameRes.username)) {
        return jsonResponse(
          { error: "Пользователь с таким логином уже существует" },
          409,
        );
      }

      const avatarColor = validateAvatarColor(parsed.body.avatar_color);
      const passwordHash = await hashPassword(passwordRes.password);

      try {
        const created = createUserRecord({
          username: usernameRes.username,
          name: nameRes.name,
          passwordHash,
          role: roleRes.role,
          avatarColor,
        });
        const adminRecord = getAdminUserById(created.id);
        return jsonResponse(
          adminRecord ?? { ...created, active_sessions: 0, oauth_clients: 0 },
          201,
        );
      } catch {
        return jsonResponse(
          { error: "Пользователь с таким логином уже существует" },
          409,
        );
      }
    }
  }

  const adminUserRevokeMatch =
    /^\/api\/admin\/users\/([^/]+)\/revoke-sessions$/.exec(pathname);
  if (adminUserRevokeMatch && method === "POST") {
    if (!isAdmin) return forbidNonAdmin();

    const userId = parsePositiveId(adminUserRevokeMatch[1]);
    if (!userId) {
      return jsonResponse({ error: "Некорректный ID пользователя" }, 400);
    }

    const existing = getUserById(userId);
    if (!existing) {
      return jsonResponse({ error: "Пользователь не найден" }, 404);
    }

    const revoked = revokeUserSessions(userId);
    const revokedOAuth = revokeUserOAuthTokens(userId);
    return jsonResponse({ ok: true, revoked, revokedOAuth });
  }

  const adminUserMatch = /^\/api\/admin\/users\/([^/]+)$/.exec(pathname);
  if (adminUserMatch) {
    if (!isAdmin) return forbidNonAdmin();

    const userId = parsePositiveId(adminUserMatch[1]);
    if (!userId) {
      return jsonResponse({ error: "Некорректный ID пользователя" }, 400);
    }

    if (method === "PATCH") {
      const target = getUserById(userId);
      if (!target) {
        return jsonResponse({ error: "Пользователь не найден" }, 404);
      }

      const parsed = await parseApiObjectBody(req);
      if (!parsed.ok) return parsed.response;

      let nextName: string | undefined;
      if (parsed.body.name !== undefined) {
        const nameRes = validateDisplayName(parsed.body.name);
        if (!nameRes.ok) {
          return jsonResponse({ error: nameRes.error }, 400);
        }
        nextName = nameRes.name;
      }

      let nextRole: "admin" | "member" | undefined;
      if (parsed.body.role !== undefined) {
        const roleRes = validateUserRole(parsed.body.role);
        if (!roleRes.ok) {
          return jsonResponse({ error: roleRes.error }, 400);
        }
        nextRole = roleRes.role;
      }

      if (
        target.role === "admin" &&
        nextRole === "member" &&
        countAdmins() <= 1
      ) {
        return jsonResponse(
          { error: "Нельзя понизить последнего администратора" },
          400,
        );
      }

      let nextPasswordHash: string | undefined;
      if (parsed.body.password !== undefined) {
        const passRes = validatePassword(parsed.body.password);
        if (!passRes.ok) {
          return jsonResponse({ error: passRes.error }, 400);
        }
        nextPasswordHash = await hashPassword(passRes.password);
      }

      if (
        nextName === undefined &&
        nextRole === undefined &&
        nextPasswordHash === undefined
      ) {
        return jsonResponse({ error: "Нет данных для обновления" }, 400);
      }

      const updated = updateAdminUser(userId, {
        name: nextName,
        role: nextRole,
        passwordHash: nextPasswordHash,
      });
      return jsonResponse(updated);
    }

    if (method === "DELETE") {
      const target = getUserById(userId);
      if (!target) {
        return jsonResponse({ error: "Пользователь не найден" }, 404);
      }
      if (target.id === session.user.id) {
        return jsonResponse(
          { error: "Нельзя удалить собственную учётную запись" },
          400,
        );
      }
      if (target.role === "admin" && countAdmins() <= 1) {
        return jsonResponse(
          { error: "Нельзя удалить последнего администратора" },
          400,
        );
      }

      deleteUserRecord(userId);
      return jsonResponse({ ok: true, id: userId });
    }
  }

  if (pathname === "/api/admin/invites") {
    if (!isAdmin) return forbidNonAdmin();

    if (method === "GET") {
      return jsonResponse(listInvites());
    }

    if (method === "POST") {
      const parsed = await parseApiObjectBody(req);
      if (!parsed.ok) return parsed.response;

      const roleRes = validateUserRole(parsed.body.role, "member");
      if (!roleRes.ok) {
        return jsonResponse({ error: roleRes.error }, 400);
      }

      const note =
        typeof parsed.body.note === "string"
          ? parsed.body.note.trim().slice(0, 200)
          : "";

      const rawToken = generateInviteToken();
      const record = createInviteRecord({
        tokenHash: hashToken(rawToken),
        role: roleRes.role,
        note,
        createdById: session.user.id,
        createdByName: session.user.name,
        expiresAt: getInviteExpirationIso(),
      });

      const inviteUrl = `${buildOrigin(req, url)}/?invite=${encodeURIComponent(rawToken)}`;
      return jsonResponse({ inviteUrl, token: rawToken, record }, 201);
    }
  }

  const adminInviteMatch = /^\/api\/admin\/invites\/([^/]+)$/.exec(pathname);
  if (adminInviteMatch && method === "DELETE") {
    if (!isAdmin) return forbidNonAdmin();

    const inviteId = parsePositiveId(adminInviteMatch[1]);
    if (!inviteId) {
      return jsonResponse({ error: "Некорректный ID приглашения" }, 400);
    }

    const deleted = deleteInviteRecord(inviteId);
    if (!deleted) {
      return jsonResponse({ error: "Приглашение не найдено" }, 404);
    }
    return jsonResponse({ ok: true, id: inviteId });
  }

  // -------------------------------------------------------------------------
  // Collections CRUD (GET for all authenticated; mutations Admin Only)
  // -------------------------------------------------------------------------

  if (pathname === "/api/collections") {
    if (method === "GET") {
      return jsonResponse(listCollections());
    }
    if (method === "POST") {
      if (!isAdmin) return forbidNonAdmin();

      const parsed = await parseApiObjectBody(req);
      if (!parsed.ok) return parsed.response;

      const name =
        typeof parsed.body.name === "string" ? parsed.body.name.trim() : "";
      if (!name) {
        return jsonResponse({ error: "Название коллекции обязательно" }, 400);
      }

      const rawFields =
        parsed.body.fields !== undefined ? parsed.body.fields : [];
      const { fields, error } = sanitizeFields(rawFields);
      if (error) {
        return jsonResponse({ error }, 400);
      }

      const slug =
        typeof parsed.body.slug === "string" && parsed.body.slug.trim()
          ? parsed.body.slug.trim()
          : undefined;
      const icon =
        typeof parsed.body.icon === "string" ? parsed.body.icon : undefined;

      const created = createCollectionRecord({ name, slug, icon, fields });
      return jsonResponse(created, 201);
    }
  }

  const colMatch = /^\/api\/collections\/([^/]+)$/.exec(pathname);
  if (colMatch) {
    const id = Number(colMatch[1]);
    if (method === "PATCH") {
      if (!isAdmin) return forbidNonAdmin();

      const existing = Number.isFinite(id) ? getCollectionById(id) : null;
      if (!existing) {
        return jsonResponse({ error: "Коллекция не найдена" }, 404);
      }

      const parsed = await parseApiObjectBody(req);
      if (!parsed.ok) return parsed.response;

      const name =
        typeof parsed.body.name === "string" && parsed.body.name.trim()
          ? parsed.body.name.trim()
          : existing.name;
      const sortOrder =
        typeof parsed.body.sort_order === "number" &&
        Number.isFinite(parsed.body.sort_order)
          ? parsed.body.sort_order
          : existing.sort_order;

      let fields = existing.fields;
      if (parsed.body.fields !== undefined) {
        const sanitized = sanitizeFields(parsed.body.fields);
        if (sanitized.error) {
          return jsonResponse({ error: sanitized.error }, 400);
        }
        fields = sanitized.fields;
      }

      const icon =
        typeof parsed.body.icon === "string" ? parsed.body.icon : undefined;

      const updated = updateCollectionRecord(id, {
        name,
        icon,
        sort_order: sortOrder,
        fields,
      });
      return jsonResponse(updated);
    }

    if (method === "DELETE") {
      if (!isAdmin) return forbidNonAdmin();

      if (!Number.isFinite(id) || id <= 0) {
        return jsonResponse({ error: "Некорректный ID коллекции" }, 400);
      }
      const deleted = deleteCollectionRecord(id);
      if (!deleted) {
        return jsonResponse({ error: "Коллекция не найдена" }, 404);
      }
      return jsonResponse({ ok: true, id });
    }
  }

  // -------------------------------------------------------------------------
  // Generic Collection Items CRUD (Authenticated: admin & member)
  // -------------------------------------------------------------------------

  const colItemsMatch = /^\/api\/collections\/([^/]+)\/items$/.exec(pathname);
  if (colItemsMatch) {
    const collectionId = Number(colItemsMatch[1]);
    const col = Number.isFinite(collectionId)
      ? getCollectionById(collectionId)
      : null;
    if (!col) {
      return jsonResponse({ error: "Коллекция не найдена" }, 404);
    }

    if (method === "GET") {
      return jsonResponse(listCollectionItems(col.id));
    }

    if (method === "POST") {
      const parsed = await parseApiObjectBody(req);
      if (!parsed.ok) return parsed.response;

      const name =
        typeof parsed.body.name === "string" ? parsed.body.name.trim() : "";
      if (!name) {
        return jsonResponse({ error: "Название элемента обязательно" }, 400);
      }

      const values =
        parsed.body.values &&
        typeof parsed.body.values === "object" &&
        !Array.isArray(parsed.body.values)
          ? (parsed.body.values as Record<string, unknown>)
          : {};

      const created = createCollectionItemRecord({
        collection: col,
        name,
        values,
        updatedBy: session.user.name,
      });
      return jsonResponse(created, 201);
    }
  }

  const colItemMatch = /^\/api\/collections\/([^/]+)\/items\/([^/]+)$/.exec(
    pathname,
  );
  if (colItemMatch) {
    const collectionId = Number(colItemMatch[1]);
    const itemId = Number(colItemMatch[2]);

    if (method === "PATCH") {
      const col = Number.isFinite(collectionId)
        ? getCollectionById(collectionId)
        : null;
      if (!col) {
        return jsonResponse({ error: "Коллекция не найдена" }, 404);
      }

      const existing = Number.isFinite(itemId)
        ? getCollectionItemById(itemId)
        : null;
      if (!existing || existing.collection_id !== col.id) {
        return jsonResponse({ error: "Элемент не найден" }, 404);
      }

      const parsed = await parseApiObjectBody(req);
      if (!parsed.ok) return parsed.response;

      const name =
        typeof parsed.body.name === "string" && parsed.body.name.trim()
          ? parsed.body.name.trim()
          : undefined;
      const values =
        parsed.body.values &&
        typeof parsed.body.values === "object" &&
        !Array.isArray(parsed.body.values)
          ? (parsed.body.values as Record<string, unknown>)
          : undefined;

      const updated = updateCollectionItemRecord({
        collection: col,
        item: existing,
        name,
        values,
        updatedBy: session.user.name,
      });
      return jsonResponse(updated);
    }

    if (method === "DELETE") {
      if (!Number.isFinite(collectionId) || !Number.isFinite(itemId)) {
        return jsonResponse({ error: "Некорректные параметры запроса" }, 400);
      }
      const deleted = deleteCollectionItemRecord(collectionId, itemId);
      if (!deleted) {
        return jsonResponse({ error: "Элемент не найден" }, 404);
      }
      return jsonResponse({ ok: true, id: itemId });
    }
  }

  // -------------------------------------------------------------------------
  // Collection Views CRUD (Authenticated: admin & member)
  // -------------------------------------------------------------------------

  const colViewsMatch = /^\/api\/collections\/([^/]+)\/views$/.exec(pathname);
  if (colViewsMatch) {
    const collectionId = parsePositiveId(colViewsMatch[1]);
    const col = collectionId ? getCollectionById(collectionId) : null;
    if (!col) {
      return jsonResponse({ error: "Коллекция не найдена" }, 404);
    }

    if (method === "GET") {
      return jsonResponse(listCollectionViews(col.id));
    }

    if (method === "POST") {
      const parsed = await parseApiObjectBody(req);
      if (!parsed.ok) return parsed.response;

      const name =
        typeof parsed.body.name === "string" ? parsed.body.name.trim() : "";
      if (!name) {
        return jsonResponse(
          { error: "Название представления обязательно" },
          400,
        );
      }
      if (name.length > 64) {
        return jsonResponse(
          { error: "Название представления не должно превышать 64 символов" },
          400,
        );
      }

      const layout = sanitizeViewLayout(parsed.body.layout);
      const config = sanitizeViewConfig(parsed.body.config, col.fields);
      const sortOrder =
        typeof parsed.body.sort_order === "number" &&
        Number.isFinite(parsed.body.sort_order)
          ? parsed.body.sort_order
          : undefined;

      const created = createCollectionViewRecord({
        collectionId: col.id,
        name,
        layout,
        config,
        sortOrder,
        createdBy: session.user.name,
      });
      return jsonResponse(created, 201);
    }
  }

  const colViewMatch = /^\/api\/collections\/([^/]+)\/views\/([^/]+)$/.exec(
    pathname,
  );
  if (colViewMatch) {
    const collectionId = parsePositiveId(colViewMatch[1]);
    const viewId = parsePositiveId(colViewMatch[2]);

    if (method === "PATCH") {
      const col = collectionId ? getCollectionById(collectionId) : null;
      if (!col) {
        return jsonResponse({ error: "Коллекция не найдена" }, 404);
      }

      const existing = viewId ? getCollectionViewById(col.id, viewId) : null;
      if (!existing) {
        return jsonResponse({ error: "Представление не найдено" }, 404);
      }

      const parsed = await parseApiObjectBody(req);
      if (!parsed.ok) return parsed.response;

      let nextName: string | undefined;
      if (parsed.body.name !== undefined) {
        const trimmed =
          typeof parsed.body.name === "string" ? parsed.body.name.trim() : "";
        if (!trimmed) {
          return jsonResponse(
            { error: "Название представления не может быть пустым" },
            400,
          );
        }
        if (trimmed.length > 64) {
          return jsonResponse(
            { error: "Название представления не должно превышать 64 символов" },
            400,
          );
        }
        nextName = trimmed;
      }

      const nextLayout =
        parsed.body.layout !== undefined
          ? sanitizeViewLayout(parsed.body.layout)
          : undefined;
      const nextConfig =
        parsed.body.config !== undefined
          ? sanitizeViewConfig(parsed.body.config, col.fields)
          : undefined;
      const nextSortOrder =
        typeof parsed.body.sort_order === "number" &&
        Number.isFinite(parsed.body.sort_order)
          ? parsed.body.sort_order
          : undefined;

      const updated = updateCollectionViewRecord(col.id, existing.id, {
        name: nextName,
        layout: nextLayout,
        config: nextConfig,
        sortOrder: nextSortOrder,
      });
      return jsonResponse(updated);
    }

    if (method === "DELETE") {
      if (!collectionId || !viewId) {
        return jsonResponse({ error: "Некорректные параметры запроса" }, 400);
      }
      const deleted = deleteCollectionViewRecord(collectionId, viewId);
      if (!deleted) {
        return jsonResponse({ error: "Представление не найдено" }, 404);
      }
      return jsonResponse({ ok: true, id: viewId });
    }
  }

  // -------------------------------------------------------------------------
  // Collection Scripts CRUD & Dry-Run Test (Mutations Admin Only)
  // -------------------------------------------------------------------------

  const scriptsTestMatch = /^\/api\/collections\/([^/]+)\/scripts\/test$/.exec(
    pathname,
  );
  if (scriptsTestMatch && method === "POST") {
    if (!isAdmin) return forbidNonAdmin();

    const collectionId = Number(scriptsTestMatch[1]);
    const col = Number.isFinite(collectionId)
      ? getCollectionById(collectionId)
      : null;
    if (!col) {
      return jsonResponse({ error: "Коллекция не найдена" }, 404);
    }

    const parsed = await parseApiObjectBody(req);
    if (!parsed.ok) return parsed.response;

    const code = typeof parsed.body.code === "string" ? parsed.body.code : "";
    const testResult = testScriptCode(col, code);
    return jsonResponse(testResult);
  }

  const colScriptsMatch = /^\/api\/collections\/([^/]+)\/scripts$/.exec(
    pathname,
  );
  if (colScriptsMatch) {
    const collectionId = Number(colScriptsMatch[1]);
    const col = Number.isFinite(collectionId)
      ? getCollectionById(collectionId)
      : null;
    if (!col) {
      return jsonResponse({ error: "Коллекция не найдена" }, 404);
    }

    if (method === "GET") {
      return jsonResponse(listCollectionScripts(col.id));
    }

    if (method === "POST") {
      if (!isAdmin) return forbidNonAdmin();

      const parsed = await parseApiObjectBody(req);
      if (!parsed.ok) return parsed.response;

      const name =
        typeof parsed.body.name === "string" ? parsed.body.name.trim() : "";
      const code = typeof parsed.body.code === "string" ? parsed.body.code : "";
      const enabled =
        typeof parsed.body.enabled === "boolean" ? parsed.body.enabled : true;

      if (!name) {
        return jsonResponse({ error: "Название скрипта обязательно" }, 400);
      }
      if (!code.trim()) {
        return jsonResponse({ error: "Код скрипта не может быть пустым" }, 400);
      }

      const created = createCollectionScriptRecord({
        collectionId: col.id,
        name,
        code,
        enabled,
      });
      return jsonResponse(created, 201);
    }
  }

  const colScriptMatch = /^\/api\/collections\/([^/]+)\/scripts\/([^/]+)$/.exec(
    pathname,
  );
  if (colScriptMatch) {
    const collectionId = Number(colScriptMatch[1]);
    const scriptId = Number(colScriptMatch[2]);

    if (method === "PATCH") {
      if (!isAdmin) return forbidNonAdmin();

      const col = Number.isFinite(collectionId)
        ? getCollectionById(collectionId)
        : null;
      if (!col) {
        return jsonResponse({ error: "Коллекция не найдена" }, 404);
      }

      const existing = Number.isFinite(scriptId)
        ? getCollectionScriptById(scriptId)
        : null;
      if (!existing || existing.collection_id !== col.id) {
        return jsonResponse({ error: "Скрипт не найден" }, 404);
      }

      const parsed = await parseApiObjectBody(req);
      if (!parsed.ok) return parsed.response;

      const name =
        typeof parsed.body.name === "string" && parsed.body.name.trim()
          ? parsed.body.name.trim()
          : undefined;
      const code =
        typeof parsed.body.code === "string" ? parsed.body.code : undefined;
      const enabled =
        typeof parsed.body.enabled === "boolean"
          ? parsed.body.enabled
          : undefined;

      if (code !== undefined && !code.trim()) {
        return jsonResponse({ error: "Код скрипта не может быть пустым" }, 400);
      }

      const updated = updateCollectionScriptRecord(existing.id, {
        name,
        code,
        enabled,
      });
      return jsonResponse(updated);
    }

    if (method === "DELETE") {
      if (!isAdmin) return forbidNonAdmin();

      if (!Number.isFinite(collectionId) || !Number.isFinite(scriptId)) {
        return jsonResponse({ error: "Некорректные параметры запроса" }, 400);
      }
      const deleted = deleteCollectionScriptRecord(collectionId, scriptId);
      if (!deleted) {
        return jsonResponse({ error: "Скрипт не найден" }, 404);
      }
      return jsonResponse({ ok: true, id: scriptId });
    }
  }

  // -------------------------------------------------------------------------
  // Declarative Script Actions Execution & Logs (Authenticated: admin & member)
  // -------------------------------------------------------------------------

  if (method === "POST" && pathname === "/api/actions/run") {
    const parsed = await parseApiObjectBody(req);
    if (!parsed.ok) return parsed.response;

    if (!Array.isArray(parsed.body.ops)) {
      return jsonResponse(
        { error: "Поле ops должно быть массивом операций" },
        400,
      );
    }

    const ops = parsed.body.ops as ScriptOperation[];
    const logMessage =
      typeof parsed.body.logMessage === "string"
        ? parsed.body.logMessage
        : undefined;

    try {
      const result = runScriptOperations(ops, session.user.name, logMessage);
      return jsonResponse({ ok: true, count: result.count });
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : "Ошибка выполнения операций";
      return jsonResponse({ error: message }, 400);
    }
  }

  if (method === "GET" && pathname === "/api/action-logs") {
    const rawColId = url.searchParams.get("collectionId");
    const collectionId =
      rawColId && /^\d+$/.test(rawColId) ? Number(rawColId) : undefined;
    return jsonResponse(listActionLogs(collectionId, 50));
  }

  // -------------------------------------------------------------------------
  // MCP Activity
  // -------------------------------------------------------------------------

  if (method === "GET" && pathname === "/api/mcp/activity") {
    return jsonResponse(listMcpActivity(50));
  }

  // -------------------------------------------------------------------------
  // OAuth 2.1 Consent & Session Management (Authenticated)
  // -------------------------------------------------------------------------

  if (method === "GET" && pathname === "/api/oauth/authorize-info") {
    return handleGetAuthorizeInfo(req, url, session.user);
  }

  if (method === "POST" && pathname === "/api/oauth/decision") {
    const parsed = await parseApiObjectBody(req);
    if (!parsed.ok) return parsed.response;
    return handlePostAuthorizeDecision(req, url, session.user, parsed.body);
  }

  const oauthTokenMatch = /^\/api\/oauth\/tokens\/([^/]+)$/.exec(pathname);
  if (oauthTokenMatch && method === "DELETE") {
    const id = parsePositiveId(oauthTokenMatch[1]);
    if (!id) {
      return jsonResponse({ error: "Некорректный ID авторизации" }, 400);
    }

    const authRecord = getOAuthAuthorizationById(id);
    if (!authRecord) {
      return jsonResponse({ error: "Авторизация не найдена" }, 404);
    }

    if (!isAdmin && authRecord.user_id !== session.user.id) {
      return jsonResponse(
        { error: "Недостаточно прав для отзыва чужой OAuth-сессии" },
        403,
      );
    }

    revokeOAuthAuthorizationById(id);
    return jsonResponse({ ok: true, id });
  }

  return jsonResponse({ error: "Маршрут не найден" }, 404);
}
