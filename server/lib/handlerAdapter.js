// Shared response helpers for the Vercel-style (req, res) handlers in api/,
// plus a safe runner used by the local Express dev server.

export const JSON_TYPE = "application/json; charset=utf-8";

export function setCommonHeaders(res) {
  res.setHeader("Content-Type", JSON_TYPE);
  res.setHeader("X-Content-Type-Options", "nosniff");
}

/** Send a JSON body. HEAD responses carry headers only. */
export function sendJson(req, res, status, body, headers = {}) {
  res.statusCode = status;
  setCommonHeaders(res);
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  if (req && req.method === "HEAD") {
    res.end();
    return;
  }
  res.end(JSON.stringify(body));
}

export function sendError(req, res, status, code, message, extraHeaders = {}) {
  sendJson(req, res, status, { ok: false, error: { code, message } }, { "Cache-Control": "no-store", ...extraHeaders });
}

/**
 * Returns true when the method is allowed (GET or HEAD).
 * Otherwise sends 405 with Allow: GET, HEAD and returns false.
 */
export function checkMethod(req, res) {
  const method = String(req.method || "GET").toUpperCase();
  if (method === "GET" || method === "HEAD") return true;
  sendError(req, res, 405, "METHOD_NOT_ALLOWED", "Only GET is supported", { Allow: "GET, HEAD" });
  return false;
}

/** Read a single query value from req.query (Vercel) or the URL (fallback). */
export function queryParam(req, name) {
  let q = req.query;
  if (!q || typeof q !== "object") {
    const url = String(req.url || "");
    const i = url.indexOf("?");
    q = Object.fromEntries(new URLSearchParams(i >= 0 ? url.slice(i + 1) : ""));
  }
  const v = q[name];
  if (Array.isArray(v)) return v.length ? String(v[0]) : undefined;
  return v === undefined || v === null ? undefined : String(v);
}

/** Run a handler and convert unexpected exceptions into a 500 INTERNAL error. */
export async function runHandler(handler, req, res) {
  try {
    await handler(req, res);
  } catch (err) {
    console.error("[kestrel] handler error:", err && err.message ? err.message : err);
    if (!res.headersSent) {
      sendError(req, res, 500, "INTERNAL", "Unexpected server error");
    } else if (!res.writableEnded) {
      res.end();
    }
  }
}
