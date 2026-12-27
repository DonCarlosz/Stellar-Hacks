import { useEffect, useState } from "react";
import { StrKey } from "@stellar/stellar-sdk";
import { FREIGHTER_INSTALL_URL } from "../lib/freighter.js";
import { horizonUrl } from "../core/horizon.js";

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

function short(a, n = 4) {
  return a ? a.slice(0, n) + "…" + a.slice(-n) : "";
}

export default function TopBar({
  network,
  onNetworkChange,
  account,
  onAccountChange,
  status,
  wallet,
  walletMismatch,
  onConnectWallet,
  onDisconnectWallet,
  demoAccounts,
}) {
  const [draft, setDraft] = useState(account || "");
  const [quick, setQuick] = useState({});

  useEffect(() => { setDraft(account || ""); }, [account, network]);
  useEffect(() => { setQuick(readStoredQuickPicks()); }, []);

  const trimmed = draft.trim();
  const invalid = trimmed.length > 0 && !isValidAccount(trimmed);

  function commit(value) {
    const v = String(value || "").trim();
    setDraft(v);
    onAccountChange(v);
  }

  const picks = [];
  const seenValues = new Set();
  function addPick(label, value) {
    if (!value || seenValues.has(value)) return;
    seenValues.add(value);
    picks.push({ label, value });
  }
  if (network === "testnet" && demoAccounts) {
    addPick("CLAIMANT", demoAccounts.claimant);
    addPick("MULTISIG", demoAccounts.multisig);
  }
  if (quick[network]) addPick("SAVED", quick[network]);
  if (wallet && wallet.connected && wallet.address && wallet.address !== trimmed) {
    addPick("WALLET", wallet.address);
  }

  const horizonHost = horizonUrl(network).replace(/^https?:\/\//, "");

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
        <div className="acct-hint">{horizonHost}</div>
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
            <div className="quick" data-quick-picks>
              {picks.map((p) => (
                <button key={p.label} type="button" data-quick={p.label} onClick={() => commit(p.value)} title={p.value}>{p.label}</button>
              ))}
            </div>
          )}
        </div>
        <div className={"acct-hint" + (invalid ? " bad" : "")} aria-live="polite">
          {invalid ? "Not a valid Stellar public key (G...)" : trimmed ? "Account set" : "No account selected"}
        </div>
      </div>

      <div className="ctl">
        <label id="walletLabel">Wallet (Freighter)</label>
        <div className="wallet-row" aria-labelledby="walletLabel" data-wallet-state={wallet && wallet.connected ? "connected" : wallet && wallet.available === false ? "missing" : "disconnected"}>
          {wallet && wallet.connected ? (
            <>
              <span className={"wallet-pill" + (walletMismatch ? " bad" : "")} title={wallet.address} data-wallet-addr={wallet.address}>
                <span className={"dot" + (walletMismatch ? " bad" : "")} />
                <span className="mono">{short(wallet.address)}</span>
                <span className="wallet-net" data-wallet-net={wallet.network}>{String(wallet.network || "unknown").toUpperCase()}</span>
              </span>
              <button type="button" className="btn ghost sm" id="disconnectWallet" onClick={onDisconnectWallet}>Disconnect</button>
            </>
          ) : (
            <button type="button" className="btn sm" id="connectWallet" onClick={onConnectWallet} disabled={wallet && wallet.busy}>
              {wallet && wallet.busy ? "Connecting…" : "Connect Freighter"}
            </button>
          )}
        </div>
        {wallet && wallet.error ? (
          <div className="acct-hint bad" data-wallet-error aria-live="polite">
            {wallet.error}{" "}
            {wallet.available === false ? (
              <a href={FREIGHTER_INSTALL_URL} target="_blank" rel="noreferrer">Install Freighter</a>
            ) : null}
          </div>
        ) : (
          <div className="acct-hint" aria-live="polite">
            {wallet && wallet.connected
              ? (walletMismatch ? "Switch Freighter network to match" : "Ready to sign")
              : (status ? status.text : "Read-only + unsigned XDR ready")}
          </div>
        )}
      </div>
    </header>
  );
}
