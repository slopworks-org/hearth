export function buildOrigin(req: Request, url: URL): string {
  const protoHeader = req.headers.get("x-forwarded-proto");
  const proto = (
    protoHeader?.split(",")[0] ??
    (url.protocol.replace(":", "") || "http")
  ).trim();
  const hostHeader =
    req.headers.get("x-forwarded-host") || req.headers.get("host");
  const host = (
    hostHeader?.split(",")[0] ??
    (url.host || "localhost:3100")
  ).trim();
  return `${proto}://${host}`;
}

export function jsonResponse(
  data: unknown,
  status = 200,
  extraHeaders?: Record<string, string>,
): Response {
  const headers: Record<string, string> = {
    "Content-Type": "application/json; charset=utf-8",
    ...extraHeaders,
  };
  return new Response(JSON.stringify(data), { status, headers });
}

export type ParsedJsonBody =
  { ok: true; data: unknown } | { ok: false; status: 400 | 413; error: string };

/**
 * Read and parse a JSON request body while enforcing a byte size cap.
 */
export async function readJsonBody(
  req: Request,
  maxBytes: number,
): Promise<ParsedJsonBody> {
  const contentLengthHeader = req.headers.get("content-length");
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return { ok: false, status: 413, error: "Payload too large" };
    }
  }

  let buffer: ArrayBuffer;
  try {
    buffer = await req.arrayBuffer();
  } catch {
    return { ok: false, status: 400, error: "Failed to read request body" };
  }

  if (buffer.byteLength > maxBytes) {
    return { ok: false, status: 413, error: "Payload too large" };
  }

  if (buffer.byteLength === 0) {
    return { ok: true, data: {} };
  }

  const text = new TextDecoder().decode(buffer);
  try {
    return { ok: true, data: JSON.parse(text) as unknown };
  } catch {
    return { ok: false, status: 400, error: "Invalid JSON" };
  }
}
