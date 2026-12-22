import { explorerTxUrl } from "../core/networks.js";

function trim(a) {
  if (a === null || a === undefined) return "—";
  return String(a).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
}

function fmt(a) {
  if (a === null || a === undefined) return "—";
  const t = trim(a);
  const [w, f] = t.split(".");
  const n = Number(w);
  return (Number.isFinite(n) ? n.toLocaleString("en-US") : w) + (f !== undefined ? "." + f : "");
}

const STATUS_LABEL = { FILLED: "FILLED", FAILED_LIMIT: "FAILED · LIMIT", FAILED: "FAILED", NOT_PATH_PAYMENT: "NOT A SWAP" };

function StatusTag({ status }) {
  const cls = status === "FILLED" ? "b-ok" : status === "FAILED_LIMIT" ? "b-warn" : "b-bad";
  return <span className={"badge " + cls} data-receipt-status={status}>{STATUS_LABEL[status] || status}</span>;
}

/** Quoted vs. actual fill receipts ledger (spec 3.2 step 4). */
export default function ReceiptTable({ receipts, network }) {
  return (
    <div className="tablewrap">
      <table data-table="receipts">
        <thead>
          <tr>
            <th>#</th><th>Network</th><th>Mode</th><th className="num">Size</th><th>Route</th>
            <th className="num">Quoted</th><th className="num">Actual fill</th><th className="num">Delta (bps)</th><th>Status</th><th>Tx hash</th>
          </tr>
        </thead>
        <tbody id="rcptRows">
          {receipts.length === 0 ? (
            <tr><td colSpan={10} className="muted" data-receipts-empty>No receipts yet. Reconcile a submitted path payment hash, or execute a swap (signing arrives on Day 5).</td></tr>
          ) : receipts.map((r) => {
            const unit = "";
            void unit;
            return (
              <tr key={r.hash} data-receipt={r.hash} data-status={r.status}>
                <td className="mono">{r.n}</td>
                <td>{r.network || network}</td>
                <td className="mono">{r.mode === "receive" ? "strict-receive" : r.mode === "send" ? "strict-send" : "—"}</td>
                <td className="num">{fmt(r.size)}</td>
                <td className="mono">{r.route || "—"}</td>
                <td className="num" data-receipt-quoted>{fmt(r.quoted)}</td>
                <td className="num" data-receipt-actual>{r.actual === null || r.actual === undefined ? "—" : fmt(r.actual)}</td>
                <td className={"num" + (r.deltaBps !== null && r.deltaBps !== undefined && r.deltaBps < 0 ? " neg" : "")} data-receipt-delta>
                  {r.deltaBps === null || r.deltaBps === undefined ? "—" : (r.deltaBps > 0 ? "+" : "") + r.deltaBps}
                </td>
                <td><StatusTag status={r.status} /></td>
                <td className="mono">
                  <a href={explorerTxUrl(r.network || network, r.hash)} target="_blank" rel="noreferrer" data-receipt-link={r.hash} title={r.hash}>{r.hash.slice(0, 8)}…{r.hash.slice(-6)}</a>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {receipts.length > 0 ? (
        <div className="note pad" data-receipt-notes>
          {receipts.slice(0, 1).map((r) => (
            <span key={r.hash}>
              Latest: {r.hash} · {r.status} · fee paid {r.feePaid ?? "?"} stroops · {r.timestamp ? new Date(r.timestamp).toISOString().replace("T", " ").replace(".000Z", " UTC") : "time n/a"}
              {" · "}effects cross-check {r.crossCheckOk ? "agrees" : "MISMATCH"}
              {r.quoted === null || r.quoted === undefined ? " · no audited quote given, so delta is not computed" : ""}
              {(r.notes || []).length ? " · " + r.notes.join(" · ") : ""}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
