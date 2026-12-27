// PathAudit live scan: reads Horizon (paths, direct order book, direct pool, account, fee stats)
// and feeds the pure engine in src/core/pathaudit.js. Read-only; never signs or submits.
import { StrKey } from "@stellar/stellar-sdk";
import {
  getAccount, getStrictSendPaths, getStrictReceivePaths, getOrderBook, getLiquidityPools, getFeeStats, describeHorizonError, horizonErrorKind,
} from "../core/horizon.js";
import { evaluateRoutes, midRate, poolMidRate, sameAsset, normalizeAsset } from "../core/pathaudit.js";

export const CIRCLE_USDC = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
// Testnet has no canonical USDC. Default is an existing testnet USDC that has an XLM pool.
export const TESTNET_FALLBACK_USDC = "GCA2TR2NZEZM5DP5K7IHR5GJFMMNLBKZG4VEIZOYZ2ACFBU4NKNTC6S6";

export const XLM = { code: "XLM", issuer: null };
export const MAX_STROOPS = 9223372036854775807n;

export function defaultPair(network) {
  return {
    source: { ...XLM },
    destination: { code: "USDC", issuer: network === "testnet" ? TESTNET_FALLBACK_USDC : CIRCLE_USDC },
  };
}

export function isNativeAsset(a) {
  const n = normalizeAsset(a);
  return !!n && !n.issuer;
}

/** Validate an asset { code, issuer }. Returns an error string or null. */
export function validateAsset(a, label = "asset") {
  if (!a) return "Missing " + label;
  const code = String(a.code || "").trim();
  if (isNativeAsset(a) && (code === "XLM" || code === "native" || code === "")) return null;
  if (!/^[A-Za-z0-9]{1,12}$/.test(code)) return "Invalid " + label + " code (1-12 letters or digits)";
  if (!a.issuer || !StrKey.isValidEd25519PublicKey(String(a.issuer).trim())) return "Invalid " + label + " issuer (G... public key)";
  return null;
}

/** Validate an amount string: positive, up to 7 decimals, within Stellar int64 stroop limit. */
export function validateAmount(v) {
  const s = String(v ?? "").trim();
  if (!s) return "Enter an amount";
  if (!/^\d+(\.\d{1,7})?$/.test(s)) return "Amount must be a positive number with up to 7 decimals";
  if (/^0+(\.0+)?$/.test(s)) return "Amount must be greater than zero";
  const [w, f = ""] = s.split(".");
  const stroops = BigInt(w || "0") * 10000000n + BigInt(f.padEnd(7, "0"));
  if (stroops > MAX_STROOPS) return "Amount exceeds Stellar's maximum (922,337,203,685.4775807)";
  return null;
}

/** Validate slippage tolerance %: 0 to 50, up to 2 decimal places. */
export function validateTolerancePct(v) {
  const s = String(v ?? "").trim();
  if (!s) return "Enter slippage tolerance (0 to 50%)";
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return "Slippage must be a number from 0 to 50% (up to 2 decimals)";
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0 || n > 50) return "Slippage must be between 0% and 50%";
  return null;
}

export function normalizeAmount(v) {
  const s = String(v).trim();
  const [w, f = ""] = s.split(".");
  return String(BigInt(w || "0")) + "." + f.padEnd(7, "0");
}

function trustlineFor(account, asset) {
  if (!account) return null;
  if (isNativeAsset(asset)) return { exists: true, balance: (account.balances.find((b) => b.asset_type === "native") || {}).balance || "0" };
  const b = account.balances.find((x) => x.asset_code === asset.code && x.asset_issuer === asset.issuer);
  return b ? { exists: true, balance: b.balance, authorized: b.is_authorized !== false } : { exists: false, balance: null };
}

/**
 * Audit routes for a swap at an exact size.
 * Returns { status: "ok" | "error", audit, paths, orderBook, pool, mid, midSource, account, accountStatus,
 *           sourceTrustline, destinationTrustline, feeStroops, feeP90, ... }
 */
export async function scanPathAudit(network, { mode, sourceAsset, destinationAsset, amount, accountId }) {
  const src = normalizeAsset(sourceAsset);
  const dst = normalizeAsset(destinationAsset);
  const out = { status: "ok", network, mode, sourceAsset: src, destinationAsset: dst, amount };
  if (sameAsset(src, dst)) {
    return { ...out, status: "invalid", message: "Source and destination assets must differ" };
  }
  try {
    const id = String(accountId || "").trim();
    const validAccountId = id && StrKey.isValidEd25519PublicKey(id);
    const pathsPromise = mode === "send"
      ? getStrictSendPaths(network, { sourceAsset: src, sourceAmount: amount, destinationAssets: [dst] })
      : getStrictReceivePaths(network, { sourceAssets: [src], destinationAsset: dst, destinationAmount: amount });
    const [paths, orderBook, pools, feeStats, account] = await Promise.all([
      pathsPromise,
      getOrderBook(network, src, dst, 200).catch(() => null),
      getLiquidityPools(network, [src, dst]).catch(() => []),
      getFeeStats(network).catch(() => null),
      validAccountId ? getAccount(network, id) : Promise.resolve(null),
    ]);
    const pool = (pools || []).find((p) => p.reserves && p.reserves.length === 2) || null;
    let mid = midRate(orderBook);
    let midSource = mid ? "order book midpoint" : null;
    if (!mid && pool) {
      mid = poolMidRate(pool, src, dst);
      midSource = mid ? "pool reserve ratio (order book empty)" : null;
    }
    const exact = (paths || []).filter((p) => {
      const s = p.source_asset_type === "native" ? XLM : { code: p.source_asset_code, issuer: p.source_asset_issuer };
      const d = p.destination_asset_type === "native" ? XLM : { code: p.destination_asset_code, issuer: p.destination_asset_issuer };
      return sameAsset(s, src) && sameAsset(d, dst);
    });
    const audit = evaluateRoutes({ mode, sourceAsset: src, destinationAsset: dst, amount, paths: exact, mid, orderBook, pool });

    const accountStatus = !id ? "none" : !validAccountId ? "invalid" : account ? "ok" : "unfunded";
    const p90 = feeStats && feeStats.fee_charged ? Number(feeStats.fee_charged.p90) : 100;
    const feeStroops = Math.max(100, Number.isFinite(p90) ? p90 : 100);

    return {
      ...out,
      paths: exact,
      orderBook,
      pool,
      mid,
      midSource,
      audit,
      account,
      accountStatus,
      sourceTrustline: trustlineFor(account, src),
      destinationTrustline: trustlineFor(account, dst),
      feeStroops,
      feeP90: p90,
      scannedAt: new Date().toISOString(),
    };
  } catch (err) {
    return {
      ...out,
      status: "error",
      kind: horizonErrorKind(err),
      retryable: true,
      message: describeHorizonError(err, network, "live routes for this swap"),
    };
  }
}
