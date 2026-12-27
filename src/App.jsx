import { useCallback, useEffect, useState } from "react";
import TopBar from "./components/TopBar.jsx";
import GuardTabs, { GUARDS } from "./components/GuardTabs.jsx";
import ClaimBaitView from "./components/ClaimBaitView.jsx";
import PathAuditView from "./components/PathAuditView.jsx";
import SignerCheckView from "./components/SignerCheckView.jsx";
import { getHealth } from "./lib/api.js";
import { checkNetworkMatch, connectFreighter, getFreighterState } from "./lib/freighter.js";
import { guardFromPath, pathForGuard, titleForGuard } from "./lib/routing.js";

function initialGuard() {
  if (typeof window === "undefined") return "claim";
  return guardFromPath(window.location.pathname);
}

export default function App() {
  const [network, setNetwork] = useState("mainnet");
  const [account, setAccount] = useState("");
  const [guard, setGuard] = useState(initialGuard);
  const [health, setHealth] = useState(null);
  const [demoAccounts, setDemoAccounts] = useState(null);
  const [wallet, setWallet] = useState({
    available: null,
    connected: false,
    address: "",
    network: "unknown",
    error: null,
    busy: false,
  });

  // Keep active guard synced with browser Back / Forward navigation.
  useEffect(() => {
    const onPop = () => setGuard(guardFromPath(window.location.pathname));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    document.title = titleForGuard(guard);
  }, [guard]);

  const changeGuard = useCallback((next) => {
    setGuard(next);
    if (typeof window !== "undefined" && window.history && window.history.pushState) {
      const target = pathForGuard(next);
      if (window.location.pathname !== target) {
        window.history.pushState({ guard: next }, "", target);
      }
    }
  }, []);

  useEffect(() => {
    let alive = true;
    getHealth().then((h) => alive && setHealth({ ok: true, h })).catch(() => alive && setHealth({ ok: false }));
    return () => { alive = false; };
  }, []);

  // Silent Freighter check on mount (does not open a popup).
  useEffect(() => {
    let alive = true;
    getFreighterState().then((st) => {
      if (!alive) return;
      setWallet((prev) => ({ ...prev, ...st, busy: false }));
    }).catch(() => {});
    return () => { alive = false; };
  }, []);

  // Load seeded Testnet demo accounts from /testnet-proof.json if available.
  useEffect(() => {
    let alive = true;
    fetch("/testnet-proof.json", { headers: { Accept: "application/json" } })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!alive || !data || !data.seed || !data.seed.accounts) return;
        setDemoAccounts(data.seed.accounts);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  const handleConnectWallet = useCallback(async () => {
    setWallet((w) => ({ ...w, busy: true, error: null }));
    const res = await connectFreighter();
    setWallet({ ...res, busy: false });
    if (res.connected && res.address) {
      setAccount((cur) => (cur ? cur : res.address));
    }
  }, []);

  const handleDisconnectWallet = useCallback(() => {
    setWallet((w) => ({
      ...w,
      connected: false,
      address: "",
      network: "unknown",
      error: null,
      busy: false,
    }));
  }, []);

  function changeNetwork(next) {
    if (next === network) return;
    // Switching network resets the account data, selection and built XDR.
    setNetwork(next);
    setAccount("");
  }

  const netCheck = wallet.connected ? checkNetworkMatch(wallet.network, network) : { ok: true, message: null };
  const walletMismatch = wallet.connected && !netCheck.ok;

  const status = health === null
    ? { text: "CHECKING API", level: "warn" }
    : health.ok
      ? { text: "ALL GUARDS READY", level: "" }
      : { text: "API UNREACHABLE", level: "bad" };

  const active = GUARDS.find((g) => g.id === guard);

  return (
    <div className="wrap">
      <TopBar
        network={network}
        onNetworkChange={changeNetwork}
        account={account}
        onAccountChange={setAccount}
        status={status}
        wallet={wallet}
        walletMismatch={walletMismatch}
        onConnectWallet={handleConnectWallet}
        onDisconnectWallet={handleDisconnectWallet}
        demoAccounts={demoAccounts}
      />
      {walletMismatch ? (
        <div className="alert bad net-mismatch" role="alert" data-network-mismatch>
          <span className="tag">NETWORK MISMATCH</span>
          <div>
            <p>{netCheck.message}</p>
            <p className="warnline">Signing and submission are blocked until Freighter and Kestrel are on the same network.</p>
          </div>
        </div>
      ) : null}
      <GuardTabs active={guard} onChange={changeGuard} />
      {guard === "claim" && (
        <ClaimBaitView
          network={network}
          account={account}
          wallet={wallet}
          walletMismatch={walletMismatch}
          onConnectWallet={handleConnectWallet}
        />
      )}
      {guard === "path" && (
        <PathAuditView
          network={network}
          account={account}
          wallet={wallet}
          walletMismatch={walletMismatch}
          onConnectWallet={handleConnectWallet}
        />
      )}
      {guard === "signer" && (
        <SignerCheckView
          network={network}
          account={account}
          onUseAccount={setAccount}
          demoAccounts={demoAccounts}
          wallet={wallet}
          walletMismatch={walletMismatch}
          onConnectWallet={handleConnectWallet}
        />
      )}
      <footer className="foot">
        <span>{network.toUpperCase()} · {active ? active.n : ""} · {status.text}</span>
        <span>Kestrel never sees private keys; signing happens in your wallet.</span>
      </footer>
    </div>
  );
}
