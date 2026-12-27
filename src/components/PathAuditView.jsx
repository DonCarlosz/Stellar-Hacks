import { useEffect, useMemo, useRef, useState } from "react";
import Verdict from "./Verdict.jsx";
import XdrInspector from "./XdrInspector.jsx";
import { scanPathAudit, defaultPair, validateAsset, validateAmount, validateTolerancePct, normalizeAmount, isNativeAsset } from "../lib/pathauditScan.js";
import { applyLimit, reconcileReceipt } from "../core/pathaudit.js";
import { buildPathPaymentTx } from "../core/xdr.js";
import { getAccount, getTransactionDetails, horizonUrl, describeHorizonError, describeSubmissionError } from "../core/horizon.js";
import { signAndSubmit } from "../lib/freighter.js";
import ReceiptTable from "./ReceiptTable.jsx";
import { loadReceipts, addReceipt, clearReceipts, numberedReceipts } from "../lib/receipts.js";

const PRESETS = { send: ["100", "3000", "10000"], receive: ["10", "300", "1000"] };

function short(a, n = 4) {
  return a ? a.slice(0, n) + "…" + a.slice(-n) : "";
}

function assetText(a) {
  if (!a) return "";
  return isNativeAsset(a) ? "XLM" : a.code + ":" + short(a.issuer);
}

function trim(a) {
  return String(a ?? "").replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
}

function fmt(a) {
  if (a === null || a === undefined) return "-";
  const [w, f] = String(a).split(".");
  return Number(w).toLocaleString("en-US") + (f !== undefined ? "." + f : "");
}

function AssetPicker({ id, label, value, onChange, error }) {
  const native = isNativeAsset(value);
  return (
    <div className="field assetpick">
      <label className="lbl" htmlFor={id + "-code"}>{label}</label>
      <div className="assetrow">
        <input id={id + "-code"} className={"code-input" + (error ? " invalid" : "")} value={native ? "XLM" : value.code} spellCheck={false} autoComplete="off" maxLength={12}
          onChange={(e) => {
            const code = e.target.value.trim();
            if (code.toUpperCase() === "XLM") onChange({ code: "XLM", issuer: null });
            else onChange({ code, issuer: native ? "" : value.issuer || "" });
          }} />
        <input id={id + "-issuer"} className={"issuer-input" + (error && !native ? " invalid" : "")} placeholder={native ? "native (no issuer)" : "Issuer G..."} disabled={native}
          value={native ? "" : value.issuer || ""} spellCheck={false} autoComplete="off"
          onChange={(e) => onChange({ code: value.code, issuer: e.target.value.trim() })} />
        {!native ? <button type="button" className="mini" onClick={() => onChange({ code: "XLM", issuer: null })} title="Set to native XLM">XLM</button> : null}
      </div>
      {error ? <div className="acct-hint bad">{error}</div> : null}
    </div>
  );
}

function meterWidth(impact) {
  if (impact === null || impact === undefined) return 0;
  const v = Math.abs(Number(impact));
  if (!Number.isFinite(v)) return 0;
  return Math.min(100, v > 50 ? 100 : v * 4 + 1);
}

export default function PathAuditView({ network, account, wallet, walletMismatch }) {
  const [mode, setMode] = useState("send");
  const [pair, setPair] = useState(() => defaultPair(network));
  const [amount, setAmount] = useState("100");
  const [tolerancePct, setTolerancePct] = useState("1");
  const [scan, setScan] = useState({ status: "idle" });
  const [chosenId, setChosenId] = useState(null);
  const [addTrust, setAddTrust] = useState(false);
  const [built, setBuilt] = useState(null);
  const [buildError, setBuildError] = useState(null);
  const [building, setBuilding] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [receipts, setReceipts] = useState(() => numberedReceipts(loadReceipts(network)));
  const [rcptHash, setRcptHash] = useState("");
  const [rcptQuoted, setRcptQuoted] = useState("");
  const [rcptQuotedTouched, setRcptQuotedTouched] = useState(false);
  const [rcptBusy, setRcptBusy] = useState(false);
  const [rcptMsg, setRcptMsg] = useState(null);
  const runRef = useRef(0);
  const reconcileRef = useRef(0);
  const preserveBuiltRef = useRef(false);
  const netRef = useRef(network);

  // Network switch resets the pair to that network's default XLM -> USDC.
  useEffect(() => {
    if (netRef.current !== network) {
      netRef.current = network;
      preserveBuiltRef.current = false;
      setPair(defaultPair(network));
    }
  }, [network]);

  const srcErr = validateAsset(pair.source, "source asset");
  const dstErr = validateAsset(pair.destination, "destination asset");
  const amtErr = validateAmount(amount);
  const tolErr = validateTolerancePct(tolerancePct);
  const sameErr = !srcErr && !dstErr && (isNativeAsset(pair.source) ? isNativeAsset(pair.destination) : pair.source.code === pair.destination.code && pair.source.issuer === pair.destination.issuer)
    ? "Source and destination assets must differ" : null;
  const inputError = srcErr || dstErr || amtErr || sameErr;
  const trimmedAccount = String(account || "").trim();

  useEffect(() => {
    const run = ++runRef.current;
    const keepBuilt = preserveBuiltRef.current;
    preserveBuiltRef.current = false;
    if (!keepBuilt) setBuilt(null);
    setBuildError(null);
    setChosenId(null);
    setAddTrust(false);
    if (inputError) { setScan({ status: "invalid", message: inputError }); return; }
    setScan({ status: "loading" });
    const t = setTimeout(() => {
      scanPathAudit(network, {
        mode,
        sourceAsset: pair.source,
        destinationAsset: pair.destination,
        amount: normalizeAmount(amount),
        accountId: trimmedAccount,
      }).then((r) => { if (run === runRef.current) setScan(r); });
    }, 350);
    return () => clearTimeout(t);
  }, [network, mode, pair.source.code, pair.source.issuer, pair.destination.code, pair.destination.issuer, amount, trimmedAccount, inputError, refresh]);

  const tolBps = useMemo(() => {
    if (tolErr) return null;
    return Math.round(Number(tolerancePct.trim()) * 100);
  }, [tolerancePct, tolErr]);

  const audit = scan.status === "ok" ? scan.audit : null;
  const routes = audit ? audit.routes : [];
  const chosen = useMemo(() => {
    if (!audit) return null;
    const c = routes.find((r) => r.id === chosenId);
    if (c && (c.verdict === "BEST" || c.verdict === "EXECUTABLE")) return c;
    return audit.best;
  }, [audit, routes, chosenId]);

  const quoted = chosen ? (mode === "send" ? chosen.destinationAmount : chosen.sourceAmount) : null;
  let limit = null;
  try { limit = quoted && tolBps !== null ? applyLimit(quoted, mode, tolBps) : null; } catch { limit = null; }
  const limitName = mode === "send" ? "destMin" : "sendMax";

  // Receipts are kept per network; invalidate any in-flight reconcile on network switch.
  useEffect(() => {
    reconcileRef.current++;
    setRcptBusy(false);
    setReceipts(numberedReceipts(loadReceipts(network)));
    setRcptMsg(null);
  }, [network]);

  // Prefill the quoted field with the current audited quote until the user edits it.
  useEffect(() => {
    if (!rcptQuotedTouched) setRcptQuoted(quoted || "");
  }, [quoted, rcptQuotedTouched]);

  async function reconcile() {
    const hash = rcptHash.trim().toLowerCase();
    setRcptMsg(null);
    if (!/^[0-9a-f]{64}$/.test(hash)) {
      setRcptMsg({ level: "bad", text: "Enter a 64-character transaction hash (hex)." });
      return;
    }
    const q = rcptQuoted.trim();
    if (q && validateAmount(q)) {
      setRcptMsg({ level: "bad", text: "Quoted amount must be a positive number with up to 7 decimals." });
      return;
    }
    const reqId = ++reconcileRef.current;
    const targetNet = network;
    setRcptBusy(true);
    try {
      const details = await getTransactionDetails(targetNet, hash);
      if (reqId !== reconcileRef.current) return;
      if (!details) {
        setRcptMsg({ level: "bad", text: "Transaction " + hash.slice(0, 8) + "… not found on " + targetNet + ". Check the hash and the network switch." });
        return;
      }
      const receipt = reconcileReceipt({
        network: targetNet,
        hash,
        quoted: q || null,
        operations: details.operations,
        effects: details.effects,
        successful: details.transaction.successful,
        transaction: details.transaction,
      });
      if (receipt.status === "NOT_PATH_PAYMENT") {
        setRcptMsg({ level: "bad", text: "Transaction " + hash.slice(0, 8) + "… has no path payment operation, so there is no swap fill to reconcile." });
        return;
      }
      setReceipts(addReceipt(targetNet, { ...receipt, quotedSource: q ? (rcptQuotedTouched ? "entered" : "audited quote") : null }));
      const delta = receipt.deltaBps === null ? "delta n/a" : "delta " + (receipt.deltaBps > 0 ? "+" : "") + receipt.deltaBps + " bps";
      setRcptMsg({ level: receipt.status === "FILLED" ? "ok" : "warn", text: "Recorded " + receipt.status + " receipt for " + hash.slice(0, 8) + "…: quoted " + (receipt.quoted ?? "n/a") + ", actual " + (receipt.actual ?? "none (failed)") + ", " + delta + "." });
    } catch (err) {
      if (reqId !== reconcileRef.current) return;
      setRcptMsg({ level: "bad", text: err && (err.status !== undefined || err.kind) ? describeHorizonError(err, targetNet, "that transaction") : "Could not reconcile: " + (err && err.message ? err.message : "unknown error") });
    } finally {
      if (reqId === reconcileRef.current) setRcptBusy(false);
    }
  }

  const acct = scan.status === "ok" ? scan : null;
  const destMissing = !!(acct && acct.accountStatus === "ok" && acct.destinationTrustline && !acct.destinationTrustline.exists);
  const sourceMissing = !!(acct && acct.accountStatus === "ok" && acct.sourceTrustline && !acct.sourceTrustline.exists);
  const destUnauthorized = !!(acct && acct.destinationTrustline && acct.destinationTrustline.exists && acct.destinationTrustline.authorized === false);

  const blockers = [];
  if (tolErr) blockers.push(tolErr);
  if (audit && !audit.best) blockers.push(audit.noRoute ? "No route found for this size" : "No executable route at this size");
  if (!trimmedAccount) blockers.push("Paste your G... account in the top bar to build the swap XDR");
  else if (acct && acct.accountStatus === "invalid") blockers.push("The account in the top bar is not a valid Stellar public key");
  else if (acct && acct.accountStatus === "unfunded") blockers.push("This account does not exist on " + network + " (not funded)");
  if (sourceMissing) blockers.push("The account has no trustline for the source asset " + assetText(pair.source) + ", so it cannot send it");
  if (destMissing && !addTrust) blockers.push("The account has no trustline for " + assetText(pair.destination) + ". Tick \"Add changeTrust\" to open it in the same transaction");
  if (destUnauthorized) blockers.push("The destination trustline is not authorized by the issuer");
  const canBuild = !!chosen && !!limit && blockers.length === 0 && !building && !executing;
  const canExecute = canBuild && !walletMismatch;

  async function build() {
    setBuildError(null);
    if (!canBuild) return;
    const runAtStart = runRef.current;
    setBuilding(true);
    try {
      // Reload the sequence right before building so the envelope is current.
      const fresh = await getAccount(network, trimmedAccount);
      if (runAtStart !== runRef.current) return;
      if (!fresh) throw new Error("account not found on " + network);
      const res = buildPathPaymentTx({
        network,
        account: { accountId: trimmedAccount, sequence: fresh.sequence },
        mode,
        sourceAsset: scan.sourceAsset,
        destinationAsset: scan.destinationAsset,
        amount: normalizeAmount(amount),
        destMin: mode === "send" ? limit : undefined,
        sendMax: mode === "receive" ? limit : undefined,
        path: chosen.path,
        destination: trimmedAccount,
        feeStroops: scan.feeStroops,
        changeTrustAsset: destMissing && addTrust ? scan.destinationAsset : null,
      });
      setBuilt({
        network,
        filenamePrefix: "kestrel-swap",
        parts: [res],
        guardNote: limitName + " " + limit + " is " + (tolBps / 100) + "% " + (mode === "send" ? "below" : "above") + " the audited quote " + quoted + "; a worse fill fails instead of settling badly",
        warnings: chosen.warnings || [],
      });
    } catch (err) {
      if (runAtStart === runRef.current) {
        setBuilt(null);
        setBuildError("Could not build XDR: " + describeSubmissionError(err, network));
      }
    } finally {
      setBuilding(false);
    }
  }

  async function executeSwap() {
    setBuildError(null);
    setRcptMsg(null);
    if (!canExecute) return;
    const runAtStart = runRef.current;
    const targetNet = network;
    setExecuting(true);
    try {
      const fresh = await getAccount(targetNet, trimmedAccount);
      if (runAtStart !== runRef.current) return;
      if (!fresh) throw new Error("account not found on " + targetNet);
      const res = buildPathPaymentTx({
        network: targetNet,
        account: { accountId: trimmedAccount, sequence: fresh.sequence },
        mode,
        sourceAsset: scan.sourceAsset,
        destinationAsset: scan.destinationAsset,
        amount: normalizeAmount(amount),
        destMin: mode === "send" ? limit : undefined,
        sendMax: mode === "receive" ? limit : undefined,
        path: chosen.path,
        destination: trimmedAccount,
        feeStroops: scan.feeStroops,
        changeTrustAsset: destMissing && addTrust ? scan.destinationAsset : null,
      });
      const sub = await signAndSubmit({
        xdr: res.xdr,
        network: targetNet,
        address: (wallet && wallet.connected && wallet.address) || trimmedAccount,
      });
      if (runAtStart !== runRef.current) return;
      setBuilt({
        network: targetNet,
        state: "SUBMITTED",
        filenamePrefix: "kestrel-swap",
        parts: [{ ...res, signedXdr: sub.signedXdr, submittedHash: sub.hash, ledger: sub.ledger }],
        guardNote: limitName + " " + limit + " is " + (tolBps / 100) + "% " + (mode === "send" ? "below" : "above") + " the audited quote " + quoted,
        warnings: chosen.warnings || [],
      });
      // Automatically reconcile and record the audit receipt.
      const details = await getTransactionDetails(targetNet, sub.hash);
      if (runAtStart === runRef.current && details) {
        const receipt = reconcileReceipt({
          network: targetNet,
          mode,
          hash: sub.hash,
          quoted: quoted || null,
          size: normalizeAmount(amount),
          route: chosen.pathLabel,
          operations: details.operations,
          effects: details.effects,
          successful: details.transaction.successful,
          transaction: details.transaction,
        });
        setReceipts(addReceipt(targetNet, { ...receipt, quotedSource: "audited quote" }));
        const delta = receipt.deltaBps === null ? "delta n/a" : "delta " + (receipt.deltaBps > 0 ? "+" : "") + receipt.deltaBps + " bps";
        setRcptMsg({
          level: receipt.status === "FILLED" ? "ok" : "warn",
          text: "Swap confirmed & receipt recorded (" + receipt.status + "): quoted " + (receipt.quoted ?? "n/a") + ", actual " + (receipt.actual ?? "none") + ", " + delta + ".",
        });
      }
      preserveBuiltRef.current = true;
      setRefresh((n) => n + 1);
    } catch (err) {
      if (runAtStart === runRef.current) {
        setBuildError("Swap execution failed: " + describeSubmissionError(err, targetNet));
      }
    } finally {
      setExecuting(false);
    }
  }

  function switchMode(next) {
    if (next === mode) return;
    setMode(next);
    setAmount(next === "send" ? "100" : "10");
  }

  const host = horizonUrl(network).replace("https://", "");
  const srcCode = isNativeAsset(pair.source) ? "XLM" : pair.source.code;
  const dstCode = isNativeAsset(pair.destination) ? "XLM" : pair.destination.code;
  const banner = audit ? audit.banner : null;
  const bannerCls = banner ? (banner.level === "danger" ? "bad" : banner.level === "warning" ? "warn" : "ok") : "";

  return (
    <section id="view-path" className="stack" role="tabpanel" aria-labelledby="tab-path" data-panel="path" data-scan={scan.status} data-mode={mode}>
      <div className="panel rail blue">
        <div className="phead">
          <h2>Swap route audit · {srcCode} → {dstCode}</h2>
          <span className="meta">
            {host} · /paths/{mode === "send" ? "strict-send" : "strict-receive"}
            {audit ? " · mid " + (audit.mid ? trim(audit.mid) + " " + dstCode + "/" + srcCode : "n/a") + (scan.midSource ? " (" + scan.midSource + ")" : "") : ""}
            {scan.status === "ok" ? <> · <button type="button" className="linkbtn" onClick={() => setRefresh((n) => n + 1)}>Refresh</button></> : null}
          </span>
        </div>
        <div className="pbody">
          <div className="controls">
            <div className="field"><span className="lbl">Mode</span>
              <div className="seg" id="modeSeg">
                <button type="button" data-mode="send" aria-pressed={mode === "send"} className={mode === "send" ? "on" : ""} onClick={() => switchMode("send")}>STRICT-SEND</button>
                <button type="button" data-mode="receive" aria-pressed={mode === "receive"} className={mode === "receive" ? "on" : ""} onClick={() => switchMode("receive")}>STRICT-RECEIVE</button>
              </div>
            </div>
            <AssetPicker id="src" label="From asset" value={pair.source} error={srcErr} onChange={(v) => setPair((p) => ({ ...p, source: v }))} />
            <AssetPicker id="dst" label="To asset" value={pair.destination} error={dstErr} onChange={(v) => setPair((p) => ({ ...p, destination: v }))} />
            <div className="field">
              <label className="lbl" htmlFor="amt">{mode === "send" ? "Send amount (" + srcCode + ")" : "Receive amount (" + dstCode + ")"}</label>
              <input type="text" inputMode="decimal" id="amt" className={"amt-input" + (amtErr ? " invalid" : "")} value={amount} autoComplete="off" aria-invalid={!!amtErr} onChange={(e) => setAmount(e.target.value)} />
            </div>
            <div className="field"><span className="lbl">Presets</span>
              <div className="presets" id="presets">
                {PRESETS[mode].map((p) => (
                  <button type="button" key={p} data-a={p} className={Number(amount) === Number(p) ? "on" : ""} onClick={() => setAmount(p)}>{Number(p).toLocaleString("en-US")}</button>
                ))}
              </div>
            </div>
            <div className="field">
              <label className="lbl" htmlFor="tol">Slippage %</label>
              <input type="text" inputMode="decimal" id="tol" className={"tol-input" + (tolErr ? " invalid" : "")} value={tolerancePct} autoComplete="off" aria-invalid={!!tolErr} onChange={(e) => { setTolerancePct(e.target.value); setBuilt(null); }} />
              {tolErr ? <div className="acct-hint bad" data-tol-error>{tolErr}</div> : null}
            </div>
          </div>

          {scan.status === "loading" ? <div className="empty" data-state="loading"><span className="spinner" aria-hidden="true" />Reading live routes from {host}… Slow Horizon responses are retried automatically.</div> : null}
          {scan.status === "invalid" ? <div className="empty bad" data-state="invalid" role="status">{scan.message}</div> : null}
          {scan.status === "error" ? (
            <div className="empty bad statebox" data-state="error" data-error-kind={scan.kind || "unknown"} role="alert">
              <div>{scan.message}</div>
              <button type="button" className="btn sm" data-retry="path" onClick={() => setRefresh((n) => n + 1)}>Retry</button>
            </div>
          ) : null}

          {audit && banner ? (
            <div className={"banner " + bannerCls} data-banner={banner.level} role="status"><b>{banner.title}</b><span>{banner.text}</span></div>
          ) : null}

          {audit && routes.length > 0 ? (
            <>
              <div className="routes" id="routes">
                {routes.map((r) => {
                  const usable = r.verdict === "BEST" || r.verdict === "EXECUTABLE";
                  const isChosen = chosen && chosen.id === r.id;
                  const imp = r.impactPct === null ? null : Number(r.impactPct);
                  const mcls = usable ? (imp !== null && imp > 3 ? "warn" : "") : r.verdict === "THIN" ? "warn" : "bad";
                  return (
                    <div key={r.id} className={"route" + (r.verdict === "BEST" ? " best" : "") + (!usable ? " rej" : "") + (isChosen ? " chosen" : "")}
                      data-route={r.id} data-verdict={r.verdict} data-origin={r.origins.join("+")}>
                      <div className="top"><span className="nm">{r.name}</span><Verdict value={r.verdict} /></div>
                      <div className="pth">{r.pathLabel}</div>
                      <div className="big">{fmt(mode === "send" ? r.destinationAmount : r.sourceAmount)} <small>{mode === "send" ? dstCode + " out" : srcCode + " in"}</small></div>
                      <div className="imp"><span>Price impact vs mid</span><span className={"mono" + (imp !== null && imp < 0 ? " neg" : "")}>{r.impactPct === null ? "n/a" : r.impactPct + "%"}</span></div>
                      <div className="meter"><i className={mcls} style={{ width: meterWidth(imp) + "%" }} /></div>
                      <div className="imp"><span>Effective rate</span><span className="mono">{r.effectiveRate ? trim(r.effectiveRate) : "n/a"}</span></div>
                      {r.warnings.map((w, i) => <div key={i} className={"note" + (usable ? " soft" : "")}>{w}</div>)}
                      {usable ? (
                        <button type="button" className={"linkbtn pick" + (isChosen ? " on" : "")} data-choose={r.id} onClick={() => { setChosenId(r.id); setBuilt(null); }}>
                          {isChosen ? "✓ Chosen for swap" : "Use this route"}
                        </button>
                      ) : <div className="note rejected">Not executable · kept visible for audit</div>}
                    </div>
                  );
                })}
              </div>
              <div className="tablewrap routetable">
                <table data-table="routes">
                  <thead>
                    <tr><th>#</th><th>Route</th><th>Path</th><th className="num">{srcCode} in</th><th className="num">{dstCode} out</th><th className="num">Rate</th><th className="num">Impact vs mid</th><th>Verdict</th></tr>
                  </thead>
                  <tbody>
                    {routes.map((r, i) => (
                      <tr key={r.id} data-verdict={r.verdict}>
                        <td className="mono">{i + 1}</td><td>{r.name}</td><td className="mono">{r.pathLabel}</td>
                        <td className="num">{fmt(r.sourceAmount)}</td><td className="num">{fmt(r.destinationAmount)}</td>
                        <td className="num">{r.effectiveRate ? trim(r.effectiveRate) : "-"}</td>
                        <td className="num">{r.impactPct === null ? "n/a" : r.impactPct + "%"}</td>
                        <td><Verdict value={r.verdict} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : null}
          {audit && routes.length === 0 ? (
            <div className="empty" data-state="noroute">No routes to compare for {trim(amount)} {mode === "send" ? srcCode : dstCode} ({srcCode} → {dstCode}) on {network}.</div>
          ) : null}
          {audit && audit.depth ? (
            <div className="note depth" data-depth={audit.depth.covered ? "covered" : "short"}>
              Direct order book depth: {audit.depth.covered ? "covers the full size" : "covers " + audit.depth.coveragePct + "% of this size"} · {audit.depth.levels} level(s) walked · total bids {fmt(audit.depth.totalDepthSource)} {srcCode}
              {scan.pool ? " · direct AMM pool " + short(scan.pool.id, 6) : " · no direct AMM pool"}
              {audit.horizonRouteCount !== undefined ? " · Horizon returned " + audit.horizonRouteCount + " path(s)" : ""}
            </div>
          ) : null}
        </div>
        <div className="actionbar">
          <div className="stats" data-summary="path">
            <span>Chosen route: <b data-stat="chosen">{chosen ? chosen.name + " (" + chosen.pathLabel + ")" : "none executable"}</b></span>
            <span>Quoted: <b data-stat="quoted">{quoted ? fmt(quoted) + " " + (mode === "send" ? dstCode : srcCode) : "-"}</b></span>
            <span data-limit-label={limitName}>{limitName}: <b data-stat="limit">{limit ? fmt(limit) : "-"}</b></span>
            <span className="mono mutedtext">{tolBps !== null ? "Limit set " + (tolBps / 100) + "% from audited quote" : "Fix slippage tolerance"}</span>
            {scan.status === "ok" ? <span>Fee/op <b>{scan.feeStroops}</b> stroops (p90)</span> : null}
          </div>
          <div className="actions">
            {destMissing ? (
              <label className="switch"><input type="checkbox" id="addTrust" checked={addTrust} onChange={(e) => { setAddTrust(e.target.checked); setBuilt(null); }} /> Add changeTrust to open the {dstCode} trustline (+0.5 XLM reserve)</label>
            ) : null}
            <div className="btn-group">
              <button type="button" className="btn ghost" id="buildSwap" onClick={build} disabled={!canBuild}>{building ? "Building…" : "Build swap XDR"}</button>
              <button type="button" className="btn" id="execSwap" onClick={executeSwap} disabled={!canExecute} title={walletMismatch ? "Blocked: Freighter network mismatch" : ""}>{executing ? "Executing…" : "Execute & record audit receipt"}</button>
            </div>
          </div>
        </div>
        {scan.status === "ok" && blockers.length > 0 ? (
          <div className="planmsgs">{blockers.map((b, i) => <div key={i} className="msg warn" data-path-blocker>{b}</div>)}</div>
        ) : null}
        {scan.status === "ok" && acct.accountStatus === "ok" && !destMissing && !isNativeAsset(pair.destination) ? (
          <div className="planmsgs"><div className="msg" data-trust-ok>Destination trustline for {assetText(pair.destination)} exists.</div></div>
        ) : null}
        {buildError ? <div className="planmsgs"><div className="msg bad">{buildError}</div></div> : null}
      </div>

      <div className="panel rail">
        <div className="phead"><h2>Quoted vs. actual fill receipts</h2><span className="meta">Reconciled from transaction operations and effects</span></div>
        <div className="pbody rcptbar">
          <div className="controls">
            <div className="field grow">
              <label className="lbl" htmlFor="rcptHash">Reconcile tx hash</label>
              <input id="rcptHash" className="hash-input" placeholder="64-character transaction hash of a submitted path payment" spellCheck={false} autoComplete="off"
                value={rcptHash} onChange={(e) => setRcptHash(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") reconcile(); }} />
            </div>
            <div className="field">
              <label className="lbl" htmlFor="rcptQuoted">Quoted {mode === "send" ? "destination" : "source"} amount</label>
              <input id="rcptQuoted" className="tol-input wide" placeholder="audited quote" autoComplete="off" value={rcptQuoted}
                onChange={(e) => { setRcptQuoted(e.target.value); setRcptQuotedTouched(true); }} onKeyDown={(e) => { if (e.key === "Enter") reconcile(); }} />
            </div>
            <div className="field"><span className="lbl">&nbsp;</span>
              <div className="actions">
                <button type="button" className="btn" id="reconcileBtn" onClick={reconcile} disabled={rcptBusy}>{rcptBusy ? "Reconciling…" : "Reconcile tx hash"}</button>
                <button type="button" className="btn ghost" id="clearRcpt" onClick={() => { clearReceipts(network); setReceipts([]); setRcptMsg(null); }} disabled={receipts.length === 0}>Clear receipts</button>
              </div>
            </div>
          </div>
          <div className="note">Actual fill comes from the transaction's path payment operation and is cross-checked with account_credited / account_debited effects. Delta = (actual − quoted) / quoted in bps for strict-send, sign flipped for strict-receive, so negative means worse than quoted. The quoted field is prefilled with the current audited quote. Receipts are stored in this browser per network.</div>
          {rcptMsg ? <div className={"msg " + rcptMsg.level} data-receipt-msg={rcptMsg.level} role="status">{rcptMsg.text}</div> : null}
        </div>
        <ReceiptTable receipts={receipts} network={network} />
      </div>

      <XdrInspector title="UNSIGNED PATH PAYMENT" built={built} emptyHint={audit && !audit.best ? "> no executable route at this size\n> building and signing disabled" : "> audit a route, then build the swap XDR"} />
    </section>
  );
}
