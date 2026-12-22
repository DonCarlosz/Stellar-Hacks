#!/usr/bin/env node
// End-to-end Testnet proof harness for Kestrel (spec section 10).
// Runs all three guards (ClaimBait, PathAudit, SignerCheck) with ephemeral
// in-memory keys only, submits real Testnet transactions, and writes public
// addresses, tx hashes and receipts to testnet-proof.json.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { TransactionBuilder } from "@stellar/stellar-sdk";
import { NETWORKS, explorerTxUrl } from "../src/core/networks.js";
import {
  getAccount,
  getClaimableBalances,
  getOrderBook,
  getStrictSendPaths,
  getTransactionDetails,
  submitTransaction,
} from "../src/core/horizon.js";
import { planBatchClaim, scoreClaimableBalance } from "../src/core/claimbait.js";
import { applyLimit, evaluateRoutes, midRate, reconcileReceipt } from "../src/core/pathaudit.js";
import { readSignerState, simulateSignerChange } from "../src/core/signercheck.js";
import {
  buildBatchClaimTx,
  buildPathPaymentTx,
  buildRecoveryTx,
  buildSetOptionsTx,
} from "../src/core/xdr.js";
import { seedTestnet, writeProofFiles } from "./seed-testnet.mjs";

const NETWORK = "testnet";
const PASSPHRASE = NETWORKS.testnet.passphrase;

function signXdrInMemory(unsignedXdr, keypairs) {
  const tx = TransactionBuilder.fromXDR(unsignedXdr, PASSPHRASE);
  tx.sign(...keypairs);
  return tx.toXDR();
}

async function runDemo() {
  console.log("=== Kestrel Testnet Demo (ephemeral keys, zero secrets) ===\n");
  const { seed, keys } = await seedTestnet();

  // -------------------------------------------------------------------------
  // Guard 01: ClaimBait — scan claimant, leave spam unclaimed, claim safe USDC
  // -------------------------------------------------------------------------
  console.log("\n[01 ClaimBait] Scanning claimant pending balances...");
  const claimantAcct = await getAccount(NETWORK, keys.claimant.publicKey());
  const pending = await getClaimableBalances(NETWORK, keys.claimant.publicKey());
  const issuerDomains = {
    [keys.legitIssuer.publicKey()]: "demo-usdc.example",
    [keys.spamIssuerSol.publicKey()]: "sol-airdrop.pages.dev",
    [keys.spamIssuerWharf.publicKey()]: "wharf-claim.pages.dev",
  };
  const verdicts = pending.map((cb) => {
    const [, issuer] = String(cb.asset || "").split(":");
    const isLegit = issuer === keys.legitIssuer.publicKey();
    return scoreClaimableBalance({
      network: NETWORK,
      balance: cb,
      claimant: keys.claimant.publicKey(),
      claimantAccount: claimantAcct,
      issuerAccount: issuer ? { home_domain: issuerDomains[issuer] || "" } : null,
      toml: isLegit
        ? { found: true, currencies: [{ code: "USDC", issuer }] }
        : { found: false, currencies: [] },
      blocklist: { available: true, domains: [] },
    });
  });

  const safeRows = verdicts.filter((v) => v.verdict === "SAFE" && v.claimable);
  const spamRows = verdicts.filter((v) => v.verdict === "SPAM");
  if (safeRows.length === 0) throw new Error("ClaimBait demo expected at least 1 SAFE claimable balance");

  const claimPlan = planBatchClaim({
    verdicts,
    selectedIds: safeRows.map((v) => v.id),
    removeZeroBalanceSpamTrustlines: false,
    account: { ...claimantAcct, accountId: keys.claimant.publicKey() },
  });
  const claimBuilt = buildBatchClaimTx({
    network: NETWORK,
    account: { accountId: keys.claimant.publicKey(), sequence: claimantAcct.sequence },
    plan: claimPlan,
  });
  const signedClaimXdr = signXdrInMemory(claimBuilt.xdr, [keys.claimant]);
  const claimSub = await submitTransaction(NETWORK, signedClaimXdr);
  console.log("  ClaimBait SAFE batch claim submitted:", claimSub.hash);
  console.log("  Left unclaimed (SPAM):", spamRows.map((r) => r.code).join(", "));

  // -------------------------------------------------------------------------
  // Guard 02: PathAudit — compare small vs large size, execute swap & reconcile
  // -------------------------------------------------------------------------
  console.log("\n[02 PathAudit] Auditing XLM -> USDC routes at small (10 XLM) and large (5,000 XLM) sizes...");
  const sourceAsset = { code: "XLM" };
  const destAsset = { code: "USDC", issuer: keys.legitIssuer.publicKey() };
  const [orderBook, smallPaths, largePaths] = await Promise.all([
    getOrderBook(NETWORK, sourceAsset, destAsset),
    getStrictSendPaths(NETWORK, { sourceAsset, sourceAmount: "10", destinationAssets: [destAsset] }),
    getStrictSendPaths(NETWORK, { sourceAsset, sourceAmount: "5000", destinationAssets: [destAsset] }),
  ]);
  const mid = midRate(orderBook);
  const smallAudit = evaluateRoutes({ mode: "send", sourceAsset, destinationAsset: destAsset, amount: "10", paths: smallPaths, mid, orderBook });
  const largeAudit = evaluateRoutes({ mode: "send", sourceAsset, destinationAsset: destAsset, amount: "5000", paths: largePaths, mid, orderBook });
  if (!smallAudit.best) throw new Error("PathAudit demo found no executable route for 10 XLM -> USDC");

  const destMin = applyLimit(smallAudit.best.destinationAmount, "send", 100); // 1% slippage
  const swapperAcct = await getAccount(NETWORK, keys.claimant.publicKey());
  const swapBuilt = buildPathPaymentTx({
    network: NETWORK,
    account: { accountId: keys.claimant.publicKey(), sequence: swapperAcct.sequence },
    mode: "send",
    sourceAsset,
    destinationAsset: destAsset,
    amount: "10",
    destMin,
    path: smallAudit.best.path,
    destination: keys.claimant.publicKey(),
  });
  const signedSwapXdr = signXdrInMemory(swapBuilt.xdr, [keys.claimant]);
  const swapSub = await submitTransaction(NETWORK, signedSwapXdr);
  const swapDetails = await getTransactionDetails(NETWORK, swapSub.hash);
  const receipt = reconcileReceipt({
    network: NETWORK,
    mode: "send",
    hash: swapSub.hash,
    quoted: smallAudit.best.destinationAmount,
    size: "10",
    route: smallAudit.best.pathLabel,
    transaction: swapDetails.transaction,
    operations: swapDetails.operations,
    effects: swapDetails.effects,
    successful: swapDetails.transaction.successful,
  });
  console.log("  PathAudit swap submitted:", swapSub.hash);
  console.log("  Receipt:", receipt.status, "quoted=" + receipt.quoted, "actual=" + receipt.actual, "deltaBps=" + receipt.deltaBps);

  // -------------------------------------------------------------------------
  // Guard 03: SignerCheck — recovery envelope, lockout BLOCKED, safe setOptions
  // -------------------------------------------------------------------------
  console.log("\n[03 SignerCheck] Reading multisig state, building recovery envelope & testing lockout...");
  const msAcct = await getAccount(NETWORK, keys.multisig.publicKey());
  const msState = readSignerState(msAcct);

  // 3a. Pre-signed recovery envelope (kept unsigned; record hash & preconditions).
  const recovery = buildRecoveryTx({
    network: NETWORK,
    account: { accountId: keys.multisig.publicKey(), sequence: msState.sequence },
    savedState: msState,
    currentSequence: msState.sequence,
  });
  console.log("  Recovery envelope built (unsigned): hash=" + recovery.hash + " minSeqNum=" + recovery.minSeqNum + " seqNum=" + recovery.seqNum);

  // 3b. Lockout proposal: remove both co-signers and raise high threshold to 3 (master weight is 1 -> LOCKOUT).
  const lockoutProposal = [
    { type: "setSigner", key: keys.cosignerA.publicKey(), weight: 0 },
    { type: "setSigner", key: keys.cosignerB.publicKey(), weight: 0 },
    { type: "setThresholds", high: 3 },
  ];
  const lockoutSim = simulateSignerChange({ state: msState, changes: lockoutProposal });
  if (lockoutSim.verdict !== "LOCKOUT" || lockoutSim.signingAllowed !== false) {
    throw new Error("Expected LOCKOUT verdict for lockout proposal, got " + lockoutSim.verdict);
  }
  console.log("  Lockout proposal verdict: " + lockoutSim.verdict + " (BLOCKED / not submitted)");

  // 3c. Safe setOptions change: raise low threshold from 0 to 1 (signed by master + cosignerA = weight 2 >= high 2).
  const safeChanges = [{ type: "setThresholds", low: 1 }];
  const safeSim = simulateSignerChange({ state: msState, changes: safeChanges });
  if (!safeSim.signingAllowed) throw new Error("Expected safe setOptions proposal to be allowed");
  const safeBuilt = buildSetOptionsTx({
    network: NETWORK,
    account: { accountId: keys.multisig.publicKey(), sequence: msState.sequence },
    changes: safeChanges,
  });
  const signedSetOptionsXdr = signXdrInMemory(safeBuilt.xdr, [keys.multisig, keys.cosignerA]);
  const setOptionsSub = await submitTransaction(NETWORK, signedSetOptionsXdr);
  console.log("  Safe setOptions submitted:", setOptionsSub.hash);

  // -------------------------------------------------------------------------
  // Write testnet-proof.json (public keys, hashes, receipts only)
  // -------------------------------------------------------------------------
  const proof = {
    generatedAt: new Date().toISOString(),
    network: NETWORK,
    seed,
    demo: {
      claimbait: {
        claimant: keys.claimant.publicKey(),
        claimedAssets: safeRows.map((r) => r.code),
        leftUnclaimedSpam: spamRows.map((r) => ({ code: r.code, verdict: r.verdict, score: r.score })),
        hash: claimSub.hash,
        ledger: claimSub.ledger,
        successful: claimSub.successful,
        explorerUrl: explorerTxUrl(NETWORK, claimSub.hash),
      },
      pathaudit: {
        swapper: keys.claimant.publicKey(),
        smallAudit: {
          sizeXlm: "10",
          bestRoute: smallAudit.best.pathLabel,
          quotedUsdc: smallAudit.best.destinationAmount,
          impactPct: smallAudit.best.impactPct,
          verdict: smallAudit.best.verdict,
        },
        largeAudit: {
          sizeXlm: "5000",
          noRoute: largeAudit.noRoute,
          bestVerdict: largeAudit.routes[0] ? largeAudit.routes[0].verdict : "NO_ROUTE",
          impactPct: largeAudit.routes[0] ? largeAudit.routes[0].impactPct : null,
        },
        destMin,
        hash: swapSub.hash,
        ledger: swapSub.ledger,
        successful: swapSub.successful,
        explorerUrl: explorerTxUrl(NETWORK, swapSub.hash),
        receipt,
      },
      signercheck: {
        multisig: keys.multisig.publicKey(),
        recoveryEnvelope: {
          hash: recovery.hash,
          minSeqNum: recovery.minSeqNum,
          seqNum: recovery.seqNum,
          submitted: false,
        },
        lockoutProposal: {
          verdict: lockoutSim.verdict,
          signingAllowed: lockoutSim.signingAllowed,
          status: "BLOCKED / not submitted",
          reasons: lockoutSim.reasons,
        },
        safeSetOptions: {
          verdict: safeSim.verdict,
          hash: setOptionsSub.hash,
          ledger: setOptionsSub.ledger,
          successful: setOptionsSub.successful,
          explorerUrl: explorerTxUrl(NETWORK, setOptionsSub.hash),
        },
      },
    },
  };

  writeProofFiles(proof);

  console.log("\n=== Testnet Proof Summary (README table) ===");
  console.log("| Guard | Action | Status | Tx Hash |");
  console.log("|---|---|---|---|");
  console.log("| 01 ClaimBait | Safe batch claim (USDC; SOL/WHARF left unclaimed) | CONFIRMED | " + claimSub.hash + " |");
  console.log("| 02 PathAudit | Strict-send 10 XLM -> USDC (destMin=" + destMin + ", delta=" + receipt.deltaBps + " bps) | " + receipt.status + " | " + swapSub.hash + " |");
  console.log("| 03 SignerCheck | Lockout proposal (remove co-signers, high=3) | BLOCKED / not submitted | — |");
  console.log("| 03 SignerCheck | Safe setOptions (low threshold 0 -> 1, 2-of-3 signed) | CONFIRMED | " + setOptionsSub.hash + " |");
  console.log("\nWrote testnet-proof.json and public/testnet-proof.json (public data only).");
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  runDemo().catch((err) => {
    console.error("demo:testnet failed:", err && err.message ? err.message : err);
    process.exit(1);
  });
}
