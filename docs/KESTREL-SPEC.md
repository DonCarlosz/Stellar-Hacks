# Kestrel: Pre-Sign Safety Checks for Stellar — Product & Wireframe Spec

**Hackathon:** Stellar Hacks: Full Orbit · **Repo:** [\`DonCarlosz/Stellar-Hacks\`](https://github.com/DonCarlosz/Stellar-Hacks) · **Deadline:** Tue Dec 29, 2026, 9:00 PM WAT
**Wireframe:** [\`kestrel-wireframe.html\`](./kestrel-wireframe.html) (standalone, offline, sample data) · **Hackathon rules:** [\`STELLAR-HACKS-GUIDE.md\`](./STELLAR-HACKS-GUIDE.md)

Kestrel is **one application with three guards** that inspect a classic Stellar transaction **before it is signed**:

| Guard | Moment it protects | What it does |
|---|---|---|
| **01 · ClaimBait** | Before you claim | Checks pending claimable balances for scam and lookalike assets, explains every flag, and builds one safe batch claim |
| **02 · PathAudit** | Before you swap | Compares every path-payment route at your exact size, drops fake or thin liquidity, executes, and records quoted vs. actual fill |
| **03 · SignerCheck** | Before you change signers | Simulates \`setOptions\` changes to signers, weights and thresholds, blocks lockouts, and builds a pre-signed recovery envelope |

---

## 1. Product thesis

**A pre-sign safety firewall for classic Stellar.** Most Stellar safety tooling looks at contracts (Soroban) or at agent payments. Kestrel targets the classic-layer traps that ordinary users and teams hit with their own wallets:

1. **Spam claimable balances** that trick people into opening trustlines to lookalike tokens and locking 0.5 XLM of reserve.
2. **Swaps through fake or thin liquidity**, where a quote looks great but the fill is far worse, or no route exists at size.
3. **Multisig \`setOptions\` mistakes** that can freeze a shared account's signer setup forever.

Every guard follows the same loop:

\`\`\`
read live state  →  check & explain  →  build unsigned XDR  →  show XDR inspector  →  sign (Freighter or testnet demo key)  →  submit  →  verify on-chain result
\`\`\`

### Why these three together

- **Same thesis:** each answers "is this safe to sign?" at a different moment (claim, swap, signer edit).
- **Same stack:** Horizon + \`@stellar/stellar-sdk\` + one XDR builder/decoder layer. **No Soroban**, so there is no contract deployment risk and the on-chain proof is a set of transaction hashes.
- **Same UI language:** verdict words in fixed columns (SAFE / REVIEW / SPAM, EXECUTABLE / THIN / ABSURD, OK / LOCKOUT) and an **XDR inspector strip** at the end of every guard.
- **Three verifiable transaction types** from one demo: a batch claim, a path payment, and a multisig \`setOptions\` change (plus the recovery envelope).
- **Built on our track record:** continues the safety-shield thinking of \`talvo\`, the firewall idea of \`nchedo\`, and the quoted-vs-actual audit idea of \`oja\`, rebuilt for Stellar as fresh work.

### Ideas deliberately left out

- **PoolPnL (AMM P&L / impermanent loss):** heavy historical accounting for a small LP audience; doesn't fit the pre-sign story.
- **ChannelRunner (parallel payouts):** B2B payroll operations; would make the product feel unfocused.
- Flooded categories: muxed/memo reconciliation, trustline cleanup tools, RWA exit tools, x402 paywalls, agent registries.

---

## 2. Wireframe overview

Open \`docs/kestrel-wireframe.html\` in any browser. It is a standalone prototype with **illustrative sample data** shaped like the mainnet patterns observed on Dec 22; it makes no live network calls.

### Visual direction

- A **light instrument-panel** look that continues \`nchedo\`'s crisp console style: white panels, steel hairlines, a left sentinel rail.
- **Space Grotesk** for headings, **JetBrains Mono** for data (amounts, addresses, XDR lines).
- Verdicts are short words in fixed columns, not colourful badges scattered around.
- Every guard ends in an **XDR inspector** strip showing exactly what will be signed.

### Shared layout

- **Top bar:** \`KESTREL\` wordmark, subtitle "PRE-SIGN SAFETY CHECKS · STELLAR · WIREFRAME", a **Mainnet / Testnet** network switch, an **Account** picker, and a pre-sign status ("ALL GUARDS READY").
  - Mainnet accounts: a sample account with spam claims, and a clean account with one USDC claim.
  - Testnet account: the seeded demo account.
  - Switching network resets the account, selection and built XDR.
- **Guard tabs:** \`01 CLAIMBAIT\`, \`02 PATHAUDIT\`, \`03 SIGNERCHECK\`.
- **Footer:** "WIREFRAME · SAMPLE DATA SHAPED LIKE OBSERVED MAINNET PATTERNS · NOT LIVE READS".

---

## 3. Screen-by-screen walkthrough

### 3.1 ClaimBait

1. **Pending claimable balances table.** Columns: INCLUDE (checkbox), ASSET, AMOUNT, ISSUER HOME DOMAIN, VERDICT, FORENSICS ("Why flagged").
   - Mainnet sample rows: \`USDC\` 250 (SAFE, Circle), \`SOL\` 4,812.55 (SPAM, \`sol-claim-airdrop.pages.dev\`), \`BFAB\` 18,000 (SPAM, \`bfab-rewards.vercel.app\`), \`WHARF\` 9,450.12 (SPAM, blocklisted, \`auth_required\`), \`XLM\` 1,500 (REVIEW, imitates native XLM).
   - Testnet sample rows: one seeded SAFE USDC and two seeded SPAM balances (SOL, WHARF).
2. **Why flagged drawer.** Shows issuer, home domain, stellar.toml result, StellarExpert blocklist status, issuer flags, and a **line-by-line list of reasons**, so every verdict is traceable. Example for SOL: lookalike ticker; free-hosting home domain; no stellar.toml; not on the blocklist (why a blocklist alone misses it); claiming needs a new trustline locking 0.5 XLM.
3. **Selection summary.** Count selected, number of operations, fee in stroops, and reserve delta (e.g. \`+0.5 XLM\` per new trustline).
4. **Optional cleanup.** "Also remove zero-balance trustlines of spam assets" adds \`changeTrust … limit=0\` **only** for spam assets whose trustline already exists with a zero balance.
5. **Build safe batch claim XDR.** The inspector shows: network passphrase, source account, each \`changeTrust\` (only when needed) followed by \`claimClaimableBalance\`, ops count, fee, reserve delta, and "unsigned · re-check sequence and 180 s timebounds before signing".

### 3.2 PathAudit

1. **Swap route audit · XLM → USDC.** Mode toggle **STRICT-SEND / STRICT-RECEIVE**, amount input, size presets **100**, **3,000**, **10,000**.
2. **Route comparator.** Each Horizon route with its path, output, price impact vs. mid-market, and a verdict:
   - 100 XLM: SDEX order book, AMM pool and multi-hop routes, all close to mid.
   - 3,000 XLM: banner "Thin liquidity on one route"; the multi-hop path loses about 38%.
   - 10,000 XLM: banner "Fake or thin liquidity detected"; an absurd quote from a near-empty pool and a route with no path are dropped, keeping the executable SDEX route.
3. **Execute & record audit receipt.** Builds the path payment with **destMin / sendMax set 1% from the audited quote**, so a worse fill fails instead of settling badly. If no executable route exists, signing is disabled.
4. **Quoted vs. actual fill receipts ledger.** Columns: #, Network, Mode, Size, Route, Quoted, Actual fill, Delta (bps), Tx hash. Reconciled from transaction operations and effects. "Clear receipts" resets it.
5. **XDR preview · path payment** showing the operation, amounts, limits, path and guard note.

### 3.3 SignerCheck

1. **Current account state** (read from \`/accounts/{id}\`): master weight, co-signer A, co-signer B, low / med / high thresholds.
2. **Proposed SetOptions** sliders (0–10 in the wireframe; protocol range is 0–255) with presets: **remove B, raise high**, **disable master key**, **no change**.
3. **Permission matrix.** For each permission level (low: AllowTrust, BumpSequence, ClaimClaimableBalance; medium: payments, path payments, changeTrust, offers; high: SetOptions, AccountMerge) shows the threshold and whether the combined signer weight reaches it, **current vs. after change**.
4. **Verdict callout:**
   - **LOCKOUT DETECTED.** Remaining weights add up to less than the high threshold; nobody could ever sign another SetOptions or account merge. Signing is blocked.
   - **Admin control narrows.** Recoverable, but no single pair of signers reaches high any more.
   - **No lockout.**
5. **XDR diff · SetOptions**, with \`~\` marking changed fields.
6. **Pre-signed recovery.** "Generate recovery XDR" builds an unsigned transaction that restores the current signer set, with a **\`minSeqNum\`** precondition so it stays valid after later transactions and cannot be replayed once used. Kestrel only builds the unsigned XDR; keys stay in the signers' wallets.

---

## 4. System architecture and data flow

\`\`\`
 ┌────────────────────┐  JSON   ┌──────────────────────────┐  enriched  ┌───────────────────────────┐
 │ React client       │ ──────► │ Express thin API         │ ─────────► │ Pure core engines         │
 │ 3 guard views      │         │ /api/claims /api/paths   │            │ claimbaitEngine           │
 │ XDR inspector      │ ◄────── │ /api/signers /api/receipt│ ◄───────── │ pathauditEngine           │
 │ Freighter button   │ verdicts│ /api/toml /api/blocklist │  verdicts  │ signercheckEngine         │
 └─────────┬──────────┘ + XDR   │ rate limit, TTL cache    │  + XDR     │ xdrBuilder                │
           │ unsigned XDR       └───────┬──────────┬───────┘            └───────────────────────────┘
           ▼                            │ reads    │ proxy (server-side only)
 ┌────────────────────┐                 ▼          ▼
 │ Signing            │         ┌────────────┐  ┌──────────────────────────────┐
 │ Freighter, or      │         │ Horizon    │  │ stellar.toml of issuer       │
 │ testnet demo key   │         │ mainnet /  │  │ home domains + StellarExpert │
 └─────────┬──────────┘         │ testnet    │  │ blocked-domains directory    │
           │ signed tx          └────────────┘  └──────────────────────────────┘
           ▼
        Horizon
\`\`\`

**Why a thin Express API:** issuer domains rarely send CORS headers, so \`stellar.toml\` must be fetched server-side. The server also caches the blocklist, applies timeouts and size caps, and keeps any future keys off the client. Horizon itself can be read from the browser, but routing reads through the server keeps caching and rate limiting in one place.

### Data sources

| Guard / need | Source |
|---|---|
| ClaimBait reads | \`GET /claimable_balances?claimant={id}\`, \`GET /accounts/{issuer}\` (home_domain, flags), \`GET /accounts/{id}\` (existing trustlines, reserves) |
| stellar.toml | \`https://{home_domain}/.well-known/stellar.toml\` through the Express proxy |
| Blocklist | \`https://api.stellar.expert/explorer/directory/blocked-domains\`, cached server-side |
| PathAudit reads | \`GET /paths/strict-send\`, \`GET /paths/strict-receive\`, \`GET /order_book\`, \`GET /liquidity_pools\`, \`GET /trades\`, \`GET /fee_stats\` |
| PathAudit proof | \`GET /transactions/{hash}/operations\` and \`GET /transactions/{hash}/effects\` for the real filled amount |
| SignerCheck reads | \`GET /accounts/{id}\` (signers, weights, thresholds, sequence number) |
| Network | Classic operations only on Protocol 30; no Soroban contracts; on-chain proof = transaction hashes |

---

## 5. Repo layout and stack

Stack matches \`nchedo\` and \`talvo\`: **plain JavaScript ESM, Vite 6, React 19, Tailwind 4, lucide-react, Express, concurrently for dev**.

\`\`\`text
Stellar-Hacks/
├── README.md                 what it does, who it is for, how to run, testnet tx hashes
├── AGENTS.md                 clean-clone run steps for judges
├── .env.example              HORIZON_URLS, PORT only; no secrets
├── package.json              dev, build, start, demo:testnet, test, audit:secrets
├── vite.config.js
├── render.yaml / vercel.json same deploy pattern as nchedo and talvo
├── index.html
├── docs/                     this spec, the hackathon guide, the wireframe
├── server/
│   ├── index.js              Express routes, static dist in production
│   ├── kestrel/              shared helpers in the style of nchedo's server/qelvo
│   │   ├── httpSecurity.js   headers, rate limiter, safe errors (reuse)
│   │   ├── cache.js          TTL cache for TOML and blocklist
│   │   ├── horizonClient.js  mainnet/testnet Horizon wrapper
│   │   ├── tomlProxy.js      server-side stellar.toml fetch and parse
│   │   └── blocklist.js      StellarExpert blocked domains
│   └── routes/               claims.js, paths.js, signers.js, receipt.js
├── core/                     pure, unit-testable, shared by server and scripts
│   ├── claimbaitEngine.js
│   ├── pathauditEngine.js
│   ├── signercheckEngine.js
│   └── xdrBuilder.js
├── src/
│   ├── App.jsx  main.jsx  index.css
│   ├── components/           TopBar, ClaimBaitView, ForensicsDrawer, PathAuditView,
│   │                         ReceiptTable, SignerCheckView, PermissionMatrix, XdrInspector
│   └── lib/                  api.js, freighter.js, router.js
├── scripts/
│   ├── seed-testnet.mjs      demo accounts, spam claimables, thin pool, multisig
│   ├── demo-testnet.mjs      runs the three guards on testnet and prints tx hashes
│   └── audit-secrets.js      same scanner as nchedo and talvo
└── test/                     node --test suites for the three core engines
\`\`\`

\`package.json\` (planned):

\`\`\`json
{
  "type": "module",
  "scripts": {
    "dev": "concurrently -k -n API,WEB -c blue,white \"node --watch server/index.js\" \"vite\"",
    "build": "vite build",
    "start": "node server/index.js",
    "demo:testnet": "node scripts/seed-testnet.mjs",
    "test": "node --test test/",
    "audit:secrets": "node scripts/audit-secrets.js"
  },
  "engines": { "node": ">=22.12.0" }
}
\`\`\`

**Dependencies:** \`@stellar/stellar-sdk\` (**17.5.0** is the current npm release on Dec 22 and needs Node 22.12+; the Resources tab lists 17.4.0 — pin whichever is installed and record it in the README), plus the React/Vite/Tailwind/Express set above. Freighter (now Varial) via its browser API or Stellar Wallets Kit.

**Secrets:** the testnet demo keypair, if used for the scripted demo, is generated at runtime by the seed script or read from a local \`.env\` that is git-ignored. Nothing secret goes in the repo. Extend \`audit-secrets.js\` to also flag Stellar secret seeds (\`S\` + 55 base32 chars).

---

## 6. Module specs

### 6.1 ClaimBait — pre-claim scam check

**Input:** an account ID and network. **Output:** each pending claimable balance with a verdict, reasons, trustline/reserve impact, and an unsigned batch claim transaction.

**Scoring signals**

| Signal | How it is checked | Score |
|---|---|---|
| Lookalike ticker | Normalize Unicode and case, then compare with a canonical list (USDC, EURC, AQUA, yXLM, XLM). Flag edit distance 1 or a native-asset name on a claimable balance | +35 |
| Free-hosting home domain | Issuer \`home_domain\` ends in \`pages.dev\`, \`vercel.app\`, \`netlify.app\`, \`workers.dev\` or \`github.io\` | +25 |
| stellar.toml missing | No TOML, timeout or fetch error through the proxy | +20 |
| TOML does not vouch | TOML loads but has no \`CURRENCIES\` entry for this code and issuer | +25 |
| Issuer mismatch | TOML lists the code with a different issuer | +40 |
| StellarExpert blocklist | Issuer home domain is on the blocked-domains directory | +40 |
| Issuer authorization flags | \`auth_required\` or \`auth_revocable\` set by an unknown issuer | +10 |
| Canonical issuer match | Code and issuer match the canonical list and the TOML vouches | force SAFE |

**Verdicts:** 0–19 **SAFE**, 20–44 **REVIEW**, 45+ **SPAM**. Every point added appears as a line in the Why Flagged drawer.

**Batch claim building**

- For each selected balance: add \`changeTrust\` for the asset if the account has no trustline, then \`claimClaimableBalance\`.
- Default selection: SAFE only. REVIEW and SPAM require an explicit opt-in with the reasons shown.
- Show ops count, fee (ops × base fee, raised from \`/fee_stats\` if needed) and reserve delta.
- Timebounds (e.g. 180 s) and a fresh sequence number are set right before signing.

**Edge cases**

| Case | Handling |
|---|---|
| **Stellar has no reject operation for a claimable balance** | "Reject" means **leaving it unclaimed**. Offer \`changeTrust\` with limit 0 only when the trustline already exists and holds none of the asset; otherwise show "leave unclaimed" |
| Claim predicate not yet valid or expired | Read \`claimants[].predicate\` and disable selection outside the valid window |
| Account lacks the trustline and spare reserve | Compute spendable XLM from balance, subentries, sponsoring and selling liabilities; block the batch before it fails on low reserve |
| More than 100 operations | Split into several transactions, each under the limit |
| TOML fetch slow or hostile | Server timeout of 4 s, 64 KB cap, refuse redirects to private addresses, cache the result |
| Issuer has no \`home_domain\` | Treat as a missing TOML, never as proof of safety |
| Legitimate regulated asset with clawback enabled | A canonical issuer match overrides flag points, as with USDC |

### 6.2 PathAudit — swap route and execution audit

**Input:** source asset, destination asset, amount, mode (strict-send or strict-receive). **Output:** ranked routes with impact and warnings, the best executable route, an unsigned path payment with protective limits, and after execution a receipt comparing quoted vs. actual.

**Math**

| Measure | Formula |
|---|---|
| Effective rate, strict-send | \`destination_amount / source_amount\` |
| Effective rate, strict-receive | \`destination_amount / source_amount\`, so routes compare in the same direction |
| Price impact | \`(mid_rate − effective_rate) / mid_rate\`, as a percent |
| Absurd quote guard | Reject a route whose effective rate beats mid-market by more than 5% |
| Zero route | An empty \`records\` array means no route; show it, never hide it |
| Thin depth | Walk \`/order_book\` levels for the size; flag when cumulative depth covers less than the full amount |
| Execution delta | \`(actual − quoted) / quoted × 10,000\` in basis points for strict-send, sign flipped for strict-receive, so negative always means worse than quoted |

- Mid-market rate comes from the order book of the direct pair (best bid/ask midpoint), falling back to pool reserves when the book is empty.
- Routes with impact ≥ 10%, absurd quotes, or no path are marked non-executable and excluded from "best".
- **Actual fill** comes from the submitted transaction: for strict-send, the destination amount in the path payment operation result; for strict-receive, the source amount sent. Cross-check with \`account_credited\` and \`account_debited\` effects.
- Receipts are stored locally (and optionally server-side in memory) and shown in the ledger with the tx hash linked to a block explorer.

**Edge cases**

| Case | Handling |
|---|---|
| Quote moves before the ledger closes | Set \`destMin\` or \`sendMax\` 1% from the audited quote; record a tripped limit as a receipt too |
| Destination lacks the trustline | Check before building and offer the \`changeTrust\` step explicitly |
| Path hops through other assets | Hops need no trustline; only the source and destination assets do |
| Fee surge | Read \`/fee_stats\` p90 and set the max fee per operation from it |
| Bad sequence after a retry | Reload the account sequence before rebuilding |

### 6.3 SignerCheck — multisig lockout simulator

**Input:** account ID, and a proposed set of signer weights and thresholds (or the \`setOptions\` operations from a pasted XDR). **Output:** permission matrix before/after, verdict, XDR diff, unsigned \`setOptions\` transaction, and an optional unsigned recovery envelope.

**Rules**

| Rule | Detail |
|---|---|
| Threshold levels | Low: AllowTrust, BumpSequence, ClaimClaimableBalance. Medium: payments, path payments, changeTrust, offers and other operations. High: SetOptions and AccountMerge |
| Signature weight | Sum the weights of the distinct signers on the transaction, counting the master key by \`master_weight\`; valid when the sum is at least the threshold |
| Removing a signer | \`SetOptions\` with that signer at weight 0 |
| Master key weight 0 | Master key disabled; lockout if the other signers cannot reach the high threshold |
| Lockout test | After applying the proposed change, the total weight of all remaining signers is below the new high threshold |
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

### 6.4 Shared XDR layer

- \`xdrBuilder.js\` builds every transaction and decodes any XDR into human-readable lines for the inspector (network, source, sequence, timebounds, preconditions, each operation with fields).
- The inspector marks the transaction **UNSIGNED** until signed and shows the resulting **tx hash** with an explorer link after submission.
- Paste-XDR mode: decode an externally built transaction and run the relevant guard on it (stretch goal if time allows).

---

## 7. Testnet proof harness

\`npm run demo:testnet\` should let a judge reproduce the on-chain proof with no secrets:

1. Create and fund demo accounts with Friendbot: claimant, legitimate issuer, two spam issuers, swap counterparty / pool LP, multisig co-signers.
2. **ClaimBait:** issue demo assets, create claimable balances to the claimant (one SAFE, two SPAM lookalikes), run the scan, submit the safe batch claim. Print the tx hash.
3. **PathAudit:** create demo order book offers and a thin pool, run route comparison at small and large sizes, execute a path payment with \`destMin\`, reconcile the fill. Print the tx hash and quoted vs. actual.
4. **SignerCheck:** configure a multisig account, build the pre-signed recovery envelope, simulate a lockout proposal (blocked, not submitted), submit a safe \`setOptions\` change. Print tx hashes.
5. Print a summary table of all hashes for the README.

Testnet has less liquidity and asset variety than mainnet, so the seed script creates the conditions deliberately; the README should say so.

---

## 8. Judge-proofing checklist (mapped to the 100-point rubric)

Status as of Tue Dec 22: nothing is built yet.

| Rubric item | What earns it | Kestrel proof |
|---|---|---|
| **Working product, 30 pts and tiebreaker** | Judges clone, run and verify on-chain references | \`npm run dev\` starts it; \`npm run demo:testnet\` prints real testnet hashes for a batch claim, a path payment and a multisig change, copied into the README |
| **Innovation, 25 pts** | New for Stellar or a real twist | Pre-sign checks across claims, swaps and signer edits, with quoted-vs-actual receipts and a \`minSeqNum\` recovery envelope |
| **Market fit, 25 pts** | Clear user and real utility | Anyone receiving spam claimable balances, swappers on thin assets, teams running multisig treasuries |
| **Code quality, 20 pts** | Another dev can trust and build on it | Pure core engines with \`node --test\` suites, zero-secrets \`.env.example\`, the \`audit:secrets\` script, \`AGENTS.md\` run steps |

Extra checks before submitting:

- [ ] Clean clone on a fresh directory, following only \`AGENTS.md\`.
- [ ] Every README claim is demonstrable; mocked or unfinished parts are disclosed.
- [ ] Reused patterns from \`nchedo\` / \`talvo\` disclosed (fresh-work rule: only work from Dec 14–29 is scored).
- [ ] Mobile layout pass; error states for Horizon outages and unfunded accounts.
- [ ] No secrets in git history; \`npm run audit:secrets\` passes.

---

## 9. Day-by-day build schedule (Dec 22 – Dec 29)

All times WAT. Hard deadline **Tue Dec 29, 9:00 PM**. All three guards are built to be rock solid.

| Day | Date | Plan |
|---|---|---|
| Day 1 | Tue Dec 22, afternoon and evening | Scaffold Vite, React and Express like \`nchedo\`; install the Stellar SDK; Horizon client; core engine interfaces and their tests |
| Day 2 | Wed Dec 23 | ClaimBait engine, TOML proxy, blocklist cache, claimable balance table, Why Flagged drawer, batch claim XDR |
| Day 3 | Thu Dec 24 | PathAudit routes for strict-send and strict-receive, order book and pool depth checks, absurd-quote guard, swap build with destMin and sendMax |
| Day 4 | Fri Dec 25 | Receipt reconciliation from operations and effects; SignerCheck simulation, permission matrix, lockout test, recovery envelope with minSeqNum |
| Day 5 | Sat Dec 26 | Freighter signing, testnet demo signer, seed-testnet script for spam claims, a thin pool and a multisig account; XDR inspector across all guards |
| Day 6 | Sun Dec 27 | Edge cases from each module, unit tests, instrument-panel UI polish, Render deploy, mobile pass |
| Day 7 | Mon Dec 28 | Clean-clone test on a fresh setup following only \`AGENTS.md\`; README with screenshots and testnet hashes; run \`audit:secrets\` |
| Submit | Tue Dec 29 | Final fixes in the morning, **submission freeze at 6:00 PM**, submit the BUIDL on DoraHacks with a 3-hour buffer before 9:00 PM |
