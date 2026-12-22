import test from "node:test";
import assert from "node:assert/strict";
import { Keypair, TransactionBuilder } from "@stellar/stellar-sdk";
import {
  checkNetworkMatch,
  connectFreighter,
  detectFreighter,
  normalizeWalletNetwork,
  signAndSubmit,
  signWithFreighter,
} from "../src/lib/freighter.js";
import { buildRecoveryTx, buildSetOptionsTx, decodeTx, describeTx } from "../src/core/xdr.js";
import { NETWORKS } from "../src/core/networks.js";

test("normalizeWalletNetwork maps PUBLIC/MAINNET, TESTNET and passphrases", () => {
  assert.equal(normalizeWalletNetwork("PUBLIC"), "mainnet");
  assert.equal(normalizeWalletNetwork("MAINNET"), "mainnet");
  assert.equal(normalizeWalletNetwork({ network: "TESTNET" }), "testnet");
  assert.equal(normalizeWalletNetwork({ networkPassphrase: NETWORKS.mainnet.passphrase }), "mainnet");
  assert.equal(normalizeWalletNetwork({ networkPassphrase: NETWORKS.testnet.passphrase }), "testnet");
  assert.equal(normalizeWalletNetwork("FUTURENET"), "unknown");
});

test("checkNetworkMatch blocks Mainnet wallet while app is on Testnet (5.10)", () => {
  const mismatch = checkNetworkMatch("PUBLIC", "testnet");
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.walletNetwork, "mainnet");
  assert.equal(mismatch.appNetwork, "testnet");
  assert.match(mismatch.message, /MAINNET.*TESTNET/i);

  const match = checkNetworkMatch("TESTNET", "testnet");
  assert.equal(match.ok, true);
  assert.equal(match.message, null);
});

test("detectFreighter and connectFreighter handle missing extension gracefully", async () => {
  const missingApi = { isConnected: async () => ({ isConnected: false }) };
  const det = await detectFreighter(missingApi);
  assert.equal(det.available, false);

  const conn = await connectFreighter(missingApi);
  assert.equal(conn.available, false);
  assert.equal(conn.connected, false);
  assert.match(conn.error, /Freighter extension not detected/i);
});

test("connectFreighter returns public key and normalized network when allowed", async () => {
  const kp = Keypair.random();
  const mockApi = {
    isConnected: async () => ({ isConnected: true }),
    requestAccess: async () => ({ address: kp.publicKey() }),
    getNetwork: async () => ({ network: "TESTNET", networkPassphrase: NETWORKS.testnet.passphrase }),
  };
  const conn = await connectFreighter(mockApi);
  assert.equal(conn.available, true);
  assert.equal(conn.connected, true);
  assert.equal(conn.address, kp.publicKey());
  assert.equal(conn.network, "testnet");
});

test("signWithFreighter refuses to call signTransaction on network mismatch", async () => {
  let signCalled = false;
  const kp = Keypair.random();
  const built = buildSetOptionsTx({
    network: "testnet",
    account: { accountId: kp.publicKey(), sequence: "100" },
    changes: [{ type: "setThresholds", low: 1 }],
  });
  const mismatchApi = {
    isConnected: async () => ({ isConnected: true }),
    getNetwork: async () => ({ network: "PUBLIC", networkPassphrase: NETWORKS.mainnet.passphrase }),
    signTransaction: async () => { signCalled = true; return { signedTxXdr: built.xdr, signerAddress: kp.publicKey() }; },
  };

  await assert.rejects(
    () => signWithFreighter({ xdr: built.xdr, network: "testnet", address: kp.publicKey() }, mismatchApi),
    (err) => err.code === "NETWORK_MISMATCH" && /MAINNET.*TESTNET/i.test(err.message)
  );
  assert.equal(signCalled, false, "signTransaction must not be called when networks do not match");
});

test("signAndSubmit signs on matching network, submits and returns Stellar Expert URL", async () => {
  const kp = Keypair.random();
  const built = buildSetOptionsTx({
    network: "testnet",
    account: { accountId: kp.publicKey(), sequence: "200" },
    changes: [{ type: "setThresholds", low: 2 }],
  });
  const mockApi = {
    isConnected: async () => ({ isConnected: true }),
    getNetwork: async () => ({ network: "TESTNET", networkPassphrase: NETWORKS.testnet.passphrase }),
    signTransaction: async (xdr, opts) => {
      assert.equal(opts.networkPassphrase, NETWORKS.testnet.passphrase);
      const tx = TransactionBuilder.fromXDR(xdr, opts.networkPassphrase);
      tx.sign(kp);
      return { signedTxXdr: tx.toXDR(), signerAddress: kp.publicKey() };
    },
  };
  let submittedXdr = null;
  const fakeHash = "a".repeat(64);
  const res = await signAndSubmit({
    xdr: built.xdr,
    network: "testnet",
    address: kp.publicKey(),
    submitFn: async (net, xdr) => {
      assert.equal(net, "testnet");
      submittedXdr = xdr;
      return { hash: fakeHash, ledger: 123456, successful: true };
    },
  }, mockApi);

  assert.equal(res.hash, fakeHash);
  assert.equal(res.ledger, 123456);
  assert.equal(res.explorerUrl, "https://stellar.expert/explorer/testnet/tx/" + fakeHash);
  assert.equal(decodeTx(submittedXdr, "testnet").signatures, 1);
});

test("describeTx reflects signed offline recovery envelope signature count", () => {
  const kp = Keypair.random();
  const savedState = {
    accountId: kp.publicKey(),
    sequence: "500",
    masterWeight: 1,
    signers: [],
    thresholds: { low: 0, med: 1, high: 1 },
    flags: { auth_immutable: false },
  };
  const rec = buildRecoveryTx({
    network: "testnet",
    account: { accountId: kp.publicKey(), sequence: "500" },
    savedState,
    currentSequence: "500",
  });
  const unsignedLines = describeTx(rec.xdr, "testnet");
  assert.ok(unsignedLines.some((l) => l.includes("signatures 0")));
  assert.ok(unsignedLines.some((l) => l.includes("unsigned recovery envelope")));

  const tx = TransactionBuilder.fromXDR(rec.xdr, NETWORKS.testnet.passphrase);
  tx.sign(kp);
  const signedLines = describeTx(tx.toXDR(), "testnet");
  assert.ok(signedLines.some((l) => l.includes("signatures 1")));
  assert.ok(signedLines.some((l) => l.includes("signed recovery envelope (1 signature)")));
});
