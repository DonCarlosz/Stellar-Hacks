import { checkMethod, queryParam, sendError, sendJson } from "../server/lib/handlerAdapter.js";
import {
  createLimiter,
  fetchStellarToml,
  normalizeDomain,
  TOML_TIMEOUT_MS,
} from "../server/lib/safeFetch.js";
import { parseStellarToml } from "../server/lib/tomlParse.js";

const MAX_CONCURRENT_FETCHES = 4;
const limiter = createLimiter(MAX_CONCURRENT_FETCHES);

function notFound(domain, reason, httpStatus) {
  return {
    ok: true,
    domain,
    found: false,
    reason,
    httpStatus: httpStatus ?? null,
    finalUrl: null,
    currencies: [],
    orgName: null,
    fetchedAt: new Date().toISOString(),
  };
}

export default async function handler(req, res) {
  if (!checkMethod(req, res)) return;
  const started = Date.now();
  const norm = normalizeDomain(queryParam(req, "domain"));
  if (!norm.ok) {
    sendError(req, res, 400, "INVALID_DOMAIN", norm.message);
    return;
  }
  const domain = norm.domain;

  const release = await limiter.acquire(started + TOML_TIMEOUT_MS);
  if (!release) {
    sendJson(req, res, 200, notFound(domain, "TIMEOUT", null), { "Cache-Control": "s-maxage=60" });
    return;
  }
  try {
    const remaining = TOML_TIMEOUT_MS - (Date.now() - started);
    if (remaining <= 0) {
      sendJson(req, res, 200, notFound(domain, "TIMEOUT", null), { "Cache-Control": "s-maxage=60" });
      return;
    }
    const result = await fetchStellarToml(domain, { timeoutMs: remaining });
    if (!result.ok) {
      sendJson(req, res, 200, notFound(domain, result.reason, result.httpStatus), { "Cache-Control": "s-maxage=60" });
      return;
    }
    const parsed = parseStellarToml(result.body);
    const ct = String(result.contentType || "").toLowerCase();
    if (!parsed.looksLikeToml || ct.includes("text/html")) {
      sendJson(req, res, 200, notFound(domain, "PARSE_ERROR", result.httpStatus), { "Cache-Control": "s-maxage=60" });
      return;
    }
    sendJson(req, res, 200, {
      ok: true,
      domain,
      found: true,
      reason: null,
      httpStatus: result.httpStatus,
      finalUrl: result.finalUrl,
      currencies: parsed.currencies,
      orgName: parsed.orgName,
      fetchedAt: new Date().toISOString(),
    }, { "Cache-Control": "s-maxage=600, stale-while-revalidate=3600" });
  } catch {
    sendJson(req, res, 200, notFound(domain, "FETCH_ERROR", null), { "Cache-Control": "s-maxage=60" });
  } finally {
    release();
  }
}
