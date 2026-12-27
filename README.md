# Kestrel

**Pre-sign safety checks for classic Stellar.** Kestrel inspects a transaction *before* it is signed, explains what it found in plain language, and builds the unsigned transaction envelope (XDR) only when it is safe to sign.

| Guard | Moment | What it does |
|---|---|---|
| **01 ClaimBait** | Before you claim | Scans pending claimable balances for scam, lookalike and expired assets, explains every flag in a "Why flagged" drawer, and builds one safe batch claim for the balances you select. Spam is left unclaimed (Stellar has no "reject claim" operation). |
| **02 PathAudit** | Before you swap | Compares every strict-send or strict-receive path-payment route at your exact size (Horizon paths, the direct order book and direct AMM pools), flags thin or absurd liquidity, sets `destMin` / `sendMax` from your slippage, and reconciles the receipt afterwards (quoted vs actual fill, delta in bps). |
| **03 SignerCheck** | Before you change signers | Reads the account's signers, weights and thresholds, simulates a proposed `setOptions` change, blocks changes that would lock the account out, and builds a pre-signed `minSeqNum` recovery envelope for multisig accounts. |

**Who it is for:** Stellar users and teams who claim balances, swap through path payments, or manage shared multisig accounts, and who want to see the risks before their wallet asks them to sign. It is a check, not a custodian: Kestrel never holds keys, and signing happens in the Freighter wallet.

Built for **Stellar Hacks: Full Orbit** (DoraHacks). Classic Stellar only; no Soroban contracts.

**Live app (Vercel):** https://kestrel-green-gamma.vercel.app

## Screenshots

| 01 ClaimBait | 02 PathAudit | 03 SignerCheck |
|---|---|---|
| ![ClaimBait: pending claimable balances with SAFE and REVIEW verdicts and the Why flagged drawer](docs/screenshots/claimbait.png) | ![PathAudit: XLM to USDC strict-send route audit on Testnet](docs/screenshots/pathaudit.png) | ![SignerCheck: LOCKOUT DETECTED for a proposal that removes a co-signer and raises the high threshold](docs/screenshots/signercheck.png) |

## How to run

Requirements: **Node 22.12+** and npm. **Zero `.env` files, zero API keys, and no external backend or Render service are needed.** The frontend is Vite; the three `/api/*` endpoints are Vercel Serverless Functions in production, and the local Express dev server (`server/dev-server.js`) mounts the exact same handlers, so one command runs the whole app locally.

```bash
git clone https://github.com/DonCarlosz/Stellar-Hacks.git
cd Stellar-Hacks
npm install && npm run dev
```

- App: http://localhost:5173
- API: http://localhost:8787 (Vite proxies `/api/*` to it). Try `curl -s http://localhost:5173/api/health`
- Tests: `npm test`
- Production build: `npm run build`
- Fresh Testnet proof (needs internet access to Friendbot and Horizon Testnet): `npm run demo:testnet`
- Secrets check: `npm run audit:secrets`

Without the Freighter extension every guard still scans, simulates and builds unsigned XDR, and you can copy or download the XDR. Signing and submitting from the browser needs Freighter.

Full judge instructions, including expected output, are in [`AGENTS.md`](./AGENTS.md#5-clean-clone-run-instructions-for-judges).

## API

| Endpoint | Purpose |
|---|---|
| `GET /api/health` | Service status and runtime (`"vercel"` in production, `"local"` under the dev server) |
| `GET /api/toml?domain=<host>` | Fetches and parses an issuer's `stellar.toml` server-side (3.5 s timeout, SSRF guard, 64 KB cap) |
| `GET /api/blocklist` | StellarExpert blocked-domains list, CDN-cached (`s-maxage=3600, stale-while-revalidate=86400`) |

## Verified Testnet transaction hashes

Fresh proof run on Sun Dec 27, 2026 (about 8:42 AM WAT). Each hash was checked on Horizon Testnet and returned `successful: true`. Full details are in [`testnet-proof.json`](./testnet-proof.json).

| Guard | What it proves | Ledger | Transaction |
|---|---|---|---|
| 01 ClaimBait | Safe batch claim of the legit USDC claimable balance; the SOL and WHARF spam balances were left unclaimed | 6466732 | [`24326cacb1b86bd58093196d049f5fe0d6bbe1dc94d5796e6b9a503886661f5e`](https://stellar.expert/explorer/testnet/tx/24326cacb1b86bd58093196d049f5fe0d6bbe1dc94d5796e6b9a503886661f5e) |
| 02 PathAudit | Strict-send path payment of 10 XLM to USDC with `destMin` 1.1785713; receipt FILLED, quoted 1.1904761, actual 1.1904761, delta 0 bps | 6466733 | [`3d3452b966f211a90e52e5c97123a6ba3365c6349f5065cc94864173108855aa`](https://stellar.expert/explorer/testnet/tx/3d3452b966f211a90e52e5c97123a6ba3365c6349f5065cc94864173108855aa) |
| 03 SignerCheck | Safe `setOptions` on a 2-of-3 multisig (low threshold 0 to 1), signed by two signers | 6466734 | [`56943f554c41f5738b81583f8c51a31bddc3e1b2117b97b6e4b5d3c387cd4afb`](https://stellar.expert/explorer/testnet/tx/56943f554c41f5738b81583f8c51a31bddc3e1b2117b97b6e4b5d3c387cd4afb) |

The SignerCheck lockout proposal (remove both co-signers and raise the high threshold to 3) was simulated as `LOCKOUT` and deliberately **not submitted**. The recovery envelope is built and left unsigned, so it has no on-chain transaction.

`npm run demo:testnet` creates new ephemeral accounts every time, so a fresh run prints new hashes and rewrites `testnet-proof.json`. The `CLAIMANT` and `MULTISIG` quick-pick buttons in the app load the accounts from that file.

## Known limitations

- **Freighter signing** needs a browser with the Freighter extension installed. The extension flow (sign and submit on each guard, and the network-mismatch banner when Freighter is on a different network than Kestrel) was covered by adapter unit tests and UI wiring checks, but not by a live click-through in an automated headless browser.
- **Custom-domain spam issuers:** a spam issuer that hosts its own domain can publish a `stellar.toml` that vouches for its own asset. ClaimBait does not hard-block on this; when a non-canonical issuer's own TOML vouches for the asset, the Why flagged drawer adds a note that the issuer controls that domain, so the vouching alone does not prove legitimacy. Scores and verdicts follow the documented scoring rules.
- **Deep links:** `/pathaudit` and `/signercheck` return the app (SPA rewrite), but the app always opens on the default 01 ClaimBait tab; the guard tabs are not tied to the URL.
- **Heuristics, not guarantees:** verdicts are rule-based signals from public Horizon, `stellar.toml` and StellarExpert data. A SAFE verdict is not a guarantee, and a REVIEW verdict is not proof of fraud.
- **Live data:** results depend on Horizon and the issuer domains being reachable. Horizon rate limits (`429`), timeouts and outages are retried up to 3 times and then shown with a Retry button.
- **Testnet demo data:** the Testnet demo accounts are ephemeral Friendbot accounts. Claimable balances are consumed when claimed, so older demo accounts may show fewer pending balances.
- **Scope:** classic Stellar only. No Soroban contracts, no custody, no price advice.

## Stack

Plain JavaScript (ESM), Vite 6, React 19, Tailwind 4, `@stellar/stellar-sdk` **17.5.0** (pinned), `@stellar/freighter-api`, Express (local dev only). Deployed entirely on Vercel (static frontend plus `/api/*` serverless functions), with no environment variables configured.

## Reused patterns disclosure

Kestrel was built during the hackathon window (Dec 14 to 29, 2026). The frontend stack (Vite, React, Tailwind) and the structure of `scripts/audit-secrets.js` follow patterns from the author's earlier projects `nchedo` and `talvo`. All Kestrel logic (ClaimBait scoring, PathAudit route audit and receipts, SignerCheck simulation and recovery, XDR building, the `/api/*` handlers and the Testnet proof scripts) was written fresh for this hackathon. No transaction hashes were borrowed from other projects.

## License

[MIT](./LICENSE)
