import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  evaluateRoutes, midRate, applyLimit, walkOrderBookDepth, quoteAmmPool, poolMidRate, toStroops,
} from "../src/core/pathaudit.js";

const fx = (name) => JSON.parse(readFileSync(new URL("./fixtures/pathaudit/" + name, import.meta.url), "utf8"));
const clone = (o) => JSON.parse(JSON.stringify(o));
const USDC = { code: "USDC", issuer: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN" };
const XLM = { code: "XLM", issuer: null };
const AQUA = { asset_type: "credit_alphanum4", asset_code: "AQUA", asset_issuer: "GBNZILSTVQZ4R7IKQDGHYGY2QXL5QOFJYQMXPKWRRM5PAV7Y4M67AQUA" };
const YXLM = { asset_type: "credit_alphanum4", asset_code: "yXLM", asset_issuer: "GARDNV3Q7YGT4AKSDF25LT32YSCCW4EV22Y2TV3I2PU2MMXJTEDL5T55" };

const book = fx("orderbook-xlm-usdc.json");
const pool = fx("pool-xlm-usdc.json");
const mid = midRate(book);

function rec(sourceAmount, destinationAmount, path = [], mode = "send") {
  return {
    source_asset_type: "native",
    source_amount: sourceAmount,
    destination_asset_type: "credit_alphanum4",
    destination_asset_code: "USDC",
    destination_asset_issuer: USDC.issuer,
    destination_amount: destinationAmount,
    path,
  };
  void mode;
}

test("fixtures: live mainnet snapshots load", () => {
  assert.ok(book.bids.length > 0 && book.asks.length > 0);
  assert.equal(pool.reserves.length, 2);
  assert.ok(mid);
});

test("strict-send: normal live routes ranked by output, best marked BEST", () => {
  const paths = fx("strict-send-100.json");
  const a = evaluateRoutes({ mode: "send", sourceAsset: XLM, destinationAsset: USDC, amount: "100", paths, mid, orderBook: book, pool });
  assert.equal(a.noRoute, false);
  assert.ok(a.routes.length >= 2, "horizon + venue quotes");
  assert.equal(a.routes[0].verdict, "BEST");
  assert.equal(a.best.id, a.routes[0].id);
  for (let i = 1; i < a.routes.length; i++) {
    assert.ok(toStroops(a.routes[i - 1].destinationAmount) >= toStroops(a.routes[i].destinationAmount), "ranked by output desc");
  }
  for (const r of a.routes) {
    assert.equal(r.verdict === "BEST" || r.verdict === "EXECUTABLE", true, r.name + " " + r.verdict);
    assert.ok(Math.abs(Number(r.impactPct)) < 1, "close to mid: " + r.impactPct);
    assert.equal(r.pathLabel, "XLM → USDC");
  }
  assert.equal(a.routes.filter((r) => r.verdict === "BEST").length, 1);
  assert.equal(a.banner.level, "info");
  assert.equal(a.depth.covered, true);
});

test("strict-send 3000 and 10000 presets evaluate live snapshots", () => {
  for (const amt of ["3000", "10000"]) {
    const a = evaluateRoutes({ mode: "send", sourceAsset: XLM, destinationAsset: USDC, amount: amt, paths: fx("strict-send-" + amt + ".json"), mid, orderBook: book, pool });
    assert.ok(a.best, amt);
    assert.equal(a.best.sourceAmount, amt + ".0000000");
    assert.ok(a.banner);
  }
});

test("normal synthetic routes are ranked by output", () => {
  const paths = [rec("100.0000000", "11.0500000", [YXLM]), rec("100.0000000", "11.0900000"), rec("100.0000000", "11.0700000", [AQUA])];
  const a = evaluateRoutes({ mode: "send", sourceAsset: XLM, destinationAsset: USDC, amount: "100", paths, mid: "0.1110000", orderBook: null, venueQuotes: false });
  assert.deepEqual(a.routes.map((r) => r.destinationAmount), ["11.0900000", "11.0700000", "11.0500000"]);
  assert.deepEqual(a.routes.map((r) => r.verdict), ["BEST", "EXECUTABLE", "EXECUTABLE"]);
  assert.equal(a.routes[2].pathLabel, "XLM → yXLM → USDC");
  assert.deepEqual(a.routes[2].path, [{ code: "yXLM", issuer: YXLM.asset_issuer }]);
});

test("thin route: impact >= 10% -> THIN, kept visible, warning banner", () => {
  const paths = [rec("3000.0000000", "332.5000000"), rec("3000.0000000", "206.0000000", [AQUA])];
  const a = evaluateRoutes({ mode: "send", sourceAsset: XLM, destinationAsset: USDC, amount: "3000", paths, mid: "0.1110000", orderBook: null, venueQuotes: false });
  const thin = a.routes.find((r) => r.pathLabel === "XLM → AQUA → USDC");
  assert.equal(thin.verdict, "THIN");
  assert.ok(Number(thin.impactPct) >= 10);
  assert.match(thin.warnings.join(" "), /Thin liquidity/);
  assert.equal(a.best.pathLabel, "XLM → USDC");
  assert.equal(a.banner.level, "warning");
  assert.match(a.banner.title, /THIN LIQUIDITY/);
  assert.equal(a.routes.length, 2, "thin route never hidden");
});

test("absurd quote guard: route beating mid by > 5% -> ABSURD; exactly 5% is not absurd", () => {
  const paths = [rec("100.0000000", "11.0900000"), rec("100.0000000", "30.0000000", [AQUA])];
  const a = evaluateRoutes({ mode: "send", sourceAsset: XLM, destinationAsset: USDC, amount: "100", paths, mid: "0.1110000", orderBook: null, venueQuotes: false });
  const absurd = a.routes.find((r) => r.pathLabel === "XLM → AQUA → USDC");
  assert.equal(absurd.verdict, "ABSURD");
  assert.ok(Number(absurd.impactPct) < -5);
  assert.match(absurd.warnings.join(" "), /Absurd quote/);
  assert.equal(a.best.destinationAmount, "11.0900000", "absurd route is never chosen even with higher output");
  assert.equal(a.banner.level, "danger");
  assert.match(a.banner.title, /FAKE/);

  const edge = evaluateRoutes({ mode: "send", sourceAsset: XLM, destinationAsset: USDC, amount: "100", paths: [rec("100.0000000", "11.6550000")], mid: "0.1110000", venueQuotes: false });
  assert.notEqual(edge.routes[0].verdict, "ABSURD", "5.0% better is within tolerance");
  const over = evaluateRoutes({ mode: "send", sourceAsset: XLM, destinationAsset: USDC, amount: "100", paths: [rec("100.0000000", "11.6600000")], mid: "0.1110000", venueQuotes: false });
  assert.equal(over.routes[0].verdict, "ABSURD");
});

test("zero destination amount -> ABSURD 'returns nothing'", () => {
  const a = evaluateRoutes({ mode: "send", sourceAsset: XLM, destinationAsset: USDC, amount: "100", paths: [rec("100.0000000", "0.0000000")], mid: "0.1110000", venueQuotes: false });
  assert.equal(a.routes[0].verdict, "ABSURD");
  assert.match(a.routes[0].warnings[0], /returns nothing/);
  assert.equal(a.best, null);
});

test("empty records -> noRoute true, banner says no route, best null", () => {
  const obscure = fx("strict-send-obscure-no-route.json");
  assert.deepEqual(obscure.paths, []);
  const a = evaluateRoutes({ mode: "send", sourceAsset: XLM, destinationAsset: obscure.asset, amount: "100", paths: obscure.paths, mid: null, orderBook: { bids: [], asks: [] }, pool: null });
  assert.equal(a.noRoute, true);
  assert.deepEqual(a.routes, []);
  assert.equal(a.best, null);
  assert.equal(a.banner.level, "danger");
  assert.match(a.banner.text, /No route found for this size/);
});

test("strict-receive: live snapshot, absurd multi-hop caught, impact in the same direction", () => {
  const paths = fx("strict-receive-10.json");
  const a = evaluateRoutes({ mode: "receive", sourceAsset: XLM, destinationAsset: USDC, amount: "10", paths, mid, orderBook: book, pool });
  assert.equal(a.mode, "receive");
  const absurd = a.routes.find((r) => r.path.length === 2);
  assert.equal(absurd.verdict, "ABSURD");
  assert.ok(Number(absurd.impactPct) < -5, "negative impact = better than mid = suspicious");
  assert.ok(a.best);
  assert.ok(Number(a.best.impactPct) >= 0 && Number(a.best.impactPct) < 1, "positive small impact = slightly worse: " + a.best.impactPct);
  // ranked: executable by lowest source cost first
  const exec = a.routes.filter((r) => r.verdict === "BEST" || r.verdict === "EXECUTABLE");
  for (let i = 1; i < exec.length; i++) assert.ok(toStroops(exec[i - 1].sourceAmount) <= toStroops(exec[i].sourceAmount));
  assert.equal(a.banner.level, "danger");
});

test("strict-receive: paying more source than mid implies is positive impact; thin when >= 10%", () => {
  // mid 0.5 USDC/XLM -> 10 USDC should cost 20 XLM. 21 XLM = +5% worse; 23 XLM = +15% worse.
  const mk = (src) => ({ ...rec(src, "10.0000000"), });
  const a = evaluateRoutes({ mode: "receive", sourceAsset: XLM, destinationAsset: USDC, amount: "10", paths: [mk("21.0000000"), mk("23.0000000")], mid: "0.5000000", venueQuotes: false });
  const r21 = a.routes.find((r) => r.sourceAmount === "21.0000000");
  const r23 = a.routes.find((r) => r.sourceAmount === "23.0000000");
  assert.equal(r21.impactPct, "5.00");
  assert.equal(r21.verdict, "BEST");
  assert.equal(r23.impactPct, "15.00");
  assert.equal(r23.verdict, "THIN");
  const cheap = evaluateRoutes({ mode: "receive", sourceAsset: XLM, destinationAsset: USDC, amount: "10", paths: [mk("18.0000000")], mid: "0.5000000", venueQuotes: false });
  assert.equal(cheap.routes[0].verdict, "ABSURD", "paying 10% less than mid is an impossible quote");
});

test("strict-receive no route", () => {
  const a = evaluateRoutes({ mode: "receive", sourceAsset: XLM, destinationAsset: USDC, amount: "10", paths: [], mid: null, orderBook: { bids: [], asks: [] } });
  assert.equal(a.noRoute, true);
  assert.equal(a.best, null);
});

test("all routes thin/absurd -> no executable route, best null, danger banner", () => {
  const a = evaluateRoutes({ mode: "send", sourceAsset: XLM, destinationAsset: USDC, amount: "100", paths: [rec("100.0000000", "5.0000000"), rec("100.0000000", "50.0000000", [AQUA])], mid: "0.1110000", venueQuotes: false });
  assert.equal(a.best, null);
  assert.equal(a.noRoute, false);
  assert.equal(a.banner.title, "NO EXECUTABLE ROUTE");
  assert.deepEqual(a.routes.map((r) => r.verdict).sort(), ["ABSURD", "THIN"]);
});

test("order book depth walk: strict-send and strict-receive coverage", () => {
  const ob = { bids: [{ price: "0.5", amount: "10" }, { price: "0.4", amount: "10" }], asks: [] };
  const d1 = walkOrderBookDepth(ob, "send", "5");
  assert.equal(d1.covered, true);
  assert.equal(d1.destinationAmount, "2.5000000");
  const d2 = walkOrderBookDepth(ob, "send", "15");
  assert.equal(d2.covered, true);
  assert.equal(d2.destinationAmount, "7.0000000");
  const d3 = walkOrderBookDepth(ob, "send", "25");
  assert.equal(d3.covered, false);
  assert.equal(d3.coveragePct, "80.00");
  assert.equal(d3.filledDestination, "9.0000000");
  const r1 = walkOrderBookDepth(ob, "receive", "6");
  assert.equal(r1.covered, true);
  assert.equal(r1.sourceAmount, "12.5000000");
  const r2 = walkOrderBookDepth(ob, "receive", "10");
  assert.equal(r2.covered, false);
  assert.equal(r2.coveragePct, "90.00");
  const empty = walkOrderBookDepth({ bids: [], asks: [] }, "send", "1");
  assert.equal(empty.covered, false);
});

test("thin depth: direct SDEX route flagged THIN when the book cannot cover the size; partial fill shown", () => {
  const ob = { bids: [{ price: "0.111", amount: "50" }], asks: [{ price: "0.111", amount: "50" }] };
  const a = evaluateRoutes({ mode: "send", sourceAsset: XLM, destinationAsset: USDC, amount: "100", paths: [], mid: midRate(ob), orderBook: ob, pool: null });
  assert.equal(a.depth.covered, false);
  assert.equal(a.routes.length, 1);
  assert.equal(a.routes[0].verdict, "THIN");
  assert.match(a.routes[0].warnings.join(" "), /Partial fill/);
  assert.equal(a.best, null);
  assert.equal(a.noRoute, false);
});

test("AMM pool quote and pool mid fallback", () => {
  const p = { fee_bp: 30, reserves: [{ asset: "native", amount: "1000000" }, { asset: "USDC:" + USDC.issuer, amount: "100000" }] };
  assert.equal(poolMidRate(p, XLM, USDC), "0.1000000");
  assert.equal(poolMidRate(p, USDC, XLM), "10.0000000");
  const q = quoteAmmPool(p, XLM, USDC, "send", "1000");
  // 1000 * 0.997 / (1,000,000 + 997) * 100,000
  assert.equal(q.destinationAmount, "99.6006981");
  const qr = quoteAmmPool(p, XLM, USDC, "receive", "100");
  assert.ok(toStroops(qr.sourceAmount) > 10000000000n);
  assert.equal(quoteAmmPool(p, XLM, USDC, "receive", "100000"), null, "cannot buy the whole reserve");
  assert.equal(quoteAmmPool(null, XLM, USDC, "send", "1"), null);
});

test("duplicate venue quotes merge with the Horizon route", () => {
  const paths = fx("strict-send-100.json");
  const a = evaluateRoutes({ mode: "send", sourceAsset: XLM, destinationAsset: USDC, amount: "100", paths, mid, orderBook: book, pool });
  const keys = a.routes.map((r) => r.pathLabel + r.sourceAmount + r.destinationAmount);
  assert.equal(new Set(keys).size, keys.length);
});

test("no mid reference: impact null, routes still evaluated", () => {
  const a = evaluateRoutes({ mode: "send", sourceAsset: XLM, destinationAsset: USDC, amount: "100", paths: [rec("100.0000000", "11.0000000")], mid: null, venueQuotes: false });
  assert.equal(a.routes[0].impactPct, null);
  assert.equal(a.routes[0].verdict, "BEST");
  assert.equal(a.mid, null);
});

test("applyLimit: destMin 99% rounded down, sendMax 101% rounded up, custom tolerance", () => {
  assert.equal(applyLimit("11.0882382", "send"), "10.9773558");
  assert.equal(applyLimit("90.1855178", "receive"), "91.0873730");
  assert.equal(applyLimit("1.0000000", "receive", 1), "1.0001000");
  assert.equal(applyLimit("0.0000001", "send"), "0.0000000");
  assert.equal(applyLimit("10.0000000", "send", 0), "10.0000000");
  assert.equal(applyLimit("10.0000000", "send", 250), "9.7500000");
  assert.throws(() => applyLimit("0", "send"));
  assert.throws(() => applyLimit("1", "swap"));
  assert.throws(() => applyLimit("1", "send", 10000));
});

test("invalid mode rejected", () => {
  assert.throws(() => evaluateRoutes({ mode: "swap", sourceAsset: XLM, destinationAsset: USDC, amount: "1", paths: [] }));
  void clone;
});
