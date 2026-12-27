import { xdr } from "@stellar/stellar-sdk";
// PathAudit engine (pure): route evaluation, guards, protective limits.
// Day 3: evaluateRoutes, applyLimit, depth walks and venue quotes.
// Day 4: reconcileReceipt (quoted vs actual fill from operations and effects).
// No fetch, no DOM, no Date.now(). All math is BigInt stroops.

const STROOP = 10000000n;

export const ABSURD_BEAT_PCT = 5;   // a route beating mid-market by more than 5% is ABSURD
export const THIN_IMPACT_PCT = 10;  // impact >= 10% is THIN
export const DEFAULT_TOLERANCE_BPS = 100;

/** "1.5" -> 15000000n */
export function toStroops(amount) {
  const s = String(amount ?? "").trim();
  const m = s.match(/^(-?)(\d*)(?:\.(\d*))?$/);
  if (!m || (m[2] === "" && (m[3] === undefined || m[3] === ""))) throw new Error("invalid amount: " + amount);
  const frac = m[3] || "";
  if (frac.length > 7) throw new Error("amount has more than 7 decimals: " + amount);
  const whole = BigInt(m[2] || "0");
  const f = BigInt(frac.padEnd(7, "0") || "0");
  const v = whole * STROOP + f;
  return m[1] === "-" ? -v : v;
}

/** 15000000n -> "1.5000000" */
export function fromStroops(stroops) {
  let v = BigInt(stroops);
  const neg = v < 0n;
  if (neg) v = -v;
  const whole = v / STROOP;
  const frac = (v % STROOP).toString().padStart(7, "0");
  return (neg ? "-" : "") + whole + "." + frac;
}

function ceilDiv(a, b) {
  return (a + b - 1n) / b;
}

function priceToStroops(p) {
  if (p === undefined || p === null) return null;
  if (typeof p === "object" && p.n !== undefined && p.d !== undefined) {
    const d = BigInt(p.d);
    if (d === 0n) return null;
    return (BigInt(p.n) * STROOP) / d;
  }
  try {
    return toStroops(String(p));
  } catch {
    return null;
  }
}

/** Midpoint of best bid/ask, quote per 1 base, as a 7-decimal string, or null. */
export function midRate(orderBook) {
  if (!orderBook) return null;
  const bid = orderBook.bids && orderBook.bids[0] ? priceToStroops(orderBook.bids[0].price_r ?? orderBook.bids[0].price) : null;
  const ask = orderBook.asks && orderBook.asks[0] ? priceToStroops(orderBook.asks[0].price_r ?? orderBook.asks[0].price) : null;
  if (bid !== null && ask !== null) return fromStroops((bid + ask) / 2n);
  if (bid !== null) return fromStroops(bid);
  if (ask !== null) return fromStroops(ask);
  return null;
}

// ---------- assets ----------

export function isNative(a) {
  if (!a) return false;
  if (typeof a === "string") return a === "native" || a === "XLM";
  return a.asset_type === "native" || ((a.code === "XLM" || a.code === "native") && !a.issuer);
}

/** Horizon asset (record fields, "CODE:ISSUER", "native") or { code, issuer } -> { code, issuer|null }. */
export function normalizeAsset(a) {
  if (!a) return null;
  if (typeof a === "string") {
    if (a === "native" || a === "XLM") return { code: "XLM", issuer: null };
    const i = a.indexOf(":");
    if (i < 0) return { code: a, issuer: null };
    return { code: a.slice(0, i), issuer: a.slice(i + 1) };
  }
  if (a.asset_type === "native") return { code: "XLM", issuer: null };
  if (a.asset_type === "liquidity_pool_shares") return { code: "pool", issuer: a.liquidity_pool_id || null };
  if (a.asset_type) return { code: a.asset_code, issuer: a.asset_issuer };
  if (isNative(a)) return { code: "XLM", issuer: null };
  return { code: a.code, issuer: a.issuer || null };
}

export function assetKey(a) {
  const n = normalizeAsset(a);
  if (!n) return "";
  return n.issuer ? n.code + ":" + n.issuer : "native";
}

export function sameAsset(a, b) {
  return assetKey(a) === assetKey(b);
}

export function assetCode(a) {
  const n = normalizeAsset(a);
  return n ? n.code : "?";
}

function pctString(numer, denom) {
  // percent with 2 decimals, rounded half away from zero
  if (denom === 0n) return null;
  const scaled = numer * 10000n; // percent * 100
  const neg = (scaled < 0n) !== (denom < 0n);
  const a = scaled < 0n ? -scaled : scaled;
  const d = denom < 0n ? -denom : denom;
  const q = (a * 2n + d) / (2n * d);
  const whole = q / 100n;
  const frac = (q % 100n).toString().padStart(2, "0");
  return (neg && q !== 0n ? "-" : "") + whole + "." + frac;
}

function fmtPct(s) {
  if (s === null || s === undefined) return "n/a";
  return s + "%";
}

function trimAmount(s) {
  return String(s).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
}

// ---------- depth ----------

/**
 * Walk the bids of the direct order book (selling = source asset, buying = destination asset).
 * strict-send: sell up to the given amount of the source asset.
 * strict-receive: buy the given amount of the destination asset.
 * Returns coverage and the SDEX-only quote.
 */
export function walkOrderBookDepth(orderBook, mode, amount) {
  const bids = (orderBook && orderBook.bids) || [];
  const want = toStroops(amount);
  let sold = 0n;     // source asset sold
  let bought = 0n;   // destination asset bought
  let levels = 0;
  let totalSourceDepth = 0n;
  let totalDestDepth = 0n;
  const parsed = [];
  for (const b of bids) {
    const price = priceToStroops(b.price_r ?? b.price); // destination per source
    const amt = toStroops(b.amount);
    if (!price || price <= 0n || amt <= 0n) continue;
    parsed.push({ price, amt });
    totalSourceDepth += amt;
    totalDestDepth += (amt * price) / STROOP;
  }
  for (const { price, amt } of parsed) {
    if (mode === "send") {
      const left = want - sold;
      if (left <= 0n) break;
      const take = amt < left ? amt : left;
      sold += take;
      bought += (take * price) / STROOP;
      levels++;
    } else {
      const left = want - bought;
      if (left <= 0n) break;
      const levelDest = (amt * price) / STROOP;
      if (levelDest <= left) {
        sold += amt;
        bought += levelDest;
      } else {
        sold += ceilDiv(left * STROOP, price);
        bought += left;
      }
      levels++;
    }
  }
  const covered = mode === "send" ? sold >= want : bought >= want;
  const filled = mode === "send" ? bought > 0n : sold > 0n;
  return {
    covered,
    levels,
    sourceAmount: fromStroops(mode === "send" ? want : sold),
    destinationAmount: fromStroops(mode === "send" ? bought : want),
    filledSource: fromStroops(sold),
    filledDestination: fromStroops(bought),
    coveragePct: want === 0n ? null : mode === "send" ? pctString(sold > want ? want : sold, want) : pctString(bought > want ? want : bought, want),
    totalDepthSource: fromStroops(totalSourceDepth),
    totalDepthDestination: fromStroops(totalDestDepth),
    hasQuote: filled && covered,
  };
}

function poolReserves(pool, sourceAsset, destinationAsset) {
  if (!pool || !Array.isArray(pool.reserves) || pool.reserves.length !== 2) return null;
  const r0 = pool.reserves[0];
  const r1 = pool.reserves[1];
  let src;
  let dst;
  if (sameAsset(r0.asset, sourceAsset) && sameAsset(r1.asset, destinationAsset)) { src = r0; dst = r1; }
  else if (sameAsset(r1.asset, sourceAsset) && sameAsset(r0.asset, destinationAsset)) { src = r1; dst = r0; }
  else return null;
  const x = toStroops(src.amount);
  const y = toStroops(dst.amount);
  if (x <= 0n || y <= 0n) return null;
  const feeBp = BigInt(pool.fee_bp === undefined || pool.fee_bp === null ? 30 : pool.fee_bp);
  return { x, y, feeBp };
}

/** Pool reserve ratio, destination per source, or null. */
export function poolMidRate(pool, sourceAsset, destinationAsset) {
  const r = poolReserves(pool, sourceAsset, destinationAsset);
  if (!r) return null;
  return fromStroops((r.y * STROOP) / r.x);
}

/** Constant-product AMM quote (fee taken on input), as Stellar computes it. */
export function quoteAmmPool(pool, sourceAsset, destinationAsset, mode, amount) {
  const r = poolReserves(pool, sourceAsset, destinationAsset);
  if (!r) return null;
  const { x, y, feeBp } = r;
  const amt = toStroops(amount);
  if (amt <= 0n) return null;
  if (mode === "send") {
    const inAfterFee = amt - (amt * feeBp) / 10000n;
    const out = (y * inAfterFee) / (x + inAfterFee);
    if (out <= 0n) return null;
    return { sourceAmount: fromStroops(amt), destinationAmount: fromStroops(out) };
  }
  if (amt >= y) return null; // pool cannot deliver more than its reserve
  const num = x * amt * 10000n;
  const den = (y - amt) * (10000n - feeBp);
  const inp = ceilDiv(num, den) + 1n; // round up, +1 stroop rounding as in stellar-core
  return { sourceAmount: fromStroops(inp), destinationAmount: fromStroops(amt) };
}

// ---------- limits ----------

/**
 * Protective limit from the audited quote.
 * strict-send: destMin = quoted destination * (1 - tolerance); rounded down.
 * strict-receive: sendMax = quoted source * (1 + tolerance); rounded up.
 */
export function applyLimit(quoted, mode, toleranceBps = DEFAULT_TOLERANCE_BPS) {
  const q = toStroops(quoted);
  if (q <= 0n) throw new Error("quoted amount must be positive");
  const nBps = Number(toleranceBps);
  if (!Number.isFinite(nBps)) throw new Error("tolerance must be between 0 and 9999 bps");
  const bps = BigInt(Math.round(nBps));
  if (bps < 0n || bps >= 10000n) throw new Error("tolerance must be between 0 and 9999 bps");
  if (mode === "send") return fromStroops((q * (10000n - bps)) / 10000n);
  if (mode === "receive") return fromStroops(ceilDiv(q * (10000n + bps), 10000n));
  throw new Error("unknown mode: " + mode);
}

// ---------- route evaluation ----------

function routeRecordAssets(rec, sourceAsset, destinationAsset) {
  const src = rec.source_asset_type ? normalizeAsset({ asset_type: rec.source_asset_type, asset_code: rec.source_asset_code, asset_issuer: rec.source_asset_issuer }) : normalizeAsset(sourceAsset);
  const dst = rec.destination_asset_type ? normalizeAsset({ asset_type: rec.destination_asset_type, asset_code: rec.destination_asset_code, asset_issuer: rec.destination_asset_issuer }) : normalizeAsset(destinationAsset);
  return { src, dst };
}

function hopsOf(rec) {
  return (rec.path || []).map((h) => normalizeAsset(h));
}

function pathKey(src, hops, dst) {
  return [src, ...hops, dst].map(assetKey).join(">");
}

function hopWord(hops) {
  return hops.length === 1 ? "1 hop" : hops.length + " hops";
}

/**
 * Evaluate Horizon path records (plus optional direct SDEX / AMM venue quotes).
 * See docs/KESTREL-SPEC.md sections 8.3 and 9.2.
 */
export function evaluateRoutes(input) {
  const {
    mode, sourceAsset, destinationAsset, amount,
    paths = [], mid = null, orderBook = null, pool = null,
    venueQuotes = true,
  } = input || {};
  if (mode !== "send" && mode !== "receive") throw new Error("mode must be send or receive");
  const src = normalizeAsset(sourceAsset);
  const dst = normalizeAsset(destinationAsset);
  const srcCode = src.code;
  const dstCode = dst.code;
  const midS = mid !== null && mid !== undefined && mid !== "" ? toStroops(mid) : null;
  const hasMid = midS !== null && midS > 0n;

  const depth = orderBook ? walkOrderBookDepth(orderBook, mode, amount) : null;

  const candidates = [];
  (paths || []).forEach((rec, i) => {
    const a = routeRecordAssets(rec, src, dst);
    candidates.push({
      origin: "horizon",
      horizonIndex: i,
      src: a.src, dst: a.dst,
      hops: hopsOf(rec),
      sourceAmount: rec.source_amount,
      destinationAmount: rec.destination_amount,
    });
  });

  if (venueQuotes && depth && depth.hasQuote) {
    candidates.push({ origin: "sdex", src, dst, hops: [], sourceAmount: depth.sourceAmount, destinationAmount: depth.destinationAmount });
  } else if (venueQuotes && depth && !depth.covered && (mode === "send" ? toStroops(depth.filledDestination) > 0n : toStroops(depth.filledSource) > 0n)) {
    candidates.push({ origin: "sdex", src, dst, hops: [], sourceAmount: depth.filledSource, destinationAmount: depth.filledDestination, partial: true });
  }
  if (venueQuotes && pool) {
    const q = quoteAmmPool(pool, src, dst, mode, amount);
    if (q) candidates.push({ origin: "amm", src, dst, hops: [], sourceAmount: q.sourceAmount, destinationAmount: q.destinationAmount });
  }

  // Merge duplicates: same hop sequence and same amounts.
  const merged = [];
  const seen = new Map();
  for (const c of candidates) {
    const key = pathKey(c.src, c.hops, c.dst) + "|" + toStroops(c.sourceAmount) + "|" + toStroops(c.destinationAmount);
    if (seen.has(key)) {
      const m = seen.get(key);
      if (!m.origins.includes(c.origin)) m.origins.push(c.origin);
      if (c.origin === "horizon" && m.origin !== "horizon") m.origin = "horizon";
      continue;
    }
    const m = { ...c, origins: [c.origin] };
    seen.set(key, m);
    merged.push(m);
  }

  const routes = merged.map((c, idx) => {
    const s = toStroops(c.sourceAmount);
    const d = toStroops(c.destinationAmount);
    const warnings = [];
    let effective = null;
    let impact = null;       // percent number for thresholds
    let impactStr = null;
    let verdict = "EXECUTABLE";

    if (s <= 0n || d <= 0n) {
      verdict = "ABSURD";
      warnings.push("Route returns nothing at this size");
    } else {
      effective = (d * STROOP) / s; // destination per source
      if (hasMid) {
        if (mode === "send") {
          impactStr = pctString(midS - effective, midS);
          impact = (Number(midS - effective) / Number(midS)) * 100;
        } else {
          // Compare the source cost with the cost at mid, so positive always means worse.
          const expectedSource = ceilDiv(d * STROOP, midS);
          impactStr = pctString(s - expectedSource, expectedSource);
          impact = (Number(s - expectedSource) / Number(expectedSource)) * 100;
        }
      }
    }

    const beat = hasMid && effective !== null ? (Number(effective - midS) / Number(midS)) * 100 : null;
    if (verdict !== "ABSURD" && hasMid) {
      if ((beat !== null && beat > ABSURD_BEAT_PCT) || (impact !== null && impact < -ABSURD_BEAT_PCT)) {
        verdict = "ABSURD";
        warnings.push("Absurd quote: effective rate " + fromStroops(effective) + " " + dstCode + "/" + srcCode + " beats mid-market " + fromStroops(midS) + " by " + (beat !== null ? beat.toFixed(2) : "?") + "% (more than " + ABSURD_BEAT_PCT + "%); likely fake or mispriced liquidity");
      }
    }
    if (c.partial && verdict === "EXECUTABLE") {
      verdict = "THIN";
      warnings.push("Partial fill: the SDEX order book runs out after " + fmtPct(depth.coveragePct) + " of this size; quoted amounts are the partial fill only");
    }
    if (verdict === "EXECUTABLE" && impact !== null && impact >= THIN_IMPACT_PCT) {
      verdict = "THIN";
      warnings.push("Thin liquidity: price impact " + fmtPct(impactStr) + " vs mid-market (threshold " + THIN_IMPACT_PCT + "%)");
    }
    const direct = c.hops.length === 0 && sameAsset(c.src, src) && sameAsset(c.dst, dst);
    // Depth shortfall marks a direct route THIN only when that route relies on the order book:
    // the SDEX-only quote, or a route with no mid reference. A Horizon/AMM direct route that
    // still fills close to mid is filled by pool liquidity, so it only gets a note.
    if (direct && depth && !depth.covered) {
      const bookReliant = c.origins.includes("sdex") || !hasMid;
      if (verdict === "EXECUTABLE" && bookReliant) {
        verdict = "THIN";
        warnings.push("Thin depth: the direct order book covers only " + fmtPct(depth.coveragePct) + " of this size");
      } else if (bookReliant) {
        warnings.push("Direct order book covers only " + fmtPct(depth.coveragePct) + " of this size");
      } else {
        warnings.push("Direct order book alone covers only " + fmtPct(depth.coveragePct) + " of this size; this route is filled by pool liquidity");
      }
    }
    if (!hasMid && verdict !== "ABSURD") warnings.push("No mid-market reference (empty order book and no pool reserves); impact not computed");

    const label = [c.src, ...c.hops, c.dst].map((a) => a.code).join(" → ");
    let name;
    if (c.origins.includes("horizon")) name = c.hops.length === 0 ? "Horizon best path · direct" : "Horizon path · " + hopWord(c.hops);
    else if (c.origin === "sdex") name = "SDEX order book";
    else name = "AMM pool";

    return {
      id: "r" + (idx + 1),
      name,
      origin: c.origin,
      origins: c.origins,
      direct,
      path: c.hops,
      pathLabel: label,
      sourceAmount: fromStroops(s),
      destinationAmount: fromStroops(d),
      effectiveRate: effective !== null ? fromStroops(effective) : null,
      impactPct: impactStr,
      verdict,
      warnings,
      _s: s,
      _d: d,
    };
  });

  // Rank: executable routes first (best output first), then THIN, then ABSURD.
  const tier = (v) => (v === "EXECUTABLE" ? 0 : v === "THIN" ? 1 : 2);
  const byOutput = (a, b) => {
    if (mode === "send") return a._d === b._d ? 0 : a._d > b._d ? -1 : 1;
    return a._s === b._s ? 0 : a._s < b._s ? -1 : 1;
  };
  routes.sort((a, b) => tier(a.verdict) - tier(b.verdict) || byOutput(a, b));

  const executable = routes.filter((r) => r.verdict === "EXECUTABLE");
  let best = null;
  if (executable.length) {
    best = executable[0];
    best.verdict = "BEST";
  }

  const horizonCount = (paths || []).length;
  const noRoute = horizonCount === 0 && routes.length === 0;
  const thin = routes.filter((r) => r.verdict === "THIN");
  const absurd = routes.filter((r) => r.verdict === "ABSURD");
  const sizeLabel = trimAmount(amount) + " " + (mode === "send" ? srcCode : dstCode);

  let banner = null;
  if (noRoute) {
    banner = { level: "danger", title: "NO ROUTE", text: "No route found for this size: Horizon returned no path from " + srcCode + " to " + dstCode + " for " + sizeLabel + ", and neither the direct order book nor a direct pool can fill it. Building and signing are disabled." };
  } else if (!best) {
    banner = { level: "danger", title: "NO EXECUTABLE ROUTE", text: "No executable route at this size. " + describeRejected(thin, absurd) + " Building and signing are disabled." };
  } else if (absurd.length) {
    banner = { level: "danger", title: "FAKE / THIN LIQUIDITY", text: "Fake or thin liquidity detected. " + describeRejected(thin, absurd) + " Kestrel rejects " + (absurd.length + thin.length === 1 ? "it" : "them") + " and keeps " + best.name + " (" + best.pathLabel + ")." };
  } else if (thin.length) {
    banner = { level: "warning", title: "THIN LIQUIDITY", text: "Thin liquidity on " + (thin.length === 1 ? "one route" : thin.length + " routes") + ". " + thin.map((r) => r.pathLabel + " (" + r.name + "): " + (r.warnings[0] || "thin")).join("; ") + "." };
  } else if (horizonCount === 0) {
    banner = { level: "warning", title: "HORIZON FOUND NO PATH", text: "Horizon returned no path for this size; only direct venue quotes are shown. Best executable: " + best.name + "." };
  } else {
    banner = { level: "info", title: "LIQUIDITY OK", text: (routes.length === 1 ? "The route fills" : "All " + routes.length + " routes fill") + " close to mid-market at this size. Best: " + best.name + " (" + best.pathLabel + ")." };
  }

  const clean = routes.map((r) => {
    const { _s, _d, ...rest } = r;
    return rest;
  });
  const bestClean = best ? clean.find((r) => r.id === best.id) : null;

  return {
    mode,
    mid: hasMid ? fromStroops(midS) : null,
    routes: clean,
    noRoute,
    best: bestClean,
    banner,
    depth: depth ? { covered: depth.covered, coveragePct: depth.coveragePct, levels: depth.levels, totalDepthSource: depth.totalDepthSource, totalDepthDestination: depth.totalDepthDestination } : null,
    horizonRouteCount: horizonCount,
  };
}

function describeRejected(thin, absurd) {
  const parts = [];
  for (const r of absurd) parts.push(r.pathLabel + " (" + r.name + ") quotes an impossible price" + (r.impactPct !== null ? ", impact " + fmtPct(r.impactPct) : ""));
  for (const r of thin) parts.push(r.pathLabel + " (" + r.name + ") is thin" + (r.warnings[0] ? ": " + r.warnings[0] : ""));
  return parts.length ? parts.join("; ") + "." : "";
}

// ---------- receipts ----------

function opAsset(op, prefix) {
  const t = op[prefix + "asset_type"];
  if (!t || t === "native") return { code: "XLM", issuer: null };
  return { code: op[prefix + "asset_code"], issuer: op[prefix + "asset_issuer"] };
}

function effectAssetKey(e) {
  if (!e.asset_type || e.asset_type === "native") return "native";
  if (e.asset_type === "liquidity_pool_shares") return "pool:" + (e.liquidity_pool_id || "");
  return e.asset_code + ":" + e.asset_issuer;
}

function labelAsset(a) {
  const n = normalizeAsset(a);
  if (!n) return "?";
  return n.issuer ? n.code : "XLM";
}

function safeStroops(v) {
  try { return toStroops(String(v)); } catch { return null; }
}

/** Collect operation / transaction result codes from a result_xdr or a codes object. */
export function resultCodesOf(input) {
  const codes = [];
  if (input.resultCodes) {
    const rc = input.resultCodes;
    if (rc.transaction) codes.push(String(rc.transaction));
    for (const c of rc.operations || []) codes.push(String(c));
  }
  if (input.resultXdr) {
    try {
      const r = xdr.TransactionResult.fromXDR(String(input.resultXdr), "base64");
      const text = JSON.stringify(r.result, (k, v) => (typeof v === "bigint" ? v.toString() : v));
      for (const m of text.matchAll(/"(?:type)":"([A-Za-z_]+)"/g)) codes.push(m[1]);
      for (const m of text.matchAll(/"path_payment_strict_(?:send|receive)":"([a-z_]+)"/g)) codes.push(m[1]);
    } catch {
      /* unreadable result xdr: fall back to FAILED */
    }
  }
  return codes;
}

function roundBps(numer, denom) {
  // numer/denom * 10000, rounded half away from zero
  const scaled = numer * 10000n;
  const neg = (scaled < 0n) !== (denom < 0n);
  const a = scaled < 0n ? -scaled : scaled;
  const d = denom < 0n ? -denom : denom;
  const q = (a * 2n + d) / (2n * d);
  return Number(neg ? -q : q);
}

/**
 * Reconcile a submitted path payment against the audited quote.
 * input: { network, mode?, hash, quoted?, operations, effects, successful?,
 *          transaction?, resultXdr?, resultCodes? }
 * mode is inferred from the path payment operation when omitted.
 * quoted defaults to the quote implied by nothing; when missing, the
 * protective limit in the operation (destMin / sendMax) is NOT used as quote,
 * and deltaBps stays null.
 */
export function reconcileReceipt(input) {
  if (!input) throw new Error("input is required");
  const ops = Array.isArray(input.operations) ? input.operations : [];
  const effects = Array.isArray(input.effects) ? input.effects : [];
  const tx = input.transaction || null;
  const pp = ops.filter((o) => o && (o.type === "path_payment_strict_send" || o.type === "path_payment_strict_receive"));
  const successful = input.successful !== undefined ? Boolean(input.successful)
    : tx && tx.successful !== undefined ? Boolean(tx.successful)
    : ops.length ? ops.every((o) => o.transaction_successful !== false) : false;
  const codes = resultCodesOf({ resultXdr: input.resultXdr || (tx && tx.result_xdr), resultCodes: input.resultCodes });

  const base = {
    network: input.network,
    hash: input.hash || (tx && tx.hash) || (ops[0] && ops[0].transaction_hash) || null,
    feePaid: tx && tx.fee_charged !== undefined ? String(tx.fee_charged) : null,
    timestamp: (tx && tx.created_at) || (ops[0] && ops[0].created_at) || null,
    resultCodes: codes,
  };
  if (input.n !== undefined) base.n = input.n;

  if (pp.length === 0) {
    return {
      ...base,
      mode: input.mode || null,
      route: "",
      quoted: input.quoted !== undefined && input.quoted !== null ? String(input.quoted) : null,
      actual: null,
      deltaBps: null,
      status: "NOT_PATH_PAYMENT",
      crossCheckOk: false,
      error: "This transaction has no path payment operation",
    };
  }

  // Use the last path payment in the transaction (the swap itself).
  const op = pp[pp.length - 1];
  const opMode = op.type === "path_payment_strict_send" ? "send" : "receive";
  const mode = input.mode === "send" || input.mode === "receive" ? input.mode : opMode;
  const srcAsset = opAsset(op, "source_");
  const dstAsset = opAsset(op, "");
  const route = [labelAsset(srcAsset), ...(op.path || []).map(labelAsset), labelAsset(dstAsset)].join(" -> ");
  const size = mode === "send" ? op.source_amount : op.amount;
  const limit = mode === "send" ? op.destination_min : op.source_max;

  let quoted = null;
  if (input.quoted !== undefined && input.quoted !== null && String(input.quoted).trim() !== "") {
    const q = safeStroops(input.quoted);
    if (q === null || q <= 0n) throw new Error("quoted must be a positive amount");
    quoted = fromStroops(q);
  }

  let actual = null;
  let status;
  let crossCheckOk;
  const notes = [];
  if (!successful) {
    const limitTrip = codes.some((c) => /under_?dest_?min|over_?send_?max/i.test(c));
    status = limitTrip ? "FAILED_LIMIT" : "FAILED";
    // A failed transaction applies nothing, so no balance effects must exist.
    const moved = effects.filter((e) => e.type === "account_credited" || e.type === "account_debited");
    crossCheckOk = moved.length === 0;
    if (!crossCheckOk) notes.push("Transaction failed but balance effects were returned");
    if (status === "FAILED_LIMIT") notes.push("The protective " + (mode === "send" ? "destMin" : "sendMax") + " " + (limit ?? "?") + " tripped: the fill would have been worse than allowed, so nothing was swapped.");
  } else {
    status = "FILLED";
    const actualStr = mode === "send" ? op.amount : op.source_amount;
    const a = safeStroops(actualStr);
    actual = a === null ? null : fromStroops(a);
    // Cross-check with effects: strict-send -> destination credited; strict-receive -> source debited.
    let sum = 0n;
    let found = false;
    for (const e of effects) {
      if (mode === "send") {
        if (e.type === "account_credited" && e.account === op.to && effectAssetKey(e) === assetKey(dstAsset)) {
          sum += safeStroops(e.amount) ?? 0n; found = true;
        }
      } else if (e.type === "account_debited" && e.account === op.from && effectAssetKey(e) === assetKey(srcAsset)) {
        sum += safeStroops(e.amount) ?? 0n; found = true;
      }
    }
    crossCheckOk = found && a !== null && sum === a;
    if (!crossCheckOk) notes.push("Operation result " + (actual ?? "?") + " does not agree with " + (mode === "send" ? "account_credited" : "account_debited") + " effects (" + (found ? fromStroops(sum) : "none") + ")");
  }

  let deltaBps = null;
  if (status === "FILLED" && quoted !== null && actual !== null) {
    const q = toStroops(quoted);
    const a = toStroops(actual);
    // strict-send: (actual - quoted) / quoted; strict-receive: sign flipped. Negative = worse than quoted.
    deltaBps = mode === "send" ? roundBps(a - q, q) : roundBps(q - a, q);
  }

  return {
    ...base,
    mode,
    opMode,
    route,
    path: (op.path || []).map((h) => normalizeAsset(h)),
    sourceAsset: srcAsset,
    destinationAsset: dstAsset,
    sourceAccount: op.from,
    destinationAccount: op.to,
    size: size !== undefined ? String(size) : null,
    limit: limit !== undefined ? String(limit) : null,
    sentAmount: op.source_amount !== undefined ? String(op.source_amount) : null,
    receivedAmount: op.amount !== undefined ? String(op.amount) : null,
    quoted,
    actual,
    deltaBps,
    status,
    crossCheckOk,
    notes,
  };
}
