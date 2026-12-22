// Same-origin client for /api/*. Relative URLs work through the Vite proxy
// locally and on the same Vercel deployment in production.

// In-memory caches (per page load). TOML results are cached per domain for
// 10 minutes; the blocklist is cached for 1 hour. Nothing is persisted.
const TOML_TTL_MS = 10 * 60 * 1000;
const BLOCKLIST_TTL_MS = 60 * 60 * 1000;
const tomlCache = new Map(); // domain -> { at, promise }
let blocklistCache = null; // { at, promise }

/** Test/diagnostic hook: clear the in-memory caches. */
export function clearApiCache() {
  tomlCache.clear();
  blocklistCache = null;
}

async function getJson(path) {
  const res = await fetch(path, { headers: { Accept: "application/json" } });
  let body = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  return { status: res.status, ok: res.ok, body };
}

export async function getHealth() {
  const r = await getJson("/api/health");
  if (!r.ok || !r.body) throw new Error("health check failed (" + r.status + ")");
  return r.body;
}

/** Returns the /api/toml body (found true/false), or throws on 400/405/5xx. */
export async function getToml(domain, { now = Date.now() } = {}) {
  const key = String(domain || "").trim().toLowerCase();
  const hit = tomlCache.get(key);
  if (hit && now - hit.at < TOML_TTL_MS) return hit.promise;
  const promise = fetchToml(key).catch((err) => {
    tomlCache.delete(key);
    // A lookup error is reported as a missing TOML signal, never as safety.
    return { ok: true, domain: key, found: false, reason: err.code || "FETCH_ERROR", currencies: [], orgName: null, lookupError: err.message };
  });
  tomlCache.set(key, { at: now, promise });
  return promise;
}

async function fetchToml(domain) {
  const r = await getJson("/api/toml?domain=" + encodeURIComponent(domain));
  if (!r.body) throw new Error("toml lookup failed (" + r.status + ")");
  if (!r.ok) {
    const err = new Error((r.body.error && r.body.error.message) || "toml lookup failed (" + r.status + ")");
    err.code = r.body.error && r.body.error.code;
    err.status = r.status;
    throw err;
  }
  return r.body;
}

/** Returns { available: true, domains, count, complete } or { available: false } on 502/errors. */
export async function getBlocklist({ now = Date.now() } = {}) {
  if (blocklistCache && now - blocklistCache.at < BLOCKLIST_TTL_MS) return blocklistCache.promise;
  const promise = fetchBlocklist();
  blocklistCache = { at: now, promise };
  const result = await promise;
  if (!result.available) blocklistCache = null; // retry next time
  return result;
}

async function fetchBlocklist() {
  try {
    const r = await getJson("/api/blocklist");
    if (!r.ok || !r.body || !r.body.ok) return { available: false, domains: [], count: 0, complete: false };
    return { available: true, domains: r.body.domains, count: r.body.count, complete: r.body.complete };
  } catch {
    return { available: false, domains: [], count: 0, complete: false };
  }
}
