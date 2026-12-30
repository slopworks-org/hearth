import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Database } from "bun:sqlite";
import type {
  ActionLog,
  AdminUserRecord,
  Collection,
  CollectionItem,
  CollectionScript,
  CollectionViewRecord,
  FieldDefinition,
  FieldType,
  ImageAttachment,
  InviteRecord,
  McpActivityItem,
  NumberUnitValue,
  OAuthAccessTokenAuthRecord,
  OAuthAuthorizationRecord,
  OAuthClientRecord,
  OAuthCodeRecord,
  OAuthRefreshTokenRecord,
  OAuthTokenAuthMethod,
  User,
  UserRole,
  ViewConfig,
  ViewFilter,
  ViewFilterOp,
  ViewLayout,
  ViewSortDir,
} from "./types.js";
import { getMimeTypeForUploadId, isValidUploadId } from "./uploads.js";

const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(process.cwd(), "data");
const rawDbPath = process.env.DATABASE_PATH?.trim();
const defaultDbPath = path.join(DATA_DIR, "hearth.db");
const DB_PATH =
  rawDbPath === ":memory:"
    ? ":memory:"
    : rawDbPath
      ? path.resolve(rawDbPath)
      : defaultDbPath;

if (DB_PATH !== ":memory:") {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
}

export const db = new Database(DB_PATH, { create: true });

const VALID_FIELD_TYPES: ReadonlySet<FieldType> = new Set<FieldType>([
  "text",
  "textarea",
  "number",
  "date",
  "select",
  "boolean",
  "image",
  "relation",
]);

const CYRILLIC_MAP: Record<string, string> = {
  а: "a",
  б: "b",
  в: "v",
  г: "g",
  д: "d",
  е: "e",
  ё: "e",
  ж: "zh",
  з: "z",
  и: "i",
  й: "y",
  к: "k",
  л: "l",
  м: "m",
  н: "n",
  о: "o",
  п: "p",
  р: "r",
  с: "s",
  т: "t",
  у: "u",
  ф: "f",
  х: "kh",
  ц: "ts",
  ч: "ch",
  ш: "sh",
  щ: "shch",
  ъ: "",
  ы: "y",
  ь: "",
  э: "e",
  ю: "yu",
  я: "ya",
};

function transliterateToSlug(input: string): string {
  const lower = input.toLowerCase().trim();
  let out = "";
  for (const ch of lower) {
    if (ch in CYRILLIC_MAP) {
      out += CYRILLIC_MAP[ch];
    } else if (/[a-z0-9]/.test(ch)) {
      out += ch;
    } else if (/[\s_-]/.test(ch)) {
      out += "-";
    }
  }
  return out.replace(/-+/g, "-").replace(/^-|-$/g, "");
}

function generateUniqueSlug(
  name: string,
  preferredSlug?: string | undefined,
): string {
  const baseRaw = preferredSlug
    ? transliterateToSlug(preferredSlug)
    : transliterateToSlug(name);
  const base = baseRaw || `list-${crypto.randomBytes(3).toString("hex")}`;
  let candidate = base;
  let counter = 2;
  const checkStmt = db.prepare("SELECT id FROM collections WHERE slug = ?");
  while (checkStmt.get(candidate)) {
    candidate = `${base}-${counter}`;
    counter += 1;
  }
  return candidate;
}

export function todayIso(): string {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

function getTableCount(table: string): number {
  const row = db.prepare(`SELECT COUNT(*) AS cnt FROM ${table}`).get() as {
    cnt: number;
  };
  return row.cnt;
}

// ---------------------------------------------------------------------------
// Database Initialization & Optional Headless Bootstrap
// ---------------------------------------------------------------------------

export function initDatabase(): void {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'member',
      avatar_color TEXT NOT NULL DEFAULT '#18181b',
      created_at TEXT NOT NULL,
      last_login_at TEXT
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      user_agent TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS invites (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      token_hash TEXT NOT NULL UNIQUE,
      role TEXT NOT NULL DEFAULT 'member',
      note TEXT NOT NULL DEFAULT '',
      created_by_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_by_name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used_by_name TEXT,
      used_at TEXT
    );

    CREATE TABLE IF NOT EXISTS collections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      icon TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      fields_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS collection_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      values_json TEXT NOT NULL DEFAULT '{}',
      updated_by TEXT NOT NULL DEFAULT 'Система',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS collection_scripts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      code TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS collection_views (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      layout TEXT NOT NULL DEFAULT 'list',
      config_json TEXT NOT NULL DEFAULT '{}',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_collection_views_collection_id ON collection_views(collection_id);

    CREATE TABLE IF NOT EXISTS action_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      collection_id INTEGER REFERENCES collections(id) ON DELETE SET NULL,
      message TEXT NOT NULL,
      user_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS mcp_activity (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_name TEXT NOT NULL,
      token_label TEXT NOT NULL,
      tool_name TEXT NOT NULL,
      summary TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS oauth_clients (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id TEXT NOT NULL UNIQUE,
      client_name TEXT NOT NULL,
      redirect_uris_json TEXT NOT NULL,
      client_secret_hash TEXT,
      token_endpoint_auth_method TEXT NOT NULL DEFAULT 'none',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS oauth_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code_hash TEXT NOT NULL UNIQUE,
      client_id TEXT NOT NULL REFERENCES oauth_clients(client_id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      redirect_uri TEXT NOT NULL,
      scope TEXT NOT NULL,
      code_challenge TEXT NOT NULL,
      code_challenge_method TEXT NOT NULL DEFAULT 'S256',
      resource TEXT,
      expires_at TEXT NOT NULL,
      used_at TEXT
    );

    CREATE TABLE IF NOT EXISTS oauth_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id TEXT NOT NULL REFERENCES oauth_clients(client_id) ON DELETE CASCADE,
      client_name TEXT NOT NULL,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      user_name TEXT NOT NULL,
      scope TEXT NOT NULL,
      access_token_hash TEXT NOT NULL UNIQUE,
      refresh_token_hash TEXT NOT NULL UNIQUE,
      access_expires_at TEXT NOT NULL,
      refresh_expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      last_used_at TEXT,
      revoked_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);
    CREATE INDEX IF NOT EXISTS idx_oauth_codes_expires_at ON oauth_codes(expires_at);
    CREATE INDEX IF NOT EXISTS idx_oauth_tokens_user_id ON oauth_tokens(user_id);
    CREATE INDEX IF NOT EXISTS idx_oauth_tokens_client_id ON oauth_tokens(client_id);
  `);

  seedInitialData();
}

function seedInitialData(): void {
  const now = nowIso();

  // Optional headless admin bootstrap when users table is empty (e.g. Docker deployments).
  const envAdminUser = process.env.HEARTH_ADMIN_USER?.trim().toLowerCase();
  const envAdminPass = process.env.HEARTH_ADMIN_PASS;
  if (countUsers() === 0 && envAdminUser && envAdminPass) {
    if (
      envAdminUser.length < 2 ||
      envAdminUser.length > 32 ||
      !/^[a-z0-9._-]+$/.test(envAdminUser)
    ) {
      throw new Error(
        "HEARTH_ADMIN_USER must be 2-32 chars matching [a-z0-9._-]+",
      );
    }
    if (envAdminPass.length < 8 || envAdminPass.length > 128) {
      throw new Error("HEARTH_ADMIN_PASS must be 8-128 characters");
    }
    const envAdminName = process.env.HEARTH_ADMIN_NAME?.trim();
    const displayName =
      envAdminName && envAdminName.length <= 64 ? envAdminName : envAdminUser;
    const passwordHash = Bun.password.hashSync(envAdminPass, {
      algorithm: "argon2id",
    });
    db.prepare(
      `INSERT INTO users (username, name, password_hash, role, avatar_color, created_at, last_login_at)
       VALUES (?, ?, ?, 'admin', '#18181b', ?, NULL)`,
    ).run(envAdminUser, displayName, passwordHash, now);
  }
}

// ---------------------------------------------------------------------------
// Users, Sessions & Invites
// ---------------------------------------------------------------------------

interface PublicUserRow {
  id: number;
  username: string;
  name: string;
  role: string;
  avatar_color: string;
  created_at: string;
  last_login_at: string | null;
}

interface AdminUserSqlRow extends PublicUserRow {
  active_sessions: number;
  oauth_clients: number;
}

interface AuthUserSqlRow extends PublicUserRow {
  password_hash: string;
}

const PUBLIC_USER_COLUMNS =
  "id, username, name, role, avatar_color, created_at, last_login_at";

function normalizeUserRole(raw: string): UserRole {
  return raw === "admin" ? "admin" : "member";
}

function mapPublicUser(row: PublicUserRow): User {
  return {
    id: row.id,
    username: row.username,
    name: row.name,
    role: normalizeUserRole(row.role),
    avatar_color: row.avatar_color,
    created_at: row.created_at,
    last_login_at: row.last_login_at ?? null,
  };
}

function mapAdminUser(row: AdminUserSqlRow): AdminUserRecord {
  return {
    ...mapPublicUser(row),
    active_sessions: Number(row.active_sessions) || 0,
    oauth_clients: Number(row.oauth_clients) || 0,
  };
}

export function countUsers(): number {
  return getTableCount("users");
}

export function countAdmins(): number {
  const row = db
    .prepare("SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin'")
    .get() as { cnt: number };
  return row.cnt;
}

export function listUsers(): User[] {
  const rows = db
    .prepare(`SELECT ${PUBLIC_USER_COLUMNS} FROM users ORDER BY id ASC`)
    .all() as unknown as PublicUserRow[];
  return rows.map(mapPublicUser);
}

export function getUserById(id: number): User | null {
  const row = db
    .prepare(`SELECT ${PUBLIC_USER_COLUMNS} FROM users WHERE id = ?`)
    .get(id) as unknown as PublicUserRow | undefined;
  return row ? mapPublicUser(row) : null;
}

export function getUserAuthByUsername(
  username: string,
): { user: User; passwordHash: string } | null {
  const row = db
    .prepare(
      `SELECT ${PUBLIC_USER_COLUMNS}, password_hash FROM users WHERE username = ?`,
    )
    .get(username) as unknown as AuthUserSqlRow | undefined;
  if (!row) return null;
  return {
    user: mapPublicUser(row),
    passwordHash: row.password_hash,
  };
}

export function getUserPasswordHashById(id: number): string | null {
  const row = db
    .prepare("SELECT password_hash FROM users WHERE id = ?")
    .get(id) as { password_hash: string } | undefined;
  return row ? row.password_hash : null;
}

export function listAdminUsers(): AdminUserRecord[] {
  const now = nowIso();
  const rows = db
    .prepare(
      `SELECT
         u.id,
         u.username,
         u.name,
         u.role,
         u.avatar_color,
         u.created_at,
         u.last_login_at,
         (SELECT COUNT(*) FROM sessions s WHERE s.user_id = u.id AND s.expires_at > ?) AS active_sessions,
         (SELECT COUNT(*) FROM oauth_tokens t WHERE t.user_id = u.id AND t.revoked_at IS NULL AND t.refresh_expires_at > ?) AS oauth_clients
       FROM users u
       ORDER BY u.id ASC`,
    )
    .all(now, now) as unknown as AdminUserSqlRow[];
  return rows.map(mapAdminUser);
}

export function getAdminUserById(id: number): AdminUserRecord | null {
  const now = nowIso();
  const row = db
    .prepare(
      `SELECT
         u.id,
         u.username,
         u.name,
         u.role,
         u.avatar_color,
         u.created_at,
         u.last_login_at,
         (SELECT COUNT(*) FROM sessions s WHERE s.user_id = u.id AND s.expires_at > ?) AS active_sessions,
         (SELECT COUNT(*) FROM oauth_tokens t WHERE t.user_id = u.id AND t.revoked_at IS NULL AND t.refresh_expires_at > ?) AS oauth_clients
       FROM users u
       WHERE u.id = ?`,
    )
    .get(now, now, id) as unknown as AdminUserSqlRow | undefined;
  return row ? mapAdminUser(row) : null;
}

export function createUserRecord(params: {
  username: string;
  name: string;
  passwordHash: string;
  role: UserRole;
  avatarColor: string;
}): User {
  const now = nowIso();
  const res = db
    .prepare(
      `INSERT INTO users (username, name, password_hash, role, avatar_color, created_at, last_login_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL)`,
    )
    .run(
      params.username,
      params.name,
      params.passwordHash,
      params.role,
      params.avatarColor,
      now,
    );
  return getUserById(Number(res.lastInsertRowid))!;
}

export function updateUserProfile(
  id: number,
  updates: { name?: string | undefined; passwordHash?: string | undefined },
): User | null {
  const existing = getUserById(id);
  if (!existing) return null;

  if (updates.name !== undefined && updates.passwordHash !== undefined) {
    db.prepare("UPDATE users SET name = ?, password_hash = ? WHERE id = ?").run(
      updates.name,
      updates.passwordHash,
      id,
    );
  } else if (updates.name !== undefined) {
    db.prepare("UPDATE users SET name = ? WHERE id = ?").run(updates.name, id);
  } else if (updates.passwordHash !== undefined) {
    db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(
      updates.passwordHash,
      id,
    );
  }

  if (updates.name !== undefined) {
    db.prepare("UPDATE oauth_tokens SET user_name = ? WHERE user_id = ?").run(
      updates.name,
      id,
    );
  }

  return getUserById(id);
}

export function updateAdminUser(
  id: number,
  updates: {
    name?: string | undefined;
    role?: UserRole | undefined;
    passwordHash?: string | undefined;
  },
): AdminUserRecord | null {
  const existing = getUserById(id);
  if (!existing) return null;

  const nextName = updates.name !== undefined ? updates.name : existing.name;
  const nextRole = updates.role !== undefined ? updates.role : existing.role;

  if (updates.passwordHash !== undefined) {
    db.prepare(
      "UPDATE users SET name = ?, role = ?, password_hash = ? WHERE id = ?",
    ).run(nextName, nextRole, updates.passwordHash, id);
  } else {
    db.prepare("UPDATE users SET name = ?, role = ? WHERE id = ?").run(
      nextName,
      nextRole,
      id,
    );
  }

  if (updates.name !== undefined) {
    db.prepare("UPDATE oauth_tokens SET user_name = ? WHERE user_id = ?").run(
      updates.name,
      id,
    );
  }

  return getAdminUserById(id);
}

export function updateUserLastLogin(id: number): void {
  db.prepare("UPDATE users SET last_login_at = ? WHERE id = ?").run(
    nowIso(),
    id,
  );
}

export function deleteUserRecord(id: number): boolean {
  db.prepare("DELETE FROM oauth_codes WHERE user_id = ?").run(id);
  db.prepare("DELETE FROM oauth_tokens WHERE user_id = ?").run(id);
  const info = db.prepare("DELETE FROM users WHERE id = ?").run(id);
  return info.changes > 0;
}

export function setupFirstAdmin(params: {
  username: string;
  name: string;
  passwordHash: string;
  avatarColor: string;
  sessionTokenHash: string;
  userAgent: string;
  sessionExpiresAt: string;
}):
  | { ok: true; user: User; sessionId: number }
  | { ok: false; reason: "already_setup" } {
  const run = db.transaction(() => {
    if (countUsers() > 0) {
      return { ok: false as const, reason: "already_setup" as const };
    }
    const now = nowIso();
    const userRes = db
      .prepare(
        `INSERT INTO users (username, name, password_hash, role, avatar_color, created_at, last_login_at)
         VALUES (?, ?, ?, 'admin', ?, ?, ?)`,
      )
      .run(
        params.username,
        params.name,
        params.passwordHash,
        params.avatarColor,
        now,
        now,
      );
    const userId = Number(userRes.lastInsertRowid);
    const sessionRes = db
      .prepare(
        `INSERT INTO sessions (user_id, token_hash, user_agent, created_at, expires_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        userId,
        params.sessionTokenHash,
        params.userAgent,
        now,
        params.sessionExpiresAt,
        now,
      );
    const user = getUserById(userId)!;
    return {
      ok: true as const,
      user,
      sessionId: Number(sessionRes.lastInsertRowid),
    };
  });
  return run();
}

export function createSessionRecord(params: {
  userId: number;
  tokenHash: string;
  userAgent: string;
  expiresAt: string;
}): number {
  const now = nowIso();
  db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(now);
  const res = db
    .prepare(
      `INSERT INTO sessions (user_id, token_hash, user_agent, created_at, expires_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(
      params.userId,
      params.tokenHash,
      params.userAgent,
      now,
      params.expiresAt,
      now,
    );
  return Number(res.lastInsertRowid);
}

interface SessionLookupRow extends PublicUserRow {
  session_id: number;
}

export function findActiveSessionByTokenHash(
  tokenHash: string,
): { sessionId: number; user: User } | null {
  const now = nowIso();
  const row = db
    .prepare(
      `SELECT
         s.id AS session_id,
         u.id,
         u.username,
         u.name,
         u.role,
         u.avatar_color,
         u.created_at,
         u.last_login_at
       FROM sessions s
       INNER JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`,
    )
    .get(tokenHash, now) as unknown as SessionLookupRow | undefined;
  if (!row) return null;
  return {
    sessionId: row.session_id,
    user: mapPublicUser(row),
  };
}

export function touchSessionLastSeen(sessionId: number): void {
  db.prepare("UPDATE sessions SET last_seen_at = ? WHERE id = ?").run(
    nowIso(),
    sessionId,
  );
}

export function deleteSessionByTokenHash(tokenHash: string): boolean {
  const info = db
    .prepare("DELETE FROM sessions WHERE token_hash = ?")
    .run(tokenHash);
  return info.changes > 0;
}

export function revokeUserSessions(userId: number): number {
  const info = db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
  return info.changes;
}

interface InviteSqlRow {
  id: number;
  role: string;
  note: string;
  created_by_name: string;
  created_at: string;
  expires_at: string;
  used_by_name: string | null;
  used_at: string | null;
}

function mapInviteRow(row: InviteSqlRow): InviteRecord {
  return {
    id: row.id,
    role: normalizeUserRole(row.role),
    note: row.note,
    created_by_name: row.created_by_name,
    created_at: row.created_at,
    expires_at: row.expires_at,
    used_by_name: row.used_by_name ?? null,
    used_at: row.used_at ?? null,
  };
}

export function listInvites(): InviteRecord[] {
  const rows = db
    .prepare(
      `SELECT id, role, note, created_by_name, created_at, expires_at, used_by_name, used_at
       FROM invites
       ORDER BY id DESC`,
    )
    .all() as unknown as InviteSqlRow[];
  return rows.map(mapInviteRow);
}

export function createInviteRecord(params: {
  tokenHash: string;
  role: UserRole;
  note: string;
  createdById: number;
  createdByName: string;
  expiresAt: string;
}): InviteRecord {
  const now = nowIso();
  const res = db
    .prepare(
      `INSERT INTO invites (token_hash, role, note, created_by_id, created_by_name, created_at, expires_at, used_by_name, used_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL)`,
    )
    .run(
      params.tokenHash,
      params.role,
      params.note,
      params.createdById,
      params.createdByName,
      now,
      params.expiresAt,
    );
  const row = db
    .prepare(
      `SELECT id, role, note, created_by_name, created_at, expires_at, used_by_name, used_at
       FROM invites WHERE id = ?`,
    )
    .get(Number(res.lastInsertRowid)) as unknown as InviteSqlRow;
  return mapInviteRow(row);
}

export function findInviteByTokenHash(tokenHash: string): {
  id: number;
  role: UserRole;
  note: string;
  expires_at: string;
  used_at: string | null;
} | null {
  const row = db
    .prepare(
      `SELECT id, role, note, expires_at, used_at
       FROM invites WHERE token_hash = ?`,
    )
    .get(tokenHash) as
    | {
        id: number;
        role: string;
        note: string;
        expires_at: string;
        used_at: string | null;
      }
    | undefined;
  if (!row) return null;
  return {
    id: row.id,
    role: normalizeUserRole(row.role),
    note: row.note,
    expires_at: row.expires_at,
    used_at: row.used_at ?? null,
  };
}

export function consumeInviteAndCreateUser(params: {
  inviteId: number;
  username: string;
  name: string;
  passwordHash: string;
  role: UserRole;
  avatarColor: string;
  sessionTokenHash: string;
  userAgent: string;
  sessionExpiresAt: string;
}):
  | { ok: true; user: User; sessionId: number }
  | { ok: false; reason: "used_or_expired" | "username_taken" } {
  const run = db.transaction(() => {
    const now = nowIso();
    const existingUser = db
      .prepare("SELECT id FROM users WHERE username = ?")
      .get(params.username);
    if (existingUser) {
      return { ok: false as const, reason: "username_taken" as const };
    }
    const inviteUpdate = db
      .prepare(
        `UPDATE invites
         SET used_by_name = ?, used_at = ?
         WHERE id = ? AND used_at IS NULL AND expires_at > ?`,
      )
      .run(params.name, now, params.inviteId, now);
    if (inviteUpdate.changes === 0) {
      return { ok: false as const, reason: "used_or_expired" as const };
    }
    const userRes = db
      .prepare(
        `INSERT INTO users (username, name, password_hash, role, avatar_color, created_at, last_login_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        params.username,
        params.name,
        params.passwordHash,
        params.role,
        params.avatarColor,
        now,
        now,
      );
    const userId = Number(userRes.lastInsertRowid);
    const sessionRes = db
      .prepare(
        `INSERT INTO sessions (user_id, token_hash, user_agent, created_at, expires_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        userId,
        params.sessionTokenHash,
        params.userAgent,
        now,
        params.sessionExpiresAt,
        now,
      );
    const user = getUserById(userId)!;
    return {
      ok: true as const,
      user,
      sessionId: Number(sessionRes.lastInsertRowid),
    };
  });
  return run();
}

export function deleteInviteRecord(id: number): boolean {
  const info = db.prepare("DELETE FROM invites WHERE id = ?").run(id);
  return info.changes > 0;
}

// ---------------------------------------------------------------------------
// Collections, Items & Scripts Row Mapping
// ---------------------------------------------------------------------------

interface CollectionRow {
  id: number;
  slug: string;
  name: string;
  icon: string;
  sort_order: number;
  fields_json: string;
  created_at: string;
}

interface CollectionItemRow {
  id: number;
  collection_id: number;
  name: string;
  values_json: string;
  updated_by: string;
  updated_at: string;
}

interface CollectionScriptRow {
  id: number;
  collection_id: number;
  name: string;
  enabled: number;
  code: string;
  created_at: string;
  updated_at: string;
}

function safeJsonParse<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapCollectionRow(row: CollectionRow): Collection {
  const fields = safeJsonParse<FieldDefinition[]>(row.fields_json, []);
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    icon: typeof row.icon === "string" ? row.icon : "",
    sort_order: row.sort_order,
    fields: Array.isArray(fields) ? fields : [],
    created_at: row.created_at,
  };
}

function mapCollectionItemRow(row: CollectionItemRow): CollectionItem {
  const values = safeJsonParse<Record<string, unknown>>(row.values_json, {});
  return {
    id: row.id,
    collection_id: row.collection_id,
    name: row.name,
    values:
      values && typeof values === "object" && !Array.isArray(values)
        ? values
        : {},
    updated_by: row.updated_by,
    updated_at: row.updated_at,
  };
}

function mapCollectionScriptRow(row: CollectionScriptRow): CollectionScript {
  return {
    id: row.id,
    collection_id: row.collection_id,
    name: row.name,
    enabled: Boolean(row.enabled),
    code: row.code,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

// ---------------------------------------------------------------------------
// Schema & Value Normalization (Pure 8-Type Core)
// ---------------------------------------------------------------------------

export function sanitizeFields(rawFields: unknown): {
  fields: FieldDefinition[];
  error?: string;
} {
  if (!Array.isArray(rawFields)) {
    return { fields: [], error: "Поле fields должно быть массивом" };
  }

  const seenKeys = new Set<string>();
  const fields: FieldDefinition[] = [];

  for (let i = 0; i < rawFields.length; i += 1) {
    const raw = rawFields[i];
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return { fields: [], error: `Некорректное описание поля #${i + 1}` };
    }
    const obj = raw as Record<string, unknown>;
    const label = typeof obj.label === "string" ? obj.label.trim() : "";
    if (!label) {
      return {
        fields: [],
        error: `У поля #${i + 1} отсутствует название (label)`,
      };
    }

    const type =
      typeof obj.type === "string" ? (obj.type as FieldType) : "text";
    if (!VALID_FIELD_TYPES.has(type)) {
      return {
        fields: [],
        error: `Неподдерживаемый тип поля «${String(obj.type)}»`,
      };
    }

    let key =
      typeof obj.key === "string" && obj.key.trim()
        ? obj.key
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9_]/g, "_")
            .replace(/_+/g, "_")
            .replace(/^_|_$/g, "")
        : "";
    if (!key) {
      const translit = transliterateToSlug(label).replace(/-/g, "_");
      key = translit || `field_${i + 1}`;
    }
    if (seenKeys.has(key)) {
      let suffix = 2;
      while (seenKeys.has(`${key}_${suffix}`)) suffix += 1;
      key = `${key}_${suffix}`;
    }
    seenKeys.add(key);

    const def: FieldDefinition = {
      key,
      label,
      type,
      showInList: typeof obj.showInList === "boolean" ? obj.showInList : true,
    };

    if (typeof obj.required === "boolean") {
      def.required = obj.required;
    }

    if (type === "select") {
      const opts = Array.isArray(obj.options)
        ? obj.options
            .map((o) => String(o).trim())
            .filter((o, idx, arr) => o.length > 0 && arr.indexOf(o) === idx)
        : [];
      def.options = opts;
    }

    if (type === "number") {
      const units = Array.isArray(obj.units)
        ? obj.units
            .map((u) => String(u).trim())
            .filter((u, idx, arr) => u.length > 0 && arr.indexOf(u) === idx)
        : [];
      if (units.length > 0) {
        def.units = units;
        const defaultUnit =
          typeof obj.defaultUnit === "string" && obj.defaultUnit.trim()
            ? obj.defaultUnit.trim()
            : units[0];
        if (defaultUnit) {
          def.defaultUnit = defaultUnit;
        }
      }
      if (
        typeof obj.step === "number" &&
        Number.isFinite(obj.step) &&
        obj.step > 0
      ) {
        def.step = obj.step;
      }
      if (typeof obj.stepper === "boolean") {
        def.stepper = obj.stepper;
      }
    }

    if (type === "relation") {
      if (
        typeof obj.targetCollectionSlug === "string" &&
        obj.targetCollectionSlug.trim()
      ) {
        def.targetCollectionSlug = obj.targetCollectionSlug.trim();
      }
    }

    fields.push(def);
  }

  return { fields };
}

function normalizeItemValues(
  fields: FieldDefinition[],
  incoming: Record<string, unknown>,
  existing?: Record<string, unknown>,
): Record<string, unknown> {
  const result: Record<string, unknown> = existing ? { ...existing } : {};

  for (const field of fields) {
    const hasIncoming = Object.prototype.hasOwnProperty.call(
      incoming,
      field.key,
    );
    const raw = hasIncoming ? incoming[field.key] : undefined;

    if (
      !hasIncoming &&
      existing &&
      Object.prototype.hasOwnProperty.call(existing, field.key)
    ) {
      continue;
    }

    switch (field.type) {
      case "number": {
        const hasUnits = Array.isArray(field.units) && field.units.length > 0;
        if (hasUnits) {
          const defaultUnit = field.defaultUnit || field.units![0] || "шт";
          const existingObj =
            existing &&
            existing[field.key] &&
            typeof existing[field.key] === "object" &&
            !Array.isArray(existing[field.key])
              ? (existing[field.key] as Partial<NumberUnitValue>)
              : undefined;

          if (raw === null || raw === "") {
            result[field.key] = null;
          } else if (raw && typeof raw === "object" && !Array.isArray(raw)) {
            const obj = raw as Record<string, unknown>;
            const num = Number(obj.value);
            if (obj.value === null || obj.value === "") {
              result[field.key] = null;
            } else {
              const value = Number.isFinite(num) ? Number(num.toFixed(2)) : 1;
              const unit =
                typeof obj.unit === "string" && obj.unit.trim()
                  ? obj.unit.trim()
                  : existingObj?.unit || defaultUnit;
              result[field.key] = { value, unit };
            }
          } else if (typeof raw === "number" && Number.isFinite(raw)) {
            result[field.key] = {
              value: Number(raw.toFixed(2)),
              unit: existingObj?.unit || defaultUnit,
            };
          } else if (
            typeof raw === "string" &&
            raw.trim() !== "" &&
            Number.isFinite(Number(raw))
          ) {
            result[field.key] = {
              value: Number(Number(raw).toFixed(2)),
              unit: existingObj?.unit || defaultUnit,
            };
          } else if (!existing) {
            result[field.key] = field.stepper
              ? { value: 1, unit: defaultUnit }
              : null;
          }
        } else {
          if (raw === null || raw === "") {
            result[field.key] = null;
          } else if (typeof raw === "number" && Number.isFinite(raw)) {
            result[field.key] = Number(raw.toFixed(2));
          } else if (
            typeof raw === "string" &&
            raw.trim() !== "" &&
            Number.isFinite(Number(raw))
          ) {
            result[field.key] = Number(Number(raw).toFixed(2));
          } else if (raw && typeof raw === "object" && !Array.isArray(raw)) {
            const obj = raw as Record<string, unknown>;
            const num = Number(obj.value);
            result[field.key] = Number.isFinite(num)
              ? Number(num.toFixed(2))
              : null;
          } else if (!existing) {
            result[field.key] = null;
          }
        }
        break;
      }
      case "relation": {
        if (raw === null || raw === "") {
          result[field.key] = null;
        } else if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
          result[field.key] = Math.floor(raw);
        } else if (typeof raw === "string" && /^\d+$/.test(raw.trim())) {
          const parsed = Number(raw.trim());
          result[field.key] = parsed > 0 ? parsed : null;
        } else if (!existing) {
          result[field.key] = null;
        }
        break;
      }
      case "boolean": {
        if (hasIncoming) {
          if (typeof raw === "string") {
            const lower = raw.trim().toLowerCase();
            result[field.key] =
              lower !== "false" && lower !== "0" && lower !== "";
          } else {
            result[field.key] = Boolean(raw);
          }
        } else if (!existing) {
          result[field.key] = false;
        }
        break;
      }
      case "image": {
        if (raw === null || raw === undefined) {
          if (hasIncoming || !existing) {
            result[field.key] = [];
          }
        } else {
          const list = Array.isArray(raw)
            ? raw
            : typeof raw === "object"
              ? [raw]
              : [];
          const sanitized: ImageAttachment[] = [];
          const seenIds = new Set<string>();
          for (const entry of list) {
            if (!entry || typeof entry !== "object" || Array.isArray(entry))
              continue;
            const obj = entry as Record<string, unknown>;
            const id = typeof obj.id === "string" ? obj.id.trim() : "";
            if (!isValidUploadId(id) || seenIds.has(id)) continue;
            seenIds.add(id);
            const mimeType =
              typeof obj.mimeType === "string" && obj.mimeType.trim()
                ? obj.mimeType.trim()
                : getMimeTypeForUploadId(id) || "image/jpeg";
            const filename =
              typeof obj.filename === "string" && obj.filename.trim()
                ? obj.filename.trim()
                : id;
            const size =
              typeof obj.size === "number" &&
              Number.isFinite(obj.size) &&
              obj.size >= 0
                ? Math.floor(obj.size)
                : 0;
            const uploadedAt =
              typeof obj.uploadedAt === "string" && obj.uploadedAt.trim()
                ? obj.uploadedAt.trim()
                : nowIso();
            sanitized.push({
              id,
              url: `/api/uploads/${id}`,
              filename,
              mimeType,
              size,
              uploadedAt,
            });
          }
          result[field.key] = sanitized;
        }
        break;
      }
      default: {
        // text, textarea, select, date
        if (raw === null || raw === undefined) {
          if (hasIncoming || !existing) {
            result[field.key] = null;
          }
        } else {
          const str = String(raw).trim();
          result[field.key] = str === "" ? null : str;
        }
        break;
      }
    }
  }

  return result;
}

// ---------------------------------------------------------------------------
// Collections CRUD
// ---------------------------------------------------------------------------

export function listCollections(): Collection[] {
  const rows = db
    .prepare("SELECT * FROM collections ORDER BY sort_order ASC, id ASC")
    .all() as unknown as CollectionRow[];
  return rows.map(mapCollectionRow);
}

export function getCollectionById(id: number): Collection | null {
  const row = db
    .prepare("SELECT * FROM collections WHERE id = ?")
    .get(id) as unknown as CollectionRow | undefined;
  return row ? mapCollectionRow(row) : null;
}

function getCollectionBySlug(slug: string): Collection | null {
  const row = db
    .prepare("SELECT * FROM collections WHERE slug = ?")
    .get(slug) as unknown as CollectionRow | undefined;
  return row ? mapCollectionRow(row) : null;
}

export function resolveCollection(ref: string | number): Collection | null {
  if (typeof ref === "number" && Number.isFinite(ref)) {
    return getCollectionById(ref);
  }
  const str = String(ref ?? "").trim();
  if (!str) return null;
  if (/^\d+$/.test(str)) {
    const byId = getCollectionById(Number(str));
    if (byId) return byId;
  }
  const bySlug = getCollectionBySlug(str.toLowerCase());
  if (bySlug) return bySlug;

  const norm = str.toLowerCase().replace(/ё/g, "е").replace(/\s+/g, " ");
  const all = listCollections();
  for (const col of all) {
    const colNorm = col.name
      .toLowerCase()
      .replace(/ё/g, "е")
      .replace(/\s+/g, " ");
    if (colNorm === norm) return col;
  }
  for (const col of all) {
    const colNorm = col.name
      .toLowerCase()
      .replace(/ё/g, "е")
      .replace(/\s+/g, " ");
    if (colNorm.includes(norm) || norm.includes(colNorm)) return col;
  }
  return null;
}

function sanitizeCollectionIcon(raw: unknown): string {
  if (typeof raw !== "string") return "";
  let cleaned = "";
  for (const ch of raw) {
    const code = ch.charCodeAt(0);
    if (code >= 0x20 && code !== 0x7f) {
      cleaned += ch;
    }
  }
  return cleaned.trim().slice(0, 64);
}

export function createCollectionRecord(params: {
  name: string;
  slug?: string | undefined;
  icon?: string | undefined;
  fields: FieldDefinition[];
}): Collection {
  const maxRow = db
    .prepare("SELECT COALESCE(MAX(sort_order), 0) AS max_sort FROM collections")
    .get() as { max_sort: number };
  const sortOrder = (maxRow?.max_sort ?? 0) + 1;
  const slug = generateUniqueSlug(params.name, params.slug);
  const icon = sanitizeCollectionIcon(params.icon);
  const createdAt = nowIso();

  const res = db
    .prepare(
      `INSERT INTO collections (slug, name, icon, sort_order, fields_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(
      slug,
      params.name.trim(),
      icon,
      sortOrder,
      JSON.stringify(params.fields),
      createdAt,
    );

  return getCollectionById(Number(res.lastInsertRowid))!;
}

export function updateCollectionRecord(
  id: number,
  updates: {
    name?: string | undefined;
    icon?: string | undefined;
    sort_order?: number | undefined;
    fields?: FieldDefinition[] | undefined;
  },
): Collection | null {
  const existing = getCollectionById(id);
  if (!existing) return null;

  const nextName =
    updates.name !== undefined ? updates.name.trim() : existing.name;
  const nextIcon =
    updates.icon !== undefined
      ? sanitizeCollectionIcon(updates.icon)
      : existing.icon;
  const nextSort =
    updates.sort_order !== undefined ? updates.sort_order : existing.sort_order;
  const nextFields =
    updates.fields !== undefined ? updates.fields : existing.fields;

  db.prepare(
    `UPDATE collections
     SET name = ?, icon = ?, sort_order = ?, fields_json = ?
     WHERE id = ?`,
  ).run(nextName, nextIcon, nextSort, JSON.stringify(nextFields), id);

  return getCollectionById(id);
}

export function deleteCollectionRecord(id: number): boolean {
  db.prepare("DELETE FROM collection_views WHERE collection_id = ?").run(id);
  db.prepare("DELETE FROM collection_scripts WHERE collection_id = ?").run(id);
  db.prepare("DELETE FROM collection_items WHERE collection_id = ?").run(id);
  db.prepare(
    "UPDATE action_logs SET collection_id = NULL WHERE collection_id = ?",
  ).run(id);
  const info = db.prepare("DELETE FROM collections WHERE id = ?").run(id);
  return info.changes > 0;
}

// ---------------------------------------------------------------------------
// Collection Items CRUD
// ---------------------------------------------------------------------------

export function listCollectionItems(collectionId: number): CollectionItem[] {
  const rows = db
    .prepare(
      "SELECT * FROM collection_items WHERE collection_id = ? ORDER BY id ASC",
    )
    .all(collectionId) as unknown as CollectionItemRow[];
  return rows.map(mapCollectionItemRow);
}

export function getCollectionItemById(itemId: number): CollectionItem | null {
  const row = db
    .prepare("SELECT * FROM collection_items WHERE id = ?")
    .get(itemId) as unknown as CollectionItemRow | undefined;
  return row ? mapCollectionItemRow(row) : null;
}

export function createCollectionItemRecord(params: {
  collection: Collection;
  name: string;
  values: Record<string, unknown>;
  updatedBy: string;
}): CollectionItem {
  const normalizedValues = normalizeItemValues(
    params.collection.fields,
    params.values,
  );
  const updatedAt = nowIso();
  const res = db
    .prepare(
      `INSERT INTO collection_items (collection_id, name, values_json, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .run(
      params.collection.id,
      params.name.trim(),
      JSON.stringify(normalizedValues),
      params.updatedBy,
      updatedAt,
    );

  return getCollectionItemById(Number(res.lastInsertRowid))!;
}

export function updateCollectionItemRecord(params: {
  collection: Collection;
  item: CollectionItem;
  name?: string | undefined;
  values?: Record<string, unknown> | undefined;
  updatedBy: string;
}): CollectionItem {
  const nextName =
    params.name !== undefined && params.name.trim()
      ? params.name.trim()
      : params.item.name;
  const nextValues = params.values
    ? normalizeItemValues(
        params.collection.fields,
        params.values,
        params.item.values,
      )
    : params.item.values;
  const updatedAt = nowIso();

  db.prepare(
    `UPDATE collection_items
     SET name = ?, values_json = ?, updated_by = ?, updated_at = ?
     WHERE id = ? AND collection_id = ?`,
  ).run(
    nextName,
    JSON.stringify(nextValues),
    params.updatedBy,
    updatedAt,
    params.item.id,
    params.collection.id,
  );

  return getCollectionItemById(params.item.id)!;
}

export function deleteCollectionItemRecord(
  collectionId: number,
  itemId: number,
): boolean {
  const info = db
    .prepare("DELETE FROM collection_items WHERE id = ? AND collection_id = ?")
    .run(itemId, collectionId);
  return info.changes > 0;
}

// ---------------------------------------------------------------------------
// Collection Scripts CRUD
// ---------------------------------------------------------------------------

export function listCollectionScripts(
  collectionId: number,
): CollectionScript[] {
  const rows = db
    .prepare(
      "SELECT * FROM collection_scripts WHERE collection_id = ? ORDER BY id ASC",
    )
    .all(collectionId) as unknown as CollectionScriptRow[];
  return rows.map(mapCollectionScriptRow);
}

export function listAllScripts(): CollectionScript[] {
  const rows = db
    .prepare(
      "SELECT * FROM collection_scripts ORDER BY collection_id ASC, id ASC",
    )
    .all() as unknown as CollectionScriptRow[];
  return rows.map(mapCollectionScriptRow);
}

export function getCollectionScriptById(
  scriptId: number,
): CollectionScript | null {
  const row = db
    .prepare("SELECT * FROM collection_scripts WHERE id = ?")
    .get(scriptId) as unknown as CollectionScriptRow | undefined;
  return row ? mapCollectionScriptRow(row) : null;
}

export function createCollectionScriptRecord(params: {
  collectionId: number;
  name: string;
  code: string;
  enabled?: boolean | undefined;
}): CollectionScript {
  const now = nowIso();
  const enabledInt = params.enabled === false ? 0 : 1;
  const res = db
    .prepare(
      `INSERT INTO collection_scripts (collection_id, name, enabled, code, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(
      params.collectionId,
      params.name.trim(),
      enabledInt,
      params.code,
      now,
      now,
    );

  return getCollectionScriptById(Number(res.lastInsertRowid))!;
}

export function updateCollectionScriptRecord(
  scriptId: number,
  updates: {
    name?: string | undefined;
    code?: string | undefined;
    enabled?: boolean | undefined;
  },
): CollectionScript | null {
  const existing = getCollectionScriptById(scriptId);
  if (!existing) return null;

  const nextName =
    updates.name !== undefined ? updates.name.trim() : existing.name;
  const nextCode = updates.code !== undefined ? updates.code : existing.code;
  const nextEnabled =
    updates.enabled !== undefined ? updates.enabled : existing.enabled;
  const updatedAt = nowIso();

  db.prepare(
    `UPDATE collection_scripts
     SET name = ?, enabled = ?, code = ?, updated_at = ?
     WHERE id = ?`,
  ).run(nextName, nextEnabled ? 1 : 0, nextCode, updatedAt, scriptId);

  return getCollectionScriptById(scriptId);
}

export function deleteCollectionScriptRecord(
  collectionId: number,
  scriptId: number,
): boolean {
  const info = db
    .prepare(
      "DELETE FROM collection_scripts WHERE id = ? AND collection_id = ?",
    )
    .run(scriptId, collectionId);
  return info.changes > 0;
}

// ---------------------------------------------------------------------------
// Collection Views CRUD & Sanitization
// ---------------------------------------------------------------------------

interface CollectionViewRow {
  id: number;
  collection_id: number;
  name: string;
  layout: string;
  config_json: string;
  sort_order: number;
  created_by: string;
  created_at: string;
  updated_at: string;
}

const VALID_VIEW_LAYOUTS: ReadonlySet<ViewLayout> = new Set<ViewLayout>([
  "list",
  "table",
  "board",
]);

const VALID_VIEW_FILTER_OPS: ReadonlySet<ViewFilterOp> = new Set<ViewFilterOp>([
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
]);

/** Normalize any input into a supported ViewLayout, defaulting to "list". */
export function sanitizeViewLayout(raw: unknown): ViewLayout {
  if (typeof raw === "string" && VALID_VIEW_LAYOUTS.has(raw as ViewLayout)) {
    return raw as ViewLayout;
  }
  return "list";
}

/** Normalize and validate a ViewConfig, dropping stale field keys when collection fields are given. */
export function sanitizeViewConfig(
  raw: unknown,
  fields?: FieldDefinition[],
): ViewConfig {
  const obj =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};

  const validFieldKeys = fields ? new Set(fields.map((f) => f.key)) : null;
  const isAllowedKey = (key: string, allowBuiltins: boolean): boolean => {
    if (!validFieldKeys) return true;
    if (allowBuiltins && (key === "__name__" || key === "__updated_at__")) {
      return true;
    }
    return validFieldKeys.has(key);
  };

  const rawGroupBy = typeof obj.groupBy === "string" ? obj.groupBy.trim() : "";
  const groupBy =
    rawGroupBy && isAllowedKey(rawGroupBy, false) ? rawGroupBy : null;

  const rawSortBy = typeof obj.sortBy === "string" ? obj.sortBy.trim() : "";
  const sortBy = rawSortBy && isAllowedKey(rawSortBy, true) ? rawSortBy : null;

  const sortDir: ViewSortDir = obj.sortDir === "desc" ? "desc" : "asc";

  const filters: ViewFilter[] = [];
  if (Array.isArray(obj.filters)) {
    for (let i = 0; i < obj.filters.length; i += 1) {
      const entry = obj.filters[i];
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      const e = entry as Record<string, unknown>;
      const op =
        typeof e.op === "string" &&
        VALID_VIEW_FILTER_OPS.has(e.op as ViewFilterOp)
          ? (e.op as ViewFilterOp)
          : null;
      const field = typeof e.field === "string" ? e.field.trim() : "";
      if (!op || !field || !isAllowedKey(field, true)) continue;

      const id =
        typeof e.id === "string" && e.id.trim() ? e.id.trim() : `f_${i + 1}`;

      const filter: ViewFilter = { id, field, op };
      if (
        typeof e.value === "string" ||
        (typeof e.value === "number" && Number.isFinite(e.value)) ||
        typeof e.value === "boolean" ||
        e.value === null
      ) {
        filter.value = e.value;
      }
      filters.push(filter);
    }
  }

  let visibleFields: string[] | null = null;
  if (Array.isArray(obj.visibleFields)) {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const item of obj.visibleFields) {
      if (typeof item !== "string") continue;
      const key = item.trim();
      if (!key || seen.has(key) || !isAllowedKey(key, true)) continue;
      seen.add(key);
      list.push(key);
    }
    visibleFields = list;
  }

  return {
    groupBy,
    sortBy,
    sortDir,
    filters,
    visibleFields,
    attentionOnly: Boolean(obj.attentionOnly),
  };
}

function mapCollectionViewRow(row: CollectionViewRow): CollectionViewRecord {
  const parsed = safeJsonParse<unknown>(row.config_json, {});
  return {
    id: row.id,
    collection_id: row.collection_id,
    name: row.name,
    layout: sanitizeViewLayout(row.layout),
    config: sanitizeViewConfig(parsed),
    sort_order: row.sort_order,
    created_by: row.created_by,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

/** List all saved views for a collection ordered by sort_order, id. */
export function listCollectionViews(
  collectionId: number,
): CollectionViewRecord[] {
  const rows = db
    .prepare(
      "SELECT * FROM collection_views WHERE collection_id = ? ORDER BY sort_order ASC, id ASC",
    )
    .all(collectionId) as unknown as CollectionViewRow[];
  return rows.map(mapCollectionViewRow);
}

/** List all saved views across all collections ordered by collection_id, sort_order, id. */
export function listAllViews(): CollectionViewRecord[] {
  const rows = db
    .prepare(
      "SELECT * FROM collection_views ORDER BY collection_id ASC, sort_order ASC, id ASC",
    )
    .all() as unknown as CollectionViewRow[];
  return rows.map(mapCollectionViewRow);
}

/** Retrieve a single view belonging to the given collection. */
export function getCollectionViewById(
  collectionId: number,
  viewId: number,
): CollectionViewRecord | null {
  const row = db
    .prepare(
      "SELECT * FROM collection_views WHERE id = ? AND collection_id = ?",
    )
    .get(viewId, collectionId) as unknown as CollectionViewRow | undefined;
  return row ? mapCollectionViewRow(row) : null;
}

/** Create and persist a new collection view record. */
export function createCollectionViewRecord(params: {
  collectionId: number;
  name: string;
  layout?: ViewLayout | undefined;
  config?: ViewConfig | undefined;
  sortOrder?: number | undefined;
  createdBy: string;
}): CollectionViewRecord {
  const col = getCollectionById(params.collectionId);
  const layout = sanitizeViewLayout(params.layout);
  const config = sanitizeViewConfig(params.config, col?.fields);

  let sortOrder: number;
  if (
    typeof params.sortOrder === "number" &&
    Number.isFinite(params.sortOrder)
  ) {
    sortOrder = Math.floor(params.sortOrder);
  } else {
    const maxRow = db
      .prepare(
        "SELECT COALESCE(MAX(sort_order), -1) AS max_sort FROM collection_views WHERE collection_id = ?",
      )
      .get(params.collectionId) as { max_sort: number };
    sortOrder = (maxRow?.max_sort ?? -1) + 1;
  }

  const now = nowIso();
  const res = db
    .prepare(
      `INSERT INTO collection_views (collection_id, name, layout, config_json, sort_order, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      params.collectionId,
      params.name.trim(),
      layout,
      JSON.stringify(config),
      sortOrder,
      params.createdBy,
      now,
      now,
    );

  return getCollectionViewById(
    params.collectionId,
    Number(res.lastInsertRowid),
  )!;
}

/** Update an existing collection view record and return the updated row, or null if missing. */
export function updateCollectionViewRecord(
  collectionId: number,
  viewId: number,
  patch: {
    name?: string | undefined;
    layout?: ViewLayout | undefined;
    config?: ViewConfig | undefined;
    sortOrder?: number | undefined;
  },
): CollectionViewRecord | null {
  const existing = getCollectionViewById(collectionId, viewId);
  if (!existing) return null;

  const col = getCollectionById(collectionId);
  const nextName = patch.name !== undefined ? patch.name.trim() : existing.name;
  const nextLayout =
    patch.layout !== undefined
      ? sanitizeViewLayout(patch.layout)
      : existing.layout;
  const nextConfig =
    patch.config !== undefined
      ? sanitizeViewConfig(patch.config, col?.fields)
      : existing.config;
  const nextSortOrder =
    patch.sortOrder !== undefined && Number.isFinite(patch.sortOrder)
      ? Math.floor(patch.sortOrder)
      : existing.sort_order;
  const updatedAt = nowIso();

  db.prepare(
    `UPDATE collection_views
     SET name = ?, layout = ?, config_json = ?, sort_order = ?, updated_at = ?
     WHERE id = ? AND collection_id = ?`,
  ).run(
    nextName,
    nextLayout,
    JSON.stringify(nextConfig),
    nextSortOrder,
    updatedAt,
    viewId,
    collectionId,
  );

  return getCollectionViewById(collectionId, viewId);
}

/** Delete a collection view by id and collection id. */
export function deleteCollectionViewRecord(
  collectionId: number,
  viewId: number,
): boolean {
  const info = db
    .prepare("DELETE FROM collection_views WHERE id = ? AND collection_id = ?")
    .run(viewId, collectionId);
  return info.changes > 0;
}

// ---------------------------------------------------------------------------
// Action Logs
// ---------------------------------------------------------------------------

export function insertActionLog(params: {
  collectionId: number | null;
  message: string;
  userName: string;
}): ActionLog {
  const createdAt = nowIso();
  const res = db
    .prepare(
      `INSERT INTO action_logs (collection_id, message, user_name, created_at)
       VALUES (?, ?, ?, ?)`,
    )
    .run(params.collectionId, params.message, params.userName, createdAt);

  return db
    .prepare("SELECT * FROM action_logs WHERE id = ?")
    .get(Number(res.lastInsertRowid)) as unknown as ActionLog;
}

export function listActionLogs(collectionId?: number, limit = 50): ActionLog[] {
  if (typeof collectionId === "number") {
    return db
      .prepare(
        "SELECT * FROM action_logs WHERE collection_id = ? ORDER BY id DESC LIMIT ?",
      )
      .all(collectionId, limit) as unknown as ActionLog[];
  }
  return db
    .prepare("SELECT * FROM action_logs ORDER BY id DESC LIMIT ?")
    .all(limit) as unknown as ActionLog[];
}

// ---------------------------------------------------------------------------
// MCP Activity & OAuth 2.1 Token Helpers
// ---------------------------------------------------------------------------

function hashOAuthToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export function logMcpActivity(params: {
  userName: string;
  tokenLabel: string;
  toolName: string;
  summary: string;
}): McpActivityItem {
  const createdAt = nowIso();
  const res = db
    .prepare(
      `INSERT INTO mcp_activity (user_name, token_label, tool_name, summary, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .run(
      params.userName,
      params.tokenLabel,
      params.toolName,
      params.summary,
      createdAt,
    );

  db.prepare(
    `DELETE FROM mcp_activity
     WHERE id NOT IN (SELECT id FROM mcp_activity ORDER BY id DESC LIMIT 50)`,
  ).run();

  return {
    id: Number(res.lastInsertRowid),
    user_name: params.userName,
    token_label: params.tokenLabel,
    tool_name: params.toolName,
    summary: params.summary,
    created_at: createdAt,
  };
}

export function listMcpActivity(limit = 50): McpActivityItem[] {
  return db
    .prepare("SELECT * FROM mcp_activity ORDER BY id DESC LIMIT ?")
    .all(limit) as unknown as McpActivityItem[];
}

// ---------------------------------------------------------------------------
// OAuth 2.1 Clients, Authorization Codes & Tokens
// ---------------------------------------------------------------------------

interface OAuthClientSqlRow {
  id: number;
  client_id: string;
  client_name: string;
  redirect_uris_json: string;
  client_secret_hash: string | null;
  token_endpoint_auth_method: string;
  created_at: string;
}

function mapOAuthClientRow(row: OAuthClientSqlRow): OAuthClientRecord {
  const uris = safeJsonParse<string[]>(row.redirect_uris_json, []);
  return {
    id: row.id,
    client_id: row.client_id,
    client_name: row.client_name,
    redirect_uris: Array.isArray(uris) ? uris.map(String) : [],
    client_secret_hash: row.client_secret_hash ?? null,
    token_endpoint_auth_method:
      row.token_endpoint_auth_method === "client_secret_post"
        ? "client_secret_post"
        : "none",
    created_at: row.created_at,
  };
}

export function createOAuthClient(params: {
  clientId: string;
  clientName: string;
  redirectUris: string[];
  clientSecretHash: string | null;
  tokenEndpointAuthMethod: OAuthTokenAuthMethod;
}): OAuthClientRecord {
  const createdAt = nowIso();
  db.prepare(
    `INSERT INTO oauth_clients (
       client_id,
       client_name,
       redirect_uris_json,
       client_secret_hash,
       token_endpoint_auth_method,
       created_at
     ) VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    params.clientId,
    params.clientName,
    JSON.stringify(params.redirectUris),
    params.clientSecretHash,
    params.tokenEndpointAuthMethod,
    createdAt,
  );
  return getOAuthClientByClientId(params.clientId)!;
}

export function getOAuthClientByClientId(
  clientId: string,
): OAuthClientRecord | null {
  const row = db
    .prepare("SELECT * FROM oauth_clients WHERE client_id = ?")
    .get(clientId) as unknown as OAuthClientSqlRow | undefined;
  return row ? mapOAuthClientRow(row) : null;
}

export function createOAuthCode(params: {
  codeHash: string;
  clientId: string;
  userId: number;
  redirectUri: string;
  scope: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  resource: string | null;
  expiresAt: string;
}): void {
  const now = nowIso();
  db.prepare("DELETE FROM oauth_codes WHERE expires_at <= ?").run(now);
  db.prepare(
    `INSERT INTO oauth_codes (
       code_hash,
       client_id,
       user_id,
       redirect_uri,
       scope,
       code_challenge,
       code_challenge_method,
       resource,
       expires_at,
       used_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
  ).run(
    params.codeHash,
    params.clientId,
    params.userId,
    params.redirectUri,
    params.scope,
    params.codeChallenge,
    params.codeChallengeMethod,
    params.resource,
    params.expiresAt,
  );
}

interface OAuthCodeSqlRow {
  id: number;
  code_hash: string;
  client_id: string;
  user_id: number;
  user_name: string;
  user_role: string;
  redirect_uri: string;
  scope: string;
  code_challenge: string;
  code_challenge_method: string;
  resource: string | null;
  expires_at: string;
  used_at: string | null;
}

export function getOAuthCodeByCodeHash(
  codeHash: string,
): OAuthCodeRecord | null {
  const row = db
    .prepare(
      `SELECT
         c.id,
         c.code_hash,
         c.client_id,
         c.user_id,
         u.name AS user_name,
         u.role AS user_role,
         c.redirect_uri,
         c.scope,
         c.code_challenge,
         c.code_challenge_method,
         c.resource,
         c.expires_at,
         c.used_at
       FROM oauth_codes c
       INNER JOIN users u ON u.id = c.user_id
       WHERE c.code_hash = ?`,
    )
    .get(codeHash) as unknown as OAuthCodeSqlRow | undefined;
  if (!row) return null;
  return {
    ...row,
    user_role: normalizeUserRole(row.user_role),
    resource: row.resource ?? null,
    used_at: row.used_at ?? null,
  };
}

export function consumeOAuthCodeAndIssueTokens(params: {
  codeId: number;
  clientId: string;
  clientName: string;
  userId: number;
  userName: string;
  scope: string;
  accessTokenHash: string;
  refreshTokenHash: string;
  accessExpiresAt: string;
  refreshExpiresAt: string;
}): boolean {
  const run = db.transaction(() => {
    const now = nowIso();
    const updated = db
      .prepare(
        `UPDATE oauth_codes
         SET used_at = ?
         WHERE id = ? AND used_at IS NULL AND expires_at > ?`,
      )
      .run(now, params.codeId, now);
    if (updated.changes !== 1) {
      return false;
    }
    db.prepare(
      `INSERT INTO oauth_tokens (
         client_id,
         client_name,
         user_id,
         user_name,
         scope,
         access_token_hash,
         refresh_token_hash,
         access_expires_at,
         refresh_expires_at,
         created_at,
         last_used_at,
         revoked_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)`,
    ).run(
      params.clientId,
      params.clientName,
      params.userId,
      params.userName,
      params.scope,
      params.accessTokenHash,
      params.refreshTokenHash,
      params.accessExpiresAt,
      params.refreshExpiresAt,
      now,
    );
    return true;
  });
  return run();
}

export function getOAuthRefreshTokenByHash(
  refreshTokenHash: string,
): OAuthRefreshTokenRecord | null {
  const row = db
    .prepare(
      `SELECT
         t.id,
         t.client_id,
         t.client_name,
         t.user_id,
         u.name AS user_name,
         u.role AS user_role,
         t.scope,
         t.refresh_token_hash,
         t.created_at,
         t.last_used_at,
         t.access_expires_at,
         t.refresh_expires_at,
         t.revoked_at
       FROM oauth_tokens t
       INNER JOIN users u ON u.id = t.user_id
       WHERE t.refresh_token_hash = ?`,
    )
    .get(refreshTokenHash) as unknown as
    | (Omit<OAuthRefreshTokenRecord, "user_role"> & { user_role: string })
    | undefined;
  if (!row) return null;
  return {
    ...row,
    user_role: normalizeUserRole(row.user_role),
    last_used_at: row.last_used_at ?? null,
    revoked_at: row.revoked_at ?? null,
  };
}

export function rotateOAuthTokenPair(params: {
  tokenId: number;
  oldRefreshTokenHash: string;
  userName: string;
  scope: string;
  newAccessTokenHash: string;
  newRefreshTokenHash: string;
  accessExpiresAt: string;
  refreshExpiresAt: string;
}): boolean {
  const now = nowIso();
  const info = db
    .prepare(
      `UPDATE oauth_tokens
       SET
         user_name = ?,
         scope = ?,
         access_token_hash = ?,
         refresh_token_hash = ?,
         access_expires_at = ?,
         refresh_expires_at = ?,
         last_used_at = ?
       WHERE id = ?
         AND refresh_token_hash = ?
         AND revoked_at IS NULL
         AND refresh_expires_at > ?`,
    )
    .run(
      params.userName,
      params.scope,
      params.newAccessTokenHash,
      params.newRefreshTokenHash,
      params.accessExpiresAt,
      params.refreshExpiresAt,
      now,
      params.tokenId,
      params.oldRefreshTokenHash,
      now,
    );
  return info.changes === 1;
}

export function findActiveOAuthAccessToken(
  rawToken: string,
): OAuthAccessTokenAuthRecord | null {
  if (!rawToken || !rawToken.startsWith("hrt_oa_")) return null;
  const tokenHash = hashOAuthToken(rawToken);
  const now = nowIso();
  const row = db
    .prepare(
      `SELECT
         t.id,
         t.client_id,
         t.client_name,
         t.user_id,
         u.name AS user_name,
         u.role AS user_role,
         t.scope,
         t.created_at,
         t.last_used_at,
         t.access_expires_at,
         t.refresh_expires_at
       FROM oauth_tokens t
       INNER JOIN users u ON u.id = t.user_id
       WHERE t.access_token_hash = ?
         AND t.revoked_at IS NULL
         AND t.access_expires_at > ?`,
    )
    .get(tokenHash, now) as unknown as
    | (Omit<OAuthAccessTokenAuthRecord, "user_role"> & { user_role: string })
    | undefined;
  if (!row) return null;
  return {
    ...row,
    user_role: normalizeUserRole(row.user_role),
    last_used_at: row.last_used_at ?? null,
  };
}

export function touchOAuthTokenLastUsed(id: number): void {
  db.prepare("UPDATE oauth_tokens SET last_used_at = ? WHERE id = ?").run(
    nowIso(),
    id,
  );
}

export function revokeOAuthTokenByRawToken(
  rawToken: string,
  clientId?: string,
): boolean {
  if (!rawToken) return false;
  const tokenHash = hashOAuthToken(rawToken);
  const now = nowIso();
  if (clientId) {
    const info = db
      .prepare(
        `UPDATE oauth_tokens
         SET revoked_at = ?
         WHERE (access_token_hash = ? OR refresh_token_hash = ?)
           AND client_id = ?
           AND revoked_at IS NULL`,
      )
      .run(now, tokenHash, tokenHash, clientId);
    return info.changes > 0;
  }
  const info = db
    .prepare(
      `UPDATE oauth_tokens
       SET revoked_at = ?
       WHERE (access_token_hash = ? OR refresh_token_hash = ?)
         AND revoked_at IS NULL`,
    )
    .run(now, tokenHash, tokenHash);
  return info.changes > 0;
}

export function listOAuthAuthorizations(
  userId?: number,
): OAuthAuthorizationRecord[] {
  const now = nowIso();
  if (typeof userId === "number") {
    return db
      .prepare(
        `SELECT
           t.id,
           t.client_id,
           t.client_name,
           t.user_id,
           COALESCE(u.name, t.user_name) AS user_name,
           t.scope,
           t.created_at,
           t.last_used_at,
           t.access_expires_at,
           t.refresh_expires_at
         FROM oauth_tokens t
         LEFT JOIN users u ON u.id = t.user_id
         WHERE t.user_id = ?
           AND t.revoked_at IS NULL
           AND t.refresh_expires_at > ?
         ORDER BY t.id DESC`,
      )
      .all(userId, now) as unknown as OAuthAuthorizationRecord[];
  }
  return db
    .prepare(
      `SELECT
         t.id,
         t.client_id,
         t.client_name,
         t.user_id,
         COALESCE(u.name, t.user_name) AS user_name,
         t.scope,
         t.created_at,
         t.last_used_at,
         t.access_expires_at,
         t.refresh_expires_at
       FROM oauth_tokens t
       LEFT JOIN users u ON u.id = t.user_id
       WHERE t.revoked_at IS NULL
         AND t.refresh_expires_at > ?
       ORDER BY t.id DESC`,
    )
    .all(now) as unknown as OAuthAuthorizationRecord[];
}

export function getOAuthAuthorizationById(
  id: number,
): OAuthAuthorizationRecord | null {
  const row = db
    .prepare(
      `SELECT
         t.id,
         t.client_id,
         t.client_name,
         t.user_id,
         COALESCE(u.name, t.user_name) AS user_name,
         t.scope,
         t.created_at,
         t.last_used_at,
         t.access_expires_at,
         t.refresh_expires_at
       FROM oauth_tokens t
       LEFT JOIN users u ON u.id = t.user_id
       WHERE t.id = ? AND t.revoked_at IS NULL`,
    )
    .get(id) as unknown as OAuthAuthorizationRecord | undefined;
  return row ?? null;
}

export function revokeOAuthAuthorizationById(id: number): boolean {
  const info = db
    .prepare(
      `UPDATE oauth_tokens
       SET revoked_at = ?
       WHERE id = ? AND revoked_at IS NULL`,
    )
    .run(nowIso(), id);
  return info.changes > 0;
}

export function revokeUserOAuthTokens(userId: number): number {
  const info = db
    .prepare(
      `UPDATE oauth_tokens
       SET revoked_at = ?
       WHERE user_id = ? AND revoked_at IS NULL`,
    )
    .run(nowIso(), userId);
  return info.changes;
}
