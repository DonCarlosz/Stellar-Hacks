# Kestrel: Pre-Sign Safety Checks for Stellar — Build Specification

**Hackathon:** Stellar Hacks: Full Orbit · **Repo:** [\`DonCarlosz/Stellar-Hacks\`](https://github.com/DonCarlosz/Stellar-Hacks) · **Deadline:** Tue Dec 29, 2026, 9:00 PM WAT
**Wireframe:** [\`kestrel-wireframe.html\`](./kestrel-wireframe.html) (standalone, offline, sample data) · **Hackathon rules:** [\`STELLAR-HACKS-GUIDE.md\`](./STELLAR-HACKS-GUIDE.md) · **Agent instructions:** [\`../AGENTS.md\`](../AGENTS.md)

This document is the single source of truth for building Kestrel. It is written so an autonomous coding agent (Antigravity) can build the whole project from Day 1 to submission using only what is in this repository, and so the owner can test whether every day's goals were actually accomplished.

Kestrel is **one application with three guards** that inspect a classic Stellar transaction **before it is signed**:

| Guard | Moment it protects | What it does |
|---|---|---|
| **01 · ClaimBait** | Before you claim | Checks pending claimable balances for scam and lookalike assets, explains every flag, and builds one safe batch claim |
| **02 · PathAudit** | Before you swap | Compares every path-payment route at your exact size, drops fake or thin liquidity, executes, and records quoted vs. actual fill |
| **03 · SignerCheck** | Before you change signers | Simulates \`setOptions\` changes to signers, weights and thresholds, blocks lockouts, and builds a pre-signed recovery envelope |

## Contents

1. [Product thesis](#1-product-thesis)
2. [Wireframe overview](#2-wireframe-overview)
3. [Screen-by-screen walkthrough](#3-screen-by-screen-walkthrough)
4. [Non-negotiable decisions](#4-non-negotiable-decisions)
5. [System architecture and data flow](#5-system-architecture-and-data-flow)
6. [Repo layout, stack and configuration](#6-repo-layout-stack-and-configuration)
7. [API contracts (\`/api/*\`)](#7-api-contracts-api)
8. [Core engine contracts (\`src/core/*\`)](#8-core-engine-contracts-srccore)
9. [Module specs and edge cases](#9-module-specs-and-edge-cases)
10. [Testnet proof harness](#10-testnet-proof-harness)
11. [Judge-proofing checklist](#11-judge-proofing-checklist-mapped-to-the-100-point-rubric)
12. [Day-by-day build plan with pass/fail tests](#12-day-by-day-build-plan-with-passfail-tests)

---

## 1. Product thesis

**A pre-sign safety firewall for classic Stellar.** Most Stellar safety tooling looks at contracts (Soroban) or at agent payments. Kestrel targets the classic-layer traps that ordinary users and teams hit with their own wallets:

1. **Spam claimable balances** that trick people into opening trustlines to lookalike tokens and locking 0.5 XLM of reserve.
2. **Swaps through fake or thin liquidity**, where a quote looks great but the fill is far worse, or no route exists at size.
3. **Multisig \`setOptions\` mistakes** that can freeze a shared account's signer setup forever.

Every guard follows the same loop:

\`\`\`
read live state  →  check & explain  →  build unsigned XDR  →  show XDR inspector  →  sign (Freighter, or ephemeral testnet demo key in scripts)  →  submit  →  verify on-chain result
\`\`\`

### Why these three together

- **Same thesis:** each answers "is this safe to sign?" at a different moment (claim, swap, signer edit).
- **Same stack:** Horizon + \`@stellar/stellar-sdk\` + one XDR builder/decoder layer. **No Soroban**, so there is no contract deployment risk and the on-chain proof is a set of transaction hashes.
- **Same UI language:** verdict words in fixed columns (SAFE / REVIEW / SPAM, EXECUTABLE / THIN / ABSURD / NO ROUTE, OK / NARROWED / LOCKOUT) and an **XDR inspector strip** at the end of every guard.
- **Three verifiable transaction types** from one demo: a batch claim, a path payment, and a multisig \`setOptions\` change (plus the recovery envelope).
- **Built on our track record:** continues the safety-shield thinking of \`talvo\`, the firewall idea of \`nchedo\`, and the quoted-vs-actual audit idea of \`oja\`, rebuilt for Stellar as fresh work.

### Ideas deliberately left out

- **PoolPnL (AMM P&L / impermanent loss):** heavy historical accounting for a small LP audience; doesn't fit the pre-sign story.
- **ChannelRunner (parallel payouts):** B2B payroll operations; would make the product feel unfocused.
- Flooded categories: muxed/memo reconciliation, trustline cleanup tools, RWA exit tools, x402 paywalls, agent registries.

---

## 2. Wireframe overview

Open \`docs/kestrel-wireframe.html\` in any browser. It is a standalone prototype with **illustrative sample data** shaped like the mainnet patterns observed on Dec 22; it makes no live network calls. The real app must match its layout, wording and flow, but read **live** Horizon data.

### Visual direction

- A **light instrument-panel** look that continues \`nchedo\`'s crisp console style: white panels, steel hairlines, a left sentinel rail.
- **Space Grotesk** for headings, **JetBrains Mono** for data (amounts, addresses, XDR lines). Bundle the fonts locally (e.g. \`@fontsource/space-grotesk\`, \`@fontsource/jetbrains-mono\`) or fall back to system fonts; do not depend on a runtime font CDN for the app to look right.
- Verdicts are short words in fixed columns, not colourful badges scattered around.
- Every guard ends in an **XDR inspector** strip showing exactly what will be signed.

### Shared layout

- **Top bar:** \`KESTREL\` wordmark, subtitle "PRE-SIGN SAFETY CHECKS · STELLAR", a **Mainnet / Testnet** network switch, an **Account** input (paste any \`G...\` account) plus quick-pick sample accounts, and a pre-sign status.
  - Quick picks: a known mainnet account, and the public key of the latest testnet demo account printed by \`npm run seed:testnet\` (public keys only, kept in \`localStorage\`).
  - Switching network resets the account data, selection and built XDR.
- **Guard tabs:** \`01 CLAIMBAIT\`, \`02 PATHAUDIT\`, \`03 SIGNERCHECK\`.
- **Footer:** network name and "Kestrel never sees private keys; signing happens in your wallet."

---

## 3. Screen-by-screen walkthrough

### 3.1 ClaimBait

1. **Pending claimable balances table.** Columns: INCLUDE (checkbox), ASSET, AMOUNT, ISSUER HOME DOMAIN, VERDICT, FORENSICS ("Why flagged").
   - Wireframe mainnet sample rows (illustrative): \`USDC\` 250 (SAFE, Circle), \`SOL\` 4,812.55 (SPAM, \`sol-claim-airdrop.pages.dev\`), \`BFAB\` 18,000 (SPAM, \`bfab-rewards.vercel.app\`), \`WHARF\` 9,450.12 (SPAM, blocklisted, \`auth_required\`), \`XLM\` 1,500 (REVIEW, imitates native XLM).
   - Wireframe testnet sample rows: one seeded SAFE USDC and two seeded SPAM balances (SOL, WHARF).
2. **Why flagged drawer.** Shows issuer, home domain, stellar.toml result, StellarExpert blocklist status, issuer flags, and a **line-by-line list of reasons**, so every verdict is traceable. Example for SOL: lookalike ticker; free-hosting home domain; no stellar.toml; not on the blocklist (why a blocklist alone misses it); claiming needs a new trustline locking 0.5 XLM.
3. **Selection summary.** Count selected, number of operations, fee in stroops, and reserve delta (e.g. \`+0.5 XLM\` per new trustline).
4. **Optional cleanup.** "Also remove zero-balance trustlines of spam assets" adds \`changeTrust … limit=0\` **only** for spam assets whose trustline already exists with a zero balance.
5. **Build safe batch claim XDR.** The inspector shows: network passphrase, source account, each \`changeTrust\` (only when needed) followed by \`claimClaimableBalance\`, ops count, fee, reserve delta, and "unsigned · re-check sequence and 180 s timebounds before signing".

### 3.2 PathAudit

1. **Swap route audit.** Asset pair pickers (default XLM → USDC), mode toggle **STRICT-SEND / STRICT-RECEIVE**, amount input, size presets **100**, **3,000**, **10,000**.
2. **Route comparator.** Each Horizon route with its path, output, price impact vs. mid-market, and a verdict. The wireframe illustrates:
   - 100 XLM: SDEX order book, AMM pool and multi-hop routes, all close to mid.
   - 3,000 XLM: banner "Thin liquidity on one route"; the multi-hop path loses about 38%.
   - 10,000 XLM: banner "Fake or thin liquidity detected"; an absurd quote from a near-empty pool and a route with no path are dropped, keeping the executable SDEX route.
   Live results depend on real liquidity; the banners must be driven by the engine, not hard-coded sizes.
3. **Execute & record audit receipt.** Builds the path payment with **destMin / sendMax set 1% from the audited quote**, so a worse fill fails instead of settling badly. If no executable route exists, signing is disabled.
4. **Quoted vs. actual fill receipts ledger.** Columns: #, Network, Mode, Size, Route, Quoted, Actual fill, Delta (bps), Tx hash. Reconciled from transaction operations and effects. "Clear receipts" resets it.
5. **XDR preview · path payment** showing the operation, amounts, limits, path and guard note.

### 3.3 SignerCheck

1. **Current account state** (read from \`/accounts/{id}\`): master weight, each additional signer and weight, low / med / high thresholds. (The wireframe shows master, co-signer A and co-signer B; the real view lists every signer.)
2. **Proposed SetOptions** controls for each signer weight and the three thresholds (protocol range 0–255), with presets: **remove last co-signer, raise high**, **disable master key**, **no change**. Also accept a pasted \`setOptions\` XDR.
3. **Permission matrix.** For each permission level (low: AllowTrust, BumpSequence, ClaimClaimableBalance; medium: payments, path payments, changeTrust, offers; high: SetOptions, AccountMerge) shows the threshold and whether the combined signer weight reaches it, **current vs. after change**.
4. **Verdict callout:**
   - **LOCKOUT DETECTED.** Remaining weights add up to less than the high threshold; nobody could ever sign another SetOptions or account merge. Signing is blocked.
   - **Admin control narrows.** Recoverable, but no single pair of signers reaches high any more.
   - **No lockout.**
5. **XDR diff · SetOptions**, with \`~\` marking changed fields.
6. **Pre-signed recovery.** "Generate recovery XDR" builds an unsigned transaction that restores the current signer set, with a **\`minSeqNum\`** precondition so it stays valid after later transactions and cannot be replayed once used. Kestrel only builds the unsigned XDR; keys stay in the signers' wallets.

---

## 4. Non-negotiable decisions

### 4.1 All-Vercel deployment (no Render)

- Host **both** the Vite 6 + React 19 frontend **and** the stateless backend on **Vercel**. The backend is Vercel Serverless Functions under \`/api/*\`: \`api/health.js\`, \`api/toml.js\`, \`api/blocklist.js\`.
- Same origin for app and API, so there are **no CORS issues**, and no Render free-tier cold-start spin-down.
- \`/api/blocklist\` responds with \`Cache-Control: s-maxage=3600, stale-while-revalidate=86400\` so Vercel's Edge CDN caches StellarExpert's blocked-domains list.
- \`/api/toml\` uses a strict **3500 ms** timeout (\`AbortSignal.timeout(3500)\`) and bounded concurrency, so it never approaches Vercel Hobby's 10 s function limit.
- A thin **local Express dev server** (\`server/dev-server.js\`) mounts the **exact same** \`/api/*\` handler modules, so judges who clone the repo can run everything locally with one command: \`npm install && npm run dev\`.
- **No \`render.yaml\`** anywhere in the repo.

Exact \`vercel.json\` (repo root):

\`\`\`json
{
  "$schema": "https://openapi.vercel.sh/vercel.json",
  "framework": "vite",
  "buildCommand": "npm run build",
  "outputDirectory": "dist",
  "rewrites": [
    { "source": "/((?!api/).*)", "destination": "/index.html" }
  ]
}
\`\`\`

- \`api/*.js\` files are deployed automatically as Node.js serverless functions; no extra config is needed.
- The negative-lookahead rewrite sends every non-\`/api\` path to the SPA shell, while \`/api/*\` reaches the functions.
- No environment variables are configured in the Vercel project.

### 4.2 Strict zero-\`.env\` / zero-secrets policy

- **Never require, commit, or expose any \`.env\` file, on any occasion.** There is no \`.env.example\` either. \`.gitignore\` must ignore \`.env*\`.
- Everything Kestrel talks to is public and needs **zero API keys**: Horizon mainnet/testnet, StellarExpert \`blocked-domains\`, issuer \`stellar.toml\` files, and Friendbot.
- Public constants live in code (\`src/core/networks.js\`):

\`\`\`js
export const NETWORKS = {
  mainnet: {
    horizon: "https://horizon.stellar.org",
    passphrase: "Public Global Stellar Network ; September 2015",
    explorer: "https://stellar.expert/explorer/public",
  },
  testnet: {
    horizon: "https://horizon-testnet.stellar.org",
    passphrase: "Test SDF Network ; September 2015",
    friendbot: "https://friendbot.stellar.org",
    explorer: "https://stellar.expert/explorer/testnet",
  },
};
\`\`\`

- Testnet demo/seeder scripts (\`scripts/seed-testnet.mjs\`, \`scripts/demo-testnet.mjs\`) generate fresh ephemeral \`Keypair.random()\` accounts **in memory**, funded via Friendbot. Secret keys are **never** written to \`.env\`, disk, logs or git. Scripts may print **public** keys and transaction hashes, and may write public keys + hashes to \`testnet-proof.json\` (committed as evidence).
- The browser signs with **Freighter** (now called Varial) through \`@stellar/freighter-api\`. The web app never holds a secret key.
- \`scripts/audit-secrets.js\` must **fail (exit 1)** if:
  - any \`.env*\` file is tracked by git, or
  - any Stellar secret seed (\`S[A-Z2-7]{55}\`) appears in a tracked file, or
  - any other private key / API token pattern appears in a tracked file (PEM private key blocks, CoinGecko \`CG-...\`, Google \`AIza...\`, OpenAI/Anthropic \`sk-...\`).
  - It scans \`git ls-files\` (tracked files only), plus \`dist/\` if it exists. Test fixtures that legitimately need a seed-shaped string must be generated at runtime with \`Keypair.random()\`, not hard-coded.

### 4.3 Other engineering rules

- **Plain JavaScript ESM** (\`"type": "module"\`), no TypeScript. **Node 22.12+**. **\`@stellar/stellar-sdk\` pinned to \`17.5.0\`**.
- Stack matches \`nchedo\` / \`talvo\`: Vite 6, React 19, Tailwind 4, lucide-react, Express (local dev only), concurrently.
- **Classic Stellar only. No Soroban contracts.**
- **Stellar has no operation to reject a claimable balance.** "Reject" = leave unclaimed; only remove an existing zero-balance trustline.
- **No fake or borrowed transaction hashes.** Every hash in the README must come from our own testnet (or mainnet) transactions.
- **Fresh work rule:** only work done Dec 14–29 is scored. Disclose reused patterns from \`nchedo\` / \`talvo\` (e.g. the secrets scanner) in the README.
- Amounts are handled as decimal strings with 7 decimals (stroop precision), never floating point, inside the engines. Use integer stroops (\`BigInt\`) for arithmetic.

---

## 5. System architecture and data flow

\`\`\`
 ┌─────────────────────────────┐   same-origin fetch    ┌──────────────────────────────────────┐
 │ React client (Vite)         │ ─────────────────────► │ /api/*  (stateless)                  │
 │ 3 guard views, XDR inspector│   /api/toml            │  Vercel Serverless Functions (prod)  │
 │ Horizon reads (direct)      │   /api/blocklist       │  server/dev-server.js Express (local)│
 │ Freighter signing           │   /api/health          │  same handler modules in both        │
 └───────┬───────────┬─────────┘ ◄───────────────────── └───────────────┬──────────────────────┘
         │           │ JSON                                             │ server-side fetch
         │           │                                                  ▼
         │           ▼                                   ┌──────────────────────────────────┐
         │   ┌───────────────────────────┐               │ issuer stellar.toml files        │
         │   │ src/core (pure engines)   │               │ StellarExpert blocked-domains    │
         │   │ claimbait, pathaudit,     │               └──────────────────────────────────┘
         │   │ signercheck, xdr          │
         │   └───────────────────────────┘
         ▼ unsigned XDR
 ┌────────────────┐  signed tx   ┌──────────────────┐
 │ Freighter      │ ───────────► │ Horizon          │
 └────────────────┘              │ mainnet / testnet│
                                 └──────────────────┘
\`\`\`

- **Horizon is read directly from the browser.** Horizon sends CORS headers (checked Dec 22: it echoes the request \`Origin\` in \`Access-Control-Allow-Origin\`), so no proxy is needed.
- **The \`/api/*\` layer exists only for sources the browser cannot read reliably:** issuer \`stellar.toml\` files (rarely send CORS headers) and the StellarExpert directory (proxied so Vercel's CDN can cache it and the client has one stable shape).
- The core engines are **pure** (no network, no DOM) and run in the browser; the same modules are imported by \`node --test\` and by the testnet scripts.

### Data sources

| Guard / need | Source |
|---|---|
| ClaimBait reads | \`GET /claimable_balances?claimant={id}&limit=200\`, \`GET /accounts/{issuer}\` (home_domain, flags), \`GET /accounts/{id}\` (existing trustlines, balances, subentries) |
| stellar.toml | \`https://{home_domain}/.well-known/stellar.toml\` through \`/api/toml\` |
| Blocklist | \`https://api.stellar.expert/explorer/directory/blocked-domains\` through \`/api/blocklist\` (returns \`_embedded.records[].domain\`, 1,000 per page, follow \`_links.next\`) |
| PathAudit reads | \`GET /paths/strict-send\`, \`GET /paths/strict-receive\`, \`GET /order_book\`, \`GET /liquidity_pools/{id}\`, \`GET /fee_stats\` |
| PathAudit proof | \`GET /transactions/{hash}/operations\` and \`GET /transactions/{hash}/effects\` for the real filled amount |
| SignerCheck reads | \`GET /accounts/{id}\` (signers, weights, thresholds, sequence number) |
| Testnet funding | \`GET https://friendbot.stellar.org/?addr={publicKey}\` (scripts only) |
| Network | Classic operations only on Protocol 30; no Soroban contracts; on-chain proof = transaction hashes |

---

## 6. Repo layout, stack and configuration

\`\`\`text
Stellar-Hacks/
├── AGENTS.md                 agent instructions + clean-clone run steps for judges
├── README.md                 what it does, who it is for, how to run, testnet tx hashes
├── package.json
├── package-lock.json
├── vercel.json               all-Vercel config (see 4.1)
├── vite.config.js            React + Tailwind plugins, dev proxy /api -> localhost:8787
├── index.html
├── .gitignore                node_modules, dist, .env*, .vercel
├── docs/
│   ├── STELLAR-HACKS-GUIDE.md
│   ├── KESTREL-SPEC.md
│   └── kestrel-wireframe.html
├── api/                      Vercel serverless functions (also mounted by the dev server)
│   ├── health.js
│   ├── toml.js
│   └── blocklist.js
├── server/
│   ├── dev-server.js         thin local Express dev server mounting api/*.js
│   └── lib/
│       ├── safeFetch.js      timeouts, size caps, redirect + private-address checks
│       ├── tomlParse.js      minimal stellar.toml parser (CURRENCIES code/issuer)
│       └── handlerAdapter.js runs a Vercel-style (req, res) handler safely
├── src/
│   ├── main.jsx  App.jsx  index.css
│   ├── core/                 pure, unit-testable engines
│   │   ├── networks.js
│   │   ├── horizon.js        browser/Node Horizon client (fetch)
│   │   ├── claimbait.js
│   │   ├── pathaudit.js
│   │   ├── signercheck.js
│   │   └── xdr.js
│   ├── components/           TopBar, GuardTabs, ClaimBaitView, ForensicsDrawer,
│   │                         PathAuditView, ReceiptTable, SignerCheckView,
│   │                         PermissionMatrix, XdrInspector, Verdict
│   └── lib/                  api.js (calls /api/*), freighter.js, format.js, receipts.js
├── scripts/
│   ├── seed-testnet.mjs      ephemeral accounts, spam claims, offers, thin pool, multisig
│   ├── demo-testnet.mjs      runs the three guards on testnet, prints + records tx hashes
│   └── audit-secrets.js      zero-.env / zero-secrets scanner
├── test/                     node --test suites + fixtures
│   └── fixtures/
└── testnet-proof.json        public keys + tx hashes written by demo:testnet (evidence)
\`\`\`

\`package.json\`:

\`\`\`json
{
  "name": "kestrel",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "concurrently -k -n API,WEB -c blue,white \\"npm:dev:api\\" \\"npm:dev:web\\"",
    "dev:api": "node --watch server/dev-server.js",
    "dev:web": "vite",
    "build": "vite build",
    "preview": "vite preview",
    "test": "node --test test/",
    "seed:testnet": "node scripts/seed-testnet.mjs",
    "demo:testnet": "node scripts/demo-testnet.mjs",
    "audit:secrets": "node scripts/audit-secrets.js"
  },
  "engines": { "node": ">=22.12.0" }
}
\`\`\`

\`.gitignore\`:

\`\`\`text
node_modules/
dist/
.env*
.vercel/
\`\`\`

- **Local ports:** API dev server \`8787\`; Vite \`5173\` with \`server.proxy = { "/api": "http://localhost:8787" }\`. In production on Vercel, \`/api/*\` is served by the functions on the same origin, so client code always calls relative URLs like \`/api/toml?domain=...\`.
- **Dependencies:** \`@stellar/stellar-sdk@17.5.0\` (exact), \`@stellar/freighter-api\`, \`react\`, \`react-dom\`, \`express\`, \`lucide-react\`; dev: \`vite@^6\`, \`@vitejs/plugin-react\`, \`tailwindcss@^4\`, \`@tailwindcss/vite\`, \`concurrently\`.
- **SDK note:** the hackathon Resources tab lists JavaScript SDK 17.4.0; 17.5.0 is the current npm release (Dec 22). Both need Node 22.12+. Record the pinned version in the README.

---

## 7. API contracts (\`/api/*\`)

Common rules for all three endpoints:

- **Handlers are Vercel-style Node functions:** \`export default async function handler(req, res)\`, using \`req.method\`, \`req.query\`, \`res.statusCode\`, \`res.setHeader(name, value)\`, \`res.end(body)\`. The local Express dev server passes its \`req\`/\`res\` straight through, after copying \`req.query\` from Express (both expose \`req.method\` and \`req.query\`).
- Every response is JSON: \`Content-Type: application/json; charset=utf-8\` and \`X-Content-Type-Options: nosniff\`.
- Only \`GET\` (and \`HEAD\`, treated as \`GET\` without a body) is allowed. Anything else returns **405** with \`Allow: GET, HEAD\` and body \`{"ok":false,"error":{"code":"METHOD_NOT_ALLOWED","message":"Only GET is supported"}}\`.
- Errors always use the shape \`{"ok":false,"error":{"code":"<CODE>","message":"<human readable>"}}\`.
- No endpoint accepts or returns secrets. No endpoint writes state.

### 7.1 \`GET /api/health\`

| Item | Value |
|---|---|
| Query params | none |
| Status | 200 (405 for non-GET) |
| Headers | \`Cache-Control: no-store\` |

\`\`\`json
{
  "ok": true,
  "service": "kestrel",
  "version": "0.1.0",
  "time": "2026-12-22T14:00:00.000Z",
  "runtime": "vercel",
  "networks": ["mainnet", "testnet"]
}
\`\`\`

\`runtime\` is \`"vercel"\` when \`process.env.VERCEL\` is set, otherwise \`"local"\`. (\`process.env.VERCEL\` is set by the platform; it is not a secret and not read from a \`.env\` file.)

### 7.2 \`GET /api/toml?domain=<host>\`

Fetches and parses \`https://<domain>/.well-known/stellar.toml\` server-side.

| Query param | Required | Rules |
|---|---|---|
| \`domain\` | yes | Lower-cased, trimmed, trailing dot removed. Must be a valid DNS hostname: labels of \`a–z 0–9 -\`, at least one dot, total ≤ 253 chars, no scheme, path, port, \`@\`, spaces or IP literal. IDN names are converted with \`new URL("https://" + domain).hostname\`. |

**Status codes**

| Status | When | Body |
|---|---|---|
| 200 | Fetch finished, whether or not a TOML exists | success shape below (\`found: true\` or \`found: false\`) |
| 400 | \`domain\` missing or invalid | \`{"ok":false,"error":{"code":"INVALID_DOMAIN","message":"..."}}\` |
| 405 | Non-GET | method error shape |
| 500 | Unexpected server bug only | \`{"ok":false,"error":{"code":"INTERNAL","message":"..."}}\` |

A missing, slow or broken TOML is a **normal ClaimBait signal**, not an HTTP error, so it returns 200 with \`found: false\`.

**Success shape (\`found: true\`)**

\`\`\`json
{
  "ok": true,
  "domain": "centre.io",
  "found": true,
  "reason": null,
  "httpStatus": 200,
  "finalUrl": "https://centre.io/.well-known/stellar.toml",
  "currencies": [
    { "code": "USDC", "issuer": "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN" }
  ],
  "orgName": "Circle",
  "fetchedAt": "2026-12-22T14:00:00.000Z"
}
\`\`\`

**Not-found shape (\`found: false\`)**

\`\`\`json
{
  "ok": true,
  "domain": "sol-claim-airdrop.pages.dev",
  "found": false,
  "reason": "NOT_FOUND",
  "httpStatus": 404,
  "finalUrl": null,
  "currencies": [],
  "orgName": null,
  "fetchedAt": "2026-12-22T14:00:00.000Z"
}
\`\`\`

\`reason\` is one of: \`NOT_FOUND\` (404/410), \`HTTP_ERROR\` (other non-2xx), \`TIMEOUT\` (3500 ms exceeded), \`TOO_LARGE\` (over 64 KB), \`BLOCKED\` (private/loopback address, non-https redirect, or more than 3 redirects), \`FETCH_ERROR\` (DNS or network failure), \`PARSE_ERROR\` (body is not text/TOML-like, e.g. an HTML page).

**Headers:** \`Cache-Control: s-maxage=600, stale-while-revalidate=3600\` for \`found: true\`; \`Cache-Control: s-maxage=60\` otherwise; \`no-store\` on 400/405/500.

**Fetch safety and limits (must implement)**

- \`AbortSignal.timeout(3500)\` on the whole fetch, including redirects and body read.
- Follow redirects manually (\`redirect: "manual"\`), max 3. Every hop must be \`https:\` and must not resolve to a private, loopback, link-local or reserved address. Resolve the hostname with \`dns.promises.lookup(host, { all: true })\` and reject if any address is private (use \`node:net\` \`BlockList\` or explicit CIDR checks for \`127.0.0.0/8\`, \`10.0.0.0/8\`, \`172.16.0.0/12\`, \`192.168.0.0/16\`, \`169.254.0.0/16\`, \`0.0.0.0/8\`, \`::1\`, \`fc00::/7\`, \`fe80::/10\`).
- Read the body as a stream and abort past **64 KB**.
- **Bounded concurrency:** at most **4** outbound TOML fetches in flight per function instance; extra requests wait in a queue, and a queued request that would exceed its own 3500 ms budget returns 200 with \`reason: "TIMEOUT"\`.
- Parser: a minimal line parser is enough. Read \`[[CURRENCIES]]\` tables and their \`code\` and \`issuer\` keys, and \`ORG_NAME\` inside \`[DOCUMENTATION]\`. Strip quotes and inline comments. Do not add a TOML dependency unless needed.

### 7.3 \`GET /api/blocklist\`

Returns the StellarExpert blocked-domains directory as a flat, de-duplicated, lower-cased list.

| Item | Value |
|---|---|
| Query params | none |
| Status | 200 on success; 502 if StellarExpert cannot be read; 405 for non-GET |
| Headers (200) | \`Cache-Control: s-maxage=3600, stale-while-revalidate=86400\` |
| Headers (502) | \`Cache-Control: no-store\` |

**Success shape**

\`\`\`json
{
  "ok": true,
  "source": "https://api.stellar.expert/explorer/directory/blocked-domains",
  "count": 1234,
  "domains": ["10crypto.top", "1754.digital", "1933gaudens.stellarmint.io"],
  "complete": true,
  "fetchedAt": "2026-12-22T14:00:00.000Z"
}
\`\`\`

**Failure shape (502)**

\`\`\`json
{ "ok": false, "error": { "code": "UPSTREAM_UNAVAILABLE", "message": "StellarExpert blocked-domains could not be read" } }
\`\`\`

**Implementation notes**

- Page through with \`?limit=200&order=asc&cursor=<last paging_token>\` following \`_links.next\` until there is no next page or 20 pages are read. Set \`complete: false\` if stopped at the page cap.
- Each upstream request uses \`AbortSignal.timeout(3500)\`; the whole pagination must finish within about 8 s. If a later page fails but earlier pages succeeded, return 200 with the partial list and \`complete: false\`.
- Keep an in-memory copy per warm instance for 1 hour as a second layer behind the CDN cache.
- Client behaviour: if \`/api/blocklist\` returns 502, ClaimBait still works and marks the blocklist signal as "unavailable" (never as "not listed").

---

## 8. Core engine contracts (\`src/core/*\`)

General rules:

- Pure functions: no \`fetch\`, no DOM, no \`Date.now()\` unless a \`now\` argument is passed. Network reads happen in \`src/core/horizon.js\` or \`src/lib/api.js\`, and results are passed in.
- All amounts are **decimal strings with up to 7 decimals** (e.g. \`"100.0000000"\`). Internal math uses \`BigInt\` stroops.
- Assets are \`{ code: "XLM", issuer: null }\` for native XLM, otherwise \`{ code, issuer }\`.

### 8.1 \`src/core/horizon.js\`

\`\`\`js
export function horizonUrl(network)                       // -> string
export async function getAccount(network, accountId)      // -> Horizon account JSON, or null if 404
export async function getClaimableBalances(network, claimant) // -> array of claimable balance records
export async function getStrictSendPaths(network, { sourceAsset, sourceAmount, destinationAssets }) // -> records[]
export async function getStrictReceivePaths(network, { sourceAssets, destinationAsset, destinationAmount }) // -> records[]
export async function getOrderBook(network, selling, buying, limit = 200) // -> { bids, asks, base, counter }
export async function getLiquidityPool(network, poolId)   // -> pool JSON
export async function getFeeStats(network)                // -> fee_stats JSON
export async function getTransactionOps(network, hash)    // -> operations records[]
export async function getTransactionEffects(network, hash)// -> effects records[]
export async function submitTransaction(network, signedXdr) // -> { hash, ledger, successful }
\`\`\`

\`network\` is \`"mainnet"\` or \`"testnet"\`. Non-404 Horizon errors throw an \`Error\` with \`status\` set.

### 8.2 \`src/core/claimbait.js\`

\`\`\`js
export const CANONICAL_ASSETS;   // [{ code, issuer, label }], e.g. Circle USDC on mainnet
export const SCORE_WEIGHTS;      // see table in 9.1

/** Parse a 64-hex claimable balance id or the Horizon "00000000<hex>" form into the 72-hex id used by the SDK. */
export function normalizeBalanceId(id) // -> string

/** Score one pending claimable balance. */
export function scoreClaimableBalance(input) // -> ClaimVerdict

/** Score a list and return rows sorted SPAM, REVIEW, SAFE. */
export function evaluateClaimables(inputs) // -> ClaimVerdict[]

/** Decide which operations a safe batch claim needs. */
export function planBatchClaim(input) // -> BatchClaimPlan
\`\`\`

**\`scoreClaimableBalance(input)\`**

\`\`\`ts
input = {
  network: "mainnet" | "testnet",
  balance: {                       // Horizon claimable balance record (subset)
    id: string,
    asset: string,                 // "CODE:GISSUER"
    amount: string,
    claimants: [{ destination: string, predicate: object }]
  },
  claimant: string,                // the account being checked
  issuerAccount: {                 // Horizon account of the issuer, or null if not loadable
    home_domain?: string,
    flags: { auth_required: boolean, auth_revocable: boolean, auth_clawback_enabled: boolean }
  } | null,
  toml: {                          // result of /api/toml for the issuer home_domain, or null if no home_domain
    found: boolean,
    reason: string | null,
    currencies: [{ code: string, issuer: string }]
  } | null,
  blocklist: { available: boolean, domains: string[] },
  claimantAccount: {               // Horizon account of the claimant
    balances: [{ asset_type, asset_code?, asset_issuer?, balance }],
    subentry_count: number
  },
  now: number                      // ms epoch, for predicate checks
}
\`\`\`

\`\`\`ts
ClaimVerdict = {
  id: string,                      // normalized 72-hex balance id
  code: string,
  issuer: string,
  amount: string,
  homeDomain: string | null,
  score: number,
  verdict: "SAFE" | "REVIEW" | "SPAM",
  reasons: [{ signal: string, points: number, detail: string }],
  hasTrustline: boolean,
  trustlineBalance: string | null,
  needsNewTrustline: boolean,
  reserveDeltaXlm: string,         // "0.5000000" if a new trustline is needed, else "0.0000000"
  claimable: boolean,              // predicate currently satisfied for this claimant
  notClaimableReason: string | null
}
\`\`\`

**\`planBatchClaim(input)\`**

\`\`\`ts
input = {
  verdicts: ClaimVerdict[],
  selectedIds: string[],
  removeZeroBalanceSpamTrustlines: boolean,
  account: {                       // claimant account
    accountId: string,
    balances: [...],               // Horizon balances incl. native with selling_liabilities
    subentry_count: number,
    num_sponsoring: number,
    num_sponsored: number
  }
}

BatchClaimPlan = {
  operations: [
    | { type: "changeTrust", asset: { code, issuer }, limit?: string, purpose: "open" | "remove" }
    | { type: "claimClaimableBalance", balanceId: string }
  ],
  transactions: [{ operations: [...] }],   // split so each tx has <= 100 operations
  selectedCount: number,
  opCount: number,
  newTrustlines: number,
  reserveDeltaXlm: string,
  spendableXlm: string,
  blocked: boolean,
  blockers: string[],              // e.g. "Not enough spendable XLM for 2 new trustlines"
  warnings: string[]               // e.g. "SOL is SPAM and was explicitly selected"
}
\`\`\`

Default selection is SAFE rows only; REVIEW and SPAM rows can be selected only by explicit user action and add a warning.

### 8.3 \`src/core/pathaudit.js\`

\`\`\`js
export function toStroops(amount)            // "1.5" -> 15000000n
export function fromStroops(stroops)         // 15000000n -> "1.5000000"
export function midRate(orderBook)           // -> string | null (quote per 1 base, midpoint of best bid/ask)
export function evaluateRoutes(input)        // -> RouteAudit
export function applyLimit(quoted, mode, toleranceBps = 100) // -> string (destMin for strict-send, sendMax for strict-receive)
export function reconcileReceipt(input)      // -> Receipt
\`\`\`

**\`evaluateRoutes(input)\`**

\`\`\`ts
input = {
  mode: "send" | "receive",
  sourceAsset: Asset,
  destinationAsset: Asset,
  amount: string,                  // source amount (send) or destination amount (receive)
  paths: HorizonPathRecord[],      // from /paths/strict-send or /paths/strict-receive
  mid: string | null,              // mid-market rate of destination per source
  orderBook: object | null         // direct order book, for the depth check
}

RouteAudit = {
  mode: "send" | "receive",
  mid: string | null,
  routes: [{
    id: string,
    path: Asset[],                 // hops only
    pathLabel: string,             // "XLM → yXLM → USDC"
    sourceAmount: string,
    destinationAmount: string,
    effectiveRate: string,
    impactPct: string | null,
    verdict: "BEST" | "EXECUTABLE" | "THIN" | "ABSURD",
    warnings: string[]
  }],
  noRoute: boolean,                // true when paths is empty
  best: Route | null,              // best executable route, null if none
  banner: { level: "info" | "warning" | "danger", text: string } | null
}
\`\`\`

If \`paths\` is empty, \`noRoute: true\`, \`routes: []\`, \`best: null\` and the banner says no route was found for this size. Routes are **never hidden**: non-executable routes stay in the list with their verdict.

**\`reconcileReceipt(input)\`**

\`\`\`ts
input = {
  network, mode, hash: string,
  quoted: string,                  // quoted destination (send) or quoted source (receive)
  operations: HorizonOperation[],  // from /transactions/{hash}/operations
  effects: HorizonEffect[],        // from /transactions/{hash}/effects
  successful: boolean
}
Receipt = {
  n?: number, network, mode, hash,
  route: string,
  quoted: string,
  actual: string | null,           // null if the tx failed (e.g. limit tripped)
  deltaBps: number | null,         // negative = worse than quoted
  status: "FILLED" | "FAILED_LIMIT" | "FAILED",
  crossCheckOk: boolean            // operations result agrees with effects
}
\`\`\`

### 8.4 \`src/core/signercheck.js\`

\`\`\`js
export function readSignerState(account)          // Horizon account -> SignerState
export function applyChanges(state, changes)      // -> SignerState (does not mutate input)
export function permissionMatrix(state)           // -> PermissionMatrix
export function simulateSignerChange(input)       // -> SignerSimulation
export function parseSetOptionsXdr(xdr, network, currentState) // -> { changes, unsupported: string[] }
\`\`\`

\`\`\`ts
SignerState = {
  accountId: string,
  sequence: string,
  masterWeight: number,
  signers: [{ key: string, weight: number, type: "ed25519_public_key" | "sha256_hash" | "preauth_tx" | "ed25519_signed_payload" }],
  thresholds: { low: number, med: number, high: number },
  flags: { auth_immutable: boolean }
}

changes = [{
  type: "setSigner", key: string, weight: number   // weight 0 removes
} | {
  type: "setMasterWeight", weight: number
} | {
  type: "setThresholds", low?: number, med?: number, high?: number
} | {
  type: "setFlags" | "clearFlags", flags: string[]
}]

PermissionMatrix = {
  totalWeight: number,             // master (if > 0) + ed25519 signers with weight > 0
  low:  { threshold, reachable: boolean },
  med:  { threshold, reachable: boolean },
  high: { threshold, reachable: boolean },
  topPairWeight: number,           // sum of the two heaviest general-purpose signers
  pairReachesHigh: boolean
}

SignerSimulation = {
  before: SignerState,
  after: SignerState,
  matrixBefore: PermissionMatrix,
  matrixAfter: PermissionMatrix,
  verdict: "OK" | "NARROWED" | "LOCKOUT",
  signingAllowed: boolean,         // false when LOCKOUT
  reasons: string[],
  warnings: string[],              // e.g. "AUTH_IMMUTABLE cannot be undone", "not simulated: sponsored reserves"
  diff: [{ field: string, before: number | string, after: number | string, changed: boolean }]
}
\`\`\`

### 8.5 \`src/core/xdr.js\`

\`\`\`js
export function buildBatchClaimTx({ network, account, sequence, plan, feeStroops = 100, timeoutSec = 180 })
export function buildPathPaymentTx({ network, account, sequence, mode, sourceAsset, destinationAsset,
                                     amount, destMin, sendMax, path, destination, feeStroops = 100, timeoutSec = 180 })
export function buildSetOptionsTx({ network, account, sequence, changes, feeStroops = 100, timeoutSec = 180 })
export function buildRecoveryTx({ network, account, savedState, currentSequence, validityWindow = 1000000 })
export function decodeTx(xdr, network)     // -> DecodedTx
export function describeTx(xdr, network)   // -> string[]  (lines for the XDR inspector)
\`\`\`

- Every \`build*\` function returns \`{ xdr: string, hash: string, decoded: DecodedTx }\`, where \`xdr\` is base64 **unsigned** transaction envelope XDR and \`hash\` is the hex transaction hash that will be signed.
- \`account\` is an SDK \`Account\` (or \`{ accountId, sequence }\`); builders never take a secret key.
- \`buildRecoveryTx\` builds a transaction sourced from the account that restores \`savedState\` (master weight, each signer weight, thresholds) with preconditions \`minSeqNum = currentSequence\` and \`seqNum = currentSequence + validityWindow\`. Returns \`{ xdr, hash, decoded, minSeqNum, seqNum }\`.
- \`DecodedTx\` shape:

\`\`\`ts
DecodedTx = {
  network: "mainnet" | "testnet" | "unknown",
  source: string,
  sequence: string,
  fee: string,
  timebounds: { minTime: string, maxTime: string } | null,
  preconditions: { minSeqNum: string | null, minSeqAge: string | null, minSeqLedgerGap: string | null } | null,
  signatures: number,
  operations: [{ index: number, type: string, fields: Record<string, string> }]
}
\`\`\`

---

## 9. Module specs and edge cases

### 9.1 ClaimBait — pre-claim scam check

**Scoring signals**

| Signal | How it is checked | Score |
|---|---|---|
| Lookalike ticker | Normalize Unicode and case, then compare with a canonical list (USDC, EURC, AQUA, yXLM, XLM). Flag edit distance 1 or a native-asset name on a claimable balance | +35 |
| Free-hosting home domain | Issuer \`home_domain\` ends in \`pages.dev\`, \`vercel.app\`, \`netlify.app\`, \`workers.dev\` or \`github.io\` | +25 |
| stellar.toml missing | No TOML, timeout or fetch error through \`/api/toml\` | +20 |
| TOML does not vouch | TOML loads but has no \`CURRENCIES\` entry for this code and issuer | +25 |
| Issuer mismatch | TOML lists the code with a different issuer | +40 |
| StellarExpert blocklist | Issuer home domain is on the blocked-domains directory | +40 |
| Issuer authorization flags | \`auth_required\` or \`auth_revocable\` set by an unknown issuer | +10 |
| Canonical issuer match | Code and issuer match the canonical list and the TOML vouches | force SAFE |

**Verdicts:** 0–19 **SAFE**, 20–44 **REVIEW**, 45+ **SPAM**. Every point added appears as a line in the Why Flagged drawer.

**Edge cases**

| Case | Handling |
|---|---|
| **Stellar has no reject operation for a claimable balance** | "Reject" means **leaving it unclaimed**. Offer \`changeTrust\` with limit 0 only when the trustline already exists and holds none of the asset; otherwise show "leave unclaimed" |
| Claim predicate not yet valid or expired | Read \`claimants[].predicate\` and disable selection outside the valid window |
| Account lacks the trustline and spare reserve | Compute spendable XLM from balance, subentries, sponsoring and selling liabilities; block the batch before it fails on low reserve |
| More than 100 operations | Split into several transactions, each under the limit |
| TOML fetch slow or hostile | 3500 ms timeout, 64 KB cap, refuse redirects to private addresses, CDN cache |
| Issuer has no \`home_domain\` | Treat as a missing TOML, never as proof of safety |
| Blocklist unavailable | Mark the signal "unavailable", never "not listed" |
| Legitimate regulated asset with clawback enabled | A canonical issuer match overrides flag points, as with USDC |
| Claimable balance for a liquidity pool share | Show as REVIEW "pool share asset, not scored as a token" and do not offer a trustline |

### 9.2 PathAudit — swap route and execution audit

| Measure | Formula |
|---|---|
| Effective rate, strict-send | \`destination_amount / source_amount\` |
| Effective rate, strict-receive | \`destination_amount / source_amount\`, so routes compare in the same direction |
| Price impact | \`(mid_rate − effective_rate) / mid_rate\`, as a percent (for strict-receive, compare the source cost against mid instead, so positive always means worse) |
| Absurd quote guard | Reject a route whose effective rate beats mid-market by more than 5%, or whose impact is negative beyond 5% |
| Zero route | An empty \`records\` array means no route; show it, never hide it |
| Thin depth | Walk \`/order_book\` levels for the size; flag THIN when cumulative depth covers less than the full amount or impact ≥ 10% |
| Execution delta | \`(actual − quoted) / quoted × 10,000\` in basis points for strict-send, sign flipped for strict-receive, so negative always means worse than quoted |

- Mid-market rate comes from the order book of the direct pair (best bid/ask midpoint), falling back to pool reserves when the book is empty.
- **Actual fill** comes from the submitted transaction: for strict-send, the destination amount in the path payment operation result; for strict-receive, the source amount sent. Cross-check with \`account_credited\` and \`account_debited\` effects.
- Receipts are kept in \`localStorage\` per network and shown in the ledger with the tx hash linked to Stellar Expert.

**Edge cases**

| Case | Handling |
|---|---|
| Quote moves before the ledger closes | Set \`destMin\` or \`sendMax\` 1% (100 bps) from the audited quote; record a tripped limit as a \`FAILED_LIMIT\` receipt too |
| Destination lacks the trustline | Check before building and offer the \`changeTrust\` step explicitly |
| Path hops through other assets | Hops need no trustline; only the source and destination assets do |
| Fee surge | Read \`/fee_stats\` p90 and set the max fee per operation from it |
| Bad sequence after a retry | Reload the account sequence before rebuilding |

### 9.3 SignerCheck — multisig lockout simulator

| Rule | Detail |
|---|---|
| Threshold levels | Low: AllowTrust, BumpSequence, ClaimClaimableBalance. Medium: payments, path payments, changeTrust, offers and other operations. High: SetOptions and AccountMerge |
| Signature weight | Sum the weights of the distinct signers on the transaction, counting the master key by \`master_weight\`; valid when the sum is at least the threshold |
| Removing a signer | \`SetOptions\` with that signer at weight 0 |
| Master key weight 0 | Master key disabled; lockout if the other signers cannot reach the high threshold |
| Lockout test | After applying the proposed change, the total weight of all remaining signers is below the new high threshold |
| Narrowed | No lockout, but the two heaviest signers together can no longer reach high while they could before |
| Irreversible flags | \`AUTH_IMMUTABLE\` cannot be undone; warn separately |
| Range | Weights and thresholds run from 0 to 255 |

**Recovery envelope:** a transaction from the account that restores the saved signer set. With \`minSeqNum\` set, it is valid while the account sequence *n* satisfies \`minSeqNum ≤ n < seqNum\`, and after it runs the account sequence jumps to \`seqNum\`, so it cannot replay. Pick \`seqNum\` well above the current sequence so ordinary transactions do not pass it. The current signers pre-sign it while they still can, and it is stored offline. Kestrel only builds the unsigned XDR.

**Edge cases**

| Case | Handling |
|---|---|
| Signer is a pre-authorized transaction hash or hash(x) | Counts only for the matching transaction; exclude it from general weight totals |
| Recovery slot passed by \`bumpSequence\` | Warn if the account sequence is at or past the recovery \`seqNum\` |
| Several SetOptions in one transaction | Simulate them in order and test the final state |
| Sponsored reserves or flag changes | Outside the lockout check; listed in the UI as not simulated |

### 9.4 Shared XDR layer

- \`src/core/xdr.js\` builds every transaction and decodes any XDR into human-readable lines for the inspector (network, source, sequence, timebounds, preconditions, each operation with fields).
- The inspector marks the transaction **UNSIGNED** until signed and shows the resulting **tx hash** with an explorer link after submission.
- Paste-XDR mode in SignerCheck: decode an externally built transaction and simulate its \`setOptions\` operations.

---

## 10. Testnet proof harness

Two scripts, both using **ephemeral in-memory keys only**:

**\`npm run seed:testnet\`** (\`scripts/seed-testnet.mjs\`)

1. Create \`Keypair.random()\` accounts in memory: claimant, legitimate issuer, two spam issuers, market maker, pool LP, multisig account, co-signers A and B.
2. Fund each with Friendbot.
3. Issue demo assets: \`USDC\` (legitimate), \`SOL\` and \`WHARF\` (spam lookalikes; set the spam issuers' \`home_domain\` to a label such as a \`*.pages.dev\` name if the network allows, otherwise leave unset and note it).
4. Create claimable balances to the claimant: one \`USDC\` (SAFE), one \`SOL\` and one \`WHARF\` (SPAM).
5. Create order book offers for XLM/USDC and a thin liquidity pool.
6. Configure the multisig account: master 1, A 1, B 1, thresholds low 0 / med 2 / high 2.
7. Print the **public** keys and write them to \`testnet-proof.json\` under \`seed\`. Never print or save secrets.

**\`npm run demo:testnet\`** (\`scripts/demo-testnet.mjs\`)

1. Run \`seed:testnet\` logic (or reuse accounts if \`--reuse\` is passed with public keys; keys are still regenerated per run by default).
2. **ClaimBait:** scan the claimant, build and sign the safe batch claim with the in-memory claimant key, submit. Record the hash.
3. **PathAudit:** compare routes at a small and a large size, build and submit a strict-send path payment with \`destMin\`, reconcile quoted vs. actual. Record the hash and receipt.
4. **SignerCheck:** build the recovery envelope (kept unsigned, record its hash and preconditions), simulate the lockout proposal (must be BLOCK, not submitted), submit a safe \`setOptions\` change signed by the required signers. Record the hash.
5. Write all public keys, hashes and receipts to \`testnet-proof.json\` and print a summary table for the README.

Testnet has less liquidity and asset variety than mainnet, so the seed script creates the conditions deliberately; the README should say so.

---

## 11. Judge-proofing checklist (mapped to the 100-point rubric)

| Rubric item | What earns it | Kestrel proof |
|---|---|---|
| **Working product, 30 pts and tiebreaker** | Judges clone, run and verify on-chain references | \`npm install && npm run dev\` starts it; \`npm run demo:testnet\` prints real testnet hashes for a batch claim, a path payment and a multisig change, copied into the README; live Vercel link |
| **Innovation, 25 pts** | New for Stellar or a real twist | Pre-sign checks across claims, swaps and signer edits, with quoted-vs-actual receipts and a \`minSeqNum\` recovery envelope |
| **Market fit, 25 pts** | Clear user and real utility | Anyone receiving spam claimable balances, swappers on thin assets, teams running multisig treasuries |
| **Code quality, 20 pts** | Another dev can trust and build on it | Pure core engines with \`node --test\` suites, no \`.env\` anywhere, the \`audit:secrets\` script, \`AGENTS.md\` run steps |

Extra checks before submitting:

- [ ] Clean clone on a fresh directory, following only \`AGENTS.md\`.
- [ ] Every README claim is demonstrable; mocked or unfinished parts are disclosed.
- [ ] Reused patterns from \`nchedo\` / \`talvo\` disclosed (fresh-work rule).
- [ ] Mobile layout pass; error states for Horizon outages and unfunded accounts.
- [ ] No \`.env*\` tracked, no secrets in git history; \`npm run audit:secrets\` passes.

---

## 12. Day-by-day build plan with pass/fail tests

All times WAT. Hard deadline **Tue Dec 29, 9:00 PM**. All three guards are built to be rock solid.

**How to use this plan**

- Work **one day at a time, in order**. A day is done only when **every** Pass/Fail test for that day passes.
- Commands assume the repo root, Node 22.12+, and (for \`curl\` checks) \`npm run dev\` running in another terminal, unless stated otherwise.
- \`jq\` is used to inspect JSON. If \`jq\` is missing, use \`node -e\` to print the same fields.
- Before every commit run \`npm run audit:secrets\`.
- Keep a short log in \`docs/BUILD-LOG.md\`: for each day, the date, each test command and PASS/FAIL. This lets the owner re-run the tests and confirm.

| Day | Date (WAT) | Focus |
|---|---|---|
| Day 1 | Tue Dec 22 | Scaffold, all-Vercel + local Express parity, zero-secrets tooling, core skeletons |
| Day 2 | Wed Dec 23 | ClaimBait end to end |
| Day 3 | Thu Dec 24 | PathAudit routes, guards and swap building |
| Day 4 | Fri Dec 25 | PathAudit receipts + SignerCheck |
| Day 5 | Sat Dec 26 | Freighter signing, testnet seed/demo scripts, XDR inspector |
| Day 6 | Sun Dec 27 | Edge cases, full tests, UI polish, Vercel deploy, mobile |
| Day 7 | Mon Dec 28 | Clean-clone test, README, AGENTS.md judge instructions, final proof |
| Submit | Tue Dec 29 | Final fixes, freeze 6:00 PM, submit on DoraHacks |

---

### Day 1 · Tue Dec 22 — Scaffold and foundations

**Goal:** A running skeleton: Vite + React app shell matching the wireframe layout, \`/api/health\`, \`/api/toml\` and \`/api/blocklist\` working identically on the local Express dev server (and deployable to Vercel), zero-\`.env\` tooling, and core engine module skeletons with passing smoke tests.

**Exact files to create/edit**

- \`package.json\`, \`package-lock.json\`, \`.gitignore\`, \`vercel.json\`, \`vite.config.js\`, \`index.html\`
- \`api/health.js\`, \`api/toml.js\`, \`api/blocklist.js\`
- \`server/dev-server.js\`, \`server/lib/safeFetch.js\`, \`server/lib/tomlParse.js\`, \`server/lib/handlerAdapter.js\`
- \`src/main.jsx\`, \`src/App.jsx\`, \`src/index.css\`
- \`src/components/TopBar.jsx\`, \`src/components/GuardTabs.jsx\`
- \`src/core/networks.js\`, \`src/core/horizon.js\`, \`src/core/claimbait.js\`, \`src/core/pathaudit.js\`, \`src/core/signercheck.js\`, \`src/core/xdr.js\` (exported skeletons that throw \`"not implemented"\` only where noted; prefer minimal working versions)
- \`src/lib/api.js\`
- \`scripts/audit-secrets.js\`
- \`test/api.test.js\`, \`test/core-smoke.test.js\`
- \`README.md\` (stub), \`AGENTS.md\` (keep; update run steps if commands change)
- Must **not** exist: \`render.yaml\`, any \`.env*\` file, \`.env.example\`

**Implementation details**

1. \`npm create vite@latest\` style scaffold by hand; install deps from section 6.
2. Implement the three API handlers exactly per section 7, including status codes, headers, the 3500 ms TOML timeout, bounded concurrency, SSRF checks and blocklist pagination.
3. \`server/dev-server.js\`: Express app on port \`8787\`; routes \`GET /api/health\`, \`GET /api/toml\`, \`GET /api/blocklist\` call the same default-exported handlers from \`api/\`. Add a 404 JSON for unknown \`/api/*\`.
4. \`vite.config.js\`: \`plugins: [react(), tailwindcss()]\`, proxy \`/api\` → \`http://localhost:8787\`.
5. App shell: top bar with network switch and account input, three guard tabs with placeholder panels labelled like the wireframe.
6. \`scripts/audit-secrets.js\` per section 4.2.
7. \`.gitignore\` includes \`.env*\`.

**Pass/Fail Verification Tests**

| # | Command / check | Expected |
|---|---|---|
| 1.1 | \`node -v\` | \`v22.12.0\` or newer |
| 1.2 | \`npm install && npm run build\` | exits 0, creates \`dist/\` |
| 1.3 | \`npm ls @stellar/stellar-sdk\` | shows \`@stellar/stellar-sdk@17.5.0\` |
| 1.4 | \`npm run dev\` | starts API on 8787 and Vite on 5173 without errors |
| 1.5 | \`curl -s http://localhost:8787/api/health \| jq .ok,.service\` | \`true\` and \`"kestrel"\` |
| 1.6 | \`curl -s http://localhost:5173/api/health \| jq .runtime\` | \`"local"\` (proves the Vite proxy) |
| 1.7 | \`curl -s -i "http://localhost:8787/api/toml?domain=centre.io" \| head -1\` and \`... \| jq .found,.currencies\` | \`HTTP/1.1 200\`; \`found\` is \`true\`; \`currencies\` includes USDC with issuer \`GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN\` |
| 1.8 | \`curl -s -o /dev/null -w "%{http_code}\n" "http://localhost:8787/api/toml"\` and \`curl -s "http://localhost:8787/api/toml?domain=localhost" \| jq .error.code\` | \`400\`; \`"INVALID_DOMAIN"\` |
| 1.9 | \`curl -s "http://localhost:8787/api/toml?domain=example.invalid" \| jq .found,.reason\` | \`false\`; a reason such as \`"FETCH_ERROR"\` (200 response) |
| 1.10 | \`time curl -s "http://localhost:8787/api/toml?domain=10.255.255.1" \| jq .reason\` | returns within ~4 s; reason \`"BLOCKED"\` or \`"TIMEOUT"\`/\`"FETCH_ERROR"\`, never hangs |
| 1.11 | \`curl -s -D - -o /tmp/bl.json http://localhost:8787/api/blocklist \| grep -i '^cache-control'\` then \`jq .count /tmp/bl.json\` | \`cache-control: s-maxage=3600, stale-while-revalidate=86400\`; \`count\` > 0 |
| 1.12 | \`curl -s -o /dev/null -w "%{http_code}\n" -X POST http://localhost:8787/api/health\` | \`405\` |
| 1.13 | \`npm test\` | all tests pass, including handler tests that import \`api/*.js\` directly and call them with mock \`req\`/\`res\` |
| 1.14 | \`npm run audit:secrets; echo $?\` | prints a clean result and \`0\` |
| 1.15 | \`printf 'S%s\n' "$(node -e 'console.log("A".repeat(55))')" > leak-test.txt && git add -N leak-test.txt && npm run audit:secrets; echo "exit=$?"; git rm -q --cached leak-test.txt; rm leak-test.txt\` | reports a Stellar secret seed and \`exit=1\` |
| 1.16 | \`touch .env.test && git add -f .env.test && npm run audit:secrets; echo "exit=$?"; git rm -q --cached .env.test; rm .env.test\` | reports a tracked \`.env*\` file and \`exit=1\` |
| 1.17 | \`git ls-files \| grep -E '(^\|/)\.env' ; ls render.yaml 2>&1\` | no output from grep; \`render.yaml\` does not exist |
| 1.18 | UI: open \`http://localhost:5173\` | light instrument-panel top bar with \`KESTREL\`, Mainnet/Testnet switch, account input, tabs \`01 CLAIMBAIT\`, \`02 PATHAUDIT\`, \`03 SIGNERCHECK\`; switching tabs changes the panel |

---

### Day 2 · Wed Dec 23 — ClaimBait end to end

**Goal:** ClaimBait reads live pending claimable balances for any account, scores each one with traceable reasons, and builds an unsigned safe batch-claim transaction shown in the XDR inspector.

**Exact files to create/edit**

- \`src/core/claimbait.js\` (full implementation), \`src/core/horizon.js\` (claimable balances, accounts), \`src/core/xdr.js\` (\`buildBatchClaimTx\`, \`decodeTx\`, \`describeTx\`)
- \`src/components/ClaimBaitView.jsx\`, \`src/components/ForensicsDrawer.jsx\`, \`src/components/Verdict.jsx\`, \`src/components/XdrInspector.jsx\`
- \`src/lib/api.js\` (toml + blocklist calls with caching in memory)
- \`test/claimbait.test.js\`, \`test/xdr-claim.test.js\`, \`test/fixtures/claimbait/*.json\`

**Implementation details**

1. Load \`GET /claimable_balances?claimant=...\` for the entered account; for each distinct issuer load \`GET /accounts/{issuer}\`; load the claimant account.
2. For each issuer home domain call \`/api/toml?domain=\`; load \`/api/blocklist\` once.
3. Implement scoring, verdicts and reasons per 9.1 and the contract in 8.2.
4. Implement \`planBatchClaim\`: default select SAFE rows; add \`changeTrust\` only when the trustline is missing; optional zero-balance spam trustline removal; reserve and spendable checks; split above 100 ops.
5. Build unsigned XDR with 180 s timebounds; inspector shows decoded lines.
6. UI matches wireframe section 3.1: table columns, Why Flagged drawer, selection summary (selected, ops, fee stroops, reserve delta), cleanup checkbox, "Build safe batch claim XDR" button.

**Pass/Fail Verification Tests**

| # | Command / check | Expected |
|---|---|---|
| 2.1 | \`node --test test/claimbait.test.js\` | passes; includes cases: canonical USDC → SAFE; lookalike SOL on \`*.pages.dev\` with no TOML → SPAM; TOML issuer mismatch → SPAM; blocklisted domain → SPAM; claimable "XLM" token → REVIEW; predicate expired → \`claimable: false\` |
| 2.2 | \`node --test test/xdr-claim.test.js\` | passes; decodes the built XDR and asserts operation order \`changeTrust\` (only for missing trustlines) then \`claimClaimableBalance\`, 180 s timebounds, and no signatures |
| 2.3 | \`node -e 'import("./src/core/claimbait.js").then(m=>console.log(Object.keys(m).sort().join(",")))'\` | includes \`evaluateClaimables,normalizeBalanceId,planBatchClaim,scoreClaimableBalance\` |
| 2.4 | \`curl -s "https://horizon.stellar.org/claimable_balances?claimant=<a mainnet account that has pending claims>&limit=5" \| jq '._embedded.records \| length'\` | a number; use such an account for the UI check |
| 2.5 | UI: paste a mainnet account with pending claimable balances | table lists each balance with asset, amount, issuer home domain and a verdict word SAFE / REVIEW / SPAM |
| 2.6 | UI: click "Why flagged" on a SPAM row | drawer shows issuer, home domain, stellar.toml result, blocklist status, flags and one line per scoring reason |
| 2.7 | UI: select rows, toggle cleanup, click "Build safe batch claim XDR" | summary counts update; inspector shows \`UNSIGNED\`, network passphrase, source, operations, ops count, fee and reserve delta |
| 2.8 | UI: account with no pending balances / invalid account / unfunded account | clear empty or error message, no crash |
| 2.9 | \`npm test\` and \`npm run build\` | all pass |
| 2.10 | \`npm run audit:secrets\` | exit 0 |

---

### Day 3 · Thu Dec 24 — PathAudit routes and swap building

**Goal:** PathAudit compares live Horizon routes for strict-send and strict-receive at the user's exact size, flags thin, absurd and missing routes, picks the best executable route, and builds an unsigned path payment with protective limits.

**Exact files to create/edit**

- \`src/core/pathaudit.js\` (\`evaluateRoutes\`, \`midRate\`, \`applyLimit\`, stroop helpers), \`src/core/horizon.js\` (paths, order book, pools, fee stats), \`src/core/xdr.js\` (\`buildPathPaymentTx\`)
- \`src/components/PathAuditView.jsx\`
- \`test/pathaudit.test.js\`, \`test/xdr-path.test.js\`, \`test/fixtures/pathaudit/*.json\`

**Implementation details**

1. Asset pair pickers; default XLM → USDC (mainnet Circle USDC issuer \`GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN\`; on testnet use the seeded demo USDC issuer from \`testnet-proof.json\`).
2. Query \`/paths/strict-send\` or \`/paths/strict-receive\`; read the direct order book for the mid rate; evaluate per 9.2.
3. Keep non-executable routes visible with verdicts; banners generated from results.
4. \`destMin\` = quoted × 0.99 (strict-send); \`sendMax\` = quoted × 1.01 (strict-receive), rounded to 7 decimals.
5. Disable signing/building when there is no executable route.
6. Check destination trustline before building; offer \`changeTrust\` step.

**Pass/Fail Verification Tests**

| # | Command / check | Expected |
|---|---|---|
| 3.1 | \`node --test test/pathaudit.test.js\` | passes; fixtures cover: normal routes ranked by output; thin route → \`THIN\`; route beating mid by > 5% → \`ABSURD\`; empty records → \`noRoute: true\`; strict-receive impact computed in the same direction |
| 3.2 | \`node --test test/xdr-path.test.js\` | passes; strict-send XDR has \`pathPaymentStrictSend\` with \`destMin\` = 99% of quote; strict-receive XDR has \`pathPaymentStrictReceive\` with \`sendMax\` = 101% of quote; path equals the chosen route hops |
| 3.3 | \`curl -s "https://horizon.stellar.org/paths/strict-send?source_asset_type=native&source_amount=100&destination_assets=USDC:GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN" \| jq '._embedded.records \| length'\` | a number (compare with what the UI lists for 100 XLM) |
| 3.4 | UI: PathAudit, strict-send, 100 XLM → USDC | route table lists live routes with path, output, impact and verdict; one route marked BEST |
| 3.5 | UI: switch to strict-receive and enter 10 USDC | routes show required source amounts; limits label shows \`sendMax\` |
| 3.6 | UI: presets 100 / 3,000 / 10,000 | route list refreshes for each size; banners reflect computed results |
| 3.7 | UI: choose a pair with no route (e.g. an obscure asset with no liquidity) | "no route" message shown, build/sign disabled |
| 3.8 | \`npm test\` and \`npm run build\` | all pass |
| 3.9 | \`npm run audit:secrets\` | exit 0 |

---

### Day 4 · Fri Dec 25 — Receipts and SignerCheck

**Goal:** PathAudit records quoted-vs-actual receipts from submitted transactions, and SignerCheck simulates signer/threshold changes, detects lockouts, diffs the \`setOptions\` XDR and builds a pre-signed recovery envelope.

**Exact files to create/edit**

- \`src/core/pathaudit.js\` (\`reconcileReceipt\`), \`src/core/horizon.js\` (transaction ops/effects, submit)
- \`src/core/signercheck.js\` (full implementation), \`src/core/xdr.js\` (\`buildSetOptionsTx\`, \`buildRecoveryTx\`)
- \`src/components/ReceiptTable.jsx\`, \`src/components/SignerCheckView.jsx\`, \`src/components/PermissionMatrix.jsx\`
- \`src/lib/receipts.js\` (\`localStorage\`)
- \`test/receipts.test.js\`, \`test/signercheck.test.js\`, \`test/xdr-signer.test.js\`, fixtures

**Implementation details**

1. Receipt reconciliation per 8.3 and 9.2, including \`FAILED_LIMIT\` and effects cross-check. (Actual submission from the UI lands on Day 5 with signing; until then receipts can be produced from any known testnet path payment hash pasted into a "Reconcile tx hash" field.)
2. SignerCheck reads \`/accounts/{id}\`, lists all signers, offers proposed weights/thresholds 0–255 and presets.
3. Simulate changes in order; compute permission matrix before/after; verdict OK / NARROWED / LOCKOUT; block signing on LOCKOUT.
4. Build unsigned \`setOptions\` XDR for the proposal (one operation per changed signer plus thresholds/master weight as needed) and show the diff with \`~\`.
5. Recovery envelope with \`minSeqNum\` and a far \`seqNum\`; decode and show preconditions.
6. Paste-XDR input for an external \`setOptions\` transaction.

**Pass/Fail Verification Tests**

| # | Command / check | Expected |
|---|---|---|
| 4.1 | \`node --test test/receipts.test.js\` | passes; strict-send worse fill → negative \`deltaBps\`; strict-receive sign flipped; failed tx → \`FAILED_LIMIT\`/\`FAILED\`; ops vs effects mismatch → \`crossCheckOk: false\` |
| 4.2 | \`node --test test/signercheck.test.js\` | passes; cases: remove B and raise high above remaining weight → \`LOCKOUT\`, \`signingAllowed: false\`; disable master with no other signer reaching high → \`LOCKOUT\`; no change → \`OK\`; pair can no longer reach high → \`NARROWED\`; preauth/hash(x) signer excluded from totals; multiple SetOptions simulated in order |
| 4.3 | \`node --test test/xdr-signer.test.js\` | passes; recovery XDR decodes with \`minSeqNum\` = current sequence and \`seqNum\` > \`minSeqNum\`; proposal XDR contains the expected \`setOptions\` fields |
| 4.4 | UI: SignerCheck with any mainnet multisig account (or a known multisig account) | current state and permission matrix are displayed |
| 4.5 | UI: preset "remove last co-signer, raise high" on a 1-of-2 style setup where it locks | red **LOCKOUT DETECTED** callout, signing blocked |
| 4.6 | UI: "Generate recovery XDR" | inspector shows unsigned recovery envelope with \`minSeqNum\` precondition |
| 4.7 | UI: PathAudit "Reconcile tx hash" with a real testnet path payment hash | receipt row with quoted, actual, delta bps and hash link |
| 4.8 | \`npm test\` and \`npm run build\` | all pass |
| 4.9 | \`npm run audit:secrets\` | exit 0 |

---

### Day 5 · Sat Dec 26 — Signing, testnet scripts and XDR inspector

**Goal:** Users can sign and submit from the browser with Freighter; the testnet seed and demo scripts create reproducible conditions with ephemeral keys and produce real transaction hashes for all three guards; the XDR inspector works across all guards.

**Exact files to create/edit**

- \`src/lib/freighter.js\`, signing/submit wiring in all three views
- \`scripts/seed-testnet.mjs\`, \`scripts/demo-testnet.mjs\`, \`package.json\` scripts
- \`src/components/XdrInspector.jsx\` (final), \`src/components/TopBar.jsx\` (testnet demo account quick pick)
- \`testnet-proof.json\` (output), \`test/scripts.test.js\` (checks scripts never write secrets)

**Implementation details**

1. Freighter: detect availability, request access, check the wallet network matches the selected network, sign the unsigned XDR, submit to Horizon, show hash + explorer link, refresh account state.
2. If Freighter is missing, show an install hint; scripts still provide proof.
3. Seed and demo scripts per section 10; ephemeral \`Keypair.random()\`, Friendbot funding, no secrets persisted or printed.
4. PathAudit records a receipt automatically after a submitted swap confirms.
5. ClaimBait refreshes the pending list after a successful claim.

**Pass/Fail Verification Tests**

| # | Command / check | Expected |
|---|---|---|
| 5.1 | \`npm run seed:testnet\` | exits 0; prints public keys (\`G...\`) only; creates \`testnet-proof.json\` with a \`seed\` section |
| 5.2 | \`npm run demo:testnet\` | exits 0; prints a summary with at least 3 transaction hashes: batch claim, path payment, safe \`setOptions\`; reports the lockout proposal as BLOCKED / not submitted |
| 5.3 | \`grep -Eo 'S[A-Z2-7]{55}' testnet-proof.json; echo "matches=$?"\` | \`matches=1\` (no secret seeds) |
| 5.4 | \`git status --short \| grep -E '\.env'\` | no output |
| 5.5 | For each hash \`H\` printed: \`curl -s https://horizon-testnet.stellar.org/transactions/H \| jq .successful\` | \`true\` |
| 5.6 | \`node --test test/scripts.test.js\` | passes; asserts scripts contain no file writes of secret keys |
| 5.7 | UI with Freighter on Testnet: ClaimBait build → sign → submit | wallet prompt shows the same operations as the inspector; success message with testnet tx hash link; claimed row disappears |
| 5.8 | UI with Freighter: PathAudit execute | tx submits; receipt row appears with quoted vs actual and delta bps |
| 5.9 | UI with Freighter: SignerCheck safe change | submits; LOCKOUT proposal cannot be signed |
| 5.10 | UI: wallet on Mainnet while app is on Testnet | clear network-mismatch warning, no submission |
| 5.11 | \`npm test\`, \`npm run build\`, \`npm run audit:secrets\` | all pass / exit 0 |

---

### Day 6 · Sun Dec 27 — Edge cases, tests, polish, Vercel deploy

**Goal:** All edge cases from section 9 handled, full test suite green, UI polished to match the wireframe, app deployed on Vercel with working \`/api/*\`, mobile layout usable.

**Exact files to create/edit**

- Edge-case handling across \`src/core/*\`, \`api/*\`, \`server/lib/*\`, views
- \`test/*.test.js\` (complete coverage of section 9 edge cases)
- \`src/index.css\`, components (polish, responsive layout, loading/error/empty states)
- \`vercel.json\` (confirm exact content from 4.1), \`README.md\` (add live URL once deployed)

**Implementation details**

1. Walk every edge-case table in section 9 and add a test for each.
2. Handle Horizon outages, rate limits (429) and timeouts with retry messaging.
3. Deploy to Vercel from the GitHub repo (owner connects the repo in Vercel; no environment variables). Confirm functions and CDN caching.
4. Mobile pass at 375 px width.

**Pass/Fail Verification Tests**

| # | Command / check | Expected |
|---|---|---|
| 6.1 | \`npm test\` | all suites pass; output lists tests for each edge case in section 9 |
| 6.2 | \`npm run build\` | exits 0 |
| 6.3 | \`cat vercel.json\` | exactly the config in section 4.1 |
| 6.4 | \`curl -s https://<project>.vercel.app/api/health \| jq .runtime\` | \`"vercel"\` |
| 6.5 | \`curl -s "https://<project>.vercel.app/api/toml?domain=centre.io" \| jq .found\` | \`true\` |
| 6.6 | \`curl -s -D - -o /dev/null https://<project>.vercel.app/api/blocklist \| grep -i 'cache-control\|x-vercel-cache'\` | \`cache-control: s-maxage=3600, stale-while-revalidate=86400\`; second request shows \`x-vercel-cache: HIT\` |
| 6.7 | \`curl -s -o /dev/null -w "%{http_code}\n" https://<project>.vercel.app/pathaudit\` | \`200\` (SPA rewrite) |
| 6.8 | \`for i in $(seq 1 12); do curl -s -o /dev/null -w "%{time_total}\n" "https://<project>.vercel.app/api/toml?domain=example$i.com" & done; wait\` | every request finishes well under 10 s |
| 6.9 | UI on Vercel: all three guards with live data | same behaviour as local |
| 6.10 | UI at 375 px width | no horizontal overflow; tables scroll inside their own container |
| 6.11 | \`git ls-files \| grep -iE '(^|/)(render\.yaml|\.env)'\` | no output (no tracked \`render.yaml\` or \`.env*\`) |
| 6.12 | \`npm run audit:secrets\` | exit 0 |

---

### Day 7 · Mon Dec 28 — Clean-clone test and submission docs

**Goal:** A judge can clone the repo and run everything from \`AGENTS.md\` alone; README is complete with screenshots and real testnet hashes; final proof regenerated.

**Exact files to create/edit**

- \`README.md\` (final): what it does, who it is for, the three guards, screenshots, live Vercel URL, "How to run", testnet transaction hashes table, known limitations / mocked parts, reused patterns disclosure, license
- \`AGENTS.md\`: finalize the "Clean-clone run instructions for judges" section
- \`docs/screenshots/*.png\`
- \`testnet-proof.json\` (fresh run)
- \`docs/BUILD-LOG.md\` (final)

**Implementation details**

1. Run \`npm run demo:testnet\` again; copy hashes into the README; verify each on Horizon testnet.
2. Fresh clone test in a new directory, following only \`AGENTS.md\`.
3. Disclose anything unfinished or mocked.

**Pass/Fail Verification Tests**

| # | Command / check | Expected |
|---|---|---|
| 7.1 | \`cd /tmp && rm -rf kestrel-clone && git clone https://github.com/DonCarlosz/Stellar-Hacks kestrel-clone && cd kestrel-clone && npm install && npm run dev\` | app runs at \`http://localhost:5173\`; \`/api/health\` returns ok |
| 7.2 | In the clone: \`npm test && npm run build\` | all pass |
| 7.3 | In the clone: \`npm run demo:testnet\` | prints fresh testnet hashes; no secrets printed |
| 7.4 | In the clone: \`npm run audit:secrets\` | exit 0 |
| 7.5 | \`grep -c 'https://stellar.expert/explorer/testnet/tx/\|[0-9a-f]\{64\}' README.md\` | at least 3 (batch claim, path payment, setOptions) |
| 7.6 | For each README hash \`H\`: \`curl -s https://horizon-testnet.stellar.org/transactions/H \| jq .successful\` | \`true\` |
| 7.7 | \`grep -ni 'render' README.md AGENTS.md docs/*.md\` and \`grep -ni '\.env' README.md\` | Only "no Render" statements, if any; the README says no \`.env\` or API keys are needed |
| 7.8 | README review | includes what it does, who it is for, how to run, limitations, reused-pattern disclosure |

---

### Submit Day · Tue Dec 29

**Goal:** Submit the BUIDL on DoraHacks well before the deadline.

| Time (WAT) | Step |
|---|---|
| Morning | Final fixes only; re-run Day 7 tests 7.1–7.6 |
| By 6:00 PM | **Submission freeze**: push final commit to \`main\` |
| Before 9:00 PM | Submit on DoraHacks: public repo URL, live Vercel URL, description, testnet hashes, optional demo video |

**Pass/Fail Verification Tests**

| # | Check | Expected |
|---|---|---|
| S.1 | \`git ls-remote origin main\` | final commit hash matches local \`git rev-parse HEAD\` |
| S.2 | \`npm run audit:secrets\` on the final commit | exit 0 |
| S.3 | DoraHacks submission page | BUIDL shows as submitted before 9:00 PM WAT |
