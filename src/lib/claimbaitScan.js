// ClaimBait live scan: reads Horizon + /api/toml + /api/blocklist and feeds the
// pure engine in src/core/claimbait.js. Read-only; never signs or submits.
import { StrKey } from "@stellar/stellar-sdk";
import { getAccount, getClaimableBalances, describeHorizonError, horizonErrorKind } from "../core/horizon.js";
import { evaluateClaimables, splitAsset, isPoolShareAsset } from "../core/claimbait.js";
import { getToml, getBlocklist } from "./api.js";

export function isValidAccountId(value) {
  try { return StrKey.isValidEd25519PublicKey(String(value || "").trim()); } catch { return false; }
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/**
 * Scan an account's pending claimable balances.
 * Returns { status, account, balances, verdicts, blocklist, scannedAt, issuers }
 * status: "ok" | "invalid" | "unfunded" | "empty" | "error"
 */
export async function scanClaimables(network, accountId, { now = Date.now(), maxBalances = 200 } = {}) {
  const id = String(accountId || "").trim();
  if (!isValidAccountId(id)) return { status: "invalid", message: "Not a valid Stellar public key (G...)." };
  let account;
  let balances;
  try {
    [account, balances] = await Promise.all([getAccount(network, id), getClaimableBalances(network, id)]);
  } catch (err) {
    return {
      status: "error",
      kind: horizonErrorKind(err),
      retryable: true,
      message: describeHorizonError(err, network, "this account's pending claimable balances"),
    };
  }
  if (!account) {
    return { status: "unfunded", message: "This account does not exist on " + network + " (not funded), so it cannot claim anything.", balances: balances || [] };
  }
  const all = balances || [];
  if (all.length === 0) return { status: "empty", account, balances: [], verdicts: [], message: "No pending claimable balances for this account on " + network + "." };
  const truncated = all.length > maxBalances;
  const list = all.slice(0, maxBalances);

  const issuers = [...new Set(list.map((b) => b.asset).filter((a) => a && a !== "native" && !isPoolShareAsset(a)).map((a) => splitAsset(a).issuer).filter(Boolean))];
  const issuerAccounts = {};
  await mapLimit(issuers, 6, async (iss) => {
    try { issuerAccounts[iss] = await getAccount(network, iss); } catch { issuerAccounts[iss] = null; }
  });

  const domains = [...new Set(Object.values(issuerAccounts).map((a) => a && a.home_domain).filter(Boolean).map((d) => String(d).trim().toLowerCase()))];
  const tomls = {};
  await mapLimit(domains, 4, async (d) => { tomls[d] = await getToml(d); });

  const blocklist = await getBlocklist();

  const inputs = list.map((balance) => {
    const { issuer } = balance.asset === "native" || isPoolShareAsset(balance.asset) ? { issuer: null } : splitAsset(balance.asset);
    const issuerAccount = issuer ? issuerAccounts[issuer] || null : null;
    const domain = issuerAccount && issuerAccount.home_domain ? String(issuerAccount.home_domain).trim().toLowerCase() : null;
    return {
      network,
      balance,
      claimant: id,
      issuerAccount,
      toml: domain ? tomls[domain] || null : null,
      blocklist: { available: !!blocklist.available, domains: blocklist.domains || [] },
      claimantAccount: account,
      now,
    };
  });

  return {
    status: "ok",
    account,
    balances: list,
    totalBalances: all.length,
    truncated,
    verdicts: evaluateClaimables(inputs),
    blocklist,
    issuerAccounts,
    tomls,
    scannedAt: new Date(now).toISOString(),
  };
}
