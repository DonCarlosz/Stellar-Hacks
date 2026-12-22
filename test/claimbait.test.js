import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import * as cb from "../src/core/claimbait.js";

const fx = (name) => JSON.parse(readFileSync(new URL("./fixtures/claimbait/" + name, import.meta.url), "utf8"));
const clone = (o) => JSON.parse(JSON.stringify(o));
const USDC = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";

test("required cases: canonical USDC -> SAFE", () => {
  const v = cb.scoreClaimableBalance(fx("canonical-usdc.json"));
  assert.equal(v.verdict, "SAFE");
  assert.equal(v.canonical, true);
  assert.equal(v.code, "USDC");
  assert.equal(v.issuer, USDC);
  assert.equal(v.homeDomain, "circle.com");
  assert.equal(v.tomlStatus, "vouches");
  assert.ok(v.reasons.some((r) => r.signal === "canonicalIssuer"));
  // auth_revocable on the canonical issuer is not counted
  assert.ok(!v.reasons.some((r) => r.signal === "authFlags"));
});

test("required cases: lookalike SOL on *.pages.dev with no TOML -> SPAM", () => {
  const v = cb.scoreClaimableBalance(fx("lookalike-sol-pages-dev.json"));
  assert.equal(v.verdict, "SPAM");
  assert.ok(v.score >= 45);
  const signals = v.reasons.map((r) => r.signal);
  assert.ok(signals.includes("freeHostingDomain"));
  assert.ok(signals.includes("tomlMissing"));
  assert.ok(signals.includes("authFlags"));
  assert.equal(v.blocklistStatus, "not_listed");
  assert.ok(v.notes.some((n) => /blocklist alone/.test(n.detail)));
  assert.equal(v.needsNewTrustline, true);
  assert.equal(v.reserveDeltaXlm, "0.5000000");
  assert.equal(v.id.length, 72);
});

test("required cases: TOML issuer mismatch -> SPAM", () => {
  const v = cb.scoreClaimableBalance(fx("toml-issuer-mismatch.json"));
  assert.equal(v.verdict, "SPAM");
  assert.equal(v.tomlStatus, "issuer_mismatch");
  const m = v.reasons.find((r) => r.signal === "issuerMismatch");
  assert.equal(m.points, 40);
});

test("required cases: blocklisted domain -> SPAM", () => {
  const v = cb.scoreClaimableBalance(fx("blocklisted-domain.json"));
  assert.equal(v.verdict, "SPAM");
  assert.equal(v.blocklistStatus, "listed");
  assert.equal(v.reasons.find((r) => r.signal === "blocklisted").points, 40);
});

test("required cases: claimable 'XLM' token -> REVIEW", () => {
  const v = cb.scoreClaimableBalance(fx("claimable-xlm-token.json"));
  assert.equal(v.verdict, "REVIEW");
  assert.equal(v.score, 35);
  assert.equal(v.reasons.find((r) => r.signal === "lookalikeTicker").points, 35);
});

test("required cases: predicate expired -> claimable false", () => {
  const v = cb.scoreClaimableBalance(fx("predicate-expired.json"));
  assert.equal(v.claimable, false);
  assert.match(v.notClaimableReason, /expired/);
});

test("lookalike detection: edit distance 1, unicode homoglyphs, case; exact tickers are not lookalikes", () => {
  assert.equal(cb.lookalikeTicker("USDCC", false).kind, "edit1");
  assert.equal(cb.lookalikeTicker("USC", false).kind, "edit1");
  assert.equal(cb.lookalikeTicker("usd\u0441", false).kind, "homoglyph"); // Cyrillic es
  assert.equal(cb.lookalikeTicker("\u0410QUA", false).kind, "homoglyph"); // Cyrillic A
  assert.equal(cb.lookalikeTicker("yXLM", false), null);
  assert.equal(cb.lookalikeTicker("USDC", false), null);
  assert.equal(cb.lookalikeTicker("xlm", false).kind, "native");
  assert.equal(cb.lookalikeTicker("XLM", true), null);
  assert.equal(cb.lookalikeTicker("SOL", false), null);
  assert.equal(cb.levenshtein("kitten", "sitting"), 3);
});

test("native XLM claimable balance is SAFE and needs no trustline", () => {
  const f = clone(fx("canonical-usdc.json"));
  f.balance.asset = "native";
  const v = cb.scoreClaimableBalance(f);
  assert.equal(v.verdict, "SAFE");
  assert.equal(v.assetKind, "native");
  assert.equal(v.needsNewTrustline, false);
});

test("pool share claimable balance is REVIEW and offers no trustline", () => {
  const f = clone(fx("canonical-usdc.json"));
  f.balance.asset = "ab".repeat(32);
  const v = cb.scoreClaimableBalance(f);
  assert.equal(v.verdict, "REVIEW");
  assert.equal(v.assetKind, "pool_share");
  assert.equal(v.needsNewTrustline, false);
  assert.match(v.reasons[0].detail, /Pool share/);
});

test("issuer without home_domain is treated as missing TOML", () => {
  const f = clone(fx("canonical-usdc.json"));
  f.issuerAccount = { flags: {} };
  f.toml = null;
  const v = cb.scoreClaimableBalance(f);
  assert.equal(v.tomlStatus, "no_domain");
  assert.equal(v.reasons.find((r) => r.signal === "tomlMissing").points, 20);
  assert.notEqual(v.verdict, "SAFE");
});

test("TOML that loads but does not list the asset adds 25", () => {
  const v = cb.scoreClaimableBalance(fx("predicate-expired.json"));
  assert.equal(v.tomlStatus, "does_not_vouch");
  assert.equal(v.reasons.find((r) => r.signal === "tomlDoesNotVouch").points, 25);
  assert.equal(v.verdict, "REVIEW");
});

test("canonical issuer without a vouching TOML is not forced SAFE", () => {
  const f = clone(fx("canonical-usdc.json"));
  f.toml = { found: false, reason: "TIMEOUT", currencies: [] };
  const v = cb.scoreClaimableBalance(f);
  assert.equal(v.canonical, false);
  assert.equal(v.verdict, "REVIEW");
});

test("blocklist unavailable is reported as unavailable, never as not listed", () => {
  const f = clone(fx("lookalike-sol-pages-dev.json"));
  f.blocklist = { available: false, domains: [] };
  const v = cb.scoreClaimableBalance(f);
  assert.equal(v.blocklistStatus, "unavailable");
  assert.ok(v.notes.some((n) => /unavailable/.test(n.detail)));
  assert.ok(!v.notes.some((n) => /^Not on the StellarExpert/.test(n.detail)));
});

test("free-hosting suffixes", () => {
  for (const d of ["a.pages.dev", "x.vercel.app", "y.netlify.app", "z.workers.dev", "u.github.io", "PAGES.DEV"]) assert.ok(cb.isFreeHostingDomain(d), d);
  assert.equal(cb.isFreeHostingDomain("notpages.dev"), null);
  assert.equal(cb.isFreeHostingDomain("circle.com"), null);
  assert.equal(cb.isFreeHostingDomain(null), null);
});

test("existing trustline means no new reserve; trustline balance reported", () => {
  const f = clone(fx("lookalike-sol-pages-dev.json"));
  f.claimantAccount.balances.push({ asset_type: "credit_alphanum4", asset_code: "SOL", asset_issuer: f.balance.asset.split(":")[1], balance: "0.0000000" });
  const v = cb.scoreClaimableBalance(f);
  assert.equal(v.hasTrustline, true);
  assert.equal(v.trustlineBalance, "0.0000000");
  assert.equal(v.needsNewTrustline, false);
  assert.equal(v.reserveDeltaXlm, "0.0000000");
});

test("predicates: and/or/not, future abs_before, rel_before, not a claimant", () => {
  const now = Date.parse("2026-12-22T12:00:00Z");
  assert.equal(cb.evaluatePredicate({ unconditional: true }, now).ok, true);
  assert.equal(cb.evaluatePredicate({ abs_before: "2027-01-01T00:00:00Z" }, now).ok, true);
  assert.equal(cb.evaluatePredicate({ not: { abs_before: "2027-01-01T00:00:00Z" } }, now).ok, false);
  assert.equal(cb.evaluatePredicate({ and: [{ unconditional: true }, { abs_before: "2020-01-01T00:00:00Z" }] }, now).ok, false);
  assert.equal(cb.evaluatePredicate({ or: [{ abs_before: "2020-01-01T00:00:00Z" }, { unconditional: true }] }, now).ok, true);
  const created = Date.parse("2026-12-22T11:00:00Z");
  assert.equal(cb.evaluatePredicate({ rel_before: "7200" }, now, created).ok, true);
  assert.equal(cb.evaluatePredicate({ rel_before: "60" }, now, created).ok, false);

  const f = clone(fx("canonical-usdc.json"));
  f.balance.claimants = [{ destination: Keypair.random().publicKey(), predicate: { unconditional: true } }];
  const v = cb.scoreClaimableBalance(f);
  assert.equal(v.claimable, false);
  assert.match(v.notClaimableReason, /not a claimant/);
});

test("evaluateClaimables sorts SPAM, REVIEW, SAFE", () => {
  const rows = cb.evaluateClaimables([
    fx("canonical-usdc.json"), fx("claimable-xlm-token.json"), fx("lookalike-sol-pages-dev.json"), fx("blocklisted-domain.json"),
  ]);
  assert.deepEqual(rows.map((r) => r.verdict), ["SPAM", "SPAM", "REVIEW", "SAFE"]);
});

// ---------------------------------------------------------------------------
// planBatchClaim
// ---------------------------------------------------------------------------

function verdictsForPlan() {
  const safe = cb.scoreClaimableBalance(fx("canonical-usdc.json"));
  const spamFx = fx("lookalike-sol-pages-dev.json");
  const spam = cb.scoreClaimableBalance(spamFx);
  const spam2fx = clone(spamFx);
  spam2fx.balance.id = "77777777777777777777777777777777777777777777777777777777777777aa";
  const spam2 = cb.scoreClaimableBalance(spam2fx); // same SOL asset, second balance
  const review = cb.scoreClaimableBalance(fx("claimable-xlm-token.json"));
  const expired = cb.scoreClaimableBalance(fx("predicate-expired.json"));
  return { safe, spam, spam2, review, expired };
}

const claimantAccount = (extra = []) => ({
  accountId: "GA2CET3JJEEQAKONGB3EGLSKF7HO2VUULUHTFGJLBTSAYVXFWDLINYWH",
  balances: [{ asset_type: "native", balance: "207.5458154", selling_liabilities: "0.0000000" }, ...extra],
  subentry_count: 7, num_sponsoring: 0, num_sponsored: 0,
});

test("planBatchClaim: SAFE USDC without trustline -> changeTrust open then claim", () => {
  const { safe, spam } = verdictsForPlan();
  const plan = cb.planBatchClaim({ verdicts: [safe, spam], selectedIds: [safe.id], removeZeroBalanceSpamTrustlines: false, account: claimantAccount() });
  assert.deepEqual(plan.operations.map((o) => o.type + ":" + (o.purpose || "")), ["changeTrust:open", "claimClaimableBalance:"]);
  assert.equal(plan.selectedCount, 1);
  assert.equal(plan.opCount, 2);
  assert.equal(plan.newTrustlines, 1);
  assert.equal(plan.reserveDeltaXlm, "0.5000000");
  assert.equal(plan.feeStroops, 200);
  assert.equal(plan.blocked, false);
  assert.deepEqual(plan.warnings, []);
  assert.deepEqual(plan.leftUnclaimed.map((x) => x.code), ["SOL"]);
});

test("planBatchClaim: existing trustline -> no changeTrust", () => {
  const f = clone(fx("canonical-usdc.json"));
  f.claimantAccount.balances.push({ asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: USDC, balance: "1.0000000" });
  const safe = cb.scoreClaimableBalance(f);
  const plan = cb.planBatchClaim({ verdicts: [safe], selectedIds: [safe.id], removeZeroBalanceSpamTrustlines: false, account: claimantAccount([{ asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: USDC, balance: "1.0000000" }]) });
  assert.deepEqual(plan.operations.map((o) => o.type), ["claimClaimableBalance"]);
  assert.equal(plan.reserveDeltaXlm, "0.0000000");
});

test("planBatchClaim: two balances of the same asset open only one trustline; SPAM/REVIEW selection warns", () => {
  const { spam, spam2, review } = verdictsForPlan();
  const plan = cb.planBatchClaim({ verdicts: [spam, spam2, review], selectedIds: [spam.id, spam2.id, review.id], removeZeroBalanceSpamTrustlines: false, account: claimantAccount() });
  assert.equal(plan.newTrustlines, 2);
  assert.equal(plan.operations.filter((o) => o.type === "changeTrust").length, 2);
  assert.equal(plan.opCount, 5);
  assert.equal(plan.warnings.filter((w) => /SPAM and was explicitly selected/.test(w)).length, 2);
  assert.ok(plan.warnings.some((w) => /REVIEW and was explicitly selected/.test(w)));
});

test("planBatchClaim: unclaimable (expired) selections are skipped with a warning", () => {
  const { expired } = verdictsForPlan();
  const plan = cb.planBatchClaim({ verdicts: [expired], selectedIds: [expired.id], removeZeroBalanceSpamTrustlines: false, account: claimantAccount() });
  assert.equal(plan.selectedCount, 0);
  assert.equal(plan.opCount, 0);
  assert.ok(plan.warnings.some((w) => /cannot be claimed now/.test(w)));
  assert.equal(plan.blocked, true);
});

test("planBatchClaim: cleanup removes only existing zero-balance spam trustlines without liabilities", () => {
  const { safe, spam, review } = verdictsForPlan();
  const solIssuer = spam.issuer;
  const acct = claimantAccount([
    { asset_type: "credit_alphanum4", asset_code: "SOL", asset_issuer: solIssuer, balance: "0.0000000", buying_liabilities: "0.0000000", selling_liabilities: "0.0000000" },
    { asset_type: "credit_alphanum12", asset_code: "XLM", asset_issuer: review.issuer, balance: "0.0000000" },
  ]);
  const plan = cb.planBatchClaim({ verdicts: [safe, spam, review], selectedIds: [safe.id], removeZeroBalanceSpamTrustlines: true, account: acct });
  const removes = plan.operations.filter((o) => o.purpose === "remove");
  assert.equal(removes.length, 1);
  assert.equal(removes[0].asset.code, "SOL");
  assert.equal(removes[0].limit, "0");
  assert.equal(plan.operations.at(-1).purpose, "remove");
  assert.equal(plan.reserveDeltaXlm, "0.0000000"); // +0.5 USDC trustline, -0.5 SOL trustline
  assert.equal(plan.removedTrustlines, 1);

  // non-zero balance: not removed
  const acct2 = claimantAccount([{ asset_type: "credit_alphanum4", asset_code: "SOL", asset_issuer: solIssuer, balance: "0.0000001" }]);
  const p2 = cb.planBatchClaim({ verdicts: [safe, spam], selectedIds: [safe.id], removeZeroBalanceSpamTrustlines: true, account: acct2 });
  assert.equal(p2.removedTrustlines, 0);
  // liabilities: not removed
  const acct3 = claimantAccount([{ asset_type: "credit_alphanum4", asset_code: "SOL", asset_issuer: solIssuer, balance: "0.0000000", selling_liabilities: "1.0000000" }]);
  const p3 = cb.planBatchClaim({ verdicts: [safe, spam], selectedIds: [safe.id], removeZeroBalanceSpamTrustlines: true, account: acct3 });
  assert.equal(p3.removedTrustlines, 0);
  // spam selected for claim: its trustline is not removed
  const p4 = cb.planBatchClaim({ verdicts: [spam], selectedIds: [spam.id], removeZeroBalanceSpamTrustlines: true, account: acct });
  assert.equal(p4.removedTrustlines, 0);
  // cleanup off: never removed
  const p5 = cb.planBatchClaim({ verdicts: [safe, spam], selectedIds: [safe.id], removeZeroBalanceSpamTrustlines: false, account: acct });
  assert.equal(p5.removedTrustlines, 0);
});

test("planBatchClaim: low spendable XLM blocks the batch", () => {
  const { safe } = verdictsForPlan();
  const poor = { accountId: "G...", balances: [{ asset_type: "native", balance: "4.0000000" }], subentry_count: 7, num_sponsoring: 0, num_sponsored: 0 };
  assert.equal(cb.spendableXlmStroops(poor), 0n);
  const plan = cb.planBatchClaim({ verdicts: [safe], selectedIds: [safe.id], removeZeroBalanceSpamTrustlines: false, account: poor });
  assert.equal(plan.blocked, true);
  assert.match(plan.blockers[0], /Not enough spendable XLM for 1 new trustline/);
  // sponsoring raises the minimum balance; being sponsored lowers it
  assert.equal(cb.spendableXlmStroops({ balances: [{ asset_type: "native", balance: "10" }], subentry_count: 0, num_sponsoring: 2 }), 80000000n);
  assert.equal(cb.spendableXlmStroops({ balances: [{ asset_type: "native", balance: "10", selling_liabilities: "1" }], subentry_count: 0, num_sponsored: 1 }), 85000000n);
});

test("planBatchClaim: more than 100 operations split into transactions, pairs kept together", () => {
  const base = fx("lookalike-sol-pages-dev.json");
  const inputs = [];
  for (let i = 0; i < 60; i++) {
    const f = clone(base);
    f.balance.id = i.toString(16).padStart(64, "0");
    f.balance.asset = "SPAM" + i + ":" + Keypair.random().publicKey();
    inputs.push(f);
  }
  const verdicts = cb.evaluateClaimables(inputs);
  const plan = cb.planBatchClaim({ verdicts, selectedIds: verdicts.map((v) => v.id), removeZeroBalanceSpamTrustlines: false, account: { balances: [{ asset_type: "native", balance: "1000" }], subentry_count: 0 } });
  assert.equal(plan.opCount, 120);
  assert.ok(plan.transactions.length >= 2);
  for (const tx of plan.transactions) assert.ok(tx.operations.length <= 100);
  assert.equal(plan.transactions.reduce((s, t) => s + t.operations.length, 0), 120);
  for (const tx of plan.transactions) {
    tx.operations.forEach((op, i) => {
      if (op.type === "changeTrust") assert.equal(tx.operations[i + 1] && tx.operations[i + 1].type, "claimClaimableBalance");
    });
    assert.notEqual(tx.operations[0].type, "claimClaimableBalance", "a claim must not be separated from its opening changeTrust");
  }
});
