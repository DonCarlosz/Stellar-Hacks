import test from "node:test";
import assert from "node:assert/strict";
import { Keypair, Account, TransactionBuilder, Operation, Networks, StrKey } from "@stellar/stellar-sdk";
import { evaluatePredicate, planBatchClaim } from "../src/core/claimbait.js";
import { applyLimit } from "../src/core/pathaudit.js";
import { scanPathAudit } from "../src/lib/pathauditScan.js";
import {
  MAX_SIGNERS,
  isValidSignerKey,
  simulateSignerChange,
  parseSetOptionsXdr,
} from "../src/core/signercheck.js";
import { buildPathPaymentTx, buildSetOptionsTx, setOptionsOpsForChanges } from "../src/core/xdr.js";
import { isPrivateAddress, fetchStellarToml } from "../server/lib/safeFetch.js";

test("ClaimBait evaluatePredicate handles INT64_MAX abs_before_epoch without Date RangeError", () => {
  const r = evaluatePredicate({ abs_before_epoch: "9223372036854775807" }, Date.now(), Date.now());
  assert.equal(r.ok, true);
  assert.equal(r.known, true);
  assert.match(r.detail, /far future/i);

  const past = evaluatePredicate({ abs_before_epoch: "-9223372036854775808" }, Date.now(), Date.now());
  assert.equal(past.ok, false);
  assert.equal(past.known, true);
});

test("ClaimBait planBatchClaim skips removing spam trustline when another balance of same asset is selected", () => {
  const issuer = Keypair.random().publicKey();
  const id1 = "00000000" + "a".repeat(64);
  const id2 = "00000000" + "b".repeat(64);
  const account = {
    subentry_count: 1,
    num_sponsoring: 0,
    num_sponsored: 0,
    balances: [
      { asset_type: "native", balance: "100.0000000", selling_liabilities: "0.0000000" },
      { asset_type: "credit_alphanum4", asset_code: "SCAM", asset_issuer: issuer, balance: "0.0000000", buying_liabilities: "0.0000000", selling_liabilities: "0.0000000" },
    ],
  };
  const verdicts = [
    { id: id1, code: "SCAM", issuer, assetKind: "credit", verdict: "SPAM", claimable: true, hasTrustline: true },
    { id: id2, code: "SCAM", issuer, assetKind: "credit", verdict: "SPAM", claimable: true, hasTrustline: true },
  ];
  const plan = planBatchClaim({
    verdicts,
    selectedIds: [id1],
    account,
    removeZeroBalanceSpamTrustlines: true,
  });
  // Must NOT emit changeTrust limit=0 for SCAM because id1 is being claimed into that trustline.
  const removeOps = plan.operations.filter((o) => o.type === "changeTrust" && o.limit === "0");
  assert.equal(removeOps.length, 0);
  assert.equal(plan.removedTrustlines, 0);
});

test("PathAudit applyLimit uses exact BigInt floor/ceil and rejects non-finite tolerance", () => {
  assert.equal(applyLimit("0.0000001", "send", 100), "0.0000000");
  assert.equal(applyLimit("0.0000001", "receive", 100), "0.0000002");
  assert.equal(applyLimit("10.0000001", "send", 0), "10.0000001");
  assert.equal(applyLimit("10.0000001", "receive", 0), "10.0000001");
  assert.throws(() => applyLimit("10", "send", NaN), /tolerance/i);
  assert.throws(() => applyLimit("10", "send", Infinity), /tolerance/i);
});

test("PathAudit scanPathAudit and buildPathPaymentTx reject same-asset swaps", async () => {
  const res = await scanPathAudit("testnet", {
    mode: "send",
    sourceAsset: { code: "XLM", issuer: null },
    destinationAsset: { code: "XLM", issuer: null },
    amount: "10.0000000",
    accountId: "",
  });
  assert.equal(res.status, "invalid");
  assert.match(res.message, /differ/i);

  const kp = Keypair.random();
  assert.throws(() => buildPathPaymentTx({
    network: "testnet",
    account: { accountId: kp.publicKey(), sequence: "1" },
    mode: "send",
    sourceAsset: { code: "XLM", issuer: null },
    destinationAsset: { code: "XLM", issuer: null },
    amount: "10.0000000",
    destMin: "9.9000000",
    path: [],
  }), /differ/i);
});

test("SignerCheck validates X/T key CRC16 checksums", () => {
  const bytes = new Uint8Array(32).fill(9);
  const validX = StrKey.encodeSha256Hash(bytes);
  const validT = StrKey.encodePreAuthTx(bytes);
  const badX = validX.slice(0, -1) + (validX.endsWith("A") ? "B" : "A");
  const badT = validT.slice(0, -1) + (validT.endsWith("A") ? "B" : "A");
  assert.equal(isValidSignerKey(validX), true);
  assert.equal(isValidSignerKey(validT), true);
  assert.equal(isValidSignerKey(badX), false);
  assert.equal(isValidSignerKey(badT), false);
});

test("SignerCheck enforces Stellar 20-signer protocol limit", () => {
  const acct = Keypair.random().publicKey();
  const baseSigners = Array.from({ length: MAX_SIGNERS }, () => ({
    key: Keypair.random().publicKey(),
    weight: 1,
    type: "ed25519_public_key",
  }));
  const state = {
    accountId: acct,
    sequence: "10",
    masterWeight: 1,
    signers: baseSigners,
    thresholds: { low: 1, med: 1, high: 1 },
    flags: { auth_immutable: false },
  };
  const extra = Keypair.random().publicKey();
  const sim = simulateSignerChange({
    state,
    changes: [{ type: "setSigner", key: extra, weight: 1 }],
  });
  assert.equal(sim.tooManySigners, true);
  assert.equal(sim.signingAllowed, false);
  assert.ok(sim.reasons.some((r) => /op_too_many_signers|at most 20/i.test(r)));
});

test("SignerCheck parseSetOptionsXdr decodes sha256_hash and preauth_tx signers without Node Buffer", () => {
  const kp = Keypair.random();
  const hashBytes = new Uint8Array(32).fill(0xab);
  const tx = new TransactionBuilder(new Account(kp.publicKey(), "10"), {
    fee: "100",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(Operation.setOptions({ signer: { sha256Hash: hashBytes, weight: 2 } }))
    .setTimeout(60)
    .build();
  const parsed = parseSetOptionsXdr(tx.toXDR(), "testnet", { accountId: kp.publicKey(), signers: [] });
  assert.equal(parsed.changes.length, 1);
  assert.equal(parsed.changes[0].key, StrKey.encodeSha256Hash(hashBytes));
  assert.equal(parsed.changes[0].signerType, "sha256_hash");
});

test("SignerCheck parseSetOptionsXdr detects wrong-network signed XDR", () => {
  const kp = Keypair.random();
  const mainnetTx = new TransactionBuilder(new Account(kp.publicKey(), "10"), {
    fee: "100",
    networkPassphrase: Networks.PUBLIC,
  })
    .addOperation(Operation.setOptions({ highThreshold: 2 }))
    .setTimeout(60)
    .build();
  mainnetTx.sign(kp);
  const parsed = parseSetOptionsXdr(mainnetTx.toXDR(), "testnet", { accountId: kp.publicKey(), signers: [] });
  assert.equal(parsed.signatureNetwork, "mainnet");
  assert.equal(parsed.networkMismatch, true);
});

test("XDR setOptionsOpsForChanges maps master key setSigner to masterWeight and caps ops at 100", () => {
  const kp = Keypair.random();
  const ops = setOptionsOpsForChanges([{ type: "setSigner", key: kp.publicKey(), weight: 3 }], kp.publicKey());
  assert.deepEqual(ops, [{ masterWeight: 3 }]);

  const tooMany = Array.from({ length: 101 }, () => ({
    type: "setSigner",
    key: Keypair.random().publicKey(),
    weight: 1,
  }));
  assert.throws(() => buildSetOptionsTx({
    network: "testnet",
    account: { accountId: kp.publicKey(), sequence: "1" },
    changes: tooMany,
  }), /at most 100/i);
});

test("safeFetch SSRF guard blocks expanded IPv6-mapped IPv4, zone IDs, RFC 5737, and trailing-dot localhost", async () => {
  assert.equal(isPrivateAddress("0:0:0:0:0:ffff:127.0.0.1"), true);
  assert.equal(isPrivateAddress("0:0:0:0:0:ffff:7f00:1"), true);
  assert.equal(isPrivateAddress("::ffff:169.254.169.254"), true);
  assert.equal(isPrivateAddress("fe80::1%eth0"), true);
  assert.equal(isPrivateAddress("192.0.2.1"), true);
  assert.equal(isPrivateAddress("8.8.8.8"), false);

  const res = await fetchStellarToml("localhost.", { timeoutMs: 1000 });
  assert.equal(res.ok, false);
  assert.equal(res.reason, "BLOCKED");
});
