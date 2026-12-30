import { afterAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tempDataDir = fs.mkdtempSync(
  path.join(os.tmpdir(), "hearth-uploads-test-"),
);
process.env.DATA_DIR = tempDataDir;

const {
  deleteUploadFile,
  getMimeTypeForUploadId,
  getUploadFileInfo,
  isValidUploadId,
  MAX_UPLOAD_BYTES,
  saveBase64Upload,
} = await import("../server/uploads");

afterAll(() => {
  fs.rmSync(tempDataDir, { recursive: true, force: true });
});

describe("Upload validation & security", () => {
  test("isValidUploadId accepts UUIDs with allowed image extensions only", () => {
    const validId = "550e8400-e29b-41d4-a716-446655440000.png";
    expect(isValidUploadId(validId)).toBe(true);
    expect(getMimeTypeForUploadId(validId)).toBe("image/png");

    expect(isValidUploadId("550e8400-e29b-41d4-a716-446655440000.jpg")).toBe(
      true,
    );
    expect(isValidUploadId("550e8400-e29b-41d4-a716-446655440000.webp")).toBe(
      true,
    );
    expect(isValidUploadId("550e8400-e29b-41d4-a716-446655440000.gif")).toBe(
      true,
    );
    expect(isValidUploadId("550e8400-e29b-41d4-a716-446655440000.avif")).toBe(
      true,
    );
  });

  test("blocks path traversal and unsafe extensions", () => {
    const invalidIds = [
      "../etc/passwd",
      "../../550e8400-e29b-41d4-a716-446655440000.png",
      "subdir/550e8400-e29b-41d4-a716-446655440000.png",
      "..\\550e8400-e29b-41d4-a716-446655440000.png",
      "550e8400-e29b-41d4-a716-446655440000.svg",
      "550e8400-e29b-41d4-a716-446655440000.html",
      "550e8400-e29b-41d4-a716-446655440000.js",
      "not-a-uuid.jpg",
      "",
    ];

    for (const badId of invalidIds) {
      expect(isValidUploadId(badId)).toBe(false);
      expect(getMimeTypeForUploadId(badId)).toBeNull();
      expect(getUploadFileInfo(badId)).toBeNull();
      expect(deleteUploadFile(badId)).toEqual({ valid: false, deleted: false });
    }
  });

  test("saveBase64Upload rejects disallowed MIME types and malformed base64", () => {
    const svgRes = saveBase64Upload({
      filename: "xss.svg",
      mimeType: "image/svg+xml",
      dataBase64: Buffer.from("<svg></svg>").toString("base64"),
    });
    expect(svgRes.ok).toBe(false);
    if (!svgRes.ok) {
      expect(svgRes.status).toBe(400);
    }

    const htmlRes = saveBase64Upload({
      mimeType: "text/html",
      dataBase64: Buffer.from("<html></html>").toString("base64"),
    });
    expect(htmlRes.ok).toBe(false);

    const badB64Res = saveBase64Upload({
      mimeType: "image/png",
      dataBase64: "!!!not-base64!!!",
    });
    expect(badB64Res.ok).toBe(false);
    if (!badB64Res.ok) {
      expect(badB64Res.status).toBe(400);
    }
  });

  test("saveBase64Upload enforces MAX_UPLOAD_BYTES limit", () => {
    const oversized = Buffer.alloc(MAX_UPLOAD_BYTES + 1, 0xff).toString(
      "base64",
    );
    const res = saveBase64Upload({
      mimeType: "image/jpeg",
      dataBase64: oversized,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.status).toBe(413);
    }
  });

  test("saveBase64Upload saves and deletes a valid image cleanly", () => {
    const onePixelPngBase64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const saved = saveBase64Upload({
      filename: "../weird/path/pixel.png",
      mimeType: "image/png",
      dataBase64: `data:image/png;base64,${onePixelPngBase64}`,
    });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;

    expect(saved.attachment.filename).toBe("pixel.png");
    expect(isValidUploadId(saved.attachment.id)).toBe(true);
    expect(getUploadFileInfo(saved.attachment.id)).not.toBeNull();

    const deleted = deleteUploadFile(saved.attachment.id);
    expect(deleted).toEqual({ valid: true, deleted: true });
    expect(getUploadFileInfo(saved.attachment.id)).toBeNull();
  });
});
