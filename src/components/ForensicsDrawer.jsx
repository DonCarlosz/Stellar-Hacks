import Verdict from "./Verdict.jsx";

function short(a) {
  return a ? a.slice(0, 8) + "…" + a.slice(-6) : "-";
}

function tomlLine(v) {
  if (v.assetKind === "native") return { ok: true, text: "not applicable (native XLM)" };
  if (v.assetKind === "pool_share") return { ok: true, text: "not applicable (pool share)" };
  switch (v.tomlStatus) {
    case "vouches": return { ok: true, text: "stellar.toml on " + v.homeDomain + " lists " + v.code + " with this issuer" };
    case "issuer_mismatch": return { ok: false, text: "stellar.toml on " + v.homeDomain + " lists " + v.code + " with a different issuer" };
    case "does_not_vouch": return { ok: false, text: "stellar.toml on " + v.homeDomain + " does not list this asset" };
    case "no_domain": return { ok: false, text: "issuer has no home_domain" };
    case "not_checked": return { ok: false, text: "stellar.toml not checked" };
    default: return { ok: false, text: v.tomlDetail || "no stellar.toml" };
  }
}

function blocklistLine(v) {
  switch (v.blocklistStatus) {
    case "listed": return <span className="neg">Listed on blocked domains</span>;
    case "not_listed": return "Not listed";
    case "unavailable": return "Unavailable (not checked)";
    case "no_domain": return "No home domain to check";
    default: return "n/a";
  }
}

function flagsLine(v) {
  const f = v.issuerFlags || {};
  const on = Object.entries(f).filter(([, x]) => x).map(([k]) => k);
  return on.length ? on.join(", ") : "none";
}

function trustlineLine(v) {
  if (v.assetKind === "native") return "native XLM (no trustline needed)";
  if (v.assetKind === "pool_share") return "pool share (no trustline offered)";
  if (!v.hasTrustline) return "none";
  return "exists · balance " + v.trustlineBalance;
}

/** Why Flagged forensics drawer for one ClaimBait row. */
export default function ForensicsDrawer({ verdict: v }) {
  if (!v) {
    return (
      <div className="panel rail" id="forensics">
        <div className="phead"><h2>Why flagged</h2><span className="meta">Forensics</span></div>
        <div className="pbody"><p className="note">Click any row or its "Why flagged" button to see why it was flagged: issuer home domain, stellar.toml check, StellarExpert blocklist and reserve impact.</p></div>
      </div>
    );
  }
  const t = tomlLine(v);
  return (
    <div className="panel rail" id="forensics" data-forensics={v.id}>
      <div className="phead"><h2>Why flagged</h2><span className="meta" id="fAsset">{v.code} · <Verdict value={v.verdict} /></span></div>
      <div className="pbody" id="fBody">
        <dl className="kv kv-forensic">
          <dt>Issuer</dt><dd className="mono break-all" title={v.issuer || ""}>{v.assetKind === "pool_share" ? "pool " + short(v.poolId) : v.issuer || "native XLM"}</dd>
          <dt>Home domain</dt><dd className="mono">{v.homeDomain || (v.assetKind === "credit" ? "none" : "n/a")}</dd>
          <dt>stellar.toml</dt><dd><span className={t.ok ? "" : "neg"}>{t.ok ? "✓ " : "✗ "}</span>{t.text}</dd>
          <dt>StellarExpert</dt><dd>{blocklistLine(v)}</dd>
          <dt>Issuer flags</dt><dd className="mono">{v.assetKind === "credit" ? flagsLine(v) : "n/a"}</dd>
          <dt>Your trustline</dt><dd>{trustlineLine(v)}</dd>
          <dt>Reserve if claimed</dt><dd className="mono">{v.needsNewTrustline ? <span className="neg">+0.5 XLM locked</span> : "+0.0 XLM (no new trustline)"}</dd>
          <dt>Claim window</dt><dd className={v.claimable ? "" : "neg"}>{v.claimable ? "claimable now · " + v.predicateDetail : "not claimable · " + (v.notClaimableReason || "")}</dd>
          <dt>Score</dt><dd className="mono">{v.canonical && v.assetKind === "credit" ? v.score + " (canonical issuer match: forced SAFE)" : v.score} · 0–19 SAFE · 20–44 REVIEW · 45+ SPAM</dd>
        </dl>
        <ul className="reasons">
          {v.reasons.map((r, i) => (
            <li key={"r" + i} className={r.points > 0 ? "bad" : r.signal === "canonicalIssuer" || r.signal === "nativeXlm" ? "ok" : ""} data-signal={r.signal}>
              {r.detail}{r.points > 0 ? <span className="pts"> +{r.points}</span> : null}
            </li>
          ))}
          {(v.notes || []).map((n, i) => (
            <li key={"n" + i} className={n.tone === "ok" ? "ok" : n.tone === "bad" ? "bad" : ""} data-signal={n.signal}>{n.detail}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}
