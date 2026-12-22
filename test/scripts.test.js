import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const SECRET_SEED_RE = /\bS[A-Z2-7]{55}\b/;

const SCRIPT_FILES = [
  "scripts/seed-testnet.mjs",
  "scripts/demo-testnet.mjs",
];

test("testnet seed and demo scripts exist and never call .secret() or write secrets", () => {
  for (const rel of SCRIPT_FILES) {
    const abs = path.join(ROOT, rel);
    assert.ok(fs.existsSync(abs), rel + " must exist");
    const src = fs.readFileSync(abs, "utf8");
    assert.equal(SECRET_SEED_RE.test(src), false, rel + " must not contain a Stellar secret seed");
    assert.equal(/\.secret\s*\(/.test(src), false, rel + " must never call .secret()");
    assert.equal(/\.env/.test(src), false, rel + " must never reference .env files");
  }
});

test("seed-testnet.mjs uses ephemeral Keypair.random() and guards proof writes against secret seeds", () => {
  const src = fs.readFileSync(path.join(ROOT, "scripts/seed-testnet.mjs"), "utf8");
  assert.match(src, /Keypair\.random\(\)/, "must generate ephemeral accounts with Keypair.random()");
  assert.match(src, /writeProofFiles/, "must expose guarded writeProofFiles helper");
  assert.ok(src.includes("S[A-Z2-7]{55}"), "writeProofFiles must guard against Stellar secret seed patterns");
});

test("demo-testnet.mjs covers all three guards and never submits the lockout proposal", () => {
  const src = fs.readFileSync(path.join(ROOT, "scripts/demo-testnet.mjs"), "utf8");
  assert.match(src, /buildBatchClaimTx/, "must exercise ClaimBait batch claim");
  assert.match(src, /buildPathPaymentTx/, "must exercise PathAudit path payment");
  assert.match(src, /reconcileReceipt/, "must reconcile PathAudit receipt");
  assert.match(src, /buildRecoveryTx/, "must build SignerCheck recovery envelope");
  assert.match(src, /simulateSignerChange/, "must simulate SignerCheck lockout proposal");
  assert.match(src, /buildSetOptionsTx/, "must submit safe SignerCheck setOptions");
  assert.match(src, /BLOCKED \/ not submitted/, "must record lockout proposal as BLOCKED / not submitted");
});

test("testnet-proof.json (if generated) contains zero secret seeds and valid public structure", () => {
  const proofPath = path.join(ROOT, "testnet-proof.json");
  if (!fs.existsSync(proofPath)) return;
  const raw = fs.readFileSync(proofPath, "utf8");
  assert.equal(SECRET_SEED_RE.test(raw), false, "testnet-proof.json must not contain any S... secret seed");
  const data = JSON.parse(raw);
  assert.equal(data.network, "testnet");
  assert.ok(data.seed && data.seed.accounts, "must contain seed.accounts");
  for (const [role, pub] of Object.entries(data.seed.accounts)) {
    assert.match(pub, /^G[A-Z2-7]{55}$/, "seed.accounts." + role + " must be a G... public key");
  }
  if (data.demo) {
    assert.match(data.demo.claimbait.hash, /^[0-9a-f]{64}$/, "claimbait hash must be 64-char hex");
    assert.match(data.demo.pathaudit.hash, /^[0-9a-f]{64}$/, "pathaudit hash must be 64-char hex");
    assert.match(data.demo.signercheck.safeSetOptions.hash, /^[0-9a-f]{64}$/, "signercheck hash must be 64-char hex");
    assert.equal(data.demo.signercheck.lockoutProposal.verdict, "LOCKOUT");
    assert.equal(data.demo.signercheck.lockoutProposal.signingAllowed, false);
  }
});
