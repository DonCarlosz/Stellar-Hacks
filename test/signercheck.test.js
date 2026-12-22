import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import {
  readSignerState, applyChanges, permissionMatrix, simulateSignerChange, changesFromProposal, parseSetOptionsXdr, recoveryChanges,
} from "../src/core/signercheck.js";
import { buildSetOptionsTx } from "../src/core/xdr.js";

const fx = (name) => JSON.parse(readFileSync(new URL("./fixtures/signercheck/" + name + ".json", import.meta.url))).account;
const K = () => Keypair.random().publicKey();

function state({ master = 1, signers = [], low = 0, med = 1, high = 1, accountId = K() } = {}) {
  return {
    accountId,
    sequence: "1000",
    masterWeight: master,
    signers: signers.map((s) => (typeof s === "number" ? { key: K(), weight: s, type: "ed25519_public_key" } : s)),
    thresholds: { low, med, high },
    flags: { auth_immutable: false },
  };
}

test("readSignerState reads live-shaped Horizon multisig fixtures", () => {
  const s = readSignerState(fx("testnet-multisig-2of2"));
  assert.equal(s.masterWeight, 1);
  assert.equal(s.signers.length, 1);
  assert.deepEqual(s.thresholds, { low: 2, med: 2, high: 2 });
  const m = readSignerState(fx("mainnet-multisig-master0"));
  assert.equal(m.masterWeight, 0);
  assert.equal(m.signers.length, 3);
  const pm = permissionMatrix(m);
  assert.equal(pm.totalWeight, 40);
  assert.equal(pm.high.reachable, true);
});

test("remove last co-signer and raise high above remaining weight -> LOCKOUT, signingAllowed false", () => {
  const s = readSignerState(fx("testnet-multisig-2of2"));
  const b = s.signers[0].key;
  const r = simulateSignerChange({ state: s, changes: [{ type: "setSigner", key: b, weight: 0 }, { type: "setThresholds", high: 3 }] });
  assert.equal(r.verdict, "LOCKOUT");
  assert.equal(r.signingAllowed, false);
  assert.equal(r.matrixAfter.totalWeight, 1);
  assert.equal(r.after.signers.length, 0);
  assert.ok(r.reasons[0].includes("below the high threshold"));
});

test("preset-style lock on 1-of-2: remove co-signer, raise high to 2 -> LOCKOUT", () => {
  const s = readSignerState(fx("testnet-multisig-1of2"));
  const r = simulateSignerChange({ state: s, changes: [{ type: "setSigner", key: s.signers[0].key, weight: 0 }, { type: "setThresholds", high: 2 }] });
  assert.equal(r.verdict, "LOCKOUT");
});

test("disable master with no other signer reaching high -> LOCKOUT", () => {
  const s = state({ master: 1, signers: [], high: 1 });
  const r = simulateSignerChange({ state: s, changes: [{ type: "setMasterWeight", weight: 0 }] });
  assert.equal(r.verdict, "LOCKOUT");
  assert.equal(r.signingAllowed, false);
  assert.ok(r.reasons.some((x) => x.includes("master key disabled")));
  // master disabled but a co-signer can still reach high -> not a lockout
  const s2 = state({ master: 1, signers: [1], high: 1 });
  assert.notEqual(simulateSignerChange({ state: s2, changes: [{ type: "setMasterWeight", weight: 0 }] }).verdict, "LOCKOUT");
});

test("no change -> OK", () => {
  const s = readSignerState(fx("testnet-multisig-2of2"));
  const r = simulateSignerChange({ state: s, changes: [] });
  assert.equal(r.verdict, "OK");
  assert.equal(r.noChange, true);
  assert.equal(r.signingAllowed, false);
  assert.ok(r.diff.every((d) => !d.changed));
  const same = simulateSignerChange({ state: s, proposed: s });
  assert.equal(same.verdict, "OK");
});

test("pair can no longer reach high -> NARROWED", () => {
  // master 1, A 1, B 1, C 1; high 2: any pair reaches 2. Raise high to 3: total 4 >= 3 but best pair is 2.
  const s = state({ master: 1, signers: [1, 1, 1], high: 2, med: 1 });
  const r = simulateSignerChange({ state: s, changes: [{ type: "setThresholds", high: 3 }] });
  assert.equal(r.verdict, "NARROWED");
  assert.equal(r.signingAllowed, true);
  assert.equal(r.matrixBefore.pairReachesHigh, true);
  assert.equal(r.matrixAfter.pairReachesHigh, false);
  assert.equal(r.matrixAfter.topPairWeight, 2);
});

test("preauth / hash(x) signers are excluded from totals", () => {
  const hashKey = StrKey.encodeSha256Hash(Buffer.alloc(32, 3));
  const preauth = StrKey.encodePreAuthTx(Buffer.alloc(32, 4));
  const s = state({ master: 1, signers: [{ key: hashKey, weight: 5, type: "sha256_hash" }, { key: preauth, weight: 5, type: "preauth_tx" }], high: 2 });
  const pm = permissionMatrix(s);
  assert.equal(pm.totalWeight, 1);
  assert.equal(pm.high.reachable, false);
  assert.equal(pm.excludedSigners.length, 2);
  const r = simulateSignerChange({ state: s, changes: [{ type: "setThresholds", med: 1 }] });
  assert.equal(r.matrixAfter.totalWeight, 1);
});

test("multiple SetOptions simulated in order", () => {
  const s = state({ master: 1, signers: [], high: 1 });
  const a = K();
  // add A weight 1, then raise high to 2 (ok), then remove A (lockout)
  const ok = simulateSignerChange({ state: s, changes: [{ type: "setSigner", key: a, weight: 1 }, { type: "setThresholds", high: 2 }] });
  assert.equal(ok.verdict, "OK");
  assert.equal(ok.matrixAfter.totalWeight, 2);
  const locked = simulateSignerChange({ state: s, changes: [
    { type: "setSigner", key: a, weight: 1 },
    { type: "setThresholds", high: 2 },
    { type: "setSigner", key: a, weight: 0 },
  ] });
  assert.equal(locked.verdict, "LOCKOUT");
  // order matters: remove before adding leaves A present
  const reordered = simulateSignerChange({ state: s, changes: [
    { type: "setSigner", key: a, weight: 0 },
    { type: "setThresholds", high: 2 },
    { type: "setSigner", key: a, weight: 1 },
  ] });
  assert.equal(reordered.verdict, "OK");
});

test("applyChanges does not mutate input; weight 0 removes; edits update", () => {
  const s = state({ master: 1, signers: [2], high: 1 });
  const snapshot = JSON.stringify(s);
  const k = s.signers[0].key;
  const n = applyChanges(s, [{ type: "setSigner", key: k, weight: 5 }]);
  assert.equal(n.signers[0].weight, 5);
  const gone = applyChanges(s, [{ type: "setSigner", key: k, weight: 0 }]);
  assert.equal(gone.signers.length, 0);
  assert.equal(JSON.stringify(s), snapshot);
});

test("weights and thresholds outside 0..255 are rejected", () => {
  const s = state();
  assert.throws(() => applyChanges(s, [{ type: "setMasterWeight", weight: 256 }]));
  assert.throws(() => applyChanges(s, [{ type: "setThresholds", high: -1 }]));
  assert.throws(() => applyChanges(s, [{ type: "setSigner", key: K(), weight: 1.5 }]));
});

test("threshold 0 is reachable; permission levels map to thresholds", () => {
  const s = state({ master: 0, signers: [], low: 0, med: 0, high: 0 });
  const pm = permissionMatrix(s);
  assert.equal(pm.low.reachable, true);
  assert.equal(pm.high.reachable, true);
});

test("diff marks changed fields and changesFromProposal round-trips", () => {
  const s = state({ master: 1, signers: [1, 1], high: 2, med: 2 });
  const p = { ...s, masterWeight: 2, thresholds: { ...s.thresholds, high: 3 } };
  const changes = changesFromProposal(s, p);
  assert.deepEqual(changes.map((c) => c.type).sort(), ["setMasterWeight", "setThresholds"]);
  const r = simulateSignerChange({ state: s, proposed: p });
  assert.equal(r.after.masterWeight, 2);
  assert.equal(r.after.thresholds.high, 3);
  const changed = r.diff.filter((d) => d.changed).map((d) => d.field);
  assert.deepEqual(changed, ["masterWeight", "highThreshold"]);
});

test("payments blocked warning when medium becomes unreachable without lockout", () => {
  const s = state({ master: 1, signers: [1], high: 1, med: 1 });
  const r = simulateSignerChange({ state: s, changes: [{ type: "setThresholds", med: 3 }] });
  assert.equal(r.verdict, "OK");
  assert.ok(r.warnings.some((w) => w.startsWith("Payments blocked")));
});

test("AUTH_IMMUTABLE set is warned", () => {
  const s = state();
  const r = simulateSignerChange({ state: s, changes: [{ type: "setFlags", flags: ["auth_immutable"] }] });
  assert.ok(r.warnings.some((w) => w.includes("AUTH_IMMUTABLE")));
  assert.equal(r.after.flags.auth_immutable, true);
});

test("parseSetOptionsXdr extracts changes in order and flags unsupported ops", () => {
  const s = state({ master: 1, signers: [1], high: 2 });
  const b = s.signers[0].key;
  const built = buildSetOptionsTx({
    network: "testnet",
    account: { accountId: s.accountId, sequence: s.sequence },
    changes: [{ type: "setSigner", key: b, weight: 0 }, { type: "setThresholds", high: 3 }, { type: "setMasterWeight", weight: 1 }],
  });
  const parsed = parseSetOptionsXdr(built.xdr, "testnet", s);
  assert.equal(parsed.source, s.accountId);
  assert.deepEqual(parsed.changes[0], { type: "setSigner", key: b, weight: 0, signerType: "ed25519_public_key" });
  assert.ok(parsed.changes.some((c) => c.type === "setThresholds" && c.high === 3));
  const r = simulateSignerChange({ state: s, changes: parsed.changes });
  assert.equal(r.verdict, "LOCKOUT");
  assert.throws(() => parseSetOptionsXdr("not-xdr", "testnet", s));
});

test("recoveryChanges restores saved signers and removes signers added later", () => {
  const s = state({ master: 1, signers: [1, 2], high: 2 });
  const added = K();
  const after = applyChanges(s, [{ type: "setSigner", key: s.signers[0].key, weight: 0 }, { type: "setSigner", key: added, weight: 1 }, { type: "setMasterWeight", weight: 3 }]);
  const ch = recoveryChanges(s, after);
  const restored = applyChanges(after, ch);
  assert.equal(restored.masterWeight, 1);
  assert.deepEqual(restored.signers.map((x) => [x.key, x.weight]).sort(), s.signers.map((x) => [x.key, x.weight]).sort());
});
