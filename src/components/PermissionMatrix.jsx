import Verdict from "./Verdict.jsx";

const ROWS = [
  { key: "low", label: "Low · AllowTrust, BumpSequence, ClaimClaimableBalance" },
  { key: "med", label: "Medium · payments, path payments, ChangeTrust, offers" },
  { key: "high", label: "High · SetOptions, AccountMerge" },
];

function Cell({ ok, text }) {
  return (
    <td className={"mono " + (ok ? "cell-ok" : "cell-bad")} data-reachable={ok ? "yes" : "no"}>
      {text ?? (ok ? "✓ reachable" : "✗ not reachable")}
    </td>
  );
}

/** Permission matrix: threshold and reachability, current vs after change (spec 3.3 step 3). */
export default function PermissionMatrix({ before, after, thresholdsBefore, thresholdsAfter }) {
  if (!before || !after) return <div className="empty">Permission matrix appears once an account is loaded.</div>;
  return (
    <div className="tablewrap">
      <table data-table="matrix">
        <thead><tr><th>Permission</th><th>Threshold</th><th>Current</th><th>After change</th></tr></thead>
        <tbody>
          {ROWS.map((r) => (
            <tr key={r.key} data-level={r.key}>
              <td>{r.label}</td>
              <td className="mono">
                {r.key} · {thresholdsBefore[r.key]}
                {thresholdsBefore[r.key] !== thresholdsAfter[r.key] ? " → " + thresholdsAfter[r.key] : ""}
              </td>
              <Cell ok={before[r.key].reachable} />
              <Cell ok={after[r.key].reachable} />
            </tr>
          ))}
          <tr data-level="total">
            <td>Total usable signer weight</td><td className="mono">—</td>
            <td className="mono" data-total="before">{before.totalWeight}</td>
            <td className="mono" data-total="after">{after.totalWeight}</td>
          </tr>
          <tr data-level="pair">
            <td>Two heaviest signers together</td><td className="mono">high</td>
            <td className={"mono " + (before.pairReachesHigh ? "cell-ok" : "cell-warn")} data-pair="before">{before.topPairWeight} {before.pairReachesHigh ? "✓ reaches high" : "✗ below high"}</td>
            <td className={"mono " + (after.pairReachesHigh ? "cell-ok" : "cell-warn")} data-pair="after">{after.topPairWeight} {after.pairReachesHigh ? "✓ reaches high" : "✗ below high"}</td>
          </tr>
        </tbody>
      </table>
      {(before.excludedSigners.length || after.excludedSigners.length) ? (
        <div className="note pad">Pre-authorized transaction / hash(x) signers are excluded from totals: they only authorize their own transaction.</div>
      ) : null}
    </div>
  );
}

export function VerdictBadge({ v }) {
  return <Verdict value={v} />;
}
