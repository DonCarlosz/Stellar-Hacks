import { useEffect, useState } from "react";
import TopBar from "./components/TopBar.jsx";
import GuardTabs, { GUARDS } from "./components/GuardTabs.jsx";
import ClaimBaitView from "./components/ClaimBaitView.jsx";
import PathAuditView from "./components/PathAuditView.jsx";
import SignerCheckView from "./components/SignerCheckView.jsx";
import { getHealth } from "./lib/api.js";

export default function App() {
  const [network, setNetwork] = useState("mainnet");
  const [account, setAccount] = useState("");
  const [guard, setGuard] = useState("claim");
  const [health, setHealth] = useState(null);

  useEffect(() => {
    let alive = true;
    getHealth().then((h) => alive && setHealth({ ok: true, h })).catch(() => alive && setHealth({ ok: false }));
    return () => { alive = false; };
  }, []);

  function changeNetwork(next) {
    if (next === network) return;
    // Switching network resets the account data, selection and built XDR.
    setNetwork(next);
    setAccount("");
  }

  const status = health === null
    ? { text: "CHECKING API", level: "warn" }
    : health.ok
      ? { text: "ALL GUARDS READY", level: "" }
      : { text: "API UNREACHABLE", level: "bad" };

  const active = GUARDS.find((g) => g.id === guard);

  return (
    <div className="wrap">
      <TopBar network={network} onNetworkChange={changeNetwork} account={account} onAccountChange={setAccount} status={status} />
      <GuardTabs active={guard} onChange={setGuard} />
      {guard === "claim" && <ClaimBaitView network={network} account={account} />}
      {guard === "path" && <PathAuditView network={network} account={account} />}
      {guard === "signer" && <SignerCheckView network={network} account={account} onUseAccount={setAccount} />}
      <footer className="foot">
        <span>{network.toUpperCase()} · {active ? active.n : ""}</span>
        <span>Kestrel never sees private keys; signing happens in your wallet.</span>
      </footer>
    </div>
  );
}
