export const GUARDS = [
  { id: "claim", k: "GUARD 01", n: "01 CLAIMBAIT", d: "Check pending claimable balances before claiming" },
  { id: "path", k: "GUARD 02", n: "02 PATHAUDIT", d: "Compare swap routes and audit the real fill" },
  { id: "signer", k: "GUARD 03", n: "03 SIGNERCHECK", d: "Simulate signer changes and catch lockouts" },
];

export default function GuardTabs({ active, onChange }) {
  return (
    <nav className="tabs" aria-label="Guards" role="tablist">
      {GUARDS.map((g) => (
        <button
          key={g.id}
          type="button"
          role="tab"
          id={"tab-" + g.id}
          aria-selected={active === g.id}
          aria-controls={"view-" + g.id}
          data-guard={g.id}
          className={"tab" + (active === g.id ? " on" : "")}
          onClick={() => onChange(g.id)}
        >
          <span className="k">{g.k}</span>
          <span className="n">{g.n}</span>
          <span className="d">{g.d}</span>
        </button>
      ))}
    </nav>
  );
}
