import fs from "node:fs";
import path from "node:path";
import { runResetPasswordCli } from "./cli.js";
import { initDatabase } from "./db.js";
import { handleMcpRequest } from "./mcp.js";
import { handleOAuthRequest } from "./oauth.js";
import { handleApiRequest } from "./routes.js";

const port = Number(process.env.PORT) || 3100;

/**
 * Resolve the built frontend directory safely for both normal Bun execution
 * and standalone `--compile --aot` binaries (where `import.meta.dir` is virtual `/$bunfs`).
 */
export function resolveClientDistDir(): string {
  const candidates = [
    process.env.CLIENT_DIST_DIR?.trim()
      ? path.resolve(process.env.CLIENT_DIST_DIR.trim())
      : null,
    path.resolve(process.cwd(), "dist", "client"),
    path.resolve(import.meta.dir, "..", "dist", "client"),
  ].filter((dir): dir is string => Boolean(dir));

  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "index.html"))) {
      return dir;
    }
  }

  return candidates[0] ?? path.resolve(process.cwd(), "dist", "client");
}

export const OFFLINE_CSP =
  "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob:; worker-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'";

function serveHtmlFile(filePath: string, method: string): Response {
  const file = Bun.file(filePath);
  return new Response(method === "HEAD" ? null : file, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-cache",
      "Content-Security-Policy": OFFLINE_CSP,
    },
  });
}

export function serveStaticOrSpa(
  req: Request,
  pathname: string,
  distDir = resolveClientDistDir(),
): Response {
  if (!fs.existsSync(distDir)) {
    return new Response("Client bundle not found. Run `bun run build` first.", {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  const method = req.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  const indexHtmlPath = path.join(distDir, "index.html");
  const relPath = pathname.replace(/^\/+/, "") || "index.html";
  const candidate = path.resolve(distDir, relPath);
  const insideClientDist =
    candidate === distDir || candidate.startsWith(`${distDir}${path.sep}`);

  if (insideClientDist) {
    try {
      const stat = fs.statSync(candidate);
      if (stat.isFile()) {
        if (candidate === indexHtmlPath || candidate.endsWith(".html")) {
          return serveHtmlFile(candidate, method);
        }
        const isHashedAsset =
          pathname.startsWith("/assets/") ||
          pathname.startsWith("/monaco-workers/");
        const headers: Record<string, string> = {
          "Cache-Control": isHashedAsset
            ? "public, max-age=31536000, immutable"
            : "no-cache",
        };
        const file = Bun.file(candidate);
        return new Response(method === "HEAD" ? null : file, {
          status: 200,
          headers,
        });
      }
    } catch {
      // File not found — fall through to SPA index.html
    }
  }

  if (fs.existsSync(indexHtmlPath)) {
    return serveHtmlFile(indexHtmlPath, method);
  }

  return new Response("Not Found", { status: 404 });
}

if (import.meta.main) {
  if (process.argv[2] === "reset-password") {
    const exitCode = await runResetPasswordCli(process.argv.slice(3));
    process.exit(exitCode);
  }

  initDatabase();

  const server = Bun.serve({
    port,
    maxRequestBodySize: 20 * 1024 * 1024, // Allow 18MB JSON uploads + MCP payloads to hit route limits cleanly
    async fetch(req) {
      const url = new URL(req.url);
      let pathname: string;
      try {
        pathname = decodeURIComponent(url.pathname);
      } catch {
        return new Response("Bad Request", { status: 400 });
      }

      if (pathname === "/api" || pathname.startsWith("/api/")) {
        return handleApiRequest(req, url);
      }

      if (pathname === "/mcp" || pathname.startsWith("/mcp/")) {
        return handleMcpRequest(req, url);
      }

      const oauthResponse = await handleOAuthRequest(req, url);
      if (oauthResponse) {
        return oauthResponse;
      }

      return serveStaticOrSpa(req, pathname);
    },
  });

  console.log(`Hearth server running at http://localhost:${server.port}`);
}
