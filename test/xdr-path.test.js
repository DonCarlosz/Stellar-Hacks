import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair, TransactionBuilder, Networks } from "@stellar/stellar-sdk";
import { buildPathPaymentTx, decodeTx, describeTx } from "../src/core/xdr.js";
import { applyLimit } from "../src/core/pathaudit.js";

const USDC = { code: "USDC", issuer: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN" };
const XLM = { code: "XLM", issuer: null };
const AQUA = { code: "AQUA", issuer: "GBNZILSTVQZ4R7IKQDGHYGY2QXL5QOFJYQMXPKWRRM5PAV7Y4M67AQUA" };
const SOURCE = Keypair.random().publicKey();
const account = { accountId: SOURCE, sequence: "123456789" };

function pathOf(op) {
  return JSON.parse(op.fields.path).map((a) => (a.code || a.asset_code) + ":" + (a.issuer || a.asset_issuer));
}

test("strict-send XDR: pathPaymentStrictSend with destMin = 99% of quote, chosen route hops, 180 s, unsigned", () => {
  const quote = "11.0882382";
  const destMin = applyLimit(quote, "send");
  const built = buildPathPaymentTx({ network: "mainnet", account, mode: "send", sourceAsset: XLM, destinationAsset: USDC, amount: "100", destMin, path: [AQUA] });
  assert.equal(typeof built.xdr, "string");
  assert.match(built.hash, /^[0-9a-f]{64}$/);
  const d = decodeTx(built.xdr, "mainnet");
  assert.equal(d.network, "mainnet");
  assert.equal(d.source, SOURCE);
  assert.equal(d.sequence, "123456790");
  assert.equal(d.signatures, 0);
  assert.equal(Number(d.timebounds.maxTime) - Number(d.timebounds.minTime), 180);
  assert.equal(d.operations.length, 1);
  const op = d.operations[0];
  assert.equal(op.type, "pathPaymentStrictSend");
  assert.equal(op.fields.sendAmount, "100.0000000");
  assert.equal(op.fields.sendAsset, "XLM");
  assert.equal(op.fields.destAsset, "USDC:" + USDC.issuer);
  assert.equal(op.fields.destMin, "10.9773558");
  assert.equal(Number(op.fields.destMin).toFixed(7), (Math.floor(Number(quote) * 0.99 * 1e7) / 1e7).toFixed(7));
  assert.equal(op.fields.destination, SOURCE, "swap into its own balance by default");
  assert.deepEqual(pathOf(op), ["AQUA:" + AQUA.issuer]);
  const tx = TransactionBuilder.fromXDR(built.xdr, Networks.PUBLIC);
  assert.equal(tx.signatures.length, 0);
});

test("strict-receive XDR: pathPaymentStrictReceive with sendMax = 101% of quote; direct path", () => {
  const quote = "90.1855178";
  const sendMax = applyLimit(quote, "receive");
  const built = buildPathPaymentTx({ network: "testnet", account, mode: "receive", sourceAsset: XLM, destinationAsset: USDC, amount: "10", sendMax, path: [] });
  const d = decodeTx(built.xdr, "testnet");
  assert.equal(d.network, "testnet");
  assert.equal(d.signatures, 0);
  assert.equal(Number(d.timebounds.maxTime) - Number(d.timebounds.minTime), 180);
  const op = d.operations[0];
  assert.equal(op.type, "pathPaymentStrictReceive");
  assert.equal(op.fields.destAmount, "10.0000000");
  assert.equal(op.fields.sendMax, "91.0873730");
  assert.ok(Number(op.fields.sendMax) >= Number(quote) * 1.01);
  assert.equal(op.fields.path, "[]");
});

test("multi-hop path preserved in order; explicit destination honoured", () => {
  const other = Keypair.random().publicKey();
  const built = buildPathPaymentTx({ network: "mainnet", account, mode: "send", sourceAsset: XLM, destinationAsset: USDC, amount: "5", destMin: "0.5", path: [AQUA, XLM], destination: other });
  const op = decodeTx(built.xdr, "mainnet").operations[0];
  assert.equal(op.fields.destination, other);
  const hops = JSON.parse(op.fields.path);
  assert.equal(hops.length, 2);
  assert.equal(hops[0].code, "AQUA");
  assert.equal(decodeTx(built.xdr, "mainnet").operations[0].fields.sendAmount, "5.0000000");
});

test("missing destination trustline: changeTrust prepended only when requested", () => {
  const built = buildPathPaymentTx({ network: "mainnet", account, mode: "send", sourceAsset: XLM, destinationAsset: USDC, amount: "100", destMin: "10", path: [], changeTrustAsset: USDC, feeStroops: 3522 });
  const d = decodeTx(built.xdr, "mainnet");
  assert.deepEqual(d.operations.map((o) => o.type), ["changeTrust", "pathPaymentStrictSend"]);
  assert.equal(d.fee, "7044");
});

test("inspector lines describe the path payment, route and guard", () => {
  const built = buildPathPaymentTx({ network: "mainnet", account, mode: "send", sourceAsset: XLM, destinationAsset: USDC, amount: "100", destMin: "10.9773558", path: [AQUA] });
  const lines = describeTx(built.xdr, "mainnet", { guardNote: "destMin 10.9773558 is 1% below the audited quote" });
  const text = lines.join("\n");
  assert.match(text, /1\. pathPaymentStrictSend\s+sendAmount=100\.0000000 XLM\s+destMin=10\.9773558/);
  assert.match(text, /route: XLM -> AQUA:GBNZ…AQUA -> USDC:GA5Z…KZVN/);
  assert.match(text, /guard: destMin/);
  assert.match(text, /signatures 0/);
  assert.match(text, /unsigned/);
  const r = buildPathPaymentTx({ network: "mainnet", account, mode: "receive", sourceAsset: XLM, destinationAsset: USDC, amount: "10", sendMax: "91.0873730", path: [] });
  assert.match(describeTx(r.xdr, "mainnet").join("\n"), /pathPaymentStrictReceive\s+destAmount=10\.0000000 .*sendMax=91\.0873730 XLM/);
});

test("invalid inputs rejected", () => {
  const base = { network: "mainnet", account, sourceAsset: XLM, destinationAsset: USDC, amount: "100", destMin: "10", sendMax: "10", path: [] };
  assert.throws(() => buildPathPaymentTx({ ...base, mode: "swap" }));
  assert.throws(() => buildPathPaymentTx({ ...base, mode: "send", destMin: undefined }));
  assert.throws(() => buildPathPaymentTx({ ...base, mode: "receive", sendMax: "0" }));
  assert.throws(() => buildPathPaymentTx({ ...base, mode: "send", amount: "-1" }));
  assert.throws(() => buildPathPaymentTx({ ...base, mode: "send", network: "futurenet" }));
  assert.throws(() => buildPathPaymentTx({ ...base, mode: "send", path: [AQUA, AQUA, AQUA, AQUA, AQUA, AQUA] }));
});
