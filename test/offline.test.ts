// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 The Fisher Slopworks Co

import { afterAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DATABASE_PATH = ":memory:";

const { OFFLINE_CSP, serveStaticOrSpa } = await import("../server/index");

const rootDir = path.resolve(import.meta.dir, "..");
const tempDistDir = fs.mkdtempSync(
  path.join(os.tmpdir(), "hearth-offline-test-"),
);
fs.writeFileSync(
  path.join(tempDistDir, "index.html"),
  "<!doctype html><html><head><title>Hearth</title></head><body></body></html>",
  "utf-8",
);

afterAll(() => {
  fs.rmSync(tempDistDir, { recursive: true, force: true });
});

describe("Offline & self-hosted frontend compliance", () => {
  test("index.html and src/index.css contain zero external HTTP/HTTPS URLs", () => {
    const indexHtml = fs.readFileSync(
      path.join(rootDir, "index.html"),
      "utf-8",
    );
    const indexCss = fs.readFileSync(
      path.join(rootDir, "src", "index.css"),
      "utf-8",
    );

    expect(indexHtml).not.toMatch(/https?:\/\//i);
    expect(indexCss).not.toMatch(/https?:\/\//i);
    expect(indexHtml).not.toContain("fonts.googleapis.com");
    expect(indexHtml).not.toContain("fonts.gstatic.com");
  });

  test("src/main.tsx imports self-hosted Inter and JetBrains Mono weights", () => {
    const mainTsx = fs.readFileSync(
      path.join(rootDir, "src", "main.tsx"),
      "utf-8",
    );

    expect(mainTsx).toContain("@fontsource/inter/400.css");
    expect(mainTsx).toContain("@fontsource/inter/500.css");
    expect(mainTsx).toContain("@fontsource/inter/600.css");
    expect(mainTsx).toContain("@fontsource/jetbrains-mono/400.css");
    expect(mainTsx).toContain("@fontsource/jetbrains-mono/500.css");
  });

  test("GET / and SPA fallback return strict offline-only Content-Security-Policy", () => {
    const rootReq = new Request("http://localhost:3100/", { method: "GET" });
    const rootRes = serveStaticOrSpa(rootReq, "/", tempDistDir);

    expect(rootRes.status).toBe(200);
    const rootCsp = rootRes.headers.get("Content-Security-Policy");
    expect(rootCsp).toBe(OFFLINE_CSP);
    expect(rootCsp).toContain("default-src 'self'");
    expect(rootCsp).toContain("font-src 'self' data:");
    expect(rootCsp).toContain("connect-src 'self'");

    const spaReq = new Request("http://localhost:3100/collections/demo", {
      method: "GET",
    });
    const spaRes = serveStaticOrSpa(spaReq, "/collections/demo", tempDistDir);

    expect(spaRes.status).toBe(200);
    expect(spaRes.headers.get("Content-Security-Policy")).toBe(OFFLINE_CSP);
  });
});
