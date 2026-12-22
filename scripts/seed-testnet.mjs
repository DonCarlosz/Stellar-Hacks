#!/usr/bin/env node
// Ephemeral Testnet seed script for Kestrel (spec section 10).
// Creates Keypair.random() accounts in memory, funds via Friendbot, sets up
// demo conditions for all three guards (ClaimBait, PathAudit, SignerCheck),
// and writes ONLY public keys and public metadata to testnet-proof.json.
// Never prints, logs or writes any secret key.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  Account,
  Asset,
  Claimant,
  Keypair,
  LiquidityPoolAsset,
  LiquidityPoolFeeV18,
  Operation,
  TransactionBuilder,
  getLiquidityPoolId,
} from "@stellar/stellar-sdk";
import { NETWORKS } from "../src/core/networks.js";
import { getAccount, submitTransaction } from "../src/core/horizon.js";

const NETWORK = "testnet";
const PASSPHRASE = NETWORKS.testnet.passphrase;
const FRIENDBOT = NETWORKS.testnet.friendbot;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function fundFriendbot(publicKey, retries = 3) {
  let lastErr;
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fetch(FRIENDBOT + "/?addr=" + encodeURIComponent(publicKey));
      if (res.ok) return;
      const body = await res.text().catch(() => "");
      if (res.status === 400 && body.includes("createAccountAlreadyExist")) return;
      lastErr = new Error("Friendbot HTTP " + res.status + ": " + body.slice(0, 160));
    } catch (err) {
      lastErr = err;
    }
    await sleep(1200 * (i + 1));
  }
  throw lastErr;
}

async function buildSignSubmit(sourceKeypair, operations, extraSigners = []) {
  const acct = await getAccount(NETWORK, sourceKeypair.publicKey());
  if (!acct) throw new Error("Account not funded on testnet: " + sourceKeypair.publicKey());
  const source = new Account(acct.account_id, acct.sequence);
  const tb = new TransactionBuilder(source, { fee: "1000", networkPassphrase: PASSPHRASE });
  for (const op of operations) tb.addOperation(op);
  tb.setTimeout(180);
  const tx = tb.build();
  tx.sign(sourceKeypair, ...extraSigners);
  return submitTransaction(NETWORK, tx.toXDR());
}

export function writeProofFiles(data) {
  const json = JSON.stringify(data, null, 2) + "\n";
  // Defensive guard: refuse to write if a Stellar secret seed pattern ever appeared.
  if (/\bS[A-Z2-7]{55}\b/.test(json)) {
    throw new Error("Refusing to write proof file: secret seed pattern detected");
  }
  const rootPath = path.join(ROOT, "testnet-proof.json");
  fs.writeFileSync(rootPath, json, "utf8");
  const publicDir = path.join(ROOT, "public");
  if (!fs.existsSync(publicDir)) fs.mkdirSync(publicDir, { recursive: true });
  fs.writeFileSync(path.join(publicDir, "testnet-proof.json"), json, "utf8");
  return rootPath;
}

export async function seedTestnet({ quiet = false } = {}) {
  const log = (...args) => { if (!quiet) console.log(...args); };

  // 1. Ephemeral in-memory keypairs only.
  const keys = {
    claimant: Keypair.random(),
    legitIssuer: Keypair.random(),
    spamIssuerSol: Keypair.random(),
    spamIssuerWharf: Keypair.random(),
    marketMaker: Keypair.random(),
    poolLp: Keypair.random(),
    multisig: Keypair.random(),
    cosignerA: Keypair.random(),
    cosignerB: Keypair.random(),
  };

  log("Funding 9 ephemeral testnet accounts via Friendbot...");
  const entries = Object.entries(keys);
  // Fund in small batches of 3 to avoid Friendbot rate limits.
  for (let i = 0; i < entries.length; i += 3) {
    const batch = entries.slice(i, i + 3);
    await Promise.all(batch.map(([, kp]) => fundFriendbot(kp.publicKey())));
  }

  const usdc = new Asset("USDC", keys.legitIssuer.publicKey());
  const sol = new Asset("SOL", keys.spamIssuerSol.publicKey());
  const wharf = new Asset("WHARF", keys.spamIssuerWharf.publicKey());
  const xlm = Asset.native();

  // 2. Set spam issuer home domains to free-hosting lookalikes (*.pages.dev).
  log("Configuring issuer home domains (legit + *.pages.dev spam)...");
  await Promise.all([
    buildSignSubmit(keys.legitIssuer, [
      Operation.setOptions({ homeDomain: "demo-usdc.example" }),
    ]),
    buildSignSubmit(keys.spamIssuerSol, [
      Operation.setOptions({ homeDomain: "sol-airdrop.pages.dev" }),
    ]),
    buildSignSubmit(keys.spamIssuerWharf, [
      Operation.setOptions({ homeDomain: "wharf-claim.pages.dev" }),
    ]),
  ]);

  // 3. Create claimable balances for claimant: 1 legit USDC, 2 spam (SOL, WHARF).
  log("Creating claimable balances (USDC legit + SOL/WHARF spam)...");
  const claimantPred = [new Claimant(keys.claimant.publicKey(), Claimant.predicateUnconditional())];
  const [cbUsdc, cbSol, cbWharf] = await Promise.all([
    buildSignSubmit(keys.legitIssuer, [
      Operation.createClaimableBalance({ asset: usdc, amount: "25.0000000", claimants: claimantPred }),
    ]),
    buildSignSubmit(keys.spamIssuerSol, [
      Operation.createClaimableBalance({ asset: sol, amount: "5000.0000000", claimants: claimantPred }),
    ]),
    buildSignSubmit(keys.spamIssuerWharf, [
      Operation.createClaimableBalance({ asset: wharf, amount: "99999.0000000", claimants: claimantPred }),
    ]),
  ]);

  // 4. Create XLM/USDC order book offers (marketMaker) and a thin liquidity pool (poolLp).
  log("Seeding XLM/USDC order book offers and thin liquidity pool...");
  // Market maker trusts USDC and receives 500 USDC from legitIssuer.
  await buildSignSubmit(keys.marketMaker, [
    Operation.changeTrust({ asset: usdc }),
  ]);
  await buildSignSubmit(keys.legitIssuer, [
    Operation.payment({ destination: keys.marketMaker.publicKey(), asset: usdc, amount: "500.0000000" }),
  ]);
  // Market maker posts two-sided XLM/USDC book around ~0.12 USDC per XLM (1 XLM = 0.12 USDC).
  // Selling USDC for XLM at price 8.4 XLM/USDC (ask for USDC) and buying USDC with XLM at 8.2 XLM/USDC.
  await buildSignSubmit(keys.marketMaker, [
    Operation.manageSellOffer({ selling: usdc, buying: xlm, amount: "250.0000000", price: "8.4" }),
    Operation.manageBuyOffer({ selling: xlm, buying: usdc, buyAmount: "200.0000000", price: "8.2" }),
  ]);

  // Pool LP trusts USDC, receives 60 USDC, trusts XLM/USDC pool, and deposits thin reserves (500 XLM + 60 USDC).
  const poolAsset = new LiquidityPoolAsset(xlm, usdc, LiquidityPoolFeeV18);
  const poolId = Buffer.from(getLiquidityPoolId("constant_product", poolAsset.getLiquidityPoolParameters())).toString("hex");
  await buildSignSubmit(keys.poolLp, [
    Operation.changeTrust({ asset: usdc }),
    Operation.changeTrust({ asset: poolAsset }),
  ]);
  await buildSignSubmit(keys.legitIssuer, [
    Operation.payment({ destination: keys.poolLp.publicKey(), asset: usdc, amount: "60.0000000" }),
  ]);
  await buildSignSubmit(keys.poolLp, [
    Operation.liquidityPoolDeposit({
      liquidityPoolId: poolId,
      maxAmountA: "500.0000000",
      maxAmountB: "60.0000000",
      minPrice: "0.01",
      maxPrice: "100",
    }),
  ]);

  // 5. Configure multisig account: master 1, cosignerA 1, cosignerB 1, thresholds low 0 / med 2 / high 2.
  log("Configuring 2-of-3 multisig account...");
  const multisigSetup = await buildSignSubmit(keys.multisig, [
    Operation.setOptions({ signer: { ed25519PublicKey: keys.cosignerA.publicKey(), weight: 1 } }),
    Operation.setOptions({ signer: { ed25519PublicKey: keys.cosignerB.publicKey(), weight: 1 } }),
    Operation.setOptions({ masterWeight: 1, lowThreshold: 0, medThreshold: 2, highThreshold: 2 }),
  ]);

  const seed = {
    seededAt: new Date().toISOString(),
    network: NETWORK,
    accounts: {
      claimant: keys.claimant.publicKey(),
      legitIssuer: keys.legitIssuer.publicKey(),
      spamIssuerSol: keys.spamIssuerSol.publicKey(),
      spamIssuerWharf: keys.spamIssuerWharf.publicKey(),
      marketMaker: keys.marketMaker.publicKey(),
      poolLp: keys.poolLp.publicKey(),
      multisig: keys.multisig.publicKey(),
      cosignerA: keys.cosignerA.publicKey(),
      cosignerB: keys.cosignerB.publicKey(),
    },
    assets: {
      usdc: { code: "USDC", issuer: keys.legitIssuer.publicKey() },
      sol: { code: "SOL", issuer: keys.spamIssuerSol.publicKey(), homeDomain: "sol-airdrop.pages.dev" },
      wharf: { code: "WHARF", issuer: keys.spamIssuerWharf.publicKey(), homeDomain: "wharf-claim.pages.dev" },
    },
    liquidityPoolId: poolId,
    setupTransactions: {
      claimableUsdc: cbUsdc.hash,
      claimableSol: cbSol.hash,
      claimableWharf: cbWharf.hash,
      multisigSetup: multisigSetup.hash,
    },
  };

  return { seed, keys };
}

// Run standalone when invoked via `npm run seed:testnet`.
const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  try {
    const { seed } = await seedTestnet();
    let existing = {};
    const proofPath = path.join(ROOT, "testnet-proof.json");
    if (fs.existsSync(proofPath)) {
      try { existing = JSON.parse(fs.readFileSync(proofPath, "utf8")); } catch { existing = {}; }
    }
    const out = { ...existing, generatedAt: new Date().toISOString(), network: NETWORK, seed };
    writeProofFiles(out);
    console.log("\nSeeded Testnet accounts (public keys only):");
    for (const [role, pub] of Object.entries(seed.accounts)) {
      console.log("  " + role.padEnd(16) + " " + pub);
    }
    console.log("  liquidityPoolId  " + seed.liquidityPoolId);
    console.log("\nWrote testnet-proof.json and public/testnet-proof.json (public data only).");
  } catch (err) {
    console.error("seed:testnet failed:", err && err.message ? err.message : err);
    process.exit(1);
  }
}
