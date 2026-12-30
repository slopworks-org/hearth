import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ImageAttachment } from "./types.js";

const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(process.cwd(), "data");
const UPLOADS_DIR = path.join(DATA_DIR, "uploads");
export const MAX_UPLOAD_BYTES = 12 * 1024 * 1024; // 12 MB
const UPLOAD_ID_REGEX = /^[a-f0-9-]{36}\.(jpg|png|webp|gif|avif)$/i;

const MIME_TO_EXT: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/avif": ".avif",
};

const EXT_TO_MIME: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
};

function ensureUploadsDir(): void {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

ensureUploadsDir();

export function isValidUploadId(id: string): boolean {
  return UPLOAD_ID_REGEX.test(id);
}

export function getMimeTypeForUploadId(id: string): string | null {
  if (!isValidUploadId(id)) return null;
  const ext = path.extname(id).toLowerCase();
  return EXT_TO_MIME[ext] ?? null;
}

export type SaveUploadResult =
  | { ok: true; attachment: ImageAttachment }
  | { ok: false; status: 400 | 413; error: string };

/**
 * Decode a base64 image payload, validate MIME type and byte size, and persist to disk.
 */
export function saveBase64Upload(params: {
  filename?: string | undefined;
  mimeType: string;
  dataBase64: string;
}): SaveUploadResult {
  const normalizedMime =
    typeof params.mimeType === "string"
      ? params.mimeType.trim().toLowerCase()
      : "";
  const ext = MIME_TO_EXT[normalizedMime];
  if (!ext) {
    return {
      ok: false,
      status: 400,
      error:
        "Неподдерживаемый формат изображения. Разрешены: JPEG, PNG, WebP, GIF, AVIF.",
    };
  }

  if (typeof params.dataBase64 !== "string" || !params.dataBase64.trim()) {
    return {
      ok: false,
      status: 400,
      error: "Не переданы данные изображения (dataBase64).",
    };
  }

  const stripped = params.dataBase64
    .trim()
    .replace(/^data:[^;]+;base64,/i, "")
    .replace(/\s+/g, "");

  if (!stripped || !/^[A-Za-z0-9+/]+={0,2}$/.test(stripped)) {
    return {
      ok: false,
      status: 400,
      error: "Некорректные данные изображения в формате base64.",
    };
  }

  const buffer = Buffer.from(stripped, "base64");
  if (buffer.length === 0) {
    return {
      ok: false,
      status: 400,
      error: "Пустой файл изображения.",
    };
  }

  if (buffer.length > MAX_UPLOAD_BYTES) {
    return {
      ok: false,
      status: 413,
      error: "Файл слишком большой. Максимальный размер — 12 МБ.",
    };
  }

  ensureUploadsDir();
  const id = `${crypto.randomUUID()}${ext}`;
  const filePath = path.join(UPLOADS_DIR, id);
  fs.writeFileSync(filePath, buffer);

  const rawName =
    typeof params.filename === "string" ? params.filename.trim() : "";
  const safeFilename = rawName ? path.basename(rawName).slice(0, 180) : id;

  return {
    ok: true,
    attachment: {
      id,
      url: `/api/uploads/${id}`,
      filename: safeFilename || id,
      mimeType: normalizedMime,
      size: buffer.length,
      uploadedAt: new Date().toISOString(),
    },
  };
}

export function getUploadFileInfo(
  id: string,
): { id: string; uploadsDir: string; mimeType: string } | null {
  if (!isValidUploadId(id)) return null;
  const mimeType = getMimeTypeForUploadId(id);
  if (!mimeType) return null;

  const filePath = path.join(UPLOADS_DIR, id);
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return null;
  } catch {
    return null;
  }

  return { id, uploadsDir: UPLOADS_DIR, mimeType };
}

export function deleteUploadFile(id: string): {
  valid: boolean;
  deleted: boolean;
} {
  if (!isValidUploadId(id)) {
    return { valid: false, deleted: false };
  }
  const filePath = path.join(UPLOADS_DIR, id);
  try {
    fs.unlinkSync(filePath);
    return { valid: true, deleted: true };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      return { valid: true, deleted: false };
    }
    throw err;
  }
}

/**
 * Read a stored upload from disk as base64 for MCP multimodal image responses.
 */
export function readUploadAsBase64(
  id: string,
): { dataBase64: string; mimeType: string } | null {
  const info = getUploadFileInfo(id);
  if (!info) return null;
  try {
    const buffer = fs.readFileSync(path.join(info.uploadsDir, info.id));
    return {
      dataBase64: buffer.toString("base64"),
      mimeType: info.mimeType,
    };
  } catch {
    return null;
  }
}
