// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 The Fisher Slopworks Co

import crypto from "node:crypto";
import {
  createSessionRecord,
  findActiveSessionByTokenHash,
  touchSessionLastSeen,
} from "./db.js";
import type { User, UserRole } from "./types.js";

const SESSION_COOKIE_NAME = "hearth_session";
const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days (2592000 seconds)
const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

const USERNAME_RE = /^[a-z0-9._-]+$/;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export interface AuthenticatedSession {
  user: User;
  sessionId: number;
}

export function hashToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export function constantTimeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString("hex");
}

export function generateInviteToken(): string {
  return crypto.randomBytes(24).toString("hex");
}

export function getSessionExpirationIso(): string {
  return new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString();
}

export function getInviteExpirationIso(): string {
  return new Date(Date.now() + INVITE_TTL_MS).toISOString();
}

export function normalizeUsername(
  raw: unknown,
): { ok: true; username: string } | { ok: false; error: string } {
  if (typeof raw !== "string") {
    return { ok: false, error: "Логин обязателен" };
  }
  const username = raw.trim().toLowerCase();
  if (
    username.length < 2 ||
    username.length > 32 ||
    !USERNAME_RE.test(username)
  ) {
    return {
      ok: false,
      error:
        "Логин должен содержать от 2 до 32 символов (латинские буквы, цифры, ., _, -)",
    };
  }
  return { ok: true, username };
}

export function validateDisplayName(
  raw: unknown,
): { ok: true; name: string } | { ok: false; error: string } {
  if (typeof raw !== "string") {
    return { ok: false, error: "Имя участника обязательно" };
  }
  const name = raw.trim();
  if (name.length < 1 || name.length > 64) {
    return {
      ok: false,
      error: "Имя участника должно содержать от 1 до 64 символов",
    };
  }
  return { ok: true, name };
}

export function validatePassword(
  raw: unknown,
): { ok: true; password: string } | { ok: false; error: string } {
  if (typeof raw !== "string") {
    return { ok: false, error: "Пароль обязателен" };
  }
  if (raw.length < 8 || raw.length > 128) {
    return {
      ok: false,
      error: "Пароль должен содержать от 8 до 128 символов",
    };
  }
  return { ok: true, password: raw };
}

export function validateUserRole(
  raw: unknown,
  defaultRole: UserRole = "member",
): { ok: true; role: UserRole } | { ok: false; error: string } {
  if (raw === undefined || raw === null) {
    return { ok: true, role: defaultRole };
  }
  if (raw === "admin" || raw === "member") {
    return { ok: true, role: raw };
  }
  return {
    ok: false,
    error: "Некорректная роль участника (ожидается admin или member)",
  };
}

export function validateAvatarColor(raw: unknown): string {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (HEX_COLOR_RE.test(trimmed)) {
      return trimmed;
    }
  }
  return "#18181b";
}

export async function hashPassword(password: string): Promise<string> {
  return Bun.password.hash(password, { algorithm: "argon2id" });
}

export async function verifyPassword(
  password: string,
  hash: string,
): Promise<boolean> {
  if (!password || !hash) return false;
  try {
    return await Bun.password.verify(password, hash);
  } catch {
    return false;
  }
}

function isSecureRequest(req: Request): boolean {
  if (req.url.startsWith("https://")) return true;
  const forwardedProto = req.headers.get("x-forwarded-proto");
  if (!forwardedProto) return false;
  const first = forwardedProto.split(",")[0]?.trim().toLowerCase();
  return first === "https";
}

export function buildSessionCookie(token: string, req: Request): string {
  const secure = isSecureRequest(req) ? "; Secure" : "";
  return `${SESSION_COOKIE_NAME}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_TTL_SECONDS}${secure}`;
}

export function buildClearSessionCookie(req: Request): string {
  const secure = isSecureRequest(req) ? "; Secure" : "";
  return `${SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure}`;
}

export function extractSessionToken(req: Request): string | null {
  const cookieHeader = req.headers.get("cookie");
  if (!cookieHeader) return null;

  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const eqIndex = part.indexOf("=");
    if (eqIndex <= 0) continue;
    const name = part.slice(0, eqIndex).trim();
    if (name !== SESSION_COOKIE_NAME) {
      continue;
    }
    const rawVal = part.slice(eqIndex + 1).trim();
    if (!rawVal) continue;
    try {
      return decodeURIComponent(rawVal);
    } catch {
      return rawVal;
    }
  }
  return null;
}

export function extractUserAgent(req: Request): string {
  return (req.headers.get("user-agent") ?? "").slice(0, 512);
}

export function issueSessionCookie(userId: number, req: Request): string {
  const token = generateSessionToken();
  createSessionRecord({
    userId,
    tokenHash: hashToken(token),
    userAgent: extractUserAgent(req),
    expiresAt: getSessionExpirationIso(),
  });
  return buildSessionCookie(token, req);
}

export function authenticateSession(req: Request): AuthenticatedSession | null {
  const token = extractSessionToken(req);
  if (!token) return null;

  const active = findActiveSessionByTokenHash(hashToken(token));
  if (!active) return null;

  touchSessionLastSeen(active.sessionId);
  return active;
}
