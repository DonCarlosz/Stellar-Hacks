// Day 6: Horizon outage, timeout and 429 rate-limit handling with retry, and the
// user-facing retry messages shown by ClaimBait, PathAudit and SignerCheck.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair } from "@stellar/stellar-sdk";
import {
  getAccount, getClaimableBalances, fetchWithRetry, describeHorizonError, horizonErrorKind, parseRetryAfter,
} from "../src/core/horizon.js";
import { scanClaimables } from "../src/lib/claimbaitScan.js";
import { scanPathAudit } from "../src/lib/pathauditScan.js";

const USDC = { code: "USDC", issuer: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN" };
const XLM = { code: "XLM", issuer: null };

async function withFetch(mock, fn) {
  const real = globalThis.fetch;
  globalThis.fetch = mock;
  try { return await fn(); } finally { globalThis.fetch = real; }
}
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

test("Horizon retry: a transient 429 is retried and the read then succeeds", async () => {
  let calls = 0;
  await withFetch(async () => {
    calls++;
    if (calls === 1) return json({ status: 429 }, 429, { "retry-after": "0" });
    return json({ account_id: "G...", sequence: "5" });
  }, async () => {
    const acc = await getAccount("testnet", K());
    assert.equal(acc.sequence, "5");
  });
  assert.equal(calls, 2);
});

function K() { return Keypair.random().publicKey(); }

test("Horizon retry: persistent 429 -> error with status 429 after 3 attempts, ClaimBait shows rate-limit retry message", async () => {
  let calls = 0;
  await withFetch(async () => { calls++; return json({ status: 429 }, 429, { "retry-after": "0" }); }, async () => {
    const id = K();
    const r = await scanClaimables("mainnet", id);
    assert.equal(r.status, "error");
    assert.equal(r.kind, "rate_limited");
    assert.match(r.message, /rate-limiting requests \(HTTP 429\)/);
    assert.match(r.message, /after 3 attempts/);
    assert.match(r.message, /press Retry/);
  });
  // account + claimable balances are read in parallel; each stops after 3 attempts
  assert.ok(calls >= 3 && calls <= 6, "calls=" + calls);
});

test("Horizon retry: 503 outage -> retried, PathAudit reports a server error with Retry", async () => {
  let calls = 0;
  await withFetch(async (url) => {
    const u = String(url);
    if (u.includes("/paths/")) { calls++; return json({}, 503); }
    if (u.includes("/order_book")) return json({ bids: [], asks: [] });
    if (u.includes("/liquidity_pools")) return json({ _embedded: { records: [] } });
    if (u.includes("/fee_stats")) return json({ fee_charged: { p90: "100" } });
    return json({}, 404);
  }, async () => {
    const r = await scanPathAudit("testnet", { mode: "send", sourceAsset: XLM, destinationAsset: USDC, amount: "10.0000000", accountId: "" });
    assert.equal(r.status, "error");
    assert.equal(r.kind, "server");
    assert.match(r.message, /server error \(HTTP 503\)/);
    assert.match(r.message, /Retry/);
  });
  assert.equal(calls, 3);
});

test("Horizon retry: network failure (Horizon unreachable) -> retried, message says Horizon may be down or offline", async () => {
  let calls = 0;
  await withFetch(async () => { calls++; throw new TypeError("fetch failed"); }, async () => {
    await assert.rejects(getAccount("testnet", K()), (err) => {
      assert.equal(err.status, 0);
      assert.equal(err.kind, "unreachable");
      assert.equal(err.attempts, 3);
      const msg = describeHorizonError(err, "testnet", "this account's signers");
      assert.match(msg, /Could not reach Horizon \(horizon-testnet\.stellar\.org\) after 3 attempts/);
      assert.match(msg, /offline/);
      assert.match(msg, /press Retry/);
      return true;
    });
  });
  assert.equal(calls, 3);
});

test("Horizon timeout: a request that never answers is aborted by the per-attempt timeout", async () => {
  let calls = 0;
  const hang = (url, init) => new Promise((_, reject) => {
    calls++;
    init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true });
  });
  await assert.rejects(fetchWithRetry("https://horizon-testnet.stellar.org/accounts/x", {}, { fetchImpl: hang, timeoutMs: 30, maxAttempts: 2 }), (err) => {
    assert.equal(err.kind, "timeout");
    assert.equal(err.attempts, 2);
    assert.equal(horizonErrorKind(err), "timeout");
    assert.match(describeHorizonError(err, "testnet"), /did not answer in time/);
    return true;
  });
  assert.equal(calls, 2);
});

test("Horizon retry: 404 is not retried and reads as null (unfunded account)", async () => {
  let calls = 0;
  await withFetch(async () => { calls++; return json({ status: 404 }, 404); }, async () => {
    assert.equal(await getAccount("testnet", K()), null);
  });
  assert.equal(calls, 1);
});

test("Horizon retry: 400 client errors are not retried", async () => {
  let calls = 0;
  await withFetch(async () => { calls++; return json({}, 400); }, async () => {
    await assert.rejects(getClaimableBalances("testnet", "bad"), (err) => err.status === 400);
  });
  assert.equal(calls, 1);
});

test("Horizon retry: Retry-After is parsed from seconds or HTTP date and capped at 5 s", () => {
  assert.equal(parseRetryAfter("1"), 1000);
  assert.equal(parseRetryAfter("60"), 5000);
  assert.equal(parseRetryAfter(null), null);
  assert.equal(parseRetryAfter("nonsense"), null);
  const now = Date.parse("2026-12-22T12:00:00Z");
  assert.equal(parseRetryAfter(new Date(now + 2000).toUTCString(), now), 2000);
});

test("Horizon errors: SignerCheck-style messages classify 429, timeout, unreachable and 5xx", () => {
  const mk = (status, kind) => Object.assign(new Error("x"), { status, kind });
  assert.equal(horizonErrorKind(mk(429)), "rate_limited");
  assert.equal(horizonErrorKind(mk(504)), "timeout");
  assert.equal(horizonErrorKind(mk(0, "unreachable")), "unreachable");
  assert.equal(horizonErrorKind(mk(502)), "server");
  assert.match(describeHorizonError(mk(429), "mainnet", "this account's signers"), /horizon\.stellar\.org.*HTTP 429.*this account's signers.*Retry/);
});
