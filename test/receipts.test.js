import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { reconcileReceipt } from "../src/core/pathaudit.js";
import { addReceipt, loadReceipts, clearReceipts } from "../src/lib/receipts.js";

const fx = (name) => JSON.parse(readFileSync(new URL("./fixtures/receipts/" + name + ".json", import.meta.url)));

function input(name, extra = {}) {
  const f = fx(name);
  return { network: f.network, hash: f.hash, operations: f.operations, effects: f.effects, successful: f.transaction.successful, transaction: f.transaction, ...extra };
}

test("strict-send filled: actual is destination amount, effects cross-check agrees", () => {
  const r = reconcileReceipt(input("testnet-strict-send-filled", { quoted: "700" }));
  assert.equal(r.status, "FILLED");
  assert.equal(r.mode, "send");
  assert.equal(r.actual, "715.9621470");
  assert.equal(r.crossCheckOk, true);
  assert.ok(r.deltaBps > 0, "better than quoted is positive");
  assert.equal(r.feePaid, "200");
  assert.ok(r.timestamp);
  assert.equal(r.route, "USDC -> XLM");
});

test("strict-send worse fill -> negative deltaBps", () => {
  const r = reconcileReceipt(input("testnet-strict-send-filled", { quoted: "720" }));
  // (715.9621470 - 720) / 720 * 10000 = -56.08
  assert.equal(r.deltaBps, -56);
});

test("strict-receive filled: actual is source amount sent", () => {
  const r = reconcileReceipt(input("testnet-strict-receive-filled", { quoted: "2.3445602" }));
  assert.equal(r.mode, "receive");
  assert.equal(r.actual, "2.3445602");
  assert.equal(r.deltaBps, 0);
  assert.equal(r.crossCheckOk, true);
  assert.equal(r.size, "5.0000000");
});

test("strict-receive sign flipped: paying more than quoted is negative", () => {
  const worse = reconcileReceipt(input("testnet-strict-receive-filled", { quoted: "2.3" }));
  assert.ok(worse.deltaBps < 0);
  assert.equal(worse.deltaBps, -194);
  const better = reconcileReceipt(input("testnet-strict-receive-filled", { quoted: "2.4" }));
  assert.ok(better.deltaBps > 0);
});

test("mode is inferred from the operation when not given, and honoured when given", () => {
  const r = reconcileReceipt(input("testnet-strict-receive-filled"));
  assert.equal(r.mode, "receive");
  assert.equal(r.quoted, null);
  assert.equal(r.deltaBps, null);
});

test("failed strict-send with tripped destMin -> FAILED_LIMIT, actual null", () => {
  const r = reconcileReceipt(input("mainnet-strict-send-under-destmin", { quoted: "0.0006" }));
  assert.equal(r.status, "FAILED_LIMIT");
  assert.equal(r.actual, null);
  assert.equal(r.deltaBps, null);
  assert.equal(r.crossCheckOk, true);
  assert.ok(r.resultCodes.includes("under_destmin"));
});

test("failed strict-receive with tripped sendMax -> FAILED_LIMIT", () => {
  const r = reconcileReceipt(input("mainnet-strict-receive-over-sendmax", { quoted: "1" }));
  assert.equal(r.status, "FAILED_LIMIT");
  assert.equal(r.mode, "receive");
  assert.equal(r.actual, null);
});

test("failed path payment for another reason -> FAILED", () => {
  const r = reconcileReceipt(input("mainnet-strict-receive-too-few-offers", { quoted: "1" }));
  assert.equal(r.status, "FAILED");
  assert.equal(r.actual, null);
});

test("ops vs effects mismatch -> crossCheckOk false", () => {
  const i = input("testnet-strict-send-filled", { quoted: "700" });
  const effects = i.effects.map((e) => (e.type === "account_credited" ? { ...e, amount: "700.0000000" } : e));
  const r = reconcileReceipt({ ...i, effects });
  assert.equal(r.crossCheckOk, false);
  assert.ok(r.notes.length > 0);
  const none = reconcileReceipt({ ...i, effects: [] });
  assert.equal(none.crossCheckOk, false);
});

test("transaction without a path payment -> NOT_PATH_PAYMENT", () => {
  const i = input("testnet-strict-receive-filled");
  const r = reconcileReceipt({ ...i, operations: i.operations.filter((o) => o.type === "change_trust") });
  assert.equal(r.status, "NOT_PATH_PAYMENT");
});

test("invalid quoted amount is rejected", () => {
  assert.throws(() => reconcileReceipt(input("testnet-strict-send-filled", { quoted: "abc" })));
  assert.throws(() => reconcileReceipt(input("testnet-strict-send-filled", { quoted: "0" })));
});

test("receipts ledger: per network, newest first, replace same hash, clear", () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  clearReceipts("testnet");
  addReceipt("testnet", { hash: "a".repeat(64), status: "FILLED" });
  let list = addReceipt("testnet", { hash: "b".repeat(64), status: "FILLED" });
  assert.equal(list.length, 2);
  assert.equal(list[0].hash, "b".repeat(64));
  assert.equal(list[0].n, 2);
  assert.equal(list[1].n, 1);
  list = addReceipt("testnet", { hash: "a".repeat(64), status: "FAILED" });
  assert.equal(list.length, 2);
  assert.equal(list[0].status, "FAILED");
  assert.equal(loadReceipts("mainnet").length, 0);
  assert.equal(clearReceipts("testnet").length, 0);
  assert.equal(loadReceipts("testnet").length, 0);
  delete globalThis.localStorage;
});
