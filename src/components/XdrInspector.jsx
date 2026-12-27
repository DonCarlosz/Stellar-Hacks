import { useEffect, useState } from "react";
import { describeTx } from "../core/xdr.js";
import { explorerTxUrl } from "../core/networks.js";

function toneClass(line) {
  if (/^\d+\. changeTrust/.test(line)) return "c";
  if (/^\d+\. claimClaimableBalance/.test(line)) return "g";
  if (/^\d+\. pathPaymentStrict/.test(line)) return "c";
  if (/^\d+\. setOptions/.test(line)) return "c";
  if (/^\s+guard:/.test(line)) return "y";
  if (line.startsWith("> left unclaimed")) return "y";
  if (line.startsWith("> signed")) return "g";
  if (line.startsWith("> BLOCKED") || line.startsWith("! ")) return "r";
  if (line.startsWith(">")) return "m";
  return "";
}

function downloadText(filename, text) {
  try {
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch {
    // Ignore in non-DOM test environments.
  }
}

async function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    await navigator.clipboard.writeText(text);
    return true;
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand("copy");
  ta.remove();
  return ok;
}

export default function XdrInspector({
  title = "UNSIGNED BATCH CLAIM",
  built,
  emptyHint = "> tick the balances to claim, then build",
}) {
  const [copiedIdx, setCopiedIdx] = useState(null);

  useEffect(() => { setCopiedIdx(null); }, [built]);

  if (!built) {
    return (
      <div className="panel">
        <div className="xdrwrap">
          <div className="xdrhead">
            <span>XDR INSPECTOR · {title}</span>
            <span data-xdr-state="NOT BUILT">NOT BUILT</span>
          </div>
          <pre className="xdr" data-xdr="empty">
            <span className="m">{emptyHint + "\n> nothing signed yet"}</span>
          </pre>
        </div>
      </div>
    );
  }

  const parts = built.parts || [];
  const state = built.state || (parts.some((p) => p.submittedHash) ? "SUBMITTED" : parts.some((p) => p.signedXdr) ? "SIGNED" : "UNSIGNED");
  const stateLabel = state === "SUBMITTED"
    ? "SUBMITTED"
    : state === "SIGNED"
      ? "SIGNED · OFFLINE"
      : "UNSIGNED" + (parts.length > 1 ? " · " + parts.length + " TRANSACTIONS" : "");

  const allXdrs = parts.map((p) => p.signedXdr || p.xdr).join("\n");

  async function handleCopy(text, idx) {
    try {
      const ok = await copyText(text);
      if (ok) {
        setCopiedIdx(idx);
        setTimeout(() => setCopiedIdx((c) => (c === idx ? null : c)), 1800);
      }
    } catch {
      // Clipboard may be blocked in restricted contexts.
    }
  }

  return (
    <div className="panel">
      <div className="xdrwrap">
        <div className="xdrhead">
          <span>XDR INSPECTOR · {title}</span>
          <div className="xdrhead-right">
            {parts.length >= 1 ? (
              <>
                <button
                  type="button"
                  className="xdrbtn"
                  data-xdr-copy="0"
                  onClick={() => handleCopy(parts.length === 1 ? (parts[0].signedXdr || parts[0].xdr) : allXdrs, "all")}
                >
                  {copiedIdx === "all" ? "Copied" : parts.length > 1 ? "Copy all XDRs" : "Copy XDR"}
                </button>
                <button
                  type="button"
                  className="xdrbtn"
                  data-xdr-download="0"
                  onClick={() => downloadText((built.filenamePrefix || "kestrel-tx") + "-" + built.network + ".xdr.txt", allXdrs + "\n")}
                >
                  Download .xdr
                </button>
              </>
            ) : null}
            <span className={"xdrstate" + (state === "SUBMITTED" || state === "SIGNED" ? " ok" : "")} data-xdr-state={state}>
              {stateLabel}
            </span>
          </div>
        </div>
        {parts.some((p) => p.submittedHash) ? (
          <div className="xdr-submitted" data-xdr-submitted>
            {parts.filter((p) => p.submittedHash).map((p, i) => (
              <div key={p.submittedHash} className="xdr-sub-row">
                <span className="badge b-ok">CONFIRMED</span>
                <span className="mono">
                  {parts.length > 1 ? "Tx " + (i + 1) + ": " : "Tx hash: "}
                  <a
                    href={explorerTxUrl(built.network, p.submittedHash)}
                    target="_blank"
                    rel="noreferrer"
                    data-submitted-link={p.submittedHash}
                  >
                    {p.submittedHash}
                  </a>
                  {p.ledger ? " · ledger " + p.ledger : ""}
                </span>
              </div>
            ))}
          </div>
        ) : null}
        <pre className="xdr" data-xdr="built">
          {(built.blockers || []).map((b, i) => <span key={"b" + i} className="r">{"> BLOCKED: " + b + "\n"}</span>)}
          {(built.warnings || []).map((w, i) => <span key={"w" + i} className="y">{"> warning: " + w + "\n"}</span>)}
          {parts.map((p, pi) => {
            const activeXdr = p.signedXdr || p.xdr;
            const lines = describeTx(activeXdr, built.network, {
              guardNote: built.guardNote,
              reserveDeltaXlm: pi === 0 ? built.reserveDeltaXlm : undefined,
              plan: pi === parts.length - 1 ? built.plan : undefined,
            });
            return (
              <span key={p.hash + "-" + pi}>
                {parts.length > 1 ? <span className="m">{"# transaction " + (pi + 1) + " of " + parts.length + "\n"}</span> : null}
                {lines.map((l, i) => <span key={i} className={toneClass(l)} data-xdr-line={l.split(":")[0]}>{l + "\n"}</span>)}
                <span className="m">{"> tx hash" + (p.submittedHash ? " (submitted)" : p.signedXdr ? " (signed)" : " (to be signed)") + ": " + (p.submittedHash || p.hash) + "\n"}</span>
                <span className="m">{"> xdr (base64" + (p.signedXdr ? ", signed" : ", unsigned") + "):\n"}</span>
                <span className="xdrb64" data-xdr-base64={pi}>{activeXdr + "\n"}</span>
              </span>
            );
          })}
        </pre>
      </div>
    </div>
  );
}
