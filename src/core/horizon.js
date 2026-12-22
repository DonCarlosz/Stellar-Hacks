// Browser/Node Horizon client (native fetch). Horizon sends CORS headers, so the
// browser reads it directly without a proxy.
import { NETWORKS, isNetwork } from "./networks.js";

export function horizonUrl(network) {
  if (!isNetwork(network)) throw new Error(`unknown network: ${network}`);
  return NETWORKS[network].horizon;
}

function horizonError(status, message) {
  const err = new Error(message || `Horizon request failed with status ${status}`);
  err.status = status;
  return err;
}

async function getJson(network, path, params) {
  const url = new URL(horizonUrl(network) + path);
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
    }
  }
  let res;
  try {
    res = await fetch(url, { headers: { Accept: "application/json" } });
  } catch (cause) {
    const err = horizonError(0, `Horizon unreachable: ${cause && cause.message}`);
    err.cause = cause;
    throw err;
  }
  if (res.status === 404) return null;
  if (!res.ok) throw horizonError(res.status, `Horizon ${path} failed with status ${res.status}`);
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
    const res = await fetch(next, { headers: { Accept: "application/json" } });
    if (!res.ok) throw horizonError(res.status);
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
  try {
    res = await fetch(`${horizonUrl(network)}/transactions`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({ tx: signedXdr }).toString(),
    });
  } catch (cause) {
    throw horizonError(0, `Horizon unreachable: ${cause && cause.message}`);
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
