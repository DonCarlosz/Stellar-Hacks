import { test } from "node:test";
import assert from "node:assert/strict";
import { Account, Asset, Keypair, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { NETWORKS } from "../src/core/networks.js";
import * as horizon from "../src/core/horizon.js";
import * as claimbait from "../src/core/claimbait.js";
import * as pathaudit from "../src/core/pathaudit.js";
import * as signercheck from "../src/core/signercheck.js";
import * as xdr from "../src/core/xdr.js";

test("networks: public constants", () => {
  assert.equal(NETWORKS.mainnet.horizon, "https://horizon.stellar.org");
  assert.equal(NETWORKS.mainnet.passphrase, Networks.PUBLIC);
  assert.equal(NETWORKS.testnet.horizon, "https://horizon-testnet.stellar.org");
  assert.equal(NETWORKS.testnet.passphrase, Networks.TESTNET);
  assert.equal(NETWORKS.testnet.friendbot, "https://friendbot.stellar.org");
});

test("horizon: exports and URL selection", () => {
  for (const fn of ["horizonUrl", "getAccount", "getClaimableBalances", "getStrictSendPaths", "getStrictReceivePaths", "getOrderBook", "getLiquidityPool", "getFeeStats", "getTransactionOps", "getTransactionEffects", "submitTransaction"]) {
    assert.equal(typeof horizon[fn], "function", fn);
  }
  assert.equal(horizon.horizonUrl("testnet"), "https://horizon-testnet.stellar.org");
  assert.throws(() => horizon.horizonUrl("futurenet"));
  assert.deepEqual(horizon.assetParams({ code: "XLM", issuer: null }, "selling"), { selling_asset_type: "native" });
  assert.deepEqual(horizon.assetParams({ code: "USDC", issuer: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN" }), {
    asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
  });
});

test("claimbait: exports, balance id normalization, verdict thresholds", () => {
  for (const fn of ["normalizeBalanceId", "scoreClaimableBalance", "evaluateClaimables", "planBatchClaim"]) {
    assert.equal(typeof claimbait[fn], "function", fn);
  }
  assert.ok(Array.isArray(claimbait.CANONICAL_ASSETS));
  assert.equal(typeof claimbait.SCORE_WEIGHTS, "object");
  const hex = "ab".repeat(32);
  assert.equal(claimbait.normalizeBalanceId(hex), "00000000" + hex);
  assert.equal(claimbait.normalizeBalanceId("00000000" + hex.toUpperCase()), "00000000" + hex);
  assert.throws(() => claimbait.normalizeBalanceId("xyz"));
  assert.equal(claimbait.verdictForScore(0), "SAFE");
  assert.equal(claimbait.verdictForScore(19), "SAFE");
  assert.equal(claimbait.verdictForScore(20), "REVIEW");
  assert.equal(claimbait.verdictForScore(44), "REVIEW");
  assert.equal(claimbait.verdictForScore(45), "SPAM");
  assert.deepEqual(claimbait.splitAsset("USDC:GABC"), { code: "USDC", issuer: "GABC" });
});

test("pathaudit: stroop math and mid rate", () => {
  for (const fn of ["toStroops", "fromStroops", "midRate", "evaluateRoutes", "applyLimit", "reconcileReceipt"]) {
    assert.equal(typeof pathaudit[fn], "function", fn);
  }
  assert.equal(pathaudit.toStroops("1.5"), 15000000n);
  assert.equal(pathaudit.toStroops("0.0000001"), 1n);
  assert.equal(pathaudit.fromStroops(15000000n), "1.5000000");
  assert.equal(pathaudit.fromStroops(1n), "0.0000001");
  assert.throws(() => pathaudit.toStroops("1.00000001"));
  assert.throws(() => pathaudit.toStroops("abc"));
  assert.equal(pathaudit.midRate({ bids: [{ price: "0.20" }], asks: [{ price: "0.30" }] }), "0.2500000");
  assert.equal(pathaudit.midRate({ bids: [{ price_r: { n: 1, d: 4 } }], asks: [] }), "0.2500000");
  assert.equal(pathaudit.midRate({ bids: [], asks: [] }), null);
});

test("signercheck: readSignerState", () => {
  for (const fn of ["readSignerState", "applyChanges", "permissionMatrix", "simulateSignerChange", "parseSetOptionsXdr"]) {
    assert.equal(typeof signercheck[fn], "function", fn);
  }
  const id = Keypair.random().publicKey();
  const other = Keypair.random().publicKey();
  const s = signercheck.readSignerState({
    account_id: id,
    sequence: "123",
    signers: [{ key: id, weight: 1, type: "ed25519_public_key" }, { key: other, weight: 2, type: "ed25519_public_key" }],
    thresholds: { low_threshold: 0, med_threshold: 1, high_threshold: 2 },
    flags: { auth_immutable: false },
  });
  assert.equal(s.masterWeight, 1);
  assert.equal(s.signers.length, 1);
  assert.equal(s.signers[0].key, other);
  assert.deepEqual(s.thresholds, { low: 0, med: 1, high: 2 });
});

test("xdr: decodeTx reads an unsigned envelope", () => {
  for (const fn of ["buildBatchClaimTx", "buildPathPaymentTx", "buildSetOptionsTx", "buildRecoveryTx", "decodeTx", "describeTx"]) {
    assert.equal(typeof xdr[fn], "function", fn);
  }
  const kp = Keypair.random(); // ephemeral, in memory only
  const account = new Account(kp.publicKey(), "41");
  const tx = new TransactionBuilder(account, { fee: "100", networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.payment({ destination: Keypair.random().publicKey(), asset: Asset.native(), amount: "1" }))
    .setTimeout(180)
    .build();
  const d = xdr.decodeTx(tx.toXDR(), "testnet");
  assert.equal(d.network, "testnet");
  assert.equal(d.source, kp.publicKey());
  assert.equal(d.sequence, "42");
  assert.equal(d.signatures, 0);
  assert.equal(d.operations.length, 1);
  assert.equal(d.operations[0].type, "payment");
  assert.ok(d.timebounds);
});
