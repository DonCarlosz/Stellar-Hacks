// ClaimBait engine (pure). Day 1: exported contract + helpers; scoring and batch
// planning are completed on Day 2.

export const CANONICAL_ASSETS = [
  { code: "USDC", issuer: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN", label: "Circle USDC" },
];

export const CANONICAL_TICKERS = ["USDC", "EURC", "AQUA", "YXLM", "XLM"];

export const SCORE_WEIGHTS = {
  lookalikeTicker: 35,
  freeHostingDomain: 25,
  tomlMissing: 20,
  tomlDoesNotVouch: 25,
  issuerMismatch: 40,
  blocklisted: 40,
  authFlags: 10,
};

export const VERDICT_THRESHOLDS = { safeBelow: 20, reviewBelow: 45 };

export const FREE_HOSTING_SUFFIXES = ["pages.dev", "vercel.app", "netlify.app", "workers.dev", "github.io"];

/** Parse a 64-hex claimable balance id or the Horizon "00000000<hex>" form into the 72-hex id used by the SDK. */
export function normalizeBalanceId(id) {
  const s = String(id || "").trim().toLowerCase();
  if (/^[0-9a-f]{64}$/.test(s)) return `00000000${s}`;
  if (/^00000000[0-9a-f]{64}$/.test(s)) return s;
  throw new Error("invalid claimable balance id");
}

/** Split a Horizon asset string "CODE:GISSUER" (or "native") into { code, issuer }. */
export function splitAsset(asset) {
  if (!asset || asset === "native") return { code: "XLM", issuer: null };
  const i = asset.indexOf(":");
  if (i < 0) return { code: asset, issuer: null };
  return { code: asset.slice(0, i), issuer: asset.slice(i + 1) };
}

export function verdictForScore(score) {
  if (score < VERDICT_THRESHOLDS.safeBelow) return "SAFE";
  if (score < VERDICT_THRESHOLDS.reviewBelow) return "REVIEW";
  return "SPAM";
}

/** Score one pending claimable balance. Implemented on Day 2. */
export function scoreClaimableBalance(input) {
  void input;
  throw new Error("not implemented: scoreClaimableBalance (Day 2)");
}

/** Score a list and return rows sorted SPAM, REVIEW, SAFE. Implemented on Day 2. */
export function evaluateClaimables(inputs) {
  void inputs;
  throw new Error("not implemented: evaluateClaimables (Day 2)");
}

/** Decide which operations a safe batch claim needs. Implemented on Day 2. */
export function planBatchClaim(input) {
  void input;
  throw new Error("not implemented: planBatchClaim (Day 2)");
}
