import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair, TransactionBuilder, Networks } from "@stellar/stellar-sdk";
import { buildSetOptionsTx, buildRecoveryTx, decodeTx, describeTx } from "../src/core/xdr.js";
import { readSignerState, applyChanges } from "../src/core/signercheck.js";

const acct = Keypair.random().publicKey();
const A = Keypair.random().publicKey();
const B = Keypair.random().publicKey();

const saved = readSignerState({
  account_id: acct,
  sequence: "123456789",
  signers: [
    { key: acct, weight: 1, type: "ed25519_public_key" },
    { key: A, weight: 1, type: "ed25519_public_key" },
    { key: B, weight: 2, type: "ed25519_public_key" },
  ],
  thresholds: { low_threshold: 1, med_threshold: 2, high_threshold: 3 },
  flags: {},
});

test("proposal XDR contains the expected setOptions fields, 180 s window, unsigned", () => {
  const r = buildSetOptionsTx({
    network: "testnet",
    account: { accountId: acct, sequence: "500" },
    changes: [
      { type: "setSigner", key: B, weight: 0 },
      { type: "setMasterWeight", weight: 2 },
      { type: "setThresholds", low: 1, med: 2, high: 4 },
    ],
  });
  const d = decodeTx(r.xdr, "testnet");
  assert.equal(d.network, "testnet");
  assert.equal(d.source, acct);
  assert.equal(d.sequence, "501");
  assert.equal(d.signatures, 0);
  assert.equal(Number(d.timebounds.maxTime) - Number(d.timebounds.minTime), 180);
  assert.deepEqual(d.operations.map((o) => o.type), ["setOptions", "setOptions"]);
  const signer = JSON.parse(d.operations[0].fields.signer);
  assert.equal(signer.ed25519PublicKey, B);
  assert.equal(signer.weight, 0);
  const f = d.operations[1].fields;
  assert.equal(f.masterWeight, "2");
  assert.equal(f.highThreshold, "4");
  assert.equal(f.medThreshold, "2");
  assert.equal(d.fee, "200");
  assert.match(r.hash, /^[0-9a-f]{64}$/);
  const lines = describeTx(r.xdr, "testnet").join("\n");
  assert.ok(lines.includes("signer=" + B + " weight=0 (removes signer)"));
  assert.ok(lines.includes("highThreshold=4"));
});

test("setOptions builder rejects empty changes and out-of-range values", () => {
  assert.throws(() => buildSetOptionsTx({ network: "testnet", account: { accountId: acct, sequence: "1" }, changes: [] }));
  assert.throws(() => buildSetOptionsTx({ network: "testnet", account: { accountId: acct, sequence: "1" }, changes: [{ type: "setMasterWeight", weight: 300 }] }));
});

test("recovery XDR decodes with minSeqNum = current sequence and seqNum > minSeqNum", () => {
  const r = buildRecoveryTx({ network: "testnet", account: { accountId: acct }, savedState: saved, currentSequence: saved.sequence });
  assert.equal(r.minSeqNum, "123456789");
  assert.equal(r.seqNum, String(123456789 + 1000000));
  const d = decodeTx(r.xdr, "testnet");
  assert.equal(d.preconditions.minSeqNum, "123456789");
  assert.equal(d.sequence, r.seqNum);
  assert.ok(BigInt(d.sequence) > BigInt(d.preconditions.minSeqNum));
  assert.equal(d.signatures, 0);
  assert.equal(d.source, acct);
  assert.equal(d.timebounds.maxTime, "0");
  // restores master, thresholds and both co-signers
  const ops = TransactionBuilder.fromXDR(r.xdr, Networks.TESTNET).operations;
  assert.ok(ops.every((o) => o.type === "setOptions"));
  assert.ok(ops.some((o) => o.masterWeight === 1 && o.highThreshold === 3 && o.medThreshold === 2 && o.lowThreshold === 1));
  const restored = ops.filter((o) => o.signer).map((o) => [o.signer.ed25519PublicKey, o.signer.weight]);
  assert.deepEqual(restored, [[A, 1], [B, 2]]);
  const lines = describeTx(r.xdr, "testnet").join("\n");
  assert.ok(lines.includes("minSeqNum 123456789"));
  assert.ok(lines.includes("unsigned recovery envelope"));
});

test("recovery removes signers the proposed change adds and restores removed ones", () => {
  const C = Keypair.random().publicKey();
  const after = applyChanges(saved, [{ type: "setSigner", key: B, weight: 0 }, { type: "setSigner", key: C, weight: 1 }]);
  const r = buildRecoveryTx({ network: "mainnet", account: { accountId: acct }, savedState: saved, currentSequence: "77", fromState: after, validityWindow: 5000 });
  assert.equal(r.minSeqNum, "77");
  assert.equal(r.seqNum, "5077");
  const ops = TransactionBuilder.fromXDR(r.xdr, Networks.PUBLIC).operations;
  const signers = ops.filter((o) => o.signer).map((o) => [o.signer.ed25519PublicKey, o.signer.weight]);
  assert.deepEqual(signers, [[A, 1], [B, 2], [C, 0]]);
  assert.equal(decodeTx(r.xdr, "mainnet").network, "mainnet");
});

test("recovery rejects invalid window", () => {
  assert.throws(() => buildRecoveryTx({ network: "testnet", account: { accountId: acct }, savedState: saved, currentSequence: "1", validityWindow: 0 }));
});
