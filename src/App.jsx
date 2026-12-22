import { useEffect, useState } from "react";
import TopBar from "./components/TopBar.jsx";
import GuardTabs, { GUARDS } from "./components/GuardTabs.jsx";
import { NETWORKS } from "./core/networks.js";
import { getHealth } from "./lib/api.js";

function shortAccount(a) {
  return a ? a.slice(0, 6) + "…" + a.slice(-6) : "no account";
}

function XdrStrip({ title }) {
  return (
    <div className="panel">
      <div className="xdrwrap">
        <div className="xdrhead"><span>XDR INSPECTOR · {title}</span><span>NOT BUILT</span></div>
        <pre className="xdr"><span className="m"># Nothing built yet. The unsigned transaction will be shown here before signing.</span></pre>
      </div>
    </div>
  );
}

function Context({ network, account }) {
  return (
    <dl className="kv">
      <dt>Network</dt><dd>{network} · {NETWORKS[network].horizon}</dd>
      <dt>Account</dt><dd>{account || "paste a G... account in the top bar"}</dd>
    </dl>
  );
}

function ClaimBaitPanel({ network, account }) {
  return (
    <section id="view-claim" className="stack" role="tabpanel" aria-labelledby="tab-claim" data-panel="claim">
      <div className="grid-claim">
        <div className="panel rail blue">
          <div className="phead"><h2>Pending claimable balances</h2><span className="meta">{shortAccount(account)} · {network}</span></div>
          <div className="empty">ClaimBait scan arrives on Day 2. It will list pending claimable balances with SAFE / REVIEW / SPAM verdicts.</div>
        </div>
        <div className="panel rail">
          <div className="phead"><h2>Why flagged</h2><span className="meta">Forensics</span></div>
          <div className="pbody">
            <ul className="steps">
              <li><span className="n">01</span><span>Read pending claimable balances for the account.</span></li>
              <li><span className="n">02</span><span>Check issuer home domain, stellar.toml and the StellarExpert blocklist.</span></li>
              <li><span className="n">03</span><span>Build one safe batch claim of the selected balances.</span></li>
            </ul>
          </div>
        </div>
      </div>
      <XdrStrip title="UNSIGNED BATCH CLAIM" />
    </section>
  );
}

function PathAuditPanel({ network, account }) {
  return (
    <section id="view-path" className="stack" role="tabpanel" aria-labelledby="tab-path" data-panel="path">
      <div className="panel rail blue">
        <div className="phead"><h2>Swap route audit</h2><span className="meta">{network}</span></div>
        <div className="empty">PathAudit arrives on Day 3. It will compare every strict-send / strict-receive route at your exact size.</div>
      </div>
      <div className="two">
        <div className="panel rail">
          <div className="phead"><h2>Route comparator</h2><span className="meta">BEST / EXECUTABLE / THIN / ABSURD</span></div>
          <div className="pbody"><Context network={network} account={account} /></div>
        </div>
        <div className="panel rail">
          <div className="phead"><h2>Quoted vs. actual fill</h2><span className="meta">Receipts</span></div>
          <div className="empty">Receipts arrive on Day 4.</div>
        </div>
      </div>
      <XdrStrip title="UNSIGNED PATH PAYMENT" />
    </section>
  );
}

function SignerCheckPanel({ network, account }) {
  return (
    <section id="view-signer" className="stack" role="tabpanel" aria-labelledby="tab-signer" data-panel="signer">
      <div className="two">
        <div className="panel rail">
          <div className="phead"><h2>Current account state</h2><span className="meta">Read from /accounts/{"{id}"}</span></div>
          <div className="pbody"><Context network={network} account={account} /></div>
        </div>
        <div className="panel rail blue">
          <div className="phead"><h2>Proposed SetOptions</h2><span className="meta">Simulated before signing</span></div>
          <div className="empty">SignerCheck arrives on Day 4. It will simulate signer, weight and threshold changes and block lockouts.</div>
        </div>
      </div>
      <div className="panel rail">
        <div className="phead"><h2>Permission matrix</h2><span className="meta">OK / NARROWED / LOCKOUT</span></div>
        <div className="empty">Low, medium and high thresholds before and after the change.</div>
      </div>
      <XdrStrip title="UNSIGNED SETOPTIONS · PRE-SIGNED RECOVERY" />
    </section>
  );
}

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
      {guard === "claim" && <ClaimBaitPanel network={network} account={account} />}
      {guard === "path" && <PathAuditPanel network={network} account={account} />}
      {guard === "signer" && <SignerCheckPanel network={network} account={account} />}
      <footer className="foot">
        <span>{network.toUpperCase()} · {active ? active.n : ""}</span>
        <span>Kestrel never sees private keys; signing happens in your wallet.</span>
      </footer>
    </div>
  );
}
