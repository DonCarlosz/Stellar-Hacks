// Browser/Node Horizon client (native fetch). Horizon sends CORS headers, so the
// browser reads it directly without a proxy.
//
// Day 6: every read has a timeout and retries transient failures (network
// errors, timeouts, HTTP 429 rate limits, 5xx) with backoff that honours
// Retry-After. Errors carry { status, kind, retryable, attempts } so the UI can
// show an actionable retry message (see describeHorizonError).
import { NETWORKS, isNetwork } from "./networks.js";

export function horizonUrl(network) {
  if (!isNetwork(network)) throw new Error(`unknown network: ${network}`);
  return NETWORKS[network].horizon;
}

export const HORIZON_TIMEOUT_MS = 10000;
export const HORIZON_MAX_ATTEMPTS = 3;
const BACKOFF_MS = [400, 1200];
const MAX_RETRY_AFTER_MS = 5000;

function horizonError(status, message, kind) {
  const err = new Error(message || `Horizon request failed with status ${status}`);
  err.status = status;
  if (kind) err.kind = kind;
  return err;
}

function hostOf(network) {
  try { return horizonUrl(network).replace(/^https?:\/\//, ""); } catch { return "Horizon"; }
}

/** Parse a Retry-After header (seconds or HTTP date) into ms, capped. */
export function parseRetryAfter(value, now = Date.now()) {
  if (value === null || value === undefined || value === "") return null;
  const s = String(value).trim();
  let ms;
  if (/^\d+(\.\d+)?$/.test(s)) ms = Number(s) * 1000;
  else {
    const t = Date.parse(s);
    if (!Number.isFinite(t)) return null;
    ms = t - now;
  }
  if (!Number.isFinite(ms)) return null;
  return Math.min(Math.max(ms, 0), MAX_RETRY_AFTER_MS);
}

export function isRetryableStatus(status) {
  return status === 429 || status === 408 || (status >= 500 && status <= 599);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * fetch() with a per-attempt timeout and retries for transient failures.
 * Returns the Response (including 404 and non-retryable errors). Throws a
 * Horizon error with kind "timeout" | "unreachable" when every attempt fails.
 */
export async function fetchWithRetry(url, init = {}, options = {}) {
  const timeoutMs = options.timeoutMs ?? HORIZON_TIMEOUT_MS;
  const maxAttempts = Math.max(1, options.maxAttempts ?? HORIZON_MAX_ATTEMPTS);
  const fetchImpl = options.fetchImpl || ((u, i) => fetch(u, i));
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let res;
    try {
      res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    } catch (cause) {
      const timedOut = cause && (cause.name === "TimeoutError" || cause.name === "AbortError");
      const err = timedOut
        ? horizonError(0, `Horizon timed out after ${timeoutMs} ms`, "timeout")
        : horizonError(0, `Horizon unreachable: ${cause && cause.message}`, "unreachable");
      err.cause = cause;
      err.attempts = attempt;
      err.retryable = true;
      if (attempt < maxAttempts) { await sleep(BACKOFF_MS[Math.min(attempt - 1, BACKOFF_MS.length - 1)]); continue; }
      throw err;
    }
    if (res.ok || res.status === 404 || !isRetryableStatus(res.status) || attempt === maxAttempts) {
      try { res.attempts = attempt; } catch {}
      return res;
    }
    try { if (res.body) await res.body.cancel(); } catch {}
    const ra = parseRetryAfter(res.headers && res.headers.get ? res.headers.get("retry-after") : null);
    await sleep(ra ?? BACKOFF_MS[Math.min(attempt - 1, BACKOFF_MS.length - 1)]);
  }
  throw horizonError(0, "Horizon request failed", "unreachable");
}

/** Classify a Horizon error for user-facing messages. */
export function horizonErrorKind(err) {
  if (!err) return "unknown";
  if (err.kind === "timeout" || err.kind === "unreachable") return err.kind;
  const s = Number(err.status);
  if (s === 429) return "rate_limited";
  if (s === 408 || s === 504) return "timeout";
  if (s >= 500) return "server";
  if (s === 0) return "unreachable";
  if (s >= 400) return "client";
  return "unknown";
}

/** Actionable, user-facing message for a failed Horizon read. */
export function describeHorizonError(err, network, what) {
  const host = hostOf(network);
  const kind = horizonErrorKind(err);
  const subject = what ? " " + what : "";
  const tries = err && err.attempts > 1 ? ` after ${err.attempts} attempts` : "";
  switch (kind) {
    case "rate_limited":
      return `Horizon (${host}) is rate-limiting requests (HTTP 429)${tries}, so${subject} could not be read. Wait a few seconds, then press Retry.`;
    case "timeout":
      return `Horizon (${host}) did not answer in time${tries}, so${subject} could not be read. It may be slow or overloaded. Press Retry to try again.`;
    case "unreachable":
      return `Could not reach Horizon (${host})${tries}. It may be down, or this device may be offline. Check your connection, then press Retry.`;
    case "server":
      return `Horizon (${host}) returned a server error (HTTP ${err.status})${tries}, so${subject} could not be read. Press Retry in a moment.`;
    default:
      return `Could not read${subject || " Horizon"} from ${host}: ${err && err.message ? err.message : "unknown error"}. Press Retry to try again.`;
  }
}

/** True when a failed read is worth retrying from the UI. */
export function isRetryableHorizonError(err) {
  return horizonErrorKind(err) !== "client";
}

async function getJson(network, path, params) {
  const url = new URL(horizonUrl(network) + path);
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
    }
  }
  const res = await fetchWithRetry(url, { headers: { Accept: "application/json" } });
  if (res.status === 404) return null;
  if (!res.ok) {
    const err = horizonError(res.status, `Horizon ${path} failed with status ${res.status}`);
    err.attempts = res.attempts || 1;
    err.retryable = isRetryableStatus(res.status);
    throw err;
  }
  return res.json();
}

/** Asset { code, issuer } -> Horizon query params with the given prefix ("selling", "buying", ...). */
export function assetParams(asset, prefix = "") {
  const p = prefix ? `${prefix}_` : "";
  if (!asset || asset.code === "XLM" && !asset.issuer || asset.code === "native") {
    return { [`${p}asset_type`]: "native" };
  }
  const type = asset.code.length <= 4 ? "credit_alphanum4" : "credit_alphanum12";
  return { [`${p}asset_type`]: type, [`${p}asset_code`]: asset.code, [`${p}asset_issuer`]: asset.issuer };
}

function assetList(assets, prefix) {
  return (assets || [])
    .map((a) => (!a || (a.code === "XLM" && !a.issuer) || a.code === "native" ? "native" : `${a.code}:${a.issuer}`))
    .join(",");
}

async function allRecords(network, path, params, maxPages = 10) {
  const out = [];
  let page = await getJson(network, path, params);
  let pages = 0;
  while (page && pages < maxPages) {
    pages++;
    const records = (page._embedded && page._embedded.records) || [];
    out.push(...records);
    const next = page._links && page._links.next && page._links.next.href;
    if (!next || records.length === 0) break;
    const res = await fetchWithRetry(next, { headers: { Accept: "application/json" } });
    if (!res.ok) {
      const err = horizonError(res.status);
      err.attempts = res.attempts || 1;
      throw err;
    }
    page = await res.json();
  }
  return out;
}

export async function getAccount(network, accountId) {
  return getJson(network, `/accounts/${encodeURIComponent(accountId)}`);
}

export async function getClaimableBalances(network, claimant) {
  return allRecords(network, "/claimable_balances", { claimant, limit: 200 });
}

export async function getStrictSendPaths(network, { sourceAsset, sourceAmount, destinationAssets }) {
  const page = await getJson(network, "/paths/strict-send", {
    ...assetParams(sourceAsset, "source"),
    source_amount: sourceAmount,
    destination_assets: assetList(destinationAssets),
  });
  return (page && page._embedded && page._embedded.records) || [];
}

export async function getStrictReceivePaths(network, { sourceAssets, destinationAsset, destinationAmount }) {
  const page = await getJson(network, "/paths/strict-receive", {
    source_assets: assetList(sourceAssets),
    ...assetParams(destinationAsset, "destination"),
    destination_amount: destinationAmount,
  });
  return (page && page._embedded && page._embedded.records) || [];
}

export async function getOrderBook(network, selling, buying, limit = 200) {
  return getJson(network, "/order_book", { ...assetParams(selling, "selling"), ...assetParams(buying, "buying"), limit });
}

export async function getLiquidityPool(network, poolId) {
  return getJson(network, `/liquidity_pools/${encodeURIComponent(poolId)}`);
}

/** Liquidity pools that hold exactly these reserves, e.g. [XLM, USDC:GISSUER]. */
export async function getLiquidityPools(network, reserves) {
  const page = await getJson(network, "/liquidity_pools", { reserves: assetList(reserves), limit: 200 });
  return (page && page._embedded && page._embedded.records) || [];
}

export async function getFeeStats(network) {
  return getJson(network, "/fee_stats");
}

/** Transaction record (successful, fee_charged, created_at, result_xdr) or null when not found. */
export async function getTransaction(network, hash) {
  return getJson(network, `/transactions/${encodeURIComponent(hash)}`);
}

/** Everything needed to reconcile a receipt: transaction, operations, effects. */
export async function getTransactionDetails(network, hash) {
  const transaction = await getTransaction(network, hash);
  if (!transaction) return null;
  const [operations, effects] = await Promise.all([
    getTransactionOps(network, hash),
    getTransactionEffects(network, hash),
  ]);
  return { transaction, operations, effects };
}

export async function getTransactionOps(network, hash) {
  return allRecords(network, `/transactions/${encodeURIComponent(hash)}/operations`, { limit: 200 });
}

export async function getTransactionEffects(network, hash) {
  return allRecords(network, `/transactions/${encodeURIComponent(hash)}/effects`, { limit: 200 });
}

export async function submitTransaction(network, signedXdr) {
  let res;
  // Submissions are never retried automatically: a timed-out POST may still have
  // landed, and resubmitting could hide that. The caller reports the failure.
  try {
    res = await fetch(`${horizonUrl(network)}/transactions`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({ tx: signedXdr }).toString(),
      signal: AbortSignal.timeout(HORIZON_TIMEOUT_MS * 2),
    });
  } catch (cause) {
    const timedOut = cause && (cause.name === "TimeoutError" || cause.name === "AbortError");
    throw horizonError(0, timedOut ? "Horizon timed out while submitting" : `Horizon unreachable: ${cause && cause.message}`, timedOut ? "timeout" : "unreachable");
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const codes = body && body.extras && body.extras.result_codes;
    const err = horizonError(res.status, `Transaction submission failed${codes ? `: ${JSON.stringify(codes)}` : ""}`);
    err.resultCodes = codes || null;
    throw err;
  }
  return { hash: body.hash, ledger: body.ledger, successful: body.successful };
}
