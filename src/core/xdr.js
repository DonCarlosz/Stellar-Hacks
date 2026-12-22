// Shared XDR layer. Day 1: decodeTx implemented with @stellar/stellar-sdk;
// buildBatchClaimTx and describeTx are implemented on Day 2;
// the other builders follow on Days 3-4.
import { TransactionBuilder, FeeBumpTransaction, Networks, Account, Asset, Operation } from "@stellar/stellar-sdk";
import { isNetwork } from "./networks.js";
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

const later = (name, day) => () => { throw new Error("not implemented: " + name + " (" + day + ")"); };

function resolveAccount(account, sequence) {
  if (!account) throw new Error("account is required");
  if (typeof account.accountId === "function" && typeof account.sequenceNumber === "function") return account;
  const id = account.accountId || account.account_id;
  const seq = sequence !== undefined && sequence !== null ? sequence : account.sequence;
  if (!id || seq === undefined || seq === null) throw new Error("account must be an SDK Account or { accountId, sequence }");
  return new Account(id, String(seq));
}

function toSdkAsset(a) {
  if (!a || (a.code === "XLM" && !a.issuer) || a.code === "native") return Asset.native();
  return new Asset(a.code, a.issuer);
}

function envelope(tx, network) {
  const xdr = tx.toXDR();
  return { xdr, hash: Array.from(tx.hash(), (b) => b.toString(16).padStart(2, "0")).join(""), decoded: decodeTx(xdr, network) };
}

/**
 * Build the unsigned safe batch-claim transaction(s) from a BatchClaimPlan.
 * Returns { xdr, hash, decoded } for the first transaction, plus
 * transactions: [{ xdr, hash, decoded }] for every part (plans above 100 ops split).
 */
export function buildBatchClaimTx({ network, account, sequence, plan, feeStroops = 100, timeoutSec = 180 }) {
  if (!isNetwork(network)) throw new Error("unknown network: " + network);
  if (!plan || !Array.isArray(plan.operations)) throw new Error("plan is required");
  if (plan.operations.length === 0) throw new Error("plan has no operations");
  const parts = plan.transactions && plan.transactions.length ? plan.transactions : [{ operations: plan.operations }];
  const passphrase = NETWORKS[network].passphrase;
  let source = resolveAccount(account, sequence);
  const out = [];
  for (const part of parts) {
    const b = new TransactionBuilder(source, { fee: String(feeStroops), networkPassphrase: passphrase });
    for (const op of part.operations) {
      if (op.type === "changeTrust") {
        const params = { asset: toSdkAsset(op.asset) };
        if (op.limit !== undefined && op.limit !== null) params.limit = String(op.limit);
        b.addOperation(Operation.changeTrust(params));
      } else if (op.type === "claimClaimableBalance") {
        b.addOperation(Operation.claimClaimableBalance({ balanceId: op.balanceId }));
      } else {
        throw new Error("unsupported batch claim operation: " + op.type);
      }
    }
    // Explicit timebounds so the validity window is exactly timeoutSec (180 s).
    const minTime = Math.floor(Date.now() / 1000);
    b.setTimebounds(minTime, minTime + timeoutSec);
    out.push(envelope(b.build(), network));
    // Next part uses the following sequence number.
    // build() already increments the source account sequence.
  }
  return { ...out[0], transactions: out };
}

function positiveAmount(v, name) {
  if (v === undefined || v === null || v === "") throw new Error(name + " is required");
  const s = String(v);
  if (!/^\d+(\.\d{1,7})?$/.test(s) || /^0(\.0+)?$/.test(s)) throw new Error(name + " must be a positive amount with up to 7 decimals: " + v);
  return s;
}

function pathAssets(path) {
  const hops = path || [];
  if (!Array.isArray(hops)) throw new Error("path must be an array of hop assets");
  if (hops.length > 5) throw new Error("a path can have at most 5 hops");
  return hops.map(toSdkAsset);
}

/**
 * Build an unsigned path payment (swap) with a protective limit.
 * mode "send": pathPaymentStrictSend with sendAmount = amount and destMin.
 * mode "receive": pathPaymentStrictReceive with destAmount = amount and sendMax.
 * Optional changeTrustAsset prepends changeTrust to open a missing destination trustline.
 * destination defaults to the source account (a swap into its own balance).
 * Returns { xdr, hash, decoded } (unsigned).
 */
export function buildPathPaymentTx({ network, account, sequence, mode, sourceAsset, destinationAsset,
                                     amount, destMin, sendMax, path, destination, feeStroops = 100, timeoutSec = 180,
                                     changeTrustAsset = null }) {
  if (!isNetwork(network)) throw new Error("unknown network: " + network);
  if (mode !== "send" && mode !== "receive") throw new Error("mode must be send or receive");
  const source = resolveAccount(account, sequence);
  const sourceId = typeof source.accountId === "function" ? source.accountId() : source.accountId;
  const dest = destination || sourceId;
  const sendAsset = toSdkAsset(sourceAsset);
  const destAsset = toSdkAsset(destinationAsset);
  const hops = pathAssets(path);
  const b = new TransactionBuilder(source, { fee: String(feeStroops), networkPassphrase: NETWORKS[network].passphrase });
  if (changeTrustAsset) b.addOperation(Operation.changeTrust({ asset: toSdkAsset(changeTrustAsset) }));
  if (mode === "send") {
    b.addOperation(Operation.pathPaymentStrictSend({
      sendAsset,
      sendAmount: positiveAmount(amount, "amount"),
      destination: dest,
      destAsset,
      destMin: positiveAmount(destMin, "destMin"),
      path: hops,
    }));
  } else {
    b.addOperation(Operation.pathPaymentStrictReceive({
      sendAsset,
      sendMax: positiveAmount(sendMax, "sendMax"),
      destination: dest,
      destAsset,
      destAmount: positiveAmount(amount, "amount"),
      path: hops,
    }));
  }
  const minTime = Math.floor(Date.now() / 1000);
  b.setTimebounds(minTime, minTime + timeoutSec);
  return envelope(b.build(), network);
}
export function buildSetOptionsTx(args) { return later("buildSetOptionsTx", "Day 4")(args); }
export function buildRecoveryTx(args) { return later("buildRecoveryTx", "Day 4")(args); }

function shortAsset(a) {
  if (!a) return "";
  const s = String(a);
  if (s === "XLM" || s === "native") return "XLM";
  const i = s.indexOf(":");
  if (i < 0) return s;
  return s.slice(0, i) + ":" + s.slice(i + 1, i + 5) + "…" + s.slice(-4);
}

function shortKey(k) {
  const s = String(k || "");
  return s.length > 12 ? s.slice(0, 6) + "…" + s.slice(-6) : s;
}

function parsePath(p) {
  if (!p) return [];
  let v = p;
  if (!Array.isArray(v)) { try { v = JSON.parse(p); } catch { return []; } }
  if (!Array.isArray(v)) return [];
  return v.map((a) => {
    if (!a || typeof a !== "object") return String(a);
    if (typeof a.getCode === "function") return assetField(a);
    if (a.asset_type === "native") return "XLM";
    const code = a.code || a.asset_code;
    const issuer = a.issuer || a.asset_issuer;
    return issuer ? code + ":" + issuer : code;
  });
}

/**
 * Human-readable lines for the XDR inspector.
 * extra (optional): { reserveDeltaXlm, plan } adds the reserve delta and the
 * "left unclaimed" note for batch claims.
 */
export function describeTx(xdr, network, extra = {}) {
  const d = decodeTx(xdr, network);
  const lines = [];
  const pass = d.network === "unknown" ? "unknown" : NETWORKS[d.network].passphrase;
  lines.push("> network: " + d.network + " · " + pass);
  lines.push("> source: " + d.source);
  lines.push("> sequence: " + d.sequence);
  if (d.timebounds) {
    const span = Number(d.timebounds.maxTime) - Number(d.timebounds.minTime);
    const max = Number(d.timebounds.maxTime) > 0 ? new Date(Number(d.timebounds.maxTime) * 1000).toISOString() : "none";
    lines.push("> timebounds: min " + d.timebounds.minTime + " · max " + d.timebounds.maxTime + " (" + max + ") · window " + span + " s");
  }
  d.operations.forEach((op) => {
    const f = op.fields;
    let line = (op.index + 1) + ". " + op.type;
    if (op.type === "changeTrust") {
      const limit = f.limit === undefined || f.limit === "" ? "max" : String(f.limit);
      const zero = /^0(\.0+)?$/.test(limit);
      const isMax = limit === "max" || /^922337203685\.4775807$/.test(limit);
      line += "  " + (f.line || "") + "  limit=" + (zero ? "0" : isMax ? "max" : limit);
      line += zero ? "   (removes zero-balance trustline, frees 0.5 XLM)" : "   (+0.5 XLM reserve)";
    } else if (op.type === "claimClaimableBalance") {
      line += "  " + (f.balanceId || "");
    } else if (op.type === "pathPaymentStrictSend" || op.type === "pathPaymentStrictReceive") {
      const hops = parsePath(f.path);
      if (op.type === "pathPaymentStrictSend") line += "  sendAmount=" + f.sendAmount + " " + shortAsset(f.sendAsset) + "  destMin=" + f.destMin + " " + shortAsset(f.destAsset);
      else line += "  destAmount=" + f.destAmount + " " + shortAsset(f.destAsset) + "  sendMax=" + f.sendMax + " " + shortAsset(f.sendAsset);
      line += "  dest=" + shortKey(f.destination);
      lines.push(line);
      lines.push("   route: " + [shortAsset(f.sendAsset), ...hops.map(shortAsset), shortAsset(f.destAsset)].join(" -> ") + (hops.length ? "" : "  (direct)"));
      if (extra.guardNote) lines.push("   guard: " + extra.guardNote);
      return;
    } else {
      line += "  " + Object.entries(f).map(([k, v]) => k + "=" + v).join(" ");
    }
    lines.push(line);
  });
  const n = d.operations.length;
  const perOp = n ? Number(d.fee) / n : Number(d.fee);
  let summary = "> ops " + n + " · fee " + d.fee + " stroops (" + perOp + " per op)";
  if (extra.reserveDeltaXlm !== undefined) {
    const r = String(extra.reserveDeltaXlm);
    summary += " · reserve delta " + (r.startsWith("-") ? "−" + r.slice(1) : "+" + r.replace(/^\+/, "")) + " XLM";
  }
  summary += " · signatures " + d.signatures;
  lines.push(summary);
  if (extra.plan && Array.isArray(extra.plan.leftUnclaimed) && extra.plan.leftUnclaimed.length) {
    const codes = [...new Set(extra.plan.leftUnclaimed.map((x) => x.code))];
    lines.push("> left unclaimed (no reject operation exists): " + codes.join(", "));
  }
  lines.push("> unsigned · re-check sequence and 180 s timebounds before signing");
  return lines;
}
