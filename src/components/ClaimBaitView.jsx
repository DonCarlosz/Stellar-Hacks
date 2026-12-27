import { useEffect, useMemo, useRef, useState } from "react";
import Verdict from "./Verdict.jsx";
import ForensicsDrawer from "./ForensicsDrawer.jsx";
import XdrInspector from "./XdrInspector.jsx";
import { scanClaimables } from "../lib/claimbaitScan.js";
import { planBatchClaim } from "../core/claimbait.js";
import { buildBatchClaimTx } from "../core/xdr.js";
import { getAccount, horizonUrl, describeSubmissionError } from "../core/horizon.js";
import { explorerTxUrl } from "../core/networks.js";
import { signAndSubmit } from "../lib/freighter.js";

function short(a, n = 6) {
  return a ? a.slice(0, n) + "…" + a.slice(-n) : "no account";
}

function fmtAmount(a) {
  const [w, f] = String(a || "0").split(".");
  return Number(w).toLocaleString("en-US") + (f !== undefined ? "." + f : "");
}

function signed(x) {
  const s = String(x || "0");
  const n = Number(s);
  if (n === 0) return "+0.0";
  const t = Math.abs(n).toFixed(Math.abs(n) < 0.1 ? 7 : 1);
  return (n < 0 ? "−" : "+") + t;
}

export default function ClaimBaitView({ network, account, wallet, walletMismatch }) {
  const [scan, setScan] = useState({ status: "idle" });
  const [selected, setSelected] = useState({});
  const [openId, setOpenId] = useState(null);
  const [cleanup, setCleanup] = useState(false);
  const [built, setBuilt] = useState(null);
  const [buildError, setBuildError] = useState(null);
  const [signing, setSigning] = useState(false);
  const [submitNotice, setSubmitNotice] = useState(null);
  const [rescan, setRescan] = useState(0);
  const runRef = useRef(0);
  const preserveBuiltRef = useRef(false);

  const trimmed = String(account || "").trim();
  useEffect(() => {
    preserveBuiltRef.current = false;
    setSubmitNotice(null);
  }, [network, trimmed]);

  // Scan whenever network/account changes or rescan is triggered.
  useEffect(() => {
    const run = ++runRef.current;
    const keepBuilt = preserveBuiltRef.current;
    preserveBuiltRef.current = false;
    setSelected({});
    setOpenId(null);
    if (!keepBuilt) setBuilt(null);
    setBuildError(null);
    setCleanup(false);
    if (!trimmed) { setScan({ status: "idle" }); return; }
    setScan({ status: "loading" });
    scanClaimables(network, trimmed)
      .then((r) => {
        if (run !== runRef.current) return;
        setScan(r);
        if (r.status === "ok" && r.verdicts.length > 0) {
          // Default selection: SAFE rows that can be claimed now.
          const sel = {};
          for (const v of r.verdicts) if (v.verdict === "SAFE" && v.claimable) sel[v.id] = true;
          setSelected(sel);
          const firstSpam = r.verdicts.find((v) => v.verdict === "SPAM");
          setOpenId((firstSpam || r.verdicts[0]).id);
        }
      })
      .catch((err) => { if (run === runRef.current) setScan({ status: "error", message: "Scan failed: " + err.message }); });
  }, [network, trimmed, rescan]);

  const verdicts = scan.status === "ok" ? scan.verdicts : [];
  const selectedIds = useMemo(() => verdicts.filter((v) => selected[v.id]).map((v) => v.id), [verdicts, selected]);

  const plan = useMemo(() => {
    if (scan.status !== "ok") return null;
    return planBatchClaim({
      verdicts,
      selectedIds,
      removeZeroBalanceSpamTrustlines: cleanup,
      account: { ...scan.account, accountId: trimmed },
    });
  }, [scan, verdicts, selectedIds, cleanup, trimmed]);

  function toggle(id) {
    setSelected((s) => ({ ...s, [id]: !s[id] }));
    setOpenId(id);
    setBuilt(null);
    setBuildError(null);
    setSubmitNotice(null);
  }

  function toggleCleanup(v) {
    setCleanup(v);
    setBuilt(null);
    setBuildError(null);
    setSubmitNotice(null);
  }

  function build() {
    setBuildError(null);
    setSubmitNotice(null);
    try {
      if (!plan || plan.operations.length === 0) { setBuildError("Nothing to build: select at least one claimable balance."); return; }
      const res = buildBatchClaimTx({
        network,
        account: { accountId: trimmed, sequence: scan.account.sequence },
        plan,
      });
      setBuilt({
        network,
        filenamePrefix: "kestrel-claim",
        parts: res.transactions,
        reserveDeltaXlm: plan.reserveDeltaXlm,
        plan,
        blockers: plan.blocked ? plan.blockers.filter((b) => b !== "Nothing selected") : [],
        warnings: plan.warnings,
      });
    } catch (err) {
      setBuilt(null);
      setBuildError("Could not build XDR: " + err.message);
    }
  }

  const open = verdicts.find((v) => v.id === openId) || null;
  const host = horizonUrl(network).replace("https://", "");
  const meta = host + " · /claimable_balances?claimant=" + short(trimmed);
  const spamCount = verdicts.filter((v) => v.verdict === "SPAM").length;
  const selectedSpam = verdicts.filter((v) => selected[v.id] && v.verdict === "SPAM").length;

  let body;
  if (scan.status === "idle") body = <div className="empty">Paste any G... account in the top bar to scan its pending claimable balances on {network}.</div>;
  else if (scan.status === "loading") body = <div className="empty" data-state="loading"><span className="spinner" aria-hidden="true" />Scanning {short(trimmed)} on {network}… Slow Horizon responses are retried automatically.</div>;
  else if (scan.status === "error") body = (
    <div className="empty bad statebox" data-state="error" data-error-kind={scan.kind || "unknown"} role="alert">
      <div>{scan.message}</div>
      <button type="button" className="btn sm" data-retry="claim" onClick={() => setRescan((n) => n + 1)}>Retry scan</button>
    </div>
  );
  else if (scan.status !== "ok") body = <div className={"empty" + (scan.status === "empty" ? "" : " bad")} data-state={scan.status} role="status">{scan.message}</div>;
  else {
    body = (
      <div className="tablewrap">
        <table className="claim-table">
          <thead>
            <tr>
              <th>Include</th><th>Asset</th><th className="num">Amount</th><th>Issuer home domain</th><th>Verdict</th><th>Forensics</th>
            </tr>
          </thead>
          <tbody>
            {verdicts.map((v) => (
              <tr key={v.id} className={"row" + (openId === v.id ? " sel" : "") + (v.claimable ? "" : " unclaimable")} data-id={v.id} data-verdict={v.verdict} onClick={() => setOpenId(v.id)}>
                <td>
                  <input type="checkbox" checked={!!selected[v.id]} disabled={!v.claimable} data-pick={v.id}
                    aria-label={"Include " + v.code} onClick={(e) => e.stopPropagation()} onChange={() => toggle(v.id)}
                    title={v.claimable ? "" : v.notClaimableReason || "not claimable"} />
                </td>
                <td className="mono"><b>{v.code}</b>{v.issuer ? <span className="issuer"> {short(v.issuer, 4)}</span> : null}
                  {!v.claimable ? <div className="sub-bad">{v.notClaimableReason}</div> : null}</td>
                <td className="num">{fmtAmount(v.amount)}</td>
                <td className="mono">{v.homeDomain || <span className="muted">{v.assetKind === "credit" ? "none" : "n/a"}</span>}</td>
                <td><Verdict value={v.verdict} title={"score " + v.score} /></td>
                <td><button type="button" className="linkbtn" data-why={v.id} onClick={(e) => { e.stopPropagation(); setOpenId(v.id); }}>Why flagged</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  const canBuild = !!plan && plan.operations.length > 0;
  const canSign = canBuild && !(plan && plan.blocked) && !walletMismatch && !signing;

  async function signAndSubmitClaim() {
    setBuildError(null);
    setSubmitNotice(null);
    if (!canSign) return;
    const runAtStart = runRef.current;
    setSigning(true);
    try {
      const fresh = await getAccount(network, trimmed);
      if (runAtStart !== runRef.current) return;
      if (!fresh) throw new Error("account not found on " + network);
      const res = buildBatchClaimTx({
        network,
        account: { accountId: trimmed, sequence: fresh.sequence },
        plan,
      });
      const submittedParts = [];
      for (const part of res.transactions) {
        const sub = await signAndSubmit({
          xdr: part.xdr,
          network,
          address: (wallet && wallet.connected && wallet.address) || trimmed,
        });
        submittedParts.push({
          ...part,
          signedXdr: sub.signedXdr,
          submittedHash: sub.hash,
          ledger: sub.ledger,
        });
      }
      if (runAtStart !== runRef.current) return;
      setBuilt({
        network,
        state: "SUBMITTED",
        filenamePrefix: "kestrel-claim",
        parts: submittedParts,
        reserveDeltaXlm: plan.reserveDeltaXlm,
        plan,
        blockers: [],
        warnings: plan.warnings,
      });
      setSubmitNotice({
        hashes: submittedParts.map((p) => p.submittedHash),
        network,
      });
      // Refresh pending balances so claimed rows disappear, while preserving the submitted XDR receipt.
      preserveBuiltRef.current = true;
      setRescan((n) => n + 1);
    } catch (err) {
      if (runAtStart === runRef.current) {
        setBuildError("Signing / submission failed: " + describeSubmissionError(err, network));
      }
    } finally {
      setSigning(false);
    }
  }

  return (
    <section id="view-claim" className="stack" role="tabpanel" aria-labelledby="tab-claim" data-panel="claim" data-scan={scan.status}>
      <div className="grid-claim">
        <div className="panel rail blue">
          <div className="phead">
            <h2>Pending claimable balances</h2>
            <span className="meta">
              {scan.status === "ok" ? verdicts.length + " pending · " + spamCount + " SPAM · " : ""}{meta}
              {scan.status === "ok" ? <> · <button type="button" className="linkbtn" onClick={() => setRescan((n) => n + 1)}>Rescan</button></> : null}
            </span>
          </div>
          {scan.status === "ok" && scan.truncated ? <div className="note pad">Showing the first {verdicts.length} of {scan.totalBalances} pending balances.</div> : null}
          {scan.status === "ok" && scan.blocklist && !scan.blocklist.available ? <div className="note pad">StellarExpert blocklist unavailable: that signal is marked unavailable, not "not listed".</div> : null}
          {body}
          <div className="actionbar">
            <div className="stats" data-summary="claim">
              <span><b data-stat="selected">{plan ? plan.selectedCount : 0}</b> selected</span>
              <span><b data-stat="ops">{plan ? plan.opCount : 0}</b> ops</span>
              <span>Fee <b data-stat="fee">{plan ? plan.feeStroops : 0}</b> stroops</span>
              <span>Reserve <b data-stat="reserve">{plan ? signed(plan.reserveDeltaXlm) : "+0.0"}</b> XLM</span>
              {plan ? <span>Spendable <b data-stat="spendable">{Number(plan.spendableXlm).toFixed(2)}</b> XLM</span> : null}
              {selectedSpam ? <Verdict value={selectedSpam + " SPAM SELECTED"} /> : null}
            </div>
            <div className="actions">
              <label className="switch"><input type="checkbox" id="dropTrust" checked={cleanup} onChange={(e) => toggleCleanup(e.target.checked)} disabled={scan.status !== "ok"} /> Also remove zero-balance trustlines of spam assets</label>
              <div className="btn-group">
                <button type="button" className="btn ghost" id="buildClaim" onClick={build} disabled={!canBuild}>Build safe batch claim XDR</button>
                <button type="button" className="btn" id="signClaim" onClick={signAndSubmitClaim} disabled={!canSign} title={walletMismatch ? "Blocked: Freighter network mismatch" : ""}>{signing ? "Signing…" : "Sign & submit with Freighter"}</button>
              </div>
            </div>
          </div>
          {plan && (plan.warnings.length > 0 || (plan.blocked && plan.blockers.some((b) => b !== "Nothing selected")) || (cleanup && plan.removedTrustlines === 0)) ? (
            <div className="planmsgs">
              {plan.blockers.filter((b) => b !== "Nothing selected").map((b, i) => <div key={"b" + i} className="msg bad" data-blocker>{b}. The XDR is still shown for inspection but would fail on-chain.</div>)}
              {plan.warnings.map((w, i) => <div key={"w" + i} className="msg warn" data-warning>{w}</div>)}
              {cleanup && plan.removedTrustlines === 0 ? <div className="msg" data-cleanup-none>No zero-balance spam trustlines to remove. Unwanted balances are left unclaimed; Stellar has no reject operation.</div> : null}
              {cleanup && plan.removedTrustlines > 0 ? <div className="msg" data-cleanup>Removing {plan.removedTrustlines} zero-balance spam trustline(s): {plan.removedAssets.join(", ")}</div> : null}
            </div>
          ) : null}
          {submitNotice ? (
            <div className="planmsgs" data-claim-submitted>
              <div className="msg ok">
                Batch claim confirmed on {submitNotice.network}.{" "}
                {submitNotice.hashes.map((h) => (
                  <a key={h} href={explorerTxUrl(submitNotice.network, h)} target="_blank" rel="noreferrer" className="mono">{h.slice(0, 10)}…{h.slice(-6)}</a>
                ))}
                {" "}· Pending list refreshed.
              </div>
            </div>
          ) : null}
          {buildError ? <div className="planmsgs"><div className="msg bad">{buildError}</div></div> : null}
        </div>
        <ForensicsDrawer verdict={open} />
      </div>
      <XdrInspector title="UNSIGNED BATCH CLAIM" built={built} />
    </section>
  );
}
