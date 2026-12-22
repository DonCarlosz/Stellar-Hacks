import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Account, Keypair, TransactionBuilder, Networks } from "@stellar/stellar-sdk";
import { scoreClaimableBalance, planBatchClaim } from "../src/core/claimbait.js";
import { buildBatchClaimTx, decodeTx, describeTx } from "../src/core/xdr.js";

const fx = (name) => JSON.parse(readFileSync(new URL("./fixtures/claimbait/" + name, import.meta.url), "utf8"));
const clone = (o) => JSON.parse(JSON.stringify(o));
const USDC = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
const SOURCE = "GA2CET3JJEEQAKONGB3EGLSKF7HO2VUULUHTFGJLBTSAYVXFWDLINYWH";

function scenario({ usdcTrusted = false } = {}) {
  const safeFx = clone(fx("canonical-usdc.json"));
  if (usdcTrusted) safeFx.claimantAccount.balances.push({ asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: USDC, balance: "3.0000000" });
  const safe = scoreClaimableBalance(safeFx);
  const spam = scoreClaimableBalance(fx("lookalike-sol-pages-dev.json"));
  const review = scoreClaimableBalance(fx("claimable-xlm-token.json"));
  const balances = [{ asset_type: "native", balance: "207.5458154" }];
  if (usdcTrusted) balances.push({ asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: USDC, balance: "3.0000000" });
  balances.push({ asset_type: "credit_alphanum4", asset_code: "SOL", asset_issuer: spam.issuer, balance: "0.0000000" });
  const account = { accountId: SOURCE, sequence: "1096255195626864640", balances, subentry_count: 7, num_sponsoring: 0, num_sponsored: 0 };
  return { safe, spam, review, account };
}

test("batch claim XDR: changeTrust only for missing trustlines, then claimClaimableBalance; 180 s timebounds; no signatures", () => {
  const { safe, spam, review, account } = scenario();
  const plan = planBatchClaim({ verdicts: [safe, spam, review], selectedIds: [safe.id, review.id], removeZeroBalanceSpamTrustlines: false, account });
  const built = buildBatchClaimTx({ network: "mainnet", account, plan });
  assert.equal(typeof built.xdr, "string");
  assert.match(built.hash, /^[0-9a-f]{64}$/);
  const d = decodeTx(built.xdr, "mainnet");
  assert.deepEqual(d, built.decoded);
  assert.equal(d.network, "mainnet");
  assert.equal(d.source, SOURCE);
  assert.equal(d.signatures, 0);
  assert.equal(Number(d.sequence), Number(account.sequence) + 1);
  assert.deepEqual(d.operations.map((o) => o.type), ["changeTrust", "claimClaimableBalance", "changeTrust", "claimClaimableBalance"]);
  assert.equal(d.operations[1].fields.balanceId, safe.id);
  assert.equal(d.operations[3].fields.balanceId, review.id);
  assert.ok(d.timebounds);
  assert.ok(Math.abs(Number(d.timebounds.minTime) - Math.floor(Date.now() / 1000)) <= 5);
  assert.equal(Number(d.timebounds.maxTime) - Number(d.timebounds.minTime), 180);
  assert.equal(d.fee, "400"); // 100 stroops per op x 4 ops
  // envelope really has zero signatures
  assert.equal(TransactionBuilder.fromXDR(built.xdr, Networks.PUBLIC).signatures.length, 0);
});

test("batch claim XDR: existing trustline -> claim only", () => {
  const { safe, account } = scenario({ usdcTrusted: true });
  const plan = planBatchClaim({ verdicts: [safe], selectedIds: [safe.id], removeZeroBalanceSpamTrustlines: false, account });
  const d = buildBatchClaimTx({ network: "mainnet", account, plan }).decoded;
  assert.deepEqual(d.operations.map((o) => o.type), ["claimClaimableBalance"]);
});

test("batch claim XDR: cleanup adds changeTrust limit 0 for zero-balance spam trustline", () => {
  const { safe, spam, account } = scenario();
  const plan = planBatchClaim({ verdicts: [safe, spam], selectedIds: [safe.id], removeZeroBalanceSpamTrustlines: true, account });
  const d = buildBatchClaimTx({ network: "mainnet", account, plan }).decoded;
  assert.deepEqual(d.operations.map((o) => o.type), ["changeTrust", "claimClaimableBalance", "changeTrust"]);
  assert.match(d.operations[2].fields.limit, /^0(\.0+)?$/);
  assert.equal(plan.reserveDeltaXlm, "0.0000000");
});

test("batch claim XDR: testnet passphrase, SDK Account input, custom timeout", () => {
  const { safe, account } = scenario();
  const plan = planBatchClaim({ verdicts: [safe], selectedIds: [safe.id], removeZeroBalanceSpamTrustlines: false, account });
  const sdkAccount = new Account(SOURCE, "55");
  const built = buildBatchClaimTx({ network: "testnet", account: sdkAccount, plan, timeoutSec: 180 });
  assert.equal(built.decoded.network, "testnet");
  assert.equal(built.decoded.sequence, "56");
  const main = buildBatchClaimTx({ network: "mainnet", account: sdkAccount, plan });
  assert.notEqual(main.hash, built.hash);
  // Without a network hint the envelope cannot reveal its passphrase; the caller passes the selected network.
  assert.equal(decodeTx(built.xdr, "testnet").network, "testnet");
});

test("batch claim XDR: split plans produce one envelope per part with consecutive sequences", () => {
  const base = fx("lookalike-sol-pages-dev.json");
  const verdicts = [];
  for (let i = 0; i < 60; i++) {
    const f = clone(base);
    f.balance.id = i.toString(16).padStart(64, "0");
    f.balance.asset = "SPAM" + i + ":" + Keypair.random().publicKey();
    verdicts.push(scoreClaimableBalance(f));
  }
  const account = { accountId: SOURCE, sequence: "10", balances: [{ asset_type: "native", balance: "1000" }], subentry_count: 0 };
  const plan = planBatchClaim({ verdicts, selectedIds: verdicts.map((v) => v.id), removeZeroBalanceSpamTrustlines: false, account });
  const built = buildBatchClaimTx({ network: "testnet", account, plan });
  assert.equal(built.transactions.length, plan.transactions.length);
  assert.ok(built.transactions.length >= 2);
  built.transactions.forEach((p, i) => {
    assert.ok(p.decoded.operations.length <= 100);
    assert.equal(p.decoded.sequence, String(11 + i));
    assert.equal(p.decoded.signatures, 0);
  });
  assert.equal(built.xdr, built.transactions[0].xdr);
});

test("batch claim XDR: rejects empty plans and unknown networks", () => {
  const { account } = scenario();
  assert.throws(() => buildBatchClaimTx({ network: "mainnet", account, plan: { operations: [] } }));
  assert.throws(() => buildBatchClaimTx({ network: "futurenet", account, plan: { operations: [{ type: "claimClaimableBalance", balanceId: "00000000" + "ab".repeat(32) }] } }));
});

test("describeTx: inspector lines show network passphrase, source, operations, ops, fee, reserve delta and UNSIGNED note", () => {
  const { safe, spam, account } = scenario();
  const plan = planBatchClaim({ verdicts: [safe, spam], selectedIds: [safe.id], removeZeroBalanceSpamTrustlines: true, account });
  const built = buildBatchClaimTx({ network: "mainnet", account, plan });
  const lines = describeTx(built.xdr, "mainnet", { reserveDeltaXlm: plan.reserveDeltaXlm, plan });
  const text = lines.join("\n");
  assert.match(text, /Public Global Stellar Network ; September 2015/);
  assert.match(text, new RegExp("source: " + SOURCE));
  assert.match(text, /1\. changeTrust {2}USDC:/);
  assert.match(text, /limit=max/);
  assert.match(text, /2\. claimClaimableBalance {2}00000000/);
  assert.match(text, /3\. changeTrust {2}SOL:.*limit=0/);
  assert.match(text, /ops 3 · fee 300 stroops/);
  assert.match(text, /reserve delta \+0\.0000000 XLM/);
  assert.match(text, /signatures 0/);
  assert.match(text, /left unclaimed \(no reject operation exists\): SOL/);
  assert.match(text, /unsigned/);
  assert.match(text, /window 180 s/);
});
