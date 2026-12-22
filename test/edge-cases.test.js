// Day 6: one explicit test per edge case in docs/KESTREL-SPEC.md section 9
// (9.1 ClaimBait, 9.2 PathAudit, 9.3 SignerCheck, 9.4 shared XDR layer) plus
// the /api/* proxy edge cases from section 7.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Keypair, StrKey, TransactionBuilder, Operation, Account, Networks, Asset } from "@stellar/stellar-sdk";
import * as cb from "../src/core/claimbait.js";
import { evaluateRoutes, applyLimit, reconcileReceipt } from "../src/core/pathaudit.js";
import { readSignerState, permissionMatrix, simulateSignerChange, parseSetOptionsXdr, recoverySlotStatus } from "../src/core/signercheck.js";
import { buildBatchClaimTx, buildPathPaymentTx, buildRecoveryTx, decodeTx, describeTx } from "../src/core/xdr.js";
import { scanPathAudit } from "../src/lib/pathauditScan.js";
import { TOML_TIMEOUT_MS, MAX_BODY_BYTES, MAX_REDIRECTS, isPrivateAddress, createLimiter } from "../server/lib/safeFetch.js";
import toml from "../api/toml.js";

const cbFx = (n) => JSON.parse(readFileSync(new URL("./fixtures/claimbait/" + n, import.meta.url), "utf8"));
const paFx = (n) => JSON.parse(readFileSync(new URL("./fixtures/pathaudit/" + n, import.meta.url), "utf8"));
const rcFx = (n) => JSON.parse(readFileSync(new URL("./fixtures/receipts/" + n + ".json", import.meta.url)));
const clone = (o) => JSON.parse(JSON.stringify(o));
const K = () => Keypair.random().publicKey();
const USDC_ISSUER = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
const USDC = { code: "USDC", issuer: USDC_ISSUER };
const XLM = { code: "XLM", issuer: null };

function verdictsForPlan() {
  const safe = cb.scoreClaimableBalance(cbFx("canonical-usdc.json"));
  const spamFx = cbFx("lookalike-sol-pages-dev.json");
  const spam = cb.scoreClaimableBalance(spamFx);
  const review = cb.scoreClaimableBalance(cbFx("claimable-xlm-token.json"));
  const expired = cb.scoreClaimableBalance(cbFx("predicate-expired.json"));
  return { safe, spam, review, expired, spamFx };
}
const claimantAccount = (extra = [], native = "207.5458154") => ({
  accountId: "GA2CET3JJEEQAKONGB3EGLSKF7HO2VUULUHTFGJLBTSAYVXFWDLINYWH",
  balances: [{ asset_type: "native", balance: native, selling_liabilities: "0.0000000" }, ...extra],
  subentry_count: 7, num_sponsoring: 0, num_sponsored: 0,
});

// ---------------------------------------------------------------------------
// 9.1 ClaimBait
// ---------------------------------------------------------------------------

test("9.1 ClaimBait: no reject operation -> unselected balances are left unclaimed, nothing rejects them", () => {
  const { safe, spam } = verdictsForPlan();
  const plan = cb.planBatchClaim({ verdicts: [safe, spam], selectedIds: [safe.id], removeZeroBalanceSpamTrustlines: true, account: claimantAccount() });
  assert.ok(plan.leftUnclaimed.some((x) => x.id === spam.id && x.verdict === "SPAM"));
  // No trustline exists for SOL, so no changeTrust removal is offered; the spam is simply left unclaimed.
  assert.equal(plan.operations.filter((o) => o.purpose === "remove").length, 0);
  assert.ok(!plan.operations.some((o) => /reject/i.test(o.type)));
});

test("9.1 ClaimBait: changeTrust limit 0 only when the spam trustline exists and holds none of the asset", () => {
  const { safe, spam } = verdictsForPlan();
  const zero = { asset_type: "credit_alphanum4", asset_code: "SOL", asset_issuer: spam.issuer, balance: "0.0000000" };
  const held = { ...zero, balance: "5.0000000" };
  const p1 = cb.planBatchClaim({ verdicts: [safe, spam], selectedIds: [safe.id], removeZeroBalanceSpamTrustlines: true, account: claimantAccount([zero]) });
  const rm = p1.operations.filter((o) => o.purpose === "remove");
  assert.equal(rm.length, 1);
  assert.equal(rm[0].type, "changeTrust");
  assert.equal(rm[0].limit, "0");
  const p2 = cb.planBatchClaim({ verdicts: [safe, spam], selectedIds: [safe.id], removeZeroBalanceSpamTrustlines: true, account: claimantAccount([held]) });
  assert.equal(p2.operations.filter((o) => o.purpose === "remove").length, 0);
  const p3 = cb.planBatchClaim({ verdicts: [safe, spam], selectedIds: [safe.id], removeZeroBalanceSpamTrustlines: true, account: claimantAccount() });
  assert.equal(p3.operations.filter((o) => o.purpose === "remove").length, 0);
});

test("9.1 ClaimBait: predicate not yet valid or expired -> claimable false, selection disabled", () => {
  const expired = cb.scoreClaimableBalance(cbFx("predicate-expired.json"));
  assert.equal(expired.claimable, false);
  assert.ok(expired.notClaimableReason);
  const f = clone(cbFx("canonical-usdc.json"));
  // not (abs_before future) == claimable only after that time -> not yet valid
  f.balance.claimants = [{ destination: f.claimant, predicate: { not: { abs_before: "2030-01-01T00:00:00Z" } } }];
  const future = cb.scoreClaimableBalance(f);
  assert.equal(future.claimable, false);
  assert.match(future.notClaimableReason, /not open until|opens at/i);
  const plan = cb.planBatchClaim({ verdicts: [future], selectedIds: [future.id], removeZeroBalanceSpamTrustlines: false, account: claimantAccount() });
  assert.equal(plan.operations.length, 0);
  assert.ok(plan.warnings.some((w) => /cannot be claimed now/.test(w)));
});

test("9.1 ClaimBait: account lacks the trustline and spare reserve -> batch blocked before it fails on low reserve", () => {
  const { safe } = verdictsForPlan();
  assert.equal(safe.needsNewTrustline, true);
  // minimum balance = 0.5 * (2 + 7) = 4.5 XLM; 4.6 XLM leaves 0.1 spendable < 0.5 needed
  const plan = cb.planBatchClaim({ verdicts: [safe], selectedIds: [safe.id], removeZeroBalanceSpamTrustlines: false, account: claimantAccount([], "4.6000000") });
  assert.equal(plan.blocked, true);
  assert.ok(plan.blockers.some((b) => /Not enough spendable XLM/.test(b)));
  const ok = cb.planBatchClaim({ verdicts: [safe], selectedIds: [safe.id], removeZeroBalanceSpamTrustlines: false, account: claimantAccount() });
  assert.equal(ok.blocked, false);
});

test("9.1 ClaimBait: spendable XLM accounts for subentries, sponsoring, sponsored and selling liabilities", () => {
  const base = { balances: [{ asset_type: "native", balance: "10.0000000", selling_liabilities: "1.0000000" }], subentry_count: 2, num_sponsoring: 1, num_sponsored: 1 };
  // entries = 2 + 2 + 1 - 1 = 4 -> reserve 2 XLM; spendable 10 - 1 - 2 = 7
  assert.equal(cb.spendableXlmStroops(base), 70000000n);
});

test("9.1 ClaimBait: more than 100 operations -> split into several transactions, each <= 100 ops", () => {
  const { safe } = verdictsForPlan();
  const verdicts = [];
  for (let i = 0; i < 120; i++) {
    verdicts.push({ ...safe, id: safe.id.slice(0, -4) + i.toString(16).padStart(4, "0"), hasTrustline: true, needsNewTrustline: false });
  }
  const plan = cb.planBatchClaim({ verdicts, selectedIds: verdicts.map((v) => v.id), removeZeroBalanceSpamTrustlines: false, account: claimantAccount() });
  assert.equal(plan.opCount, 120);
  assert.ok(plan.transactions.length >= 2);
  for (const t of plan.transactions) assert.ok(t.operations.length <= cb.MAX_OPS_PER_TX);
  assert.equal(plan.transactions.reduce((n, t) => n + t.operations.length, 0), 120);
});

test("9.1 ClaimBait: TOML fetch slow or hostile -> 3500 ms timeout, 64 KB cap, refuse private addresses, max 3 redirects", async () => {
  assert.equal(TOML_TIMEOUT_MS, 3500);
  assert.equal(MAX_BODY_BYTES, 64 * 1024);
  assert.equal(MAX_REDIRECTS, 3);
  for (const ip of ["127.0.0.1", "10.0.0.1", "172.16.0.1", "192.168.1.1", "169.254.169.254", "0.0.0.0", "::1", "fd00::1", "fe80::1"]) {
    assert.equal(isPrivateAddress(ip), true, ip);
  }
  assert.equal(isPrivateAddress("8.8.8.8"), false);
  // Bounded concurrency: a queued lookup that outlives its budget gives up (handler answers TIMEOUT).
  const lim = createLimiter(1);
  const release = await lim.acquire(Date.now() + 1000);
  const queued = await lim.acquire(Date.now() + 20);
  assert.equal(queued, null);
  release();
});

test("9.1 ClaimBait: issuer has no home_domain -> treated as missing TOML, never proof of safety", () => {
  const f = clone(cbFx("canonical-usdc.json"));
  f.issuerAccount.home_domain = undefined;
  f.toml = null;
  const v = cb.scoreClaimableBalance(f);
  assert.ok(v.reasons.some((r) => r.signal === "tomlMissing" && r.points === cb.SCORE_WEIGHTS.tomlMissing));
  assert.notEqual(v.verdict, "SAFE");
});

test("9.1 ClaimBait: blocklist unavailable -> signal marked unavailable, never 'not listed'", () => {
  const f = clone(cbFx("lookalike-sol-pages-dev.json"));
  f.blocklist = { available: false, domains: [] };
  const v = cb.scoreClaimableBalance(f);
  assert.equal(v.blocklistStatus, "unavailable");
  const text = JSON.stringify(v.notes);
  assert.match(text, /unavailable/);
  assert.ok(!v.notes.some((n) => n.signal === "blocklist" && /^Not on the StellarExpert blocklist/.test(n.detail)));
});

test("9.1 ClaimBait: legitimate regulated asset with clawback enabled -> canonical issuer match overrides flag points", () => {
  const f = clone(cbFx("canonical-usdc.json"));
  f.issuerAccount.flags = { auth_required: true, auth_revocable: true, auth_clawback_enabled: true };
  const v = cb.scoreClaimableBalance(f);
  assert.equal(v.verdict, "SAFE");
  assert.equal(v.canonical, true);
  assert.ok(!v.reasons.some((r) => r.signal === "authFlags"));
  assert.ok(v.notes.some((n) => n.signal === "authFlags" && /not counted/.test(n.detail)));
});

test("9.1 ClaimBait: claimable balance for a liquidity pool share -> REVIEW, not scored as a token, no trustline offered", () => {
  const f = clone(cbFx("canonical-usdc.json"));
  f.balance.asset = "bd49bac056eea70d7eb95cfd693cf274e8969bc6f9789301e1b3926d05690502";
  const v = cb.scoreClaimableBalance(f);
  assert.equal(v.verdict, "REVIEW");
  assert.equal(v.assetKind, "pool_share");
  assert.match(v.reasons[0].detail, /Pool share asset, not scored as a token/);
  assert.equal(v.needsNewTrustline, false);
  const plan = cb.planBatchClaim({ verdicts: [v], selectedIds: [v.id], removeZeroBalanceSpamTrustlines: false, account: claimantAccount() });
  assert.ok(!plan.operations.some((o) => o.type === "changeTrust"));
});

test("9.1 ClaimBait (Day 2 note): custom-domain spam issuer that serves its own vouching stellar.toml -> score unchanged, drawer notes self-vouching", () => {
  const issuer = K();
  const f = clone(cbFx("canonical-usdc.json"));
  f.balance.asset = "GLDX:" + issuer;
  f.issuerAccount = { home_domain: "gldx-rewards.com", flags: { auth_required: false, auth_revocable: false, auth_clawback_enabled: false } };
  f.toml = { found: true, reason: null, currencies: [{ code: "GLDX", issuer }] };
  const v = cb.scoreClaimableBalance(f);
  // Spec 9.1 weights are unchanged: vouching adds nothing and removes nothing.
  assert.equal(v.score, 0);
  assert.equal(v.tomlStatus, "vouches");
  assert.ok(v.notes.some((n) => n.signal === "tomlSelfVouched" && /does not prove/.test(n.detail)));
  // Canonical issuers do not get the self-vouching caveat.
  const usdc = cb.scoreClaimableBalance(cbFx("canonical-usdc.json"));
  assert.ok(!usdc.notes.some((n) => n.signal === "tomlSelfVouched"));
  // A lookalike on a self-vouching custom domain is still flagged by the lookalike signal.
  const g = clone(f);
  g.balance.asset = "USDС:" + issuer; // Cyrillic Es
  g.toml = { found: true, reason: null, currencies: [{ code: "USDС", issuer }] };
  const lv = cb.scoreClaimableBalance(g);
  assert.ok(lv.reasons.some((r) => r.signal === "lookalikeTicker"));
});

// ---------------------------------------------------------------------------
// 9.2 PathAudit
// ---------------------------------------------------------------------------

test("9.2 PathAudit: quote moves before the ledger closes -> destMin 1% below / sendMax 1% above the audited quote", () => {
  assert.equal(applyLimit("100.0000000", "send"), "99.0000000");
  assert.equal(applyLimit("100.0000000", "receive"), "101.0000000");
  const acct = K();
  const send = buildPathPaymentTx({ network: "testnet", account: { accountId: acct, sequence: "10" }, mode: "send", sourceAsset: XLM, destinationAsset: USDC, amount: "100", destMin: applyLimit("50.0000000", "send"), path: [] });
  const d = decodeTx(send.xdr, "testnet");
  const op = d.operations.find((o) => o.type === "pathPaymentStrictSend");
  assert.equal(op.fields.destMin, "49.5000000");
  const recv = buildPathPaymentTx({ network: "testnet", account: { accountId: acct, sequence: "10" }, mode: "receive", sourceAsset: XLM, destinationAsset: USDC, amount: "10", sendMax: applyLimit("50.0000000", "receive"), path: [] });
  const op2 = decodeTx(recv.xdr, "testnet").operations.find((o) => o.type === "pathPaymentStrictReceive");
  assert.equal(op2.fields.sendMax, "50.5000000");
});

test("9.2 PathAudit: tripped limit is recorded as a FAILED_LIMIT receipt", () => {
  for (const name of ["mainnet-strict-send-under-destmin", "mainnet-strict-receive-over-sendmax"]) {
    let f;
    try { f = rcFx(name); } catch { continue; }
    const r = reconcileReceipt({ network: f.network, hash: f.hash, operations: f.operations, effects: f.effects, successful: f.transaction.successful, transaction: f.transaction, quoted: "1" });
    assert.equal(r.status, "FAILED_LIMIT");
    assert.equal(r.actual, null);
  }
});

test("9.2 PathAudit: destination lacks the trustline -> checked before building; changeTrust only when explicitly requested", async () => {
  const acct = K();
  const plain = buildPathPaymentTx({ network: "testnet", account: { accountId: acct, sequence: "10" }, mode: "send", sourceAsset: XLM, destinationAsset: USDC, amount: "10", destMin: "1", path: [] });
  assert.deepEqual(decodeTx(plain.xdr, "testnet").operations.map((o) => o.type), ["pathPaymentStrictSend"]);
  const withTrust = buildPathPaymentTx({ network: "testnet", account: { accountId: acct, sequence: "10" }, mode: "send", sourceAsset: XLM, destinationAsset: USDC, amount: "10", destMin: "1", path: [], changeTrustAsset: USDC });
  assert.deepEqual(decodeTx(withTrust.xdr, "testnet").operations.map((o) => o.type), ["changeTrust", "pathPaymentStrictSend"]);
});

test("9.2 PathAudit: path hops through other assets -> hops need no trustline, only source and destination", () => {
  const acct = K();
  const hop1 = { code: "AQUA", issuer: "GBNZILSTVQZ4R7IKQDGHYGY2QXL5QOFJYQMXPKWRRM5PAV7Y4M67AQUA" };
  const built = buildPathPaymentTx({ network: "mainnet", account: { accountId: acct, sequence: "10" }, mode: "send", sourceAsset: XLM, destinationAsset: USDC, amount: "10", destMin: "1", path: [hop1] });
  const ops = decodeTx(built.xdr, "mainnet").operations;
  assert.equal(ops.length, 1);
  assert.equal(ops[0].type, "pathPaymentStrictSend");
  assert.ok(!ops.some((o) => o.type === "changeTrust"));
});

test("9.2 PathAudit: fee surge -> max fee per operation comes from /fee_stats p90", async () => {
  const realFetch = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url) => {
    const u = String(url);
    seen.push(u);
    const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    if (u.includes("/fee_stats")) return json({ fee_charged: { p90: "2500" } });
    if (u.includes("/paths/")) return json({ _embedded: { records: [] } });
    if (u.includes("/order_book")) return json({ bids: [], asks: [] });
    if (u.includes("/liquidity_pools")) return json({ _embedded: { records: [] } });
    return new Response("{}", { status: 404 });
  };
  try {
    const r = await scanPathAudit("testnet", { mode: "send", sourceAsset: XLM, destinationAsset: USDC, amount: "10.0000000", accountId: "" });
    assert.equal(r.status, "ok");
    assert.equal(r.feeStroops, 2500);
    assert.ok(seen.some((u) => u.includes("/fee_stats")));
    const built = buildPathPaymentTx({ network: "testnet", account: { accountId: K(), sequence: "10" }, mode: "send", sourceAsset: XLM, destinationAsset: USDC, amount: "10", destMin: "1", path: [], feeStroops: r.feeStroops });
    assert.equal(decodeTx(built.xdr, "testnet").fee, "2500");
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("9.2 PathAudit: bad sequence after a retry -> reloading the account sequence before rebuilding fixes tx_bad_seq", async () => {
  const kp = Keypair.random();
  const stale = buildPathPaymentTx({ network: "testnet", account: { accountId: kp.publicKey(), sequence: "100" }, mode: "send", sourceAsset: XLM, destinationAsset: USDC, amount: "10", destMin: "1", path: [] });
  const fresh = buildPathPaymentTx({ network: "testnet", account: { accountId: kp.publicKey(), sequence: "101" }, mode: "send", sourceAsset: XLM, destinationAsset: USDC, amount: "10", destMin: "1", path: [] });
  assert.equal(decodeTx(stale.xdr, "testnet").sequence, "101");
  assert.equal(decodeTx(fresh.xdr, "testnet").sequence, "102");
  assert.notEqual(stale.hash, fresh.hash);
  // The UI reloads the account from Horizon right before building (source check).
  const view = readFileSync(new URL("../src/components/PathAuditView.jsx", import.meta.url), "utf8");
  const buildIdx = view.indexOf("buildPathPaymentTx(");
  assert.ok(buildIdx > 0);
  assert.ok(view.lastIndexOf("await getAccount(network, trimmedAccount)", buildIdx) > 0);
});

test("9.2 PathAudit: zero route -> empty records means noRoute, shown and never hidden", () => {
  const r = evaluateRoutes({ mode: "send", sourceAsset: XLM, destinationAsset: USDC, amount: "10", paths: [], mid: "0.2", orderBook: null });
  assert.equal(r.noRoute, true);
  assert.equal(r.best, null);
  assert.match(r.banner.text, /no route/i);
});

// ---------------------------------------------------------------------------
// 9.3 SignerCheck
// ---------------------------------------------------------------------------

function signerState({ master = 1, signers = [], low = 0, med = 1, high = 1 } = {}) {
  return { accountId: K(), sequence: "1000", masterWeight: master, signers, thresholds: { low, med, high }, flags: { auth_immutable: false } };
}

test("9.3 SignerCheck: pre-authorized transaction hash or hash(x) signer -> excluded from general weight totals", () => {
  const hashKey = StrKey.encodeSha256Hash(Buffer.alloc(32, 7));
  const preauth = StrKey.encodePreAuthTx(Buffer.alloc(32, 8));
  const s = signerState({ master: 1, signers: [{ key: hashKey, weight: 10, type: "sha256_hash" }, { key: preauth, weight: 10, type: "preauth_tx" }], high: 2 });
  const pm = permissionMatrix(s);
  assert.equal(pm.totalWeight, 1);
  assert.equal(pm.high.reachable, false);
});

test("9.3 SignerCheck: recovery slot passed by bumpSequence -> warn when account sequence is at or past seqNum", () => {
  const acct = K();
  const saved = readSignerState({ account_id: acct, sequence: "500", signers: [{ key: acct, weight: 1, type: "ed25519_public_key" }], thresholds: { low_threshold: 0, med_threshold: 1, high_threshold: 1 }, flags: {} });
  const rec = buildRecoveryTx({ network: "testnet", account: { accountId: acct, sequence: "500" }, savedState: saved, currentSequence: "500" });
  assert.equal(rec.minSeqNum, "500");
  assert.equal(rec.seqNum, "1000500");
  assert.equal(recoverySlotStatus("500", rec).status, "valid");
  assert.equal(recoverySlotStatus("1000499", rec).status, "valid");
  const passed = recoverySlotStatus("1000500", rec);
  assert.equal(passed.status, "passed");
  assert.equal(passed.valid, false);
  assert.match(passed.warning, /bumpSequence/);
  assert.equal(recoverySlotStatus("499", rec).status, "not_yet");
});

test("9.3 SignerCheck: several SetOptions in one transaction -> simulated in order, final state tested", () => {
  const acct = K();
  const a = K();
  const tx = new TransactionBuilder(new Account(acct, "100"), { fee: "100", networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.setOptions({ signer: { ed25519PublicKey: a, weight: 1 } }))
    .addOperation(Operation.setOptions({ highThreshold: 2 }))
    .addOperation(Operation.setOptions({ signer: { ed25519PublicKey: a, weight: 0 } }))
    .setTimeout(180)
    .build();
  const current = { ...signerState({ master: 1, high: 1 }), accountId: acct };
  const parsed = parseSetOptionsXdr(tx.toXDR(), "testnet", current);
  assert.equal(parsed.changes.length, 3);
  const sim = simulateSignerChange({ state: current, changes: parsed.changes });
  assert.equal(sim.verdict, "LOCKOUT");
  assert.equal(sim.signingAllowed, false);
});

test("9.3 SignerCheck: sponsored reserves or flag changes -> outside the lockout check, listed as not simulated", () => {
  const s = signerState({ master: 1, high: 1 });
  const r = simulateSignerChange({ state: s, changes: [{ type: "setFlags", flags: ["auth_immutable"] }] });
  assert.ok(r.warnings.some((w) => /Not simulated: sponsored reserves/.test(w)));
  assert.ok(r.warnings.some((w) => /flag changes are outside the lockout check/.test(w)));
  assert.ok(r.warnings.some((w) => /AUTH_IMMUTABLE cannot be undone/.test(w)));
});

// ---------------------------------------------------------------------------
// 9.4 Shared XDR layer
// ---------------------------------------------------------------------------

test("9.4 XDR layer: built envelopes are UNSIGNED and the inspector shows network, source, sequence and operations", () => {
  const { safe } = verdictsForPlan();
  const plan = cb.planBatchClaim({ verdicts: [safe], selectedIds: [safe.id], removeZeroBalanceSpamTrustlines: false, account: claimantAccount() });
  const built = buildBatchClaimTx({ network: "testnet", account: { accountId: claimantAccount().accountId, sequence: "77" }, plan });
  const parts = built.transactions || [built];
  const first = parts[0];
  const d = decodeTx(first.xdr, "testnet");
  assert.equal(d.signatures, 0);
  assert.equal(d.network, "testnet");
  const lines = describeTx(first.xdr, "testnet").join("\n");
  assert.match(lines, /Test SDF Network/);
  assert.match(lines, /unsigned/i);
});

test("9.4 XDR layer: paste-XDR mode decodes an external setOptions transaction and flags unsupported operations", () => {
  const acct = K();
  const tx = new TransactionBuilder(new Account(acct, "5"), { fee: "100", networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.setOptions({ masterWeight: 0 }))
    .addOperation(Operation.payment({ destination: K(), asset: Asset.native(), amount: "1" }))
    .setTimeout(60)
    .build();
  const parsed = parseSetOptionsXdr(tx.toXDR(), "testnet", { ...signerState(), accountId: acct });
  assert.deepEqual(parsed.changes, [{ type: "setMasterWeight", weight: 0 }]);
  assert.ok(parsed.unsupported.length >= 1);
});

// ---------------------------------------------------------------------------
// /api/* proxies (section 7 edge behaviour relied on by section 9)
// ---------------------------------------------------------------------------

function mockRes() {
  return {
    statusCode: 200, headers: {}, body: "",
    setHeader(k, v) { this.headers[k.toLowerCase()] = String(v); },
    getHeader(k) { return this.headers[k.toLowerCase()]; },
    end(b) { if (b !== undefined) this.body += b; },
    json() { return this.body ? JSON.parse(this.body) : null; },
  };
}

test("/api/toml: missing TOML is a 200 signal (found:false), invalid domain is 400, both without env vars", async () => {
  const res = mockRes();
  await toml({ method: "GET", query: { domain: "example.invalid" }, url: "/api/toml" }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().found, false);
  assert.ok(["FETCH_ERROR", "TIMEOUT", "NOT_FOUND"].includes(res.json().reason));
  const bad = mockRes();
  await toml({ method: "GET", query: {}, url: "/api/toml" }, bad);
  assert.equal(bad.statusCode, 400);
  assert.equal(bad.json().error.code, "INVALID_DOMAIN");
});
