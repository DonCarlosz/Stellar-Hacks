// ClaimBait engine (pure). Scores pending claimable balances with traceable
// reasons and plans the operations of a safe batch claim. No fetch, no DOM,
// no Date.now(): network reads happen in src/lib/claimbaitScan.js and "now" is
// passed in.
import { toStroops, fromStroops } from "./pathaudit.js";

export const CANONICAL_ASSETS = [
  { code: "USDC", issuer: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN", label: "Circle USDC" },
  { code: "EURC", issuer: "GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2", label: "Circle EURC" },
  { code: "AQUA", issuer: "GBNZILSTVQZ4R7IKQDGHYGY2QXL5QOFJYQMXPKWRRM5PAV7Y4M67AQUA", label: "Aquarius AQUA" },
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

export const BASE_RESERVE_STROOPS = 5000000n; // 0.5 XLM per subentry
export const MAX_OPS_PER_TX = 100;

/** Parse a 64-hex claimable balance id or the Horizon "00000000<hex>" form into the 72-hex id used by the SDK. */
export function normalizeBalanceId(id) {
  const s = String(id || "").trim().toLowerCase();
  if (/^[0-9a-f]{64}$/.test(s)) return "00000000" + s;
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

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** Liquidity pool ids are 64 hex chars; account ids are 56-char G... strkeys. */
export function isPoolShareAsset(asset) {
  return typeof asset === "string" && /^[0-9a-f]{64}$/i.test(asset);
}

function normalizeDomain(d) {
  return String(d || "").trim().toLowerCase().replace(/\.$/, "");
}

// Common confusables folded to ASCII so homoglyph tickers (e.g. Cyrillic "Ѕ") are caught.
const CONFUSABLES = {
  "\u0410": "A", "\u0412": "B", "\u0421": "C", "\u0415": "E", "\u041D": "H", "\u0406": "I", "\u0408": "J", "\u041A": "K", "\u041C": "M", "\u041E": "O",
  "\u0420": "P", "\u0405": "S", "\u0422": "T", "\u0423": "Y", "\u0425": "X", "\u051A": "Q", "\u051C": "W", "\u050C": "G", "\u04AE": "Y", "\u04C0": "I",
  "\u0391": "A", "\u0392": "B", "\u0395": "E", "\u0396": "Z", "\u0397": "H", "\u0399": "I", "\u039A": "K", "\u039C": "M", "\u039D": "N", "\u039F": "O",
  "\u03A1": "P", "\u03A4": "T", "\u03A5": "Y", "\u03A7": "X",
  "0": "O", "1": "I", "|": "I", "!": "I", "5": "S", "$": "S",
};

/** NFKC + uppercase + strip zero-width chars + fold confusables. */
export function normalizeTicker(code) {
  let s = String(code || "").normalize("NFKC").replace(/[\u200B-\u200D\u2060\uFEFF]/g, "").toUpperCase();
  s = Array.from(s, (ch) => CONFUSABLES[ch] || ch).join("");
  return s;
}

export function levenshtein(a, b) {
  const s = Array.from(a);
  const t = Array.from(b);
  let prev = Array.from({ length: t.length + 1 }, (_, j) => j);
  for (let i = 1; i <= s.length; i++) {
    const cur = [i];
    for (let j = 1; j <= t.length; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    prev = cur;
  }
  return prev[t.length];
}

/**
 * Lookalike check. Returns null or { kind, detail }.
 * - a credit asset whose code is "XLM" imitates native XLM
 * - edit distance exactly 1 from a canonical ticker (after normalization)
 */
export function lookalikeTicker(code, isNative) {
  if (isNative) return null;
  const n = normalizeTicker(code);
  if (n === "XLM") return { kind: "native", detail: 'Ticker imitates native XLM, but a claimable balance of a credit asset named "XLM" is not native XLM' };
  const plain = String(code || "").normalize("NFKC").toUpperCase();
  // Exact canonical tickers are not lookalikes (yXLM is one edit from XLM). Homoglyphs are handled below.
  if (CANONICAL_TICKERS.includes(n) && plain === n && n !== "XLM") return null;
  for (const t of CANONICAL_TICKERS) {
    if (n === t && plain !== t) return { kind: "homoglyph", detail: "Lookalike ticker: " + JSON.stringify(String(code)) + " imitates " + t + " with look-alike characters" };
    if (n !== t && levenshtein(n, t) === 1) {
      return { kind: "edit1", detail: "Lookalike ticker: " + JSON.stringify(String(code)) + " is one character away from " + t };
    }
  }
  return null;
}

export function isFreeHostingDomain(domain) {
  const d = normalizeDomain(domain);
  if (!d) return null;
  return FREE_HOSTING_SUFFIXES.find((s) => d === s || d.endsWith("." + s)) || null;
}

function stroopsOrZero(v) {
  try { return toStroops(v ?? "0"); } catch { return 0n; }
}

function findTrustline(account, code, issuer) {
  if (!account || !Array.isArray(account.balances)) return null;
  return account.balances.find((b) => b.asset_code === code && b.asset_issuer === issuer && b.asset_type !== "liquidity_pool_shares") || null;
}

function assetKey(code, issuer) {
  return code + ":" + issuer;
}

// ---------------------------------------------------------------------------
// Claim predicates
// ---------------------------------------------------------------------------

/**
 * Evaluate a Horizon claim predicate at time "now" (ms).
 * createdAtMs is the claimable balance creation time (best effort: last_modified_time),
 * needed for rel_before. Returns { ok, known, detail }.
 */
export function evaluatePredicate(pred, now, createdAtMs) {
  if (!pred || typeof pred !== "object") return { ok: true, known: true, detail: "unconditional" };
  if (pred.unconditional === true) return { ok: true, known: true, detail: "unconditional" };
  if (Array.isArray(pred.and)) {
    const parts = pred.and.map((p) => evaluatePredicate(p, now, createdAtMs));
    const ok = parts.every((p) => p.ok);
    const failed = parts.filter((p) => !p.ok);
    return { ok, known: parts.every((p) => p.known), detail: ok ? "all conditions met" : failed.map((p) => p.detail).join("; ") };
  }
  if (Array.isArray(pred.or)) {
    const parts = pred.or.map((p) => evaluatePredicate(p, now, createdAtMs));
    const ok = parts.some((p) => p.ok);
    return { ok, known: ok || parts.every((p) => p.known), detail: ok ? "a condition is met" : "none of the alternative conditions is met (" + parts.map((p) => p.detail).join("; ") + ")" };
  }
  if (pred.not) {
    const inner = evaluatePredicate(pred.not, now, createdAtMs);
    let nd;
    if (!inner.ok) nd = /^claim window expired at (about )?/.test(inner.detail) ? "claim window opens at " + inner.detail.replace(/^claim window expired at /, "") : "negated condition is false";
    else nd = /^claimable until (about )?/.test(inner.detail) ? "claim window not open until " + inner.detail.replace(/^claimable until /, "") : inner.detail === "unconditional" ? "never claimable" : "negated condition is true";
    return { ok: !inner.ok, known: inner.known, detail: nd };
  }
  const fmtDeadline = (ms) => {
    if (Math.abs(ms) <= 8.64e15) return new Date(ms).toISOString();
    return ms > 0 ? "far future (epoch " + Math.trunc(ms / 1000) + ")" : "far past";
  };
  if (pred.abs_before !== undefined || pred.abs_before_epoch !== undefined) {
    if (pred.abs_before_epoch !== undefined) {
      const raw = String(pred.abs_before_epoch).trim();
      if (!/^-?\d+$/.test(raw)) return { ok: true, known: false, detail: "absolute deadline unreadable" };
      const epochSec = BigInt(raw);
      const nowSec = BigInt(Math.floor(now / 1000));
      const ms = Number(epochSec) * 1000;
      const label = Math.abs(ms) <= 8.64e15 ? new Date(ms).toISOString() : (epochSec > 0n ? "far future (epoch " + raw + ")" : "far past");
      const isBefore = Math.abs(ms) <= 8.64e15 ? now < ms : nowSec < epochSec;
      return isBefore
        ? { ok: true, known: true, detail: "claimable until " + label }
        : { ok: false, known: true, detail: "claim window expired at " + label };
    }
    const deadline = Date.parse(pred.abs_before);
    if (!Number.isFinite(deadline)) return { ok: true, known: false, detail: "absolute deadline unreadable" };
    const iso = fmtDeadline(deadline);
    return now < deadline
      ? { ok: true, known: true, detail: "claimable until " + iso }
      : { ok: false, known: true, detail: "claim window expired at " + iso };
  }
  if (pred.rel_before !== undefined) {
    const rel = Number(pred.rel_before) * 1000;
    if (!Number.isFinite(rel) || !Number.isFinite(createdAtMs)) return { ok: true, known: false, detail: "relative deadline: creation time unknown" };
    const deadline = createdAtMs + rel;
    const iso = fmtDeadline(deadline);
    return now < deadline
      ? { ok: true, known: true, detail: "claimable until about " + iso }
      : { ok: false, known: true, detail: "claim window expired at about " + iso };
  }
  return { ok: true, known: false, detail: "unknown predicate" };
}

function predicateFor(balance, claimant) {
  const list = Array.isArray(balance.claimants) ? balance.claimants : [];
  return list.find((c) => c && c.destination === claimant) || null;
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

function tomlSummary(homeDomain, toml) {
  if (!homeDomain) return { state: "no_domain", text: "Issuer has no home_domain, so there is no stellar.toml to vouch for it" };
  if (!toml) return { state: "not_checked", text: "stellar.toml for " + homeDomain + " was not checked" };
  if (toml.found) return { state: "found", text: "stellar.toml loaded from " + homeDomain + " (" + (toml.currencies || []).length + " currencies listed)" };
  return { state: "missing", text: "No stellar.toml served by " + homeDomain + (toml.reason ? " (" + toml.reason + ")" : "") };
}

/**
 * Score one pending claimable balance. See docs/KESTREL-SPEC.md 8.2 and 9.1.
 */
export function scoreClaimableBalance(input) {
  const { network, balance, claimant, issuerAccount, toml, blocklist, claimantAccount } = input;
  const now = typeof input.now === "number" ? input.now : 0;
  const id = normalizeBalanceId(balance.id);
  const rawAsset = balance.asset;
  const isNative = rawAsset === "native";
  const isPoolShare = isPoolShareAsset(rawAsset);
  const { code, issuer } = isPoolShare ? { code: "POOL", issuer: null } : splitAsset(rawAsset);

  const homeDomain = issuerAccount && issuerAccount.home_domain ? normalizeDomain(issuerAccount.home_domain) : null;
  const flags = (issuerAccount && issuerAccount.flags) || {};
  const issuerFlags = {
    auth_required: !!flags.auth_required,
    auth_revocable: !!flags.auth_revocable,
    auth_clawback_enabled: !!flags.auth_clawback_enabled,
  };

  // Trustline state of the claimant.
  let hasTrustline = false;
  let trustlineBalance = null;
  let trustlineAuthorized = true;
  if (isNative) {
    hasTrustline = true;
  } else if (!isPoolShare) {
    const tl = findTrustline(claimantAccount, code, issuer);
    if (tl) {
      hasTrustline = true;
      trustlineBalance = tl.balance;
      trustlineAuthorized = tl.is_authorized !== false;
    }
  }
  const needsNewTrustline = !isNative && !isPoolShare && !hasTrustline;

  // Predicate / claimability.
  const createdAtMs = balance.last_modified_time ? Date.parse(balance.last_modified_time) : NaN;
  const claimantEntry = predicateFor(balance, claimant);
  let claimable = true;
  let notClaimableReason = null;
  let predicateDetail = "unconditional";
  if (!claimantEntry) {
    claimable = false;
    notClaimableReason = "This account is not a claimant of this balance";
    predicateDetail = "not a claimant";
  } else {
    const p = evaluatePredicate(claimantEntry.predicate, now, createdAtMs);
    predicateDetail = p.ok ? p.detail : p.detail.charAt(0).toUpperCase() + p.detail.slice(1);
    if (!p.ok) {
      claimable = false;
      notClaimableReason = p.detail.charAt(0).toUpperCase() + p.detail.slice(1);
    }
  }
  if (claimable && hasTrustline && !trustlineAuthorized) {
    claimable = false;
    notClaimableReason = "Your trustline to this issuer is not authorized";
  }

  const reasons = [];
  const notes = [];
  const add = (signal, points, detail) => reasons.push({ signal, points, detail });

  // Blocklist status (reported even when unavailable).
  const bl = blocklist || { available: false, domains: [] };
  let blocklistStatus = "unavailable";
  if (!homeDomain) blocklistStatus = bl.available ? "no_domain" : "unavailable";
  else if (!bl.available) blocklistStatus = "unavailable";
  else blocklistStatus = (bl.domains || []).map(normalizeDomain).includes(homeDomain) ? "listed" : "not_listed";

  const tomlInfo = tomlSummary(homeDomain, toml);
  let tomlStatus = tomlInfo.state;
  let canonical = false;

  if (isPoolShare) {
    return {
      id, network, code: "POOL", issuer: null, poolId: rawAsset, amount: balance.amount,
      assetKind: "pool_share", homeDomain: null, score: VERDICT_THRESHOLDS.safeBelow, verdict: "REVIEW",
      reasons: [{ signal: "poolShare", points: 0, detail: "Pool share asset, not scored as a token" }],
      notes: [], canonical: false, tomlStatus: "n/a", tomlDetail: "not applicable (pool share)",
      blocklistStatus: "n/a", issuerFlags, issuerLoaded: false,
      hasTrustline: false, trustlineBalance: null, needsNewTrustline: false, reserveDeltaXlm: "0.0000000",
      claimable, notClaimableReason, predicateDetail,
    };
  }

  if (isNative) {
    add("nativeXlm", 0, "Native XLM claimable balance: no trustline is needed and no issuer can be impersonated");
    return {
      id, network, code: "XLM", issuer: null, amount: balance.amount, assetKind: "native", homeDomain: null,
      score: 0, verdict: "SAFE", reasons, notes, canonical: true,
      tomlStatus: "n/a", tomlDetail: "not applicable (native XLM)", blocklistStatus: "n/a", issuerFlags: { auth_required: false, auth_revocable: false, auth_clawback_enabled: false }, issuerLoaded: true,
      hasTrustline: true, trustlineBalance: null, needsNewTrustline: false, reserveDeltaXlm: "0.0000000",
      claimable, notClaimableReason, predicateDetail,
    };
  }

  // 1. Lookalike ticker
  const look = lookalikeTicker(code, false);
  if (look) add("lookalikeTicker", SCORE_WEIGHTS.lookalikeTicker, look.detail);

  // 2. Free-hosting home domain
  const free = isFreeHostingDomain(homeDomain);
  if (free) add("freeHostingDomain", SCORE_WEIGHTS.freeHostingDomain, "home_domain " + homeDomain + " is on free hosting (*." + free + "), common among spam issuers");

  // 3-5. stellar.toml
  const canonicalEntry = CANONICAL_ASSETS.find((c) => c.code === code && c.issuer === issuer) || null;
  if (!homeDomain || !toml || !toml.found) {
    add("tomlMissing", SCORE_WEIGHTS.tomlMissing, tomlInfo.text + "; treated as a missing TOML, never as proof of safety");
  } else {
    const currencies = Array.isArray(toml.currencies) ? toml.currencies : [];
    const exact = currencies.some((c) => c.code === code && c.issuer === issuer);
    const sameCode = currencies.filter((c) => c.code === code && c.issuer !== issuer);
    if (exact) {
      tomlStatus = "vouches";
      notes.push({ signal: "tomlVouches", tone: "ok", detail: "stellar.toml on " + homeDomain + " lists " + code + " with this exact issuer" });
      if (!canonicalEntry) {
        // Day 6 note: a spam issuer on its own custom domain can serve a stellar.toml
        // that lists itself. Vouching is not proof of legitimacy; the score is unchanged.
        notes.push({ signal: "tomlSelfVouched", tone: "neutral", detail: "The issuer controls " + homeDomain + " and can publish this stellar.toml itself, so vouching alone does not prove the asset is legitimate" });
      }
    } else if (sameCode.length > 0) {
      tomlStatus = "issuer_mismatch";
      add("issuerMismatch", SCORE_WEIGHTS.issuerMismatch, "stellar.toml on " + homeDomain + " lists " + code + " with a different issuer (" + sameCode.map((c) => c.issuer.slice(0, 6) + "…" + c.issuer.slice(-4)).join(", ") + ")");
    } else {
      tomlStatus = "does_not_vouch";
      add("tomlDoesNotVouch", SCORE_WEIGHTS.tomlDoesNotVouch, "stellar.toml on " + homeDomain + " loads but has no CURRENCIES entry for " + code + " issued by this account");
    }
    canonical = !!canonicalEntry && exact;
  }

  // 6. Blocklist
  if (blocklistStatus === "listed") {
    add("blocklisted", SCORE_WEIGHTS.blocklisted, "home_domain " + homeDomain + " is on the StellarExpert blocked-domains directory");
  } else if (blocklistStatus === "not_listed") {
    notes.push({ signal: "blocklist", tone: "neutral", detail: "Not on the StellarExpert blocklist" + (look || free ? ", so a blocklist alone would miss it" : "") });
  } else if (blocklistStatus === "unavailable") {
    notes.push({ signal: "blocklist", tone: "neutral", detail: "StellarExpert blocklist unavailable; this signal was not checked (never counted as \"not listed\")" });
  } else {
    notes.push({ signal: "blocklist", tone: "neutral", detail: "No home_domain to check against the StellarExpert blocklist" });
  }

  // 7. Issuer authorization flags
  const flagNames = ["auth_required", "auth_revocable", "auth_clawback_enabled"].filter((f) => issuerFlags[f]);
  if (flagNames.length > 0 && !canonicalEntry) {
    add("authFlags", SCORE_WEIGHTS.authFlags, "Unknown issuer has " + flagNames.join(", ") + " set, so it can restrict or claw back this asset");
  } else if (flagNames.length > 0) {
    notes.push({ signal: "authFlags", tone: "neutral", detail: "Canonical issuer has " + flagNames.join(", ") + " set (normal for regulated assets); not counted" });
  }
  if (!issuerAccount) {
    notes.push({ signal: "issuer", tone: "neutral", detail: "Issuer account could not be loaded from Horizon" });
  }

  let score = reasons.reduce((s, r) => s + r.points, 0);
  let verdict = verdictForScore(score);

  // 8. Canonical issuer match forces SAFE
  if (canonical) {
    canonical = true;
    verdict = "SAFE";
    reasons.unshift({ signal: "canonicalIssuer", points: 0, detail: "Ticker and issuer match " + canonicalEntry.label + ", and its stellar.toml vouches for it: forced SAFE" });
  } else if (canonicalEntry) {
    notes.push({ signal: "canonicalIssuer", tone: "neutral", detail: "Issuer matches " + canonicalEntry.label + " but its stellar.toml did not vouch, so it is not forced SAFE" });
  }

  // Reserve impact (informational, shown in the drawer).
  if (needsNewTrustline) {
    notes.push({ signal: "reserve", tone: "neutral", detail: "Claiming needs a new trustline that locks 0.5 XLM of reserve" });
  } else {
    notes.push({ signal: "reserve", tone: "ok", detail: "Trustline already exists, so claiming locks no extra reserve" });
  }
  if (!claimable && notClaimableReason) {
    notes.push({ signal: "predicate", tone: "bad", detail: "Cannot be claimed now: " + notClaimableReason });
  }

  return {
    id, network, code, issuer, amount: balance.amount, assetKind: "credit", homeDomain,
    score, verdict, reasons, notes, canonical,
    tomlStatus, tomlDetail: tomlInfo.text, blocklistStatus, issuerFlags, issuerLoaded: !!issuerAccount,
    hasTrustline, trustlineBalance, needsNewTrustline,
    reserveDeltaXlm: needsNewTrustline ? "0.5000000" : "0.0000000",
    claimable, notClaimableReason, predicateDetail,
  };
}

const ORDER = { SPAM: 0, REVIEW: 1, SAFE: 2 };

/** Score a list and return rows sorted SPAM, REVIEW, SAFE (stable within a verdict). */
export function evaluateClaimables(inputs) {
  return (inputs || [])
    .map((input, i) => ({ v: scoreClaimableBalance(input), i }))
    .sort((a, b) => ORDER[a.v.verdict] - ORDER[b.v.verdict] || a.i - b.i)
    .map((x) => x.v);
}

// ---------------------------------------------------------------------------
// Batch planning
// ---------------------------------------------------------------------------

/** Spendable XLM = native balance − selling liabilities − minimum balance (base reserve × (2 + subentries + sponsoring − sponsored)). */
export function spendableXlmStroops(account) {
  if (!account) return 0n;
  const native = (account.balances || []).find((b) => b.asset_type === "native") || {};
  const balance = stroopsOrZero(native.balance);
  const selling = stroopsOrZero(native.selling_liabilities);
  const sub = BigInt(account.subentry_count || 0);
  const sponsoring = BigInt(account.num_sponsoring || 0);
  const sponsored = BigInt(account.num_sponsored || 0);
  let entries = 2n + sub + sponsoring - sponsored;
  if (entries < 0n) entries = 0n;
  const v = balance - selling - BASE_RESERVE_STROOPS * entries;
  return v > 0n ? v : 0n;
}

function isZero(amount) {
  return stroopsOrZero(amount) === 0n;
}

/**
 * Decide which operations a safe batch claim needs.
 * Order: for each selected balance, changeTrust (only if the trustline is missing
 * and not already opened earlier in the batch) then claimClaimableBalance; then,
 * if requested, changeTrust limit "0" for unselected SPAM assets whose existing
 * trustline holds zero and has no liabilities.
 * Stellar has no reject operation: unselected balances are simply left unclaimed.
 */
export function planBatchClaim(input) {
  const verdicts = input.verdicts || [];
  const account = input.account || {};
  const byId = new Map(verdicts.map((v) => [v.id, v]));
  const selectedIds = [...new Set(input.selectedIds || [])];
  const warnings = [];
  const blockers = [];
  const operations = [];

  const selected = [];
  for (const id of selectedIds) {
    const v = byId.get(id);
    if (!v) continue;
    if (!v.claimable) {
      warnings.push(v.code + " cannot be claimed now (" + (v.notClaimableReason || "predicate") + ") and was skipped");
      continue;
    }
    selected.push(v);
  }

  const opened = new Set();
  for (const v of verdicts) {
    if (v.hasTrustline && v.issuer) opened.add(assetKey(v.code, v.issuer));
  }
  let newTrustlines = 0;
  for (const v of selected) {
    if (v.verdict === "SPAM") warnings.push(v.code + " is SPAM and was explicitly selected");
    else if (v.verdict === "REVIEW") warnings.push(v.code + " is REVIEW and was explicitly selected");
    if (v.assetKind !== "native" && v.assetKind !== "pool_share") {
      const key = assetKey(v.code, v.issuer);
      if (!opened.has(key)) {
        operations.push({ type: "changeTrust", asset: { code: v.code, issuer: v.issuer }, purpose: "open" });
        opened.add(key);
        newTrustlines++;
      }
    }
    operations.push({ type: "claimClaimableBalance", balanceId: v.id });
  }

  let removedTrustlines = 0;
  const removedAssets = [];
  if (input.removeZeroBalanceSpamTrustlines) {
    const selectedSet = new Set(selected.map((v) => v.id));
    const selectedAssets = new Set(selected.filter((v) => v.issuer).map((v) => assetKey(v.code, v.issuer)));
    const seen = new Set();
    for (const v of verdicts) {
      if (v.verdict !== "SPAM" || v.assetKind !== "credit" || selectedSet.has(v.id)) continue;
      const key = assetKey(v.code, v.issuer);
      if (seen.has(key) || selectedAssets.has(key)) continue;
      const tl = findTrustline(account, v.code, v.issuer);
      if (!tl) continue;
      const liabilities = stroopsOrZero(tl.buying_liabilities) + stroopsOrZero(tl.selling_liabilities);
      if (!isZero(tl.balance) || liabilities !== 0n) continue;
      seen.add(key);
      operations.push({ type: "changeTrust", asset: { code: v.code, issuer: v.issuer }, limit: "0", purpose: "remove" });
      removedTrustlines++;
      removedAssets.push(v.code);
    }
  }

  // Split into transactions of at most 100 operations, never separating an
  // opening changeTrust from the claim that follows it.
  const transactions = [];
  let cur = [];
  for (let i = 0; i < operations.length; i++) {
    const op = operations[i];
    const next = operations[i + 1];
    const group = op.type === "changeTrust" && op.purpose === "open" && next && next.type === "claimClaimableBalance" ? [op, next] : [op];
    if (group.length === 2) i++;
    if (cur.length + group.length > MAX_OPS_PER_TX) {
      transactions.push({ operations: cur });
      cur = [];
    }
    cur.push(...group);
  }
  if (cur.length) transactions.push({ operations: cur });

  const reserveDelta = BASE_RESERVE_STROOPS * BigInt(newTrustlines - removedTrustlines);
  const opCount = operations.length;
  const feeStroops = BigInt(100 * Math.max(opCount, 0));
  const spendable = spendableXlmStroops(account);
  const needed = BASE_RESERVE_STROOPS * BigInt(newTrustlines) + feeStroops;
  if (newTrustlines > 0 && spendable < needed) {
    blockers.push("Not enough spendable XLM for " + newTrustlines + " new trustline" + (newTrustlines === 1 ? "" : "s") + " (need " + fromStroops(needed) + " XLM, spendable " + fromStroops(spendable) + " XLM)");
  } else if (spendable < feeStroops) {
    blockers.push("Not enough spendable XLM to pay the fee");
  }
  if (selected.length === 0 && removedTrustlines === 0) blockers.push("Nothing selected");

  const leftUnclaimed = verdicts.filter((v) => !selected.some((s) => s.id === v.id)).map((v) => ({ id: v.id, code: v.code, verdict: v.verdict }));

  const signed = (x) => (x < 0n ? "-" + fromStroops(-x) : fromStroops(x));
  return {
    operations,
    transactions,
    selectedCount: selected.length,
    selectedIds: selected.map((v) => v.id),
    opCount,
    newTrustlines,
    removedTrustlines,
    removedAssets,
    reserveDeltaXlm: signed(reserveDelta),
    feeStroops: Number(feeStroops),
    spendableXlm: fromStroops(spendable),
    blocked: blockers.length > 0,
    blockers,
    warnings,
    leftUnclaimed,
  };
}
