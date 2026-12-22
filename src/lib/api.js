// Same-origin client for /api/*. Relative URLs work through the Vite proxy
// locally and on the same Vercel deployment in production.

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
export async function getToml(domain) {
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
export async function getBlocklist() {
  try {
    const r = await getJson("/api/blocklist");
    if (!r.ok || !r.body || !r.body.ok) return { available: false, domains: [], count: 0, complete: false };
    return { available: true, domains: r.body.domains, count: r.body.count, complete: r.body.complete };
  } catch {
    return { available: false, domains: [], count: 0, complete: false };
  }
}
