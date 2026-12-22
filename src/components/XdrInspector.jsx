import { describeTx } from "../core/xdr.js";

function toneClass(line) {
  if (/^\d+\. changeTrust/.test(line)) return "c";
  if (/^\d+\. claimClaimableBalance/.test(line)) return "g";
  if (/^\d+\. pathPaymentStrict/.test(line)) return "c";
  if (/^\s+guard:/.test(line)) return "y";
  if (line.startsWith("> left unclaimed")) return "y";
  if (line.startsWith("> BLOCKED") || line.startsWith("! ")) return "r";
  if (line.startsWith(">")) return "m";
  return "";
}

function shortXdr(x) {
  return x;
}

/**
 * XDR inspector strip shown at the end of every guard.
 * built: null when nothing is built, otherwise
 *   { network, parts: [{ xdr, hash, decoded }], reserveDeltaXlm, plan, blockers, warnings }
 */
export default function XdrInspector({ title = "UNSIGNED BATCH CLAIM", built, emptyHint = "> tick the balances to claim, then build" }) {
  if (!built) {
    return (
      <div className="panel">
        <div className="xdrwrap">
          <div className="xdrhead"><span>XDR INSPECTOR · {title}</span><span data-xdr-state="NOT BUILT">NOT BUILT</span></div>
          <pre className="xdr" data-xdr="empty"><span className="m">{emptyHint + "\n> nothing signed yet"}</span></pre>
        </div>
      </div>
    );
  }
  const parts = built.parts || [];
  return (
    <div className="panel">
      <div className="xdrwrap">
        <div className="xdrhead">
          <span>XDR INSPECTOR · {title}</span>
          <span data-xdr-state="UNSIGNED">UNSIGNED{parts.length > 1 ? " · " + parts.length + " TRANSACTIONS" : ""}</span>
        </div>
        <pre className="xdr" data-xdr="built">
          {(built.blockers || []).map((b, i) => <span key={"b" + i} className="r">{"> BLOCKED: " + b + "\n"}</span>)}
          {(built.warnings || []).map((w, i) => <span key={"w" + i} className="y">{"> warning: " + w + "\n"}</span>)}
          {parts.map((p, pi) => {
            const lines = describeTx(p.xdr, built.network, { guardNote: built.guardNote, reserveDeltaXlm: pi === 0 ? built.reserveDeltaXlm : undefined, plan: pi === parts.length - 1 ? built.plan : undefined });
            return (
              <span key={p.hash}>
                {parts.length > 1 ? <span className="m">{"# transaction " + (pi + 1) + " of " + parts.length + "\n"}</span> : null}
                {lines.map((l, i) => <span key={i} className={toneClass(l)} data-xdr-line={l.split(":")[0]}>{l + "\n"}</span>)}
                <span className="m">{"> tx hash (to be signed): " + p.hash + "\n"}</span>
                <span className="m">{"> xdr (base64):\n"}</span>
                <span className="xdrb64" data-xdr-base64={pi}>{shortXdr(p.xdr) + "\n"}</span>
              </span>
            );
          })}
        </pre>
      </div>
    </div>
  );
}
