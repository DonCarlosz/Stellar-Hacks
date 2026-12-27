// SignerCheck engine (pure). Day 1: readSignerState. Day 4: simulation of
// setOptions signer / weight / threshold changes, permission matrix, lockout
// verdicts, diff, proposal -> changes, and pasted setOptions XDR parsing.
// No fetch, no DOM.
import { TransactionBuilder, FeeBumpTransaction, Keypair, StrKey, xdr } from "@stellar/stellar-sdk";
import { NETWORKS, isNetwork } from "./networks.js";

/** Horizon account -> SignerState */
export function readSignerState(account) {
  if (!account) throw new Error("account is required");
  const signers = Array.isArray(account.signers) ? account.signers : [];
  const master = signers.find((s) => s.key === account.account_id || s.key === account.id);
  return {
    accountId: account.account_id || account.id,
    sequence: String(account.sequence ?? "0"),
    masterWeight: master ? Number(master.weight) : 1,
    signers: signers
      .filter((s) => s !== master)
      .map((s) => ({ key: s.key, weight: Number(s.weight), type: s.type })),
    thresholds: {
      low: Number(account.thresholds?.low_threshold ?? 0),
      med: Number(account.thresholds?.med_threshold ?? 0),
      high: Number(account.thresholds?.high_threshold ?? 0),
    },
    flags: { auth_immutable: Boolean(account.flags?.auth_immutable) },
  };
}

export const MAX_SIGNERS = 20;
export const GENERAL_SIGNER_TYPES = ["ed25519_public_key", "ed25519_signed_payload"];
export const SPECIAL_SIGNER_TYPES = ["sha256_hash", "preauth_tx"];

export const PERMISSION_LEVELS = [
  { level: "low", label: "Low", operations: "AllowTrust, BumpSequence, ClaimClaimableBalance" },
  { level: "med", label: "Medium", operations: "Payments, path payments, ChangeTrust, offers" },
  { level: "high", label: "High", operations: "SetOptions, AccountMerge" },
];

const FLAG_BITS = { auth_required: 1, auth_revocable: 2, auth_immutable: 4, auth_clawback_enabled: 8 };

export function cloneState(state) {
  return {
    accountId: state.accountId,
    sequence: String(state.sequence ?? "0"),
    masterWeight: Number(state.masterWeight),
    signers: (state.signers || []).map((s) => ({ key: s.key, weight: Number(s.weight), type: s.type || signerTypeFromKey(s.key) })),
    thresholds: { low: Number(state.thresholds.low), med: Number(state.thresholds.med), high: Number(state.thresholds.high) },
    flags: { auth_immutable: Boolean(state.flags && state.flags.auth_immutable), ...(state.flags || {}) },
  };
}

export function signerTypeFromKey(key) {
  const k = String(key || "");
  if (k.startsWith("G")) return "ed25519_public_key";
  if (k.startsWith("X")) return "sha256_hash";
  if (k.startsWith("T")) return "preauth_tx";
  if (k.startsWith("P")) return "ed25519_signed_payload";
  return "unknown";
}

export function isValidSignerKey(key) {
  const k = String(key || "");
  try {
    if (k.startsWith("G")) return StrKey.isValidEd25519PublicKey(k);
    if (k.startsWith("P")) return StrKey.isValidSignedPayload(k);
    if (k.startsWith("X")) return StrKey.decodeSha256Hash(k).length === 32;
    if (k.startsWith("T")) return StrKey.decodePreAuthTx(k).length === 32;
  } catch {
    return false;
  }
  return false;
}

function checkByte(v, name) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 255) throw new Error(name + " must be an integer from 0 to 255 (got " + v + ")");
  return n;
}

export function isByte(v) {
  if (v === "" || v === null || v === undefined) return false;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= 255;
}

function flagNames(v) {
  if (Array.isArray(v)) return v.map(String);
  const n = Number(v) || 0;
  return Object.entries(FLAG_BITS).filter(([, bit]) => (n & bit) !== 0).map(([name]) => name);
}

/** Apply changes in order. Does not mutate input. Weight 0 removes a signer. */
export function applyChanges(state, changes) {
  const next = cloneState(state);
  for (const ch of changes || []) {
    if (!ch || !ch.type) throw new Error("change without a type");
    switch (ch.type) {
      case "setSigner": {
        const w = checkByte(ch.weight, "signer weight");
        if (ch.key === next.accountId) { next.masterWeight = w; break; }
        const idx = next.signers.findIndex((s) => s.key === ch.key);
        if (w === 0) {
          if (idx >= 0) next.signers.splice(idx, 1);
        } else if (idx >= 0) {
          next.signers[idx].weight = w;
        } else {
          next.signers.push({ key: ch.key, weight: w, type: ch.signerType || signerTypeFromKey(ch.key) });
        }
        break;
      }
      case "setMasterWeight":
        next.masterWeight = checkByte(ch.weight, "master weight");
        break;
      case "setThresholds":
        for (const k of ["low", "med", "high"]) {
          if (ch[k] !== undefined && ch[k] !== null) next.thresholds[k] = checkByte(ch[k], k + " threshold");
        }
        break;
      case "setFlags":
        for (const f of flagNames(ch.flags)) next.flags[f] = true;
        break;
      case "clearFlags":
        for (const f of flagNames(ch.flags)) next.flags[f] = false;
        break;
      default:
        throw new Error("unknown change type: " + ch.type);
    }
  }
  return next;
}

function generalWeights(state) {
  const out = [];
  if (state.masterWeight > 0) out.push({ key: state.accountId, weight: state.masterWeight, master: true });
  for (const s of state.signers) {
    const type = s.type || signerTypeFromKey(s.key);
    if (s.weight > 0 && GENERAL_SIGNER_TYPES.includes(type)) out.push({ key: s.key, weight: s.weight, master: false });
  }
  return out;
}

/**
 * Permission matrix: total usable weight (master if > 0 + general-purpose
 * signers), whether each threshold is reachable, and the best two-signer pair.
 * Pre-authorized transaction and hash(x) signers only count for their own
 * transaction, so they are excluded.
 */
export function permissionMatrix(state) {
  const ws = generalWeights(state);
  const totalWeight = ws.reduce((a, s) => a + s.weight, 0);
  const sorted = ws.map((s) => s.weight).sort((a, b) => b - a);
  const topPairWeight = (sorted[0] || 0) + (sorted[1] || 0);
  const level = (k) => ({ threshold: state.thresholds[k], reachable: totalWeight >= state.thresholds[k] });
  return {
    totalWeight,
    low: level("low"),
    med: level("med"),
    high: level("high"),
    topPairWeight,
    pairReachesHigh: topPairWeight >= state.thresholds.high,
    generalSignerCount: ws.length,
    excludedSigners: state.signers.filter((s) => SPECIAL_SIGNER_TYPES.includes(s.type || signerTypeFromKey(s.key))).map((s) => ({ key: s.key, type: s.type, weight: s.weight })),
  };
}

function sameState(a, b) {
  if (a.masterWeight !== b.masterWeight) return false;
  for (const k of ["low", "med", "high"]) if (a.thresholds[k] !== b.thresholds[k]) return false;
  if (a.signers.length !== b.signers.length) return false;
  return a.signers.every((s) => {
    const o = b.signers.find((x) => x.key === s.key);
    return o && o.weight === s.weight;
  });
}

function shortKey(k) {
  const s = String(k || "");
  return s.length > 12 ? s.slice(0, 5) + "…" + s.slice(-4) : s;
}

/** Diff rows for the "XDR diff · SetOptions" panel. */
export function diffStates(before, after) {
  const rows = [];
  rows.push({ field: "masterWeight", label: "Master key weight", key: before.accountId, before: before.masterWeight, after: after.masterWeight, changed: before.masterWeight !== after.masterWeight });
  const keys = [...before.signers.map((s) => s.key)];
  for (const s of after.signers) if (!keys.includes(s.key)) keys.push(s.key);
  keys.forEach((key, i) => {
    const b = before.signers.find((s) => s.key === key);
    const a = after.signers.find((s) => s.key === key);
    const type = (b || a).type || signerTypeFromKey(key);
    rows.push({
      field: "signer " + shortKey(key),
      label: "Signer " + shortKey(key) + (SPECIAL_SIGNER_TYPES.includes(type) ? " (" + type + ")" : ""),
      key,
      before: b ? b.weight : 0,
      after: a ? a.weight : 0,
      changed: (b ? b.weight : 0) !== (a ? a.weight : 0),
      added: !b && !!a,
      removed: !!b && !a,
    });
    void i;
  });
  for (const [k, label] of [["low", "lowThreshold"], ["med", "medThreshold"], ["high", "highThreshold"]]) {
    rows.push({ field: label, label, before: before.thresholds[k], after: after.thresholds[k], changed: before.thresholds[k] !== after.thresholds[k] });
  }
  return rows;
}

/**
 * Changes that turn the current state into the proposed one:
 * signer removals/edits/additions, master weight, thresholds, flags.
 */
export function changesFromProposal(current, proposed) {
  const changes = [];
  for (const s of current.signers) {
    const p = proposed.signers.find((x) => x.key === s.key);
    if (!p) changes.push({ type: "setSigner", key: s.key, weight: 0 });
    else if (p.weight !== s.weight) changes.push({ type: "setSigner", key: s.key, weight: p.weight });
  }
  for (const p of proposed.signers) {
    if (!current.signers.find((x) => x.key === p.key)) changes.push({ type: "setSigner", key: p.key, weight: p.weight, signerType: p.type });
  }
  if (proposed.masterWeight !== current.masterWeight) changes.push({ type: "setMasterWeight", weight: proposed.masterWeight });
  const t = {};
  let any = false;
  for (const k of ["low", "med", "high"]) {
    if (proposed.thresholds[k] !== current.thresholds[k]) { t[k] = proposed.thresholds[k]; any = true; }
  }
  if (any) changes.push({ type: "setThresholds", ...t });
  const set = [];
  const clear = [];
  for (const f of Object.keys({ ...(current.flags || {}), ...(proposed.flags || {}) })) {
    const b = Boolean(current.flags && current.flags[f]);
    const a = Boolean(proposed.flags && proposed.flags[f]);
    if (a && !b) set.push(f);
    if (!a && b) clear.push(f);
  }
  if (set.length) changes.push({ type: "setFlags", flags: set });
  if (clear.length) changes.push({ type: "clearFlags", flags: clear });
  return changes;
}

/**
 * Simulate a proposed signer change.
 * input: { state, changes } or { state, proposed }.
 * Verdicts: LOCKOUT (remaining general weight < high threshold),
 * NARROWED (the two heaviest signers could reach high before but not after),
 * OK otherwise.
 */
export function simulateSignerChange(input) {
  if (!input || !input.state) throw new Error("state is required");
  const before = cloneState(input.state);
  let changes;
  let after;
  if (Array.isArray(input.changes)) {
    changes = input.changes;
    after = applyChanges(before, changes);
  } else if (input.proposed) {
    const proposed = cloneState({ ...input.proposed, accountId: before.accountId, sequence: before.sequence });
    changes = changesFromProposal(before, proposed);
    after = applyChanges(before, changes);
  } else {
    changes = [];
    after = cloneState(before);
  }
  const matrixBefore = permissionMatrix(before);
  const matrixAfter = permissionMatrix(after);
  const reasons = [];
  const warnings = [];
  const noChange = sameState(before, after) && changes.every((c) => c.type !== "setFlags" && c.type !== "clearFlags");

  let verdict = "OK";
  const lockedAfter = matrixAfter.totalWeight < after.thresholds.high;
  if (lockedAfter) {
    verdict = "LOCKOUT";
    reasons.push(
      "After this change the remaining signer weights add up to " + matrixAfter.totalWeight +
      ", below the high threshold of " + after.thresholds.high +
      ". Nobody could ever sign another SetOptions or AccountMerge, so the signer setup would be frozen for good. Signing is blocked."
    );
    if (after.masterWeight === 0) {
      const others = matrixAfter.totalWeight;
      reasons.push("The master key weight is 0 (master key disabled) and the other signers together hold only " + others + ", which cannot reach high.");
    }
    const removed = before.signers.filter((s) => !after.signers.find((a) => a.key === s.key && a.weight > 0));
    if (removed.length) reasons.push("Removed signer" + (removed.length > 1 ? "s" : "") + ": " + removed.map((s) => shortKey(s.key) + " (weight " + s.weight + ")").join(", ") + ".");
    if (after.thresholds.high > before.thresholds.high) reasons.push("The high threshold rises from " + before.thresholds.high + " to " + after.thresholds.high + ".");
  } else if (!noChange && matrixBefore.pairReachesHigh && !matrixAfter.pairReachesHigh) {
    verdict = "NARROWED";
    reasons.push(
      "Admin control narrows: the account stays recoverable (total weight " + matrixAfter.totalWeight + " ≥ high " + after.thresholds.high +
      "), but the two heaviest signers together hold " + matrixAfter.topPairWeight + ", so no single pair of signers can reach the high threshold any more. Confirm this is intended."
    );
  }
  if (verdict !== "LOCKOUT" && !matrixAfter.med.reachable) {
    warnings.push("Payments blocked: after this change the signers cannot reach the medium threshold (" + after.thresholds.med + "), so the account could not pay or swap.");
  }
  if (verdict !== "LOCKOUT" && !matrixAfter.low.reachable) {
    warnings.push("Low-threshold operations (AllowTrust, BumpSequence, ClaimClaimableBalance) cannot reach threshold " + after.thresholds.low + " after this change.");
  }
  if (lockedAfter && matrixAfter.excludedSigners.length) {
    warnings.push("Pre-authorized / hash(x) signers exist but only authorize their own transaction, so they cannot be relied on to administer the account.");
  }
  const setsImmutable = changes.some((c) => c.type === "setFlags" && flagNames(c.flags).includes("auth_immutable"));
  if (setsImmutable && !before.flags.auth_immutable) warnings.push("AUTH_IMMUTABLE cannot be undone: issuer authorization flags could never be changed again.");
  if (changes.some((c) => c.type === "setFlags" || c.type === "clearFlags")) warnings.push("Not simulated: account flag changes are outside the lockout check.");
  warnings.push("Not simulated: sponsored reserves.");
  if (verdict === "OK" && reasons.length === 0) {
    reasons.push(noChange
      ? "No change proposed. The current signer setup reaches the high threshold" + (matrixBefore.high.reachable ? "" : " (note: the account is already locked)") + "."
      : "After this change the signer weights still reach the high threshold (" + matrixAfter.totalWeight + " ≥ " + after.thresholds.high + "), so the signer setup can be changed again later.");
  }
  if (noChange && lockedAfter) {
    // Nothing changes, but report the existing lock honestly without blocking a no-op.
    warnings.push("The account is already locked: total weight " + matrixAfter.totalWeight + " is below high threshold " + after.thresholds.high + ".");
  }
  const tooManySigners = after.signers.length > MAX_SIGNERS;
  if (tooManySigners) {
    reasons.push(
      "Stellar allows at most " + MAX_SIGNERS + " extra signers per account (this proposal has " + after.signers.length + "). Submitting would fail with op_too_many_signers."
    );
  }
  const finalVerdict = noChange && verdict === "LOCKOUT" ? "OK" : verdict;

  return {
    before,
    after,
    changes,
    matrixBefore,
    matrixAfter,
    verdict: finalVerdict,
    tooManySigners,
    signingAllowed: finalVerdict !== "LOCKOUT" && !tooManySigners && changes.length > 0,
    noChange,
    reasons,
    warnings,
    diff: diffStates(before, after),
  };
}

/**
 * Changes that restore savedState on an account currently in fromState
 * (defaults to savedState, i.e. restore everything as it is now).
 */
export function recoveryChanges(savedState, fromState) {
  const saved = cloneState(savedState);
  const from = fromState ? cloneState(fromState) : saved;
  const changes = [];
  changes.push({ type: "setMasterWeight", weight: saved.masterWeight });
  const t = {};
  let anyT = false;
  for (const k of ["low", "med", "high"]) {
    t[k] = saved.thresholds[k];
    if (from.thresholds[k] !== saved.thresholds[k]) anyT = true;
  }
  void anyT;
  changes.push({ type: "setThresholds", ...t });
  for (const s of saved.signers) {
    const f = from.signers.find((x) => x.key === s.key);
    changes.push({ type: "setSigner", key: s.key, weight: s.weight, signerType: s.type });
  }
  if (fromState) {
    for (const f of from.signers) {
      if (!saved.signers.find((x) => x.key === f.key)) changes.push({ type: "setSigner", key: f.key, weight: 0 });
    }
  }
  return changes;
}

function bytesToU8(v) {
  if (!v) return null;
  if (v instanceof Uint8Array) return v;
  if (typeof v === "string") {
    const clean = v.replace(/^0x/i, "");
    const out = new Uint8Array(Math.floor(clean.length / 2));
    for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    return out;
  }
  return Uint8Array.from(Object.values(v));
}

function signerKeyOf(signer) {
  if (!signer) return null;
  if (signer.ed25519PublicKey) return { key: signer.ed25519PublicKey, type: "ed25519_public_key", weight: Number(signer.weight) };
  if (signer.sha256Hash) return { key: StrKey.encodeSha256Hash(bytesToU8(signer.sha256Hash)), type: "sha256_hash", weight: Number(signer.weight) };
  if (signer.preAuthTx) return { key: StrKey.encodePreAuthTx(bytesToU8(signer.preAuthTx)), type: "preauth_tx", weight: Number(signer.weight) };
  if (signer.ed25519SignedPayload) {
    const p = signer.ed25519SignedPayload;
    return { key: "P:" + (p.ed25519PublicKey || ""), type: "ed25519_signed_payload", weight: Number(signer.weight) };
  }
  return null;
}

/**
 * Decode an externally built transaction and extract its setOptions changes
 * (in order), plus operations that are not simulated.
 * Returns { changes, unsupported, source, sequence, network, operations }.
 */
export function parseSetOptionsXdr(xdrB64, network, currentState) {
  const text = String(xdrB64 || "").trim();
  if (!text) throw new Error("paste a base64 transaction envelope");
  const order = [];
  if (isNetwork(network)) order.push(network);
  for (const n of ["mainnet", "testnet"]) if (!order.includes(n)) order.push(n);
  let tx = null;
  let net = "unknown";
  let lastErr = null;
  for (const n of order) {
    try { tx = TransactionBuilder.fromXDR(text, NETWORKS[n].passphrase); net = n; break; } catch (e) { lastErr = e; }
  }
  if (!tx) throw new Error("could not decode XDR: " + (lastErr ? lastErr.message : "invalid"));
  if (tx instanceof FeeBumpTransaction) tx = tx.innerTransaction;
  // If signed, detect which network passphrase matches the signature(s).
  let signatureNetwork = null;
  if (tx.signatures && tx.signatures.length > 0) {
    const candidateKeys = new Set([tx.source]);
    if (currentState) {
      if (currentState.accountId) candidateKeys.add(currentState.accountId);
      for (const s of currentState.signers || []) {
        if (s.key && s.key.startsWith("G")) candidateKeys.add(s.key);
      }
    }
    for (const n of ["mainnet", "testnet"]) {
      let checkTx;
      try {
        checkTx = TransactionBuilder.fromXDR(text, NETWORKS[n].passphrase);
        if (checkTx instanceof FeeBumpTransaction) checkTx = checkTx.innerTransaction;
      } catch {
        continue;
      }
      const hash = checkTx.hash();
      let matched = false;
      for (const sig of checkTx.signatures) {
        const rawSig = typeof sig.signature === "function" ? sig.signature() : sig.signature;
        for (const k of candidateKeys) {
          try {
            if (Keypair.fromPublicKey(k).verify(hash, rawSig)) { matched = true; break; }
          } catch { /* ignore invalid key */ }
        }
        if (matched) break;
      }
      if (matched) { signatureNetwork = n; net = n; break; }
    }
  }
  const networkMismatch = Boolean(signatureNetwork && isNetwork(network) && signatureNetwork !== network);
  const changes = [];
  const unsupported = [];
  tx.operations.forEach((op, i) => {
    const label = "op " + (i + 1) + " " + op.type;
    if (op.type !== "setOptions") { unsupported.push(label + " is not a SetOptions operation"); return; }
    const src = op.source || tx.source;
    if (currentState && src !== currentState.accountId) { unsupported.push(label + " is sourced from " + shortKey(src) + ", not this account"); return; }
    if (op.signer) {
      const s = signerKeyOf(op.signer);
      if (s) changes.push({ type: "setSigner", key: s.key, weight: s.weight, signerType: s.type });
    }
    if (op.masterWeight !== undefined) changes.push({ type: "setMasterWeight", weight: Number(op.masterWeight) });
    const t = {};
    let anyT = false;
    if (op.lowThreshold !== undefined) { t.low = Number(op.lowThreshold); anyT = true; }
    if (op.medThreshold !== undefined) { t.med = Number(op.medThreshold); anyT = true; }
    if (op.highThreshold !== undefined) { t.high = Number(op.highThreshold); anyT = true; }
    if (anyT) changes.push({ type: "setThresholds", ...t });
    if (op.setFlags) changes.push({ type: "setFlags", flags: flagNames(op.setFlags) });
    if (op.clearFlags) changes.push({ type: "clearFlags", flags: flagNames(op.clearFlags) });
    if (op.homeDomain !== undefined) unsupported.push(label + " sets home domain (not simulated)");
    if (op.inflationDest) unsupported.push(label + " sets inflation destination (not simulated)");
  });
  void xdr;
  return { changes, unsupported, source: tx.source, sequence: String(tx.sequence), network: net, signatureNetwork, networkMismatch, operations: tx.operations.length };
}

/**
 * Day 6 (spec 9.3 edge case): a recovery envelope with minSeqNum / seqNum is valid
 * while minSeqNum <= account sequence < seqNum. bumpSequence can push the account
 * sequence to or past seqNum, after which the envelope can never be applied.
 */
export function recoverySlotStatus(currentSequence, { minSeqNum, seqNum }) {
  const n = BigInt(currentSequence);
  const lo = BigInt(minSeqNum);
  const hi = BigInt(seqNum);
  if (n >= hi) {
    return { status: "passed", valid: false, warning: "The account sequence " + n + " is at or past the recovery seqNum " + hi + " (for example after bumpSequence); this envelope can no longer be used." };
  }
  if (n < lo) {
    return { status: "not_yet", valid: false, warning: "The account sequence " + n + " is below the recovery minSeqNum " + lo + "." };
  }
  return { status: "valid", valid: true, warning: null };
}
