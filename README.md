# Kestrel

**Pre-sign safety checks for classic Stellar.** Kestrel inspects a transaction *before* it is signed, with three guards:

| Guard | Moment | What it does |
|---|---|---|
| **01 · ClaimBait** | Before you claim | Checks pending claimable balances for scam and lookalike assets, explains every flag, and builds one safe batch claim |
| **02 · PathAudit** | Before you swap | Compares every path-payment route at your exact size, flags fake or thin liquidity, and records quoted vs. actual fill |
| **03 · SignerCheck** | Before you change signers | Simulates `setOptions` changes to signers, weights and thresholds, blocks lockouts, and builds a recovery envelope |

**Who it is for:** Stellar users and teams who claim balances, swap, or manage shared multisig accounts and want to see the risks before signing.

Built for **Stellar Hacks: Full Orbit** (DoraHacks). Classic Stellar only; no Soroban contracts.

**Live app (Vercel):** https://kestrel-green-gamma.vercel.app

> **Status: Day 1 of 8 (scaffold).** The app shell, the `/api/*` endpoints and the core module skeletons are in place. The three guards are implemented on Days 2–5. See [`docs/BUILD-LOG.md`](./docs/BUILD-LOG.md).

## Run locally

Requirements: **Node 22.12+** and npm. **No `.env` file and no API keys are needed.**

```bash
git clone https://github.com/DonCarlosz/Stellar-Hacks.git
cd Stellar-Hacks
npm install && npm run dev
```

- App: http://localhost:5173
- API: http://localhost:8787 (Vite proxies `/api/*` to it). Try `curl -s http://localhost:5173/api/health`
- Tests: `npm test`
- Production build: `npm run build`
- Secrets check: `npm run audit:secrets`

## API

| Endpoint | Purpose |
|---|---|
| `GET /api/health` | Service status |
| `GET /api/toml?domain=<host>` | Fetches and parses an issuer's `stellar.toml` server-side (3.5 s timeout, SSRF guard, 64 KB cap) |
| `GET /api/blocklist` | StellarExpert blocked-domains list, CDN-cached |

The same `api/*.js` handlers run as Vercel Serverless Functions in production and under the local Express dev server.

## Stack

Plain JavaScript (ESM), Vite 6, React 19, Tailwind 4, `@stellar/stellar-sdk` **17.5.0** (pinned), Express (local dev only). Deployed on Vercel (frontend + `/api/*`).

## Disclosure

The secrets scanner pattern follows the owner's earlier projects (`nchedo` / `talvo`); all code in this repository was written during the hackathon window.

## License

To be added.
