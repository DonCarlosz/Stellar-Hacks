// PathAudit engine (pure). Day 1: stroop math implemented; route audit, limits
// and receipts are completed on Days 3-4.

const STROOP = 10000000n;

/** "1.5" -> 15000000n */
export function toStroops(amount) {
  const s = String(amount ?? "").trim();
  const m = s.match(/^(-?)(\d*)(?:\.(\d*))?$/);
  if (!m || (m[2] === "" && (m[3] === undefined || m[3] === ""))) throw new Error(`invalid amount: ${amount}`);
  const frac = m[3] || "";
  if (frac.length > 7) throw new Error(`amount has more than 7 decimals: ${amount}`);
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
  return `${neg ? "-" : ""}${whole}.${frac}`;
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

/** Implemented on Day 3. */
export function evaluateRoutes(input) {
  void input;
  throw new Error("not implemented: evaluateRoutes (Day 3)");
}

/** destMin for strict-send, sendMax for strict-receive. Implemented on Day 3. */
export function applyLimit(quoted, mode, toleranceBps = 100) {
  void quoted; void mode; void toleranceBps;
  throw new Error("not implemented: applyLimit (Day 3)");
}

/** Implemented on Day 4. */
export function reconcileReceipt(input) {
  void input;
  throw new Error("not implemented: reconcileReceipt (Day 4)");
}
