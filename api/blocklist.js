import { checkMethod, sendError, sendJson } from "../server/lib/handlerAdapter.js";

export const SOURCE = "https://api.stellar.expert/explorer/directory/blocked-domains";
const PAGE_LIMIT = 200;
const MAX_PAGES = 20;
const PAGE_TIMEOUT_MS = 3500;
const TOTAL_BUDGET_MS = 8000;
const MEMORY_TTL_MS = 60 * 60 * 1000;
const SUCCESS_CACHE = "s-maxage=3600, stale-while-revalidate=86400";

let memory = null; // { at, payload }

async function fetchPage(url, timeoutMs) {
  const res = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": "kestrel-blocklist/0.1" },
    signal: AbortSignal.timeout(Math.max(1, Math.min(PAGE_TIMEOUT_MS, timeoutMs))),
  });
  if (!res.ok) throw new Error(`upstream status ${res.status}`);
  return res.json();
}

function nextUrl(page) {
  const href = page && page._links && page._links.next && page._links.next.href;
  if (!href) return null;
  try {
    const u = new URL(href, SOURCE);
    // Only follow links on the same StellarExpert origin.
    if (u.origin !== new URL(SOURCE).origin) return null;
    return u.toString();
  } catch {
    return null;
  }
}

export async function loadBlocklist() {
  if (memory && Date.now() - memory.at < MEMORY_TTL_MS) return memory.payload;
  const started = Date.now();
  const domains = new Set();
  let url = `${SOURCE}?limit=${PAGE_LIMIT}&order=asc`;
  let pages = 0;
  let complete = true;
  let firstError = null;

  while (url && pages < MAX_PAGES) {
    const left = TOTAL_BUDGET_MS - (Date.now() - started);
    if (left <= 0) {
      if (pages === 0) firstError = new Error("budget exceeded");
      complete = false;
      break;
    }
    let page;
    try {
      page = await fetchPage(url, left);
    } catch (err) {
      if (pages === 0) firstError = err;
      complete = false;
      break;
    }
    pages++;
    const records = page && page._embedded && Array.isArray(page._embedded.records) ? page._embedded.records : [];
    for (const rec of records) {
      const d = rec && typeof rec.domain === "string" ? rec.domain.trim().toLowerCase() : "";
      if (d) domains.add(d);
    }
    url = records.length ? nextUrl(page) : null;
    if (url && pages >= MAX_PAGES) complete = false;
  }

  if (firstError || (pages === 0 && domains.size === 0)) {
    // Fall back to a stale in-memory copy if we have one.
    if (memory) return { ...memory.payload, complete: false };
    return null;
  }
  const list = [...domains].sort();
  const payload = {
    ok: true,
    source: SOURCE,
    count: list.length,
    domains: list,
    complete,
    fetchedAt: new Date().toISOString(),
  };
  if (complete) memory = { at: Date.now(), payload };
  return payload;
}

export function _resetMemoryCache() { memory = null; }

export default async function handler(req, res) {
  if (!checkMethod(req, res)) return;
  const payload = await loadBlocklist();
  if (!payload) {
    sendError(req, res, 502, "UPSTREAM_UNAVAILABLE", "StellarExpert blocked-domains could not be read");
    return;
  }
  sendJson(req, res, 200, payload, {
    "Cache-Control": SUCCESS_CACHE,
    // Vercel strips s-maxage from Cache-Control unless a CDN-specific header is also
    // present; this keeps the documented Cache-Control value visible to clients.
    "Vercel-CDN-Cache-Control": SUCCESS_CACHE,
  });
}
