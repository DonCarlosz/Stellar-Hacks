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

const TX_CODE_MESSAGES = {
  tx_bad_seq: "Account sequence number changed before submission. Try again to build with a fresh sequence.",
  tx_bad_auth: "Transaction signatures did not meet the required threshold for this account.",
  tx_bad_auth_extra: "Too many signatures were attached to this transaction.",
  tx_insufficient_balance: "Account XLM balance is too low to cover the fee and reserve.",
  tx_insufficient_fee: "Transaction fee was below the current network base fee.",
  tx_too_late: "Transaction time window expired before Horizon accepted it. Build a fresh XDR and retry.",
  tx_too_early: "Transaction time window has not started yet. Wait a few seconds and retry.",
  tx_no_source_account: "Source account does not exist on this network.",
};

const OP_CODE_MESSAGES = {
  op_under_dest_min: "Swap aborted safely: live fill fell below your destMin protection limit.",
  op_over_source_max: "Swap aborted safely: live cost exceeded your sendMax protection limit.",
  op_too_few_offers: "Not enough liquidity on the order book or AMM pool to fill this swap.",
  op_low_reserve: "Not enough spendable XLM reserve for this operation (+0.5 XLM per new trustline or signer).",
  op_no_trust: "Account is missing a required trustline for this asset.",
  op_not_authorized: "Trustline is not authorized by the asset issuer.",
  op_does_not_exist: "That claimable balance no longer exists (it may already have been claimed).",
  op_cannot_claim: "This account cannot claim that balance right now (predicate not met).",
  op_bad_flags: "Account flags prevent this SetOptions change.",
  op_cant_change: "Account is marked AUTH_IMMUTABLE and cannot change those options.",
  op_too_many_signers: "Account already has the maximum number of signers (20).",
  op_underfunded: "Account does not have enough balance to send this amount.",
  op_line_full: "Destination trustline limit would be exceeded by this amount.",
};

/** Actionable, human-readable message for a failed Freighter sign or Horizon submission. */
export function describeSubmissionError(err, network) {
  if (!err) return "Unknown signing or submission error.";
  if (err.code && ["NOT_INSTALLED", "NETWORK_MISMATCH", "SIGN_FAILED", "NO_XDR", "BAD_NETWORK", "NETWORK_ERROR"].includes(err.code)) {
    return err.message || "Freighter signing failed.";
  }
  const codes = err.resultCodes;
  if (codes && typeof codes === "object") {
    const opCodes = Array.isArray(codes.operations) ? codes.operations : [];
    const failedOp = opCodes.find((c) => c && c !== "op_success");
    if (failedOp && OP_CODE_MESSAGES[failedOp]) {
      return OP_CODE_MESSAGES[failedOp] + " (" + failedOp + ")";
    }
    if (codes.transaction && TX_CODE_MESSAGES[codes.transaction]) {
      return TX_CODE_MESSAGES[codes.transaction] + " (" + codes.transaction + ")";
    }
    if (failedOp) return "Transaction rejected by Horizon (" + failedOp + ").";
    if (codes.transaction) return "Transaction rejected by Horizon (" + codes.transaction + ").";
  }
  const kind = horizonErrorKind(err);
  if (kind === "timeout" || kind === "unreachable" || kind === "rate_limited" || kind === "server") {
    return describeHorizonError(err, network, "transaction submission");
  }
  return err.message || "Transaction submission failed.";
}
