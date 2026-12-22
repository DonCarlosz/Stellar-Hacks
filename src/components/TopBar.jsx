import { useEffect, useState } from "react";
import { StrKey } from "@stellar/stellar-sdk";

const QUICK_KEY = "kestrel.quickAccounts";

function readStoredQuickPicks() {
  try {
    const raw = localStorage.getItem(QUICK_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function isValidAccount(value) {
  try {
    return StrKey.isValidEd25519PublicKey(String(value || "").trim());
  } catch {
    return false;
  }
}

export default function TopBar({ network, onNetworkChange, account, onAccountChange, status }) {
  const [draft, setDraft] = useState(account || "");
  const [quick, setQuick] = useState({});

  useEffect(() => { setDraft(account || ""); }, [account, network]);
  useEffect(() => { setQuick(readStoredQuickPicks()); }, []);

  const trimmed = draft.trim();
  const invalid = trimmed.length > 0 && !isValidAccount(trimmed);

  function commit(value) {
    const v = String(value || "").trim();
    setDraft(v);
    // Invalid values are passed through so the active guard can show a clear error (the hint below marks them invalid).
    onAccountChange(v);
  }

  const picks = [];
  if (quick[network]) picks.push({ label: network === "testnet" ? "DEMO" : "SAVED", value: quick[network] });

  return (
    <header className="topbar">
      <div className="brand">
        <div className="mark" aria-hidden="true">
          <svg width="20" height="20" viewBox="0 0 20 20">
            <path d="M3 15 L10 3 L17 15" fill="none" stroke="#fff" strokeWidth="2" />
            <path d="M6.5 15 L10 9 L13.5 15" fill="none" stroke="#60a5fa" strokeWidth="2" />
          </svg>
        </div>
        <div>
          <h1>KESTREL</h1>
          <div className="sub">PRE-SIGN SAFETY CHECKS · STELLAR</div>
        </div>
      </div>

      <div className="ctl">
        <label id="netLabel">Network</label>
        <div className="seg" role="group" aria-labelledby="netLabel">
          <button type="button" data-net="mainnet" aria-pressed={network === "mainnet"} className={network === "mainnet" ? "on" : ""} onClick={() => onNetworkChange("mainnet")}>MAINNET</button>
          <button type="button" data-net="testnet" aria-pressed={network === "testnet"} className={network === "testnet" ? "on" : ""} onClick={() => onNetworkChange("testnet")}>TESTNET</button>
        </div>
      </div>

      <div className="ctl">
        <label htmlFor="acct">Account</label>
        <div className="acct-row">
          <input
            id="acct"
            className={"acct-input" + (invalid ? " invalid" : "")}
            placeholder="Paste any G... account"
            spellCheck={false}
            autoComplete="off"
            value={draft}
            aria-invalid={invalid}
            onChange={(e) => commit(e.target.value)}
          />
          {picks.length > 0 && (
            <div className="quick">
              {picks.map((p) => (
                <button key={p.label} type="button" onClick={() => commit(p.value)} title={p.value}>{p.label}</button>
              ))}
            </div>
          )}
        </div>
        <div className={"acct-hint" + (invalid ? " bad" : "")}>
          {invalid ? "Not a valid Stellar public key (G...)" : trimmed ? "Account set" : "No account selected"}
        </div>
      </div>

      <div className="ctl">
        <label>Pre-sign status</label>
        <div className="pill" role="status">
          <span className={"dot" + (status && status.level ? " " + status.level : "")} />
          <span>{status ? status.text : "ALL GUARDS READY"}</span>
        </div>
      </div>
    </header>
  );
}
