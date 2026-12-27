import { useEffect, useMemo, useRef, useState } from "react";
import { StrKey } from "@stellar/stellar-sdk";
import PermissionMatrix from "./PermissionMatrix.jsx";
import XdrInspector from "./XdrInspector.jsx";
import { getAccount, horizonUrl, describeHorizonError, describeSubmissionError, horizonErrorKind } from "../core/horizon.js";
import { signAndSubmit, signWithFreighter } from "../lib/freighter.js";
import {
  readSignerState, simulateSignerChange, recoverySlotStatus, isByte, isValidSignerKey, signerTypeFromKey, SPECIAL_SIGNER_TYPES, MAX_SIGNERS,
} from "../core/signercheck.js";
import { buildSetOptionsTx, buildRecoveryTx } from "../core/xdr.js";

const SAMPLE_MULTISIG = {
  mainnet: "GB6M33KMMTBPJWIADNVGJWOVOITQQBDUQFJLVF6V4KUSOWWNGMOXEDVX",
  testnet: "GDZRAFTMXZMFCGNL2HTWMZZFLPMQDXFRV4RNSQLJNBCLP3XMJAGU2IYT",
};

function short(k, n = 5) {
  const s = String(k || "");
  return s.length > n * 2 ? s.slice(0, n) + "…" + s.slice(-4) : s;
}

function letter(i) {
  return String.fromCharCode(65 + (i % 26)) + (i >= 26 ? String(Math.floor(i / 26)) : "");
}

function typeLabel(t) {
  if (t === "ed25519_public_key") return "";
  if (t === "sha256_hash") return " · hash(x)";
  if (t === "preauth_tx") return " · pre-authorized tx";
  if (t === "ed25519_signed_payload") return " · signed payload";
  return t ? " · " + t : "";
}

/** Editable proposal derived from a SignerState: weights kept as strings for inputs. */
function proposalFrom(state) {
  return {
    masterWeight: String(state.masterWeight),
    signers: state.signers.map((s) => ({ key: s.key, weight: String(s.weight), type: s.type || signerTypeFromKey(s.key), added: false })),
    thresholds: { low: String(state.thresholds.low), med: String(state.thresholds.med), high: String(state.thresholds.high) },
    flags: { ...(state.flags || {}) },
  };
}

function proposalErrors(p) {
  const errs = [];
  if (!isByte(p.masterWeight)) errs.push("Master weight must be an integer from 0 to 255");
  for (const k of ["low", "med", "high"]) if (!isByte(p.thresholds[k])) errs.push(k + " threshold must be an integer from 0 to 255");
  for (const s of p.signers) if (!isByte(s.weight)) errs.push("Signer " + short(s.key) + " weight must be an integer from 0 to 255");
  return errs;
}

function proposalToState(p, base) {
  return {
    accountId: base.accountId,
    sequence: base.sequence,
    masterWeight: Number(p.masterWeight),
    signers: p.signers.filter((s) => Number(s.weight) > 0).map((s) => ({ key: s.key, weight: Number(s.weight), type: s.type })),
    thresholds: { low: Number(p.thresholds.low), med: Number(p.thresholds.med), high: Number(p.thresholds.high) },
    flags: { ...(base.flags || {}), ...(p.flags || {}) },
  };
}

function WeightControl({ id, label, sub, value, onChange, current }) {
  const valid = isByte(value);
  const n = valid ? Number(value) : 0;
  const changed = current !== undefined && String(current) !== String(value);
  return (
    <div className={"sl" + (changed ? " changed" : "")} data-field={id}>
      <label className="lbl" htmlFor={id}>{label}{sub ? <span className="sub"> {sub}</span> : null}{changed ? <span className="chg"> ~ was {current}</span> : null}</label>
      <input id={id} type="range" min="0" max="255" step="1" value={n} onChange={(e) => onChange(e.target.value)} aria-label={label + " slider"} />
      <input type="number" min="0" max="255" step="1" className={valid ? "" : "invalid"} aria-invalid={!valid} value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} data-input={id} />
    </div>
  );
}

export default function SignerCheckView({ network, account, onUseAccount, demoAccounts, wallet, walletMismatch }) {
  const [load, setLoad] = useState({ status: "idle" });
  const [proposal, setProposal] = useState(null);
  const [preset, setPreset] = useState(null);
  const [pasted, setPasted] = useState("");
  const [pasteInfo, setPasteInfo] = useState(null);
  const [newKey, setNewKey] = useState("");
  const [newKeyErr, setNewKeyErr] = useState(null);
  const [builtProposal, setBuiltProposal] = useState(null);
  const [buildingProposal, setBuildingProposal] = useState(false);
  const [buildErr, setBuildErr] = useState(null);
  const [signingProposal, setSigningProposal] = useState(false);
  const [recovery, setRecovery] = useState(null);
  const [buildingRecovery, setBuildingRecovery] = useState(false);
  const [recoveryErr, setRecoveryErr] = useState(null);
  const [signingRecovery, setSigningRecovery] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const runRef = useRef(0);
  const preserveBuiltRef = useRef(false);

  const id = String(account || "").trim();

  useEffect(() => {
    preserveBuiltRef.current = false;
    setPasted("");
    setNewKey("");
    setNewKeyErr(null);
  }, [network, id]);

  useEffect(() => {
    const run = ++runRef.current;
    const keepBuilt = preserveBuiltRef.current;
    preserveBuiltRef.current = false;
    if (!keepBuilt) setBuiltProposal(null);
    setRecovery(null);
    setBuildErr(null);
    setRecoveryErr(null);
    setPreset(null);
    setPasteInfo(null);
    if (!id) { setLoad({ status: "idle" }); setProposal(null); return; }
    if (!StrKey.isValidEd25519PublicKey(id)) { setLoad({ status: "invalid" }); setProposal(null); return; }
    setLoad({ status: "loading" });
    getAccount(network, id)
      .then((acc) => {
        if (run !== runRef.current) return;
        if (!acc) { setLoad({ status: "unfunded" }); setProposal(null); return; }
        const state = readSignerState(acc);
        setLoad({ status: "ok", state, account: acc });
        setProposal(proposalFrom(state));
      })
      .catch((err) => {
        if (run !== runRef.current) return;
        setLoad({ status: "error", kind: horizonErrorKind(err), message: describeHorizonError(err, network, "this account's signers") });
        setProposal(null);
      });
  }, [network, id, refresh]);

  const state = load.status === "ok" ? load.state : null;
  const errors = proposal ? proposalErrors(proposal) : [];

  const sim = useMemo(() => {
    if (!state || !proposal || errors.length) return null;
    try {
      return simulateSignerChange({ state, proposed: proposalToState(proposal, state) });
    } catch (err) {
      return { error: err.message };
    }
  }, [state, proposal, errors.length]);

  function update(fn) {
    setProposal((p) => {
      const next = { ...p, signers: p.signers.map((s) => ({ ...s })), thresholds: { ...p.thresholds } };
      fn(next);
      return next;
    });
    setPreset(null);
    setBuiltProposal(null);
    setRecovery(null);
    setBuildErr(null);
    setRecoveryErr(null);
  }

  function applyPreset(name) {
    if (!state) return;
    const p = proposalFrom(state);
    if (name === "lock") {
      // Remove the last co-signer and raise high above the remaining usable weight.
      const removable = p.signers.filter((s) => !SPECIAL_SIGNER_TYPES.includes(s.type));
      const last = removable.length ? removable[removable.length - 1] : null;
      if (last) last.weight = "0";
      let remaining = (Number(p.masterWeight) > 0 ? Number(p.masterWeight) : 0) +
        p.signers.filter((s) => !SPECIAL_SIGNER_TYPES.includes(s.type)).reduce((a, s) => a + Number(s.weight), 0);
      if (remaining >= 255) {
        p.masterWeight = "0";
        remaining = p.signers.filter((s) => !SPECIAL_SIGNER_TYPES.includes(s.type)).reduce((a, s) => a + Number(s.weight), 0);
      }
      p.thresholds.high = String(Math.min(255, Math.max(Number(p.thresholds.high), remaining + 1)));
    } else if (name === "master0") {
      p.masterWeight = "0";
    }
    setProposal(p);
    setPreset(name);
    setBuiltProposal(null);
    setRecovery(null);
    setBuildErr(null);
    setRecoveryErr(null);
  }

  function addSigner() {
    const k = newKey.trim();
    setNewKeyErr(null);
    if (!isValidSignerKey(k) || !k.startsWith("G")) { setNewKeyErr("Enter a valid G... public key"); return; }
    if (state && k === state.accountId) { setNewKeyErr("That is the master key; change the master weight instead"); return; }
    if (proposal.signers.some((s) => s.key === k)) { setNewKeyErr("That signer is already listed"); return; }
    const activeCount = proposal.signers.filter((s) => Number(s.weight) > 0).length;
    if (activeCount >= MAX_SIGNERS) { setNewKeyErr("Stellar allows at most " + MAX_SIGNERS + " extra signers per account"); return; }
    update((p) => { p.signers.push({ key: k, weight: "1", type: "ed25519_public_key", added: true }); });
    setNewKey("");
  }

  async function pasteXdr() {
    setPasteInfo(null);
    if (!state) return;
    try {
      const { parseSetOptionsXdr } = await import("../core/signercheck.js");
      const parsed = parseSetOptionsXdr(pasted, network, state);
      if (parsed.networkMismatch) {
        setPasteInfo({ level: "bad", text: "Wrong network: this signed transaction matches " + parsed.signatureNetwork + ", not " + network + ". Switch networks or paste a " + network + " XDR." });
        return;
      }
      if (parsed.source !== state.accountId) {
        setPasteInfo({ level: "bad", text: "The pasted transaction is sourced from " + short(parsed.source, 6) + ", not this account." });
        return;
      }
      if (!parsed.changes.length) {
        setPasteInfo({ level: "warn", text: "No simulated signer, weight or threshold changes found in the pasted XDR." + (parsed.unsupported.length ? " " + parsed.unsupported.join("; ") : "") });
        return;
      }
      const r = simulateSignerChange({ state, changes: parsed.changes });
      const p = proposalFrom(r.after);
      // keep removed rows visible at weight 0
      for (const s of state.signers) if (!p.signers.find((x) => x.key === s.key)) p.signers.push({ key: s.key, weight: "0", type: s.type, added: false });
      const order = state.signers.map((s) => s.key);
      p.signers.sort((a, b) => (order.indexOf(a.key) + 1 || 99) - (order.indexOf(b.key) + 1 || 99));
      setProposal(p);
      setPreset("paste");
      setBuiltProposal(null);
      setRecovery(null);
      setPasteInfo({ level: "ok", text: "Loaded " + parsed.changes.length + " change(s) from the pasted XDR (" + parsed.operations + " operation(s), " + parsed.network + ")." + (parsed.unsupported.length ? " Not simulated: " + parsed.unsupported.join("; ") : "") });
    } catch (err) {
      setPasteInfo({ level: "bad", text: "Could not decode XDR: " + String(err.message || err).replace(/^could not decode xdr:\s*/i, "") });
    }
  }

  const lockout = !!(sim && sim.verdict === "LOCKOUT");
  const currentLocked = !!(sim && !sim.error && !sim.matrixBefore.high.reachable);
  const canBuildProposal = !!(sim && !sim.error && sim.signingAllowed && !lockout && !buildingProposal && !signingProposal);
  const canSignProposal = canBuildProposal && !walletMismatch;
  const canSignRecovery = !!(recovery && recovery.parts && recovery.parts[0] && !walletMismatch && !signingRecovery && !buildingRecovery);
  const canRecover = !!(sim && !sim.error && sim.matrixBefore.high.reachable && !buildingRecovery && !signingRecovery);

  async function freshSequence() {
    const acc = await getAccount(network, id);
    if (!acc) throw new Error("account not found on " + network);
    return String(acc.sequence);
  }

  async function buildProposal() {
    setBuildErr(null);
    if (!canBuildProposal) return;
    const runAtStart = runRef.current;
    setBuildingProposal(true);
    try {
      const sequence = await freshSequence();
      if (runAtStart !== runRef.current) return;
      const res = buildSetOptionsTx({ network, account: { accountId: id, sequence }, changes: sim.changes });
      setBuiltProposal({ network, filenamePrefix: "kestrel-setoptions", parts: [res], warnings: sim.warnings.filter((w) => !w.startsWith("Not simulated")) });
    } catch (err) {
      if (runAtStart === runRef.current) {
        setBuiltProposal(null);
        setBuildErr("Could not build setOptions XDR: " + describeSubmissionError(err, network));
      }
    } finally {
      setBuildingProposal(false);
    }
  }

  async function generateRecovery() {
    setRecoveryErr(null);
    if (!canRecover) return;
    const runAtStart = runRef.current;
    setBuildingRecovery(true);
    try {
      const sequence = await freshSequence();
      if (runAtStart !== runRef.current) return;
      const fromState = sim.after;
      const res = buildRecoveryTx({ network, account: { accountId: id, sequence }, savedState: state, currentSequence: sequence, fromState });
      const slot = recoverySlotStatus(sequence, res);
      const passed = slot.status === "passed";
      setRecovery({ network, filenamePrefix: "kestrel-recovery", parts: [res], minSeqNum: res.minSeqNum, seqNum: res.seqNum, passed, sequence });
    } catch (err) {
      if (runAtStart === runRef.current) {
        setRecovery(null);
        setRecoveryErr("Could not build recovery XDR: " + describeSubmissionError(err, network));
      }
    } finally {
      setBuildingRecovery(false);
    }
  }

  async function signProposal() {
    setBuildErr(null);
    // Hard guard: never sign a LOCKOUT proposal.
    if (!canSignProposal || lockout) return;
    const runAtStart = runRef.current;
    setSigningProposal(true);
    try {
      const sequence = await freshSequence();
      if (runAtStart !== runRef.current) return;
      const res = buildSetOptionsTx({ network, account: { accountId: id, sequence }, changes: sim.changes });
      const sub = await signAndSubmit({
        xdr: res.xdr,
        network,
        address: (wallet && wallet.connected && wallet.address) || id,
      });
      if (runAtStart !== runRef.current) return;
      setBuiltProposal({
        network,
        state: "SUBMITTED",
        filenamePrefix: "kestrel-setoptions",
        parts: [{ ...res, signedXdr: sub.signedXdr, submittedHash: sub.hash, ledger: sub.ledger }],
        warnings: sim.warnings.filter((w) => !w.startsWith("Not simulated")),
      });
      preserveBuiltRef.current = true;
      setRefresh((n) => n + 1);
    } catch (err) {
      if (runAtStart === runRef.current) {
        setBuildErr("Signing / submission failed: " + describeSubmissionError(err, network));
      }
    } finally {
      setSigningProposal(false);
    }
  }

  async function signRecoveryOffline() {
    setRecoveryErr(null);
    if (!canSignRecovery) return;
    const runAtStart = runRef.current;
    setSigningRecovery(true);
    try {
      const basePart = recovery.parts[0];
      const signed = await signWithFreighter({
        xdr: basePart.signedXdr || basePart.xdr,
        network,
        address: (wallet && wallet.connected && wallet.address) || id,
      });
      if (runAtStart !== runRef.current) return;
      setRecovery((prev) => prev ? {
        ...prev,
        state: "SIGNED",
        parts: [{ ...prev.parts[0], signedXdr: signed.signedXdr }],
      } : prev);
    } catch (err) {
      if (runAtStart === runRef.current) {
        setRecoveryErr("Could not sign recovery envelope: " + describeSubmissionError(err, network));
      }
    } finally {
      setSigningRecovery(false);
    }
  }

  const host = horizonUrl(network).replace("https://", "");
  const sampleAccount = (network === "testnet" && demoAccounts && demoAccounts.multisig) || SAMPLE_MULTISIG[network];

  return (
    <section id="view-signer" className="stack" role="tabpanel" aria-labelledby="tab-signer" data-panel="signer" data-load={load.status} data-verdict={sim && !sim.error ? sim.verdict : ""}>
      {load.status !== "ok" ? (
        <div className="panel rail">
          <div className="phead"><h2>Current account state</h2><span className="meta">Read from {host}/accounts/{"{id}"}</span></div>
          {load.status === "idle" ? (
            <div className="empty" data-state="idle">
              Paste a G... account in the top bar to read its signers, weights and thresholds.
              <div className="presets mt center"><button type="button" data-sample="multisig" onClick={() => onUseAccount && onUseAccount(sampleAccount)}>Use sample {network} multisig {short(sampleAccount, 6)}</button></div>
            </div>
          ) : null}
          {load.status === "loading" ? <div className="empty" data-state="loading"><span className="spinner" aria-hidden="true" />Reading account signers from {host}… Slow Horizon responses are retried automatically.</div> : null}
          {load.status === "invalid" ? <div className="empty bad" data-state="invalid">Not a valid Stellar public key (G...).</div> : null}
          {load.status === "unfunded" ? <div className="empty bad" data-state="unfunded">This account does not exist on {network} (not funded).</div> : null}
          {load.status === "error" ? (
            <div className="empty bad statebox" data-state="error" data-error-kind={load.kind || "unknown"} role="alert">
              <div>{load.message}</div>
              <button type="button" className="btn sm" data-retry="signer" onClick={() => setRefresh((n) => n + 1)}>Retry</button>
            </div>
          ) : null}
        </div>
      ) : (
        <>
          <div className="grid-signer">
            <div className="panel rail">
              <div className="phead">
                <h2>Current account state</h2>
                <span className="meta">{host} · /accounts/{short(id, 4)} · seq {state.sequence} · <button type="button" className="linkbtn" onClick={() => setRefresh((n) => n + 1)}>Refresh</button></span>
              </div>
              <div className="pbody">
                <div className="tablewrap">
                  <table data-table="signers" className="signers">
                    <thead><tr><th>Signer</th><th>Key</th><th>Type</th><th className="num">Weight</th></tr></thead>
                    <tbody>
                      <tr data-signer="master"><td>Master key</td><td className="mono" title={state.accountId}>{short(state.accountId, 6)}</td><td className="mono">ed25519{state.masterWeight === 0 ? " · disabled" : ""}</td><td className="num" data-master-weight>{state.masterWeight}</td></tr>
                      {state.signers.map((s, i) => (
                        <tr key={s.key} data-signer={s.key}>
                          <td>Co-signer {letter(i)}</td><td className="mono" title={s.key}>{short(s.key, 6)}</td><td className="mono">{(s.type || "").replace(/_/g, " ")}</td><td className="num">{s.weight}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {state.signers.length === 0 ? <div className="note pad">No additional signers: this account is controlled by its master key alone.</div> : null}
                <dl className="kv thr" data-thresholds>
                  <dt>Low threshold</dt><dd className="mono">{state.thresholds.low}</dd>
                  <dt>Medium threshold</dt><dd className="mono">{state.thresholds.med}</dd>
                  <dt>High threshold</dt><dd className="mono">{state.thresholds.high}</dd>
                  <dt>AUTH_IMMUTABLE</dt><dd className="mono">{state.flags.auth_immutable ? "set" : "not set"}</dd>
                </dl>
              </div>
            </div>

            <div className="panel rail blue">
              <div className="phead"><h2>Proposed SetOptions</h2><span className="meta">Simulated before signing · range 0–255</span></div>
              <div className="pbody">
                {proposal ? (
                  <div className="sliders">
                    <WeightControl id="master" label="Master key weight" sub={proposal.masterWeight === "0" ? "(0 disables)" : ""} value={proposal.masterWeight} current={state.masterWeight}
                      onChange={(v) => update((p) => { p.masterWeight = v; })} />
                    {proposal.signers.map((s, i) => {
                      const cur = state.signers.find((x) => x.key === s.key);
                      return (
                        <WeightControl key={s.key} id={"signer-" + i}
                          label={(s.added ? "New signer " : "Co-signer ") + letter(i)} sub={short(s.key) + typeLabel(s.type) + (s.weight === "0" ? " (0 removes)" : "")}
                          value={s.weight} current={cur ? cur.weight : 0}
                          onChange={(v) => update((p) => { p.signers[i].weight = v; })} />
                      );
                    })}
                    {[["low", "Low threshold"], ["med", "Medium threshold"], ["high", "High threshold"]].map(([k, label]) => (
                      <WeightControl key={k} id={"thr-" + k} label={label} value={proposal.thresholds[k]} current={state.thresholds[k]}
                        onChange={(v) => update((p) => { p.thresholds[k] = v; })} />
                    ))}
                  </div>
                ) : null}
                <div className="addsigner">
                  <input id="newSigner" className="hash-input" placeholder="Add a signer: G... public key" value={newKey} spellCheck={false} autoComplete="off"
                    onChange={(e) => setNewKey(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") addSigner(); }} />
                  <button type="button" className="btn ghost" id="addSigner" onClick={addSigner}>Add signer</button>
                </div>
                {newKeyErr ? <div className="acct-hint bad">{newKeyErr}</div> : null}
                <div className="presets mt" id="sigPresets">
                  <button type="button" data-p="lock" className={preset === "lock" ? "on" : ""} onClick={() => applyPreset("lock")}>Preset: remove last co-signer, raise high</button>
                  <button type="button" data-p="master0" className={preset === "master0" ? "on" : ""} onClick={() => applyPreset("master0")}>Preset: disable master key</button>
                  <button type="button" data-p="same" className={preset === "same" ? "on" : ""} onClick={() => applyPreset("same")}>Preset: no change</button>
                </div>
                <div className="pastexdr">
                  <label className="lbl" htmlFor="pasteXdr">Or paste a setOptions transaction XDR</label>
                  <div className="addsigner">
                    <input id="pasteXdr" className="hash-input" placeholder="AAAAAgAAAA… base64 envelope" value={pasted} spellCheck={false} autoComplete="off"
                      onChange={(e) => setPasted(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && pasted.trim()) pasteXdr(); }} />
                    <button type="button" className="btn ghost" id="loadXdr" onClick={pasteXdr} disabled={!pasted.trim()}>Simulate pasted XDR</button>
                  </div>
                  {pasteInfo ? <div className={"msg " + pasteInfo.level} data-paste-msg>{pasteInfo.text}</div> : null}
                </div>
                {errors.length ? <div className="planmsgs inner">{errors.map((e, i) => <div key={i} className="msg bad" data-proposal-error>{e}</div>)}</div> : null}
              </div>
            </div>
          </div>

          {sim && sim.error ? <div className="alert bad" role="alert"><span className="tag">ERROR</span><p>{sim.error}</p></div> : null}
          {sim && !sim.error ? (
            <div id="lockAlert" role="status" data-verdict={sim.verdict}
              className={"alert " + (sim.verdict === "LOCKOUT" ? "bad" : sim.verdict === "NARROWED" || sim.warnings.some((w) => w.startsWith("Payments blocked")) ? "warn" : "ok")}>
              <span className="tag">{sim.verdict === "LOCKOUT" ? "LOCKOUT DETECTED" : sim.verdict === "NARROWED" ? "ADMIN CONTROL NARROWS" : sim.warnings.some((w) => w.startsWith("Payments blocked")) ? "PAYMENTS BLOCKED" : "NO LOCKOUT"}</span>
              <div>
                {sim.reasons.map((r, i) => <p key={i}>{r}</p>)}
                {sim.warnings.map((w, i) => <p key={"w" + i} className="warnline">{w}</p>)}
              </div>
            </div>
          ) : null}

          <div className="two">
            <div className="panel rail">
              <div className="phead"><h2>Permission matrix</h2><span className="meta">Combined signer weight must reach the threshold</span></div>
              {sim && !sim.error ? <PermissionMatrix before={sim.matrixBefore} after={sim.matrixAfter} thresholdsBefore={sim.before.thresholds} thresholdsAfter={sim.after.thresholds} /> : <div className="empty">Fix the proposed values to see the matrix.</div>}
            </div>
            <div className="panel rail">
              <div className="phead"><h2>XDR diff · SetOptions</h2><span className="meta">~ marks a change</span></div>
              <pre className="xdr diff" data-diff>
                {sim && !sim.error ? sim.diff.map((d) => (d.changed ? "~ " : "  ") + d.field + ": " + d.before + (d.changed ? " -> " + d.after : "") + (d.removed ? " (removed)" : d.added ? " (added)" : "") + "\n").join("") : ""}
                {sim && !sim.error ? (sim.changes.length ? "> operations: " + sim.changes.map((c) => c.type === "setSigner" ? "setOptions signer=" + short(c.key) + " weight=" + c.weight : c.type === "setMasterWeight" ? "setOptions masterWeight=" + c.weight : c.type === "setThresholds" ? "setOptions " + ["low", "med", "high"].filter((k) => c[k] !== undefined).map((k) => k + "Threshold=" + c[k]).join(" ") : c.type).join(" · ") : "> no changes proposed") + "\n" : ""}
                {sim && !sim.error ? (lockout ? <span className="r">{"> verdict: BLOCK (lockout) · signing disabled\n"}</span> : <span className="g">{"> verdict: " + sim.verdict + (sim.noChange ? " · nothing to sign" : " · OK to sign with high-threshold weight") + "\n"}</span>) : null}
              </pre>
              <div className="actionbar">
                <div className="stats">
                  <span>Verdict <b data-stat="verdict">{sim && !sim.error ? sim.verdict : "-"}</b></span>
                  <span>Signing <b data-stat="signing">{canBuildProposal ? "allowed" : "blocked"}</b></span>
                </div>
                <div className="actions">
                  <div className="btn-group">
                    <button type="button" className="btn ghost" id="buildSetOptions" onClick={buildProposal} disabled={!canBuildProposal} title={lockout ? "Blocked: lockout detected" : ""}>{buildingProposal ? "Building…" : "Build setOptions XDR"}</button>
                    <button type="button" className="btn" id="signSetOptions" onClick={signProposal} disabled={!canSignProposal} title={lockout ? "Blocked: lockout detected" : walletMismatch ? "Blocked: Freighter network mismatch" : ""}>{signingProposal ? "Signing…" : "Sign setOptions"}</button>
                  </div>
                </div>
              </div>
              {lockout ? <div className="planmsgs"><div className="msg bad" data-lock-block>LOCKOUT DETECTED: building and signing this setOptions change is blocked.</div></div> : null}
              {buildErr ? <div className="planmsgs"><div className="msg bad">{buildErr}</div></div> : null}
            </div>
          </div>

          <XdrInspector title="UNSIGNED SETOPTIONS" built={builtProposal} emptyHint={lockout ? "> lockout detected\n> building and signing disabled" : sim && sim.noChange ? "> no change proposed\n> nothing to build" : "> adjust the proposed setOptions, then build"} />

          <div className="panel rail blue">
            <div className="phead">
              <h2>Pre-signed recovery</h2>
              <div className="actions">
                <button type="button" className="btn ghost" id="genRecovery" onClick={generateRecovery} disabled={!canRecover} title={currentLocked ? "Current signers cannot reach the high threshold" : ""}>{buildingRecovery ? "Generating…" : "Generate recovery XDR"}</button>
                <button type="button" className="btn" id="signRecovery" onClick={signRecoveryOffline} disabled={!canSignRecovery} title={walletMismatch ? "Blocked: Freighter network mismatch" : "Sign offline with Freighter without submitting"}>{signingRecovery ? "Signing…" : "Sign recovery envelope (offline)"}</button>
              </div>
            </div>
            <div className="pbody">
              <p className="note">Before the change is applied, the current signers sign a transaction that restores the current signer set. It carries a <span className="mono">minSeqNum</span> precondition, so it stays valid after later transactions, and it only takes effect if someone submits it. When submitted, it raises the account sequence to its own sequence number, so it cannot be replayed. Kestrel only builds the unsigned XDR; signing keys stay in the signers' wallets.</p>
              {currentLocked ? <div className="msg bad">The current signers cannot reach the high threshold, so a recovery envelope could not be authorized now.</div> : null}
              {lockout ? <div className="msg warn" data-recovery-note>The proposed change would lock the account. If it were ever applied, this recovery envelope (signed beforehand by the current signers) is what restores the current signer set.</div> : null}
              {recovery ? (
                <dl className="kv recovery-kv" data-recovery-meta>
                  <dt>minSeqNum</dt><dd className="mono">{recovery.minSeqNum}</dd>
                  <dt>seqNum</dt><dd className="mono">{recovery.seqNum} (current sequence + 1,000,000)</dd>
                  <dt>Valid while</dt><dd className="mono">{recovery.minSeqNum} ≤ account sequence &lt; {recovery.seqNum}</dd>
                  <dt>Hash to pre-sign</dt><dd className="mono break-all">{recovery.parts[0].hash}</dd>
                </dl>
              ) : null}
              {recovery && recovery.passed ? <div className="msg bad">The account sequence is at or past the recovery seqNum; this envelope can no longer be used.</div> : null}
              {recoveryErr ? <div className="msg bad">{recoveryErr}</div> : null}
            </div>
            <XdrInspectorInline title={recovery && recovery.state === "SIGNED" ? "RECOVERY ENVELOPE · SIGNED OFFLINE" : "RECOVERY ENVELOPE · UNSIGNED"} built={recovery} emptyHint="> generate the recovery envelope before applying any signer change" />
          </div>
        </>
      )}
    </section>
  );
}

function XdrInspectorInline({ title, built, emptyHint }) {
  return (
    <div className="inline-xdr" data-recovery-xdr={built ? "built" : "empty"}>
      <XdrInspector title={title} built={built} emptyHint={emptyHint} />
    </div>
  );
}
