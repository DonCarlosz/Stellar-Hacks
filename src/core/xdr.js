// Shared XDR layer. Day 1: decodeTx implemented with @stellar/stellar-sdk;
// builders and inspector lines are completed on Days 2-5.
import { TransactionBuilder, FeeBumpTransaction, Networks } from "@stellar/stellar-sdk";
import { NETWORKS } from "./networks.js";

function detectNetwork(xdr, network) {
  if (network === "mainnet" || network === "testnet") {
    try {
      TransactionBuilder.fromXDR(xdr, NETWORKS[network].passphrase);
      return network;
    } catch {
      /* fall through */
    }
  }
  for (const n of ["mainnet", "testnet"]) {
    try {
      TransactionBuilder.fromXDR(xdr, NETWORKS[n].passphrase);
      return n;
    } catch {
      /* try next */
    }
  }
  return "unknown";
}

function assetField(a) {
  if (!a) return "";
  if (typeof a === "string") return a;
  if (typeof a.isNative === "function" && a.isNative()) return "XLM";
  if (typeof a.getCode === "function") return `${a.getCode()}:${a.getIssuer()}`;
  return String(a);
}

function stringify(v) {
  if (v === undefined || v === null) return "";
  if (typeof v === "string") return v;
  if (typeof v === "bigint" || typeof v === "number" || typeof v === "boolean") return String(v);
  if (v instanceof Uint8Array) return Array.from(v, (b) => b.toString(16).padStart(2, "0")).join("");
  if (typeof v.getCode === "function") return assetField(v);
  try { return JSON.stringify(v); } catch { return String(v); }
}

function operationFields(op) {
  const skip = new Set(["type", "source"]);
  const fields = {};
  if (op.source) fields.source = op.source;
  for (const [k, v] of Object.entries(op)) {
    if (skip.has(k) || typeof v === "function") continue;
    fields[k] = stringify(v);
  }
  return fields;
}

/** Decode an envelope XDR (base64) into the DecodedTx shape. */
export function decodeTx(xdr, network) {
  const net = detectNetwork(xdr, network);
  const passphrase = net === "unknown" ? Networks.PUBLIC : NETWORKS[net].passphrase;
  let tx = TransactionBuilder.fromXDR(xdr, passphrase);
  if (tx instanceof FeeBumpTransaction) tx = tx.innerTransaction;
  const tb = tx.timeBounds ? { minTime: String(tx.timeBounds.minTime), maxTime: String(tx.timeBounds.maxTime) } : null;
  const pc = tx.preconditions || null;
  return {
    network: net,
    source: tx.source,
    sequence: String(tx.sequence),
    fee: String(tx.fee),
    timebounds: tb,
    preconditions: pc
      ? {
          minSeqNum: pc.minSeqNumber !== undefined ? String(pc.minSeqNumber) : null,
          minSeqAge: pc.minSeqAge !== undefined ? String(pc.minSeqAge) : null,
          minSeqLedgerGap: pc.minSeqLedgerGap !== undefined ? String(pc.minSeqLedgerGap) : null,
        }
      : null,
    signatures: tx.signatures ? tx.signatures.length : 0,
    operations: tx.operations.map((op, index) => ({ index, type: op.type, fields: operationFields(op) })),
  };
}

const later = (name, day) => () => { throw new Error(`not implemented: ${name} (${day})`); };

export function buildBatchClaimTx(args) { return later("buildBatchClaimTx", "Day 2")(args); }
export function buildPathPaymentTx(args) { return later("buildPathPaymentTx", "Day 3")(args); }
export function buildSetOptionsTx(args) { return later("buildSetOptionsTx", "Day 4")(args); }
export function buildRecoveryTx(args) { return later("buildRecoveryTx", "Day 4")(args); }
export function describeTx(xdr, network) { return later("describeTx", "Day 5")(xdr, network); }
