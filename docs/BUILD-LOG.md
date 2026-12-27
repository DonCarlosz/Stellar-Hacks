# Kestrel build log

Per-day record of every verification command and its result (PASS / FAIL / BLOCKED), as required by [`AGENTS.md`](../AGENTS.md).

## Day 1 · Tue Dec 22, 2026: Scaffold and foundations

Environment: Node `v24.24.0`, npm `11.21.2`. Run by the Grok Bot executor.

| # | Command / check | Expected | Actual | Result |
|---|---|---|---|---|
| 1.1 | `node -v` | `v22.12.0` or newer | `v24.24.0` | PASS |
| 1.2 | `npm install && npm run build` | exits 0, creates `dist/` | build exit 0, `dist/` created | PASS |
| 1.3 | `npm ls @stellar/stellar-sdk` | `@stellar/stellar-sdk@17.5.0` | `@stellar/stellar-sdk@17.5.0` | PASS |
| 1.4 | `npm run dev` | API on 8787 and Vite on 5173 without errors | `API dev server listening on http://localhost:8787`, `VITE v6.4.6 ready`, no errors | PASS |
| 1.5 | `curl -s http://localhost:8787/api/health \| jq .ok,.service` | `true`, `"kestrel"` | `true`, `"kestrel"` | PASS |
| 1.6 | `curl -s http://localhost:5173/api/health \| jq .runtime` | `"local"` | `"local"` | PASS |
| 1.7 | `curl -s -i "http://localhost:8787/api/toml?domain=centre.io"` | `HTTP/1.1 200`; `found` true; USDC issuer `GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN` | `HTTP/1.1 200 OK`; `true`; USDC with that issuer | PASS |
| 1.8 | `/api/toml` without domain; `?domain=localhost` | `400`; `"INVALID_DOMAIN"` | `400`; `"INVALID_DOMAIN"` | PASS |
| 1.9 | `/api/toml?domain=example.invalid` | `false`; a reason such as `"FETCH_ERROR"` (200) | `false`; `"FETCH_ERROR"` | PASS |
| 1.10 | `time curl -s "/api/toml?domain=10.255.255.1" \| jq .reason` | within ~4 s; `"BLOCKED"`/`"TIMEOUT"`/`"FETCH_ERROR"` | `"BLOCKED"` in 0.006 s | PASS |
| 1.11 | `/api/blocklist` headers and `jq .count` | `cache-control: s-maxage=3600, stale-while-revalidate=86400`; count > 0 | header matches; count `1479`, `complete: true` | PASS |
| 1.12 | `curl -X POST http://localhost:8787/api/health` | `405` | `405` | PASS |
| 1.13 | `npm test` | all pass, incl. handler tests importing `api/*.js` with mock req/res | 23 tests, 23 pass, 0 fail | PASS |
| 1.14 | `npm run audit:secrets; echo $?` | clean result and `0` | `audit-secrets: clean ...`, `0` | PASS |
| 1.15 | fake `S`+`A`×55 seed in `leak-test.txt`, `git add -N`, audit | reports a Stellar secret seed, `exit=1` | `Stellar secret seed in leak-test.txt:1`, `exit=1`; file removed | PASS |
| 1.16 | `touch .env.test && git add -f .env.test`, audit | reports a tracked `.env*` file, `exit=1` | `tracked .env* file: .env.test`, `exit=1`; file removed | PASS |
| 1.17 | `git ls-files \| grep -E '(^\|/)\.env'`; `ls render.yaml` | no grep output; `render.yaml` does not exist | no output; `No such file or directory` | PASS |
| 1.18 | UI: open `http://localhost:5173` in headless Chrome | light top bar with `KESTREL`, Mainnet/Testnet switch, account input, tabs `01 CLAIMBAIT`, `02 PATHAUDIT`, `03 SIGNERCHECK`; switching tabs changes the panel | all elements present; white top bar on light grid background; clicking each tab showed its own panel (claim / path / signer); network switch works; zero console or page errors | PASS |

**Day 1 result: 18 / 18 PASS.**

### Notes and deviations

- `npm test` runs `node --test "test/**/*.test.js"` instead of the spec's `node --test test/`, because Node 24 treats the `test/` argument as a module path and fails with `Cannot find module`. The spec's command was written for Node 22.
- `@vitejs/plugin-react` is pinned to `^5.2.0`; version 6 requires Vite 8, which conflicts with the spec's Vite 6.
- Fonts (Space Grotesk, DM Sans, JetBrains Mono) are bundled locally with `@fontsource/*`; no runtime font CDN.
- Private IP literals such as `10.255.255.1` pass domain syntax validation and are then refused by the SSRF guard with `200 { found: false, reason: "BLOCKED" }`, as test 1.10 expects. `localhost` (no dot) is rejected with `400 INVALID_DOMAIN`.
- The build sandbox resolves DNS through `198.18.0.0/15`, so that benchmark range is not treated as private by the SSRF guard; all ranges listed in spec section 7.2 are blocked.
- `scripts/audit-secrets.js` also fails if any `.env*` file exists untracked in the working tree, and if `render.yaml` exists.
- Core engines: `src/core/horizon.js` is fully implemented; `claimbait.js`, `pathaudit.js`, `signercheck.js` and `xdr.js` export every function in spec section 8. Helpers are implemented (`normalizeBalanceId`, `toStroops`, `fromStroops`, `midRate`, `readSignerState`, `decodeTx`); the remaining functions throw `"not implemented: <name> (Day N)"` until their scheduled day.

## Day 2 · Tue Dec 22, 2026: ClaimBait end to end

Environment: Node `v24.24.0`. Run by the Grok Bot executor (ahead of the Wed Dec 23 slot).

| # | Command / check | Expected | Actual | Result |
|---|---|---|---|---|
| 2.1 | `node --test test/claimbait.test.js` | passes; canonical USDC → SAFE; lookalike SOL on `*.pages.dev` with no TOML → SPAM; TOML issuer mismatch → SPAM; blocklisted domain → SPAM; claimable "XLM" token → REVIEW; predicate expired → `claimable: false` | 24 tests, 24 pass, 0 fail; all six required cases present, plus lookalike/homoglyph, native XLM, pool share, no home_domain, TOML does not vouch, blocklist unavailable, predicates, sorting, batch planning, cleanup, low reserve and >100-op split cases | PASS |
| 2.2 | `node --test test/xdr-claim.test.js` | passes; `changeTrust` (only for missing trustlines) then `claimClaimableBalance`, 180 s timebounds, no signatures | 7 tests, 7 pass, 0 fail; decoded order `changeTrust, claimClaimableBalance, changeTrust, claimClaimableBalance`; existing trustline → claim only; cleanup adds `changeTrust` limit 0; window exactly 180 s; signatures 0; split parts get consecutive sequences | PASS |
| 2.3 | `node -e 'import("./src/core/claimbait.js").then(m=>console.log(Object.keys(m).sort().join(",")))'` | includes `evaluateClaimables,normalizeBalanceId,planBatchClaim,scoreClaimableBalance` | all four present (plus helpers) | PASS |
| 2.4 | `curl -s "https://horizon.stellar.org/claimable_balances?claimant=GADZVWQUUKIGM2IERDMG7NKG7MMFQH2XQ5TESHBJCUHIUXNPAECS3UGN&limit=5" \| jq '._embedded.records \| length'` | a number | `5`; this account was used for the UI checks (10 pending balances: 2 SPAM, 3 REVIEW, 5 SAFE) | PASS |
| 2.5 | UI: paste a mainnet account with pending claimable balances | table lists each balance with asset, amount, issuer home domain and verdict SAFE / REVIEW / SPAM | headless Chrome, live mainnet: 10 rows with columns INCLUDE, ASSET, AMOUNT, ISSUER HOME DOMAIN, VERDICT, FORENSICS; verdicts SPAM / REVIEW / SAFE shown; the 4 claimable SAFE rows pre-selected; expired-predicate rows show the reason and a disabled checkbox | PASS |
| 2.6 | UI: click "Why flagged" on a SPAM row | drawer shows issuer, home domain, stellar.toml result, blocklist status, flags and one line per scoring reason | XLM (SPAM, score 65) drawer shows issuer `GDLMZP…EDKG`, home domain `dk-gold.com`, stellar.toml ✗ FETCH_ERROR, StellarExpert "Not listed", flags `auth_revocable, auth_clawback_enabled`, trustline, reserve +0.5 XLM, claim window, score, and one line per reason with points (+35 lookalike native XLM, +20 TOML missing, +10 auth flags) plus notes | PASS |
| 2.7 | UI: select rows, toggle cleanup, click "Build safe batch claim XDR" | summary counts update; inspector shows `UNSIGNED`, network passphrase, source, operations, ops count, fee and reserve delta | selecting claimable SPAM USDY: 4 → 5 selected, 8 → 10 ops, fee 800 → 1000 stroops, reserve +2.0 → +2.5 XLM, "1 SPAM SELECTED" and warning "USDY is SPAM and was explicitly selected"; deselect restores; cleanup toggle shows "No zero-balance spam trustlines to remove…"; after Build the inspector state is `UNSIGNED` and shows passphrase, source, sequence, 180 s timebounds, each operation, ops 8, fee 800 stroops, reserve delta +2.0000000 XLM, signatures 0, left-unclaimed note, tx hash and base64 XDR; changing selection/cleanup resets the inspector to NOT BUILT. This account has only 0.53 spendable XLM, so the low-reserve blocker is shown in red (expected engine behaviour) | PASS |
| 2.8 | UI: account with no pending balances / invalid account / unfunded account | clear empty or error message, no crash | no pending (`GAAPBFQT…YHMH`): "No pending claimable balances for this account on mainnet."; invalid `GNOTAVALIDKEY`: "Not a valid Stellar public key (G...)."; unfunded `GDDQZ7JN…6ULE`: "This account does not exist on mainnet (not funded)…"; no page errors. Testnet: same mainnet account → unfunded message; `GAZKNJDY…SL2X` → 1 row (testnet USDC, SPAM because the testnet issuer is not Circle's) | PASS |
| 2.9 | `npm test` and `npm run build` | all pass | 54 tests, 54 pass, 0 fail; build exit 0 | PASS |
| 2.10 | `npm run audit:secrets` | exit 0 | `audit-secrets: clean. Scanned 34 tracked files plus dist/. No .env* files…`, exit 0; no `.env*` or `render.yaml` | PASS |

**Day 2 result: 10 / 10 PASS.**

### Notes and deviations

- Canonical issuers: Circle USDC, Circle EURC and Aquarius AQUA (verified against their `stellar.toml` files). Canonical tickers for lookalike checks: USDC, EURC, AQUA, yXLM, XLM. Lookalike = edit distance 1 after NFKC/upper-case/confusable folding, a homoglyph spelling of a canonical ticker, or a credit asset named XLM. Exact canonical tickers are never lookalikes.
- Issuer authorization flags (+10) include `auth_clawback_enabled` alongside `auth_required` / `auth_revocable`; canonical issuers are exempt (USDC-style clawback).
- The "TOML issuer mismatch → SPAM" fixture combines the mismatch (+40) with `auth_revocable` on an unknown issuer (+10) = 50; mismatch alone is 40 (REVIEW) under the spec weights.
- Native XLM claimable balances are SAFE (no trustline, no issuer). Liquidity-pool-share balances are REVIEW "Pool share asset, not scored as a token" and get no trustline.
- Timebounds are set explicitly to `[now, now + 180 s]` so the validity window is exactly 180 s.
- TopBar now passes invalid account text through so ClaimBait can show the invalid-account message (previously invalid text was not committed and the panel stayed idle).
- The browser logs a "Failed to load resource: 404" console message for Horizon requests that legitimately return 404 (unfunded account, issuer account not found). These are expected network responses handled by the app, not app errors; no page errors occurred.
- `src/lib/claimbaitScan.js` (not in the Day 2 file list) orchestrates the live reads (Horizon, `/api/toml`, `/api/blocklist`) so `src/core/claimbait.js` stays pure. `describeTx` was implemented on Day 2 because the Day 2 file list includes it.

## Day 3 · Tue Dec 22, 2026: PathAudit routes and swap building

Environment: Node `v24.24.0`. Run by the Grok Bot executor (ahead of the Thu Dec 24 slot).

| # | Command / check | Expected | Actual | Result |
|---|---|---|---|---|
| 3.1 | `node --test test/pathaudit.test.js` | passes; fixtures cover: normal routes ranked by output; thin route → `THIN`; route beating mid by > 5% → `ABSURD`; empty records → `noRoute: true`; strict-receive impact computed in the same direction | 19 tests, 19 pass, 0 fail. Live mainnet snapshots in `test/fixtures/pathaudit/` (order book, XLM/USDC pool, strict-send 100 / 3,000 / 10,000 / 300,000, strict-receive 10, obscure ZZZZ no-route). Normal routes ranked by output with one BEST; impact ≥ 10% → THIN and kept visible; beating mid by > 5% → ABSURD (exactly 5% not absurd), never chosen as best; zero output → ABSURD; empty records → `noRoute: true`, `best: null`, "No route found" banner; strict-receive: paying more XLM than mid implies gives positive impact, paying far less → ABSURD; live strict-receive 10 USDC flags Horizon path XLM → SGB → AQUA → USDC (33.1 XLM in) as ABSURD. Plus depth walk, partial SDEX fill, AMM quote, applyLimit rounding, all-rejected and no-mid cases | PASS |
| 3.2 | `node --test test/xdr-path.test.js` | passes; strict-send XDR has `pathPaymentStrictSend` with `destMin` = 99% of quote; strict-receive XDR has `pathPaymentStrictReceive` with `sendMax` = 101% of quote; path equals the chosen route hops | 6 tests, 6 pass, 0 fail; destMin 10.9773558 for quote 11.0882382; sendMax 91.0873730 for quote 90.1855178; hops preserved in order; 180 s window; signatures 0; optional changeTrust prepended; inspector lines checked; invalid inputs rejected | PASS |
| 3.3 | `curl -s "https://horizon.stellar.org/paths/strict-send?source_asset_type=native&source_amount=100&destination_assets=USDC:GA5Z…KZVN" \| jq '._embedded.records \| length'` | a number (compare with what the UI lists for 100 XLM) | `1`; the UI lists that 1 Horizon path plus the direct SDEX order-book quote and the direct AMM pool quote (3 routes), and the depth line says "Horizon returned 1 path(s)" | PASS |
| 3.4 | UI: PathAudit, strict-send, 100 XLM → USDC | route table lists live routes with path, output, impact and verdict; one route marked BEST | headless Chrome, live mainnet: 3 route cards and a table (#, ROUTE, PATH, XLM IN, USDC OUT, RATE, IMPACT VS MID, VERDICT): Horizon best path · direct 11.0996054 USDC, impact 0.03%, BEST; SDEX order book 11.0961, 0.06–0.07%, EXECUTABLE; AMM pool 11.0882382, 0.13%, EXECUTABLE. Banner "LIQUIDITY OK". destMin 10.9886093 (1% below quote). With account `GA222A4L…MIFY` (has USDC trustline) Build swap XDR produced UNSIGNED `pathPaymentStrictSend sendAmount=100.0000000 XLM destMin=10.9886093`, 180 s window, signatures 0. With account `GA2CET3J…LINYWH` (no USDC trustline) building was blocked until "Add changeTrust" was ticked; the XDR then had `changeTrust` + `pathPaymentStrictSend` | PASS |
| 3.5 | UI: switch to strict-receive and enter 10 USDC | routes show required source amounts; limits label shows `sendMax` | switched to STRICT-RECEIVE (presets become 10 / 300 / 1,000), amount 10: cards show "XLM in" (90.0932921 BEST, 90.1192445, 90.1855179) and the ABSURD XLM → SGB → AQUA → USDC route at 33.1110975 XLM in (impact −63.23%) with the red "FAKE / THIN LIQUIDITY" banner; summary label `sendMax: 90.9942251`; built XDR `pathPaymentStrictReceive destAmount=10.0000000 USDC sendMax=90.9942251 XLM`; tolerance 2% → sendMax 91.8951580 | PASS |
| 3.6 | UI: presets 100 / 3,000 / 10,000 | route list refreshes for each size; banners reflect computed results | 3,000 → 332.7620377 / 332.5009054 / 332.4875263 USDC, LIQUIDITY OK; 10,000 → 1,108.8071372 / 1,107.3786667 / 1,107.1614448 USDC, LIQUIDITY OK; 100 → refreshed again. Extra: 300,000 XLM → warning banner "THIN LIQUIDITY", SDEX order book THIN (partial fill, book covers ~72.7%) | PASS |
| 3.7 | UI: choose a pair with no route (e.g. an obscure asset with no liquidity) | "no route" message shown, build/sign disabled | XLM → ZZZZ:`GA5BUT4S…4RN`: red banner "NO ROUTE: No route found for this size…", "No routes to compare for 100 XLM (XLM → ZZZZ) on mainnet.", chosen route "none executable", Build swap XDR and Execute disabled, inspector notes no executable route. Invalid amount "abc" → "Amount must be a positive number with up to 7 decimals"; bad issuer → invalid issuer message | PASS |
| 3.8 | `npm test` and `npm run build` | all pass | 79 tests, 79 pass, 0 fail; build exit 0 | PASS |
| 3.9 | `npm run audit:secrets` | exit 0 | `audit-secrets: clean…`, exit 0; no `.env*` or `render.yaml` | PASS |

**Day 3 result: 9 / 9 PASS.**

UI: headless Chrome at 1440×900, zero console errors and zero page errors across PathAudit mainnet, strict-receive, no-route, invalid input, changeTrust and testnet flows; ClaimBait still renders its rows.

### Notes and deviations

- Horizon currently returns only its single best path for XLM → USDC. To give a real comparison, the route list also includes two direct venue quotes computed from live data: the SDEX order-book walk (bids of `/order_book`) and the constant-product AMM quote from the direct pool (`/liquidity_pools?reserves=…`, `getLiquidityPools` added to `src/core/horizon.js`). Duplicates (same hops and same amounts) are merged. Horizon paths are never dropped.
- Thin depth: a direct route is marked THIN for order-book depth shortfall only when it relies on the book (the SDEX-only quote, or no mid reference). A Horizon/AMM direct route that still fills close to mid is filled by pool liquidity and only gets a note. When the book cannot cover the size, the partial SDEX fill is shown as a THIN route instead of being hidden.
- Mid-market = direct order book best bid/ask midpoint, falling back to the pool reserve ratio when the book is empty.
- Strict-receive impact compares source cost with the cost at mid, so positive always means worse (spec 9.2).
- `applyLimit`: destMin rounded down, sendMax rounded up, to 7 decimals. Default tolerance 100 bps; the UI slippage tolerance field changes it.
- Fee per operation = `/fee_stats` p90 (minimum 100), per spec 9.2.
- Testnet default destination is USDC `GCA2TR2NZEZM5DP5K7IHR5GJFMMNLBKZG4VEIZOYZ2ACFBU4NKNTC6S6` (has an XLM pool) until the Day 5 seed script records a demo USDC issuer in `testnet-proof.json`.
- `src/lib/pathauditScan.js` (not in the Day 3 file list) performs the live reads so `src/core/pathaudit.js` stays pure, mirroring `src/lib/claimbaitScan.js`.
- "Execute & record audit receipt" and the receipts ledger stay disabled/placeholder until Days 4–5 (receipts, signing).
- Account sequence is reloaded from Horizon right before building the swap XDR.

## Day 4 · Tue Dec 22, 2026: PathAudit receipts and SignerCheck

Environment: Node `v24.24.0`. Run by the Grok Bot executor (ahead of the Fri Dec 25 slot).

| # | Command / check | Expected | Actual | Result |
|---|---|---|---|---|
| 4.1 | `node --test test/receipts.test.js` | passes; strict-send worse fill → negative `deltaBps`; strict-receive sign flipped; failed tx → `FAILED_LIMIT`/`FAILED`; ops vs effects mismatch → `crossCheckOk: false` | 12 tests, 12 pass, 0 fail. Fixtures are live Horizon snapshots in `test/fixtures/receipts/`: testnet strict-send filled (USDC → XLM, quoted 720 vs actual 715.9621470 → −56 bps; quoted 700 → positive), testnet strict-receive filled (actual = source sent 2.3445602; quoted 2.3 → −194 bps, quoted 2.4 → positive), mainnet strict-send `under_destmin` → `FAILED_LIMIT`, mainnet strict-receive `over_sendmax` → `FAILED_LIMIT`, mainnet `too_few_offers` → `FAILED`, failed receipts have `actual: null`. Effects cross-check agrees on filled receipts (account_credited for strict-send, account_debited for strict-receive) and returns `crossCheckOk: false` when an effect amount is altered or effects are missing. Plus mode inference, non-path-payment transaction → `NOT_PATH_PAYMENT`, invalid quoted rejected, and the per-network `localStorage` ledger (newest first, same hash replaced, clear) | PASS |
| 4.2 | `node --test test/signercheck.test.js` | passes; cases: remove B and raise high above remaining weight → `LOCKOUT`, `signingAllowed: false`; disable master with no other signer reaching high → `LOCKOUT`; no change → `OK`; pair can no longer reach high → `NARROWED`; preauth/hash(x) signer excluded from totals; multiple SetOptions simulated in order | 16 tests, 16 pass, 0 fail. Live multisig fixtures in `test/fixtures/signercheck/` (testnet 2-of-2 `GDZRAF…2IYT`, testnet 1-of-2, mainnet `GB6M33…EDVX` with master weight 0). Remove co-signer + high 3 → `LOCKOUT`, `signingAllowed: false`, total 1 < 3; master 1 → 0 with no other signer → `LOCKOUT` (and not a lockout when a co-signer still reaches high); no change → `OK`; 4 signers of weight 1 with high raised 2 → 3 → `NARROWED`; hash(x) and preauth signers excluded (total 1, high 2 unreachable); three/four changes applied in order, order changes the result; plus no mutation, 0–255 validation, threshold 0 reachable, diff/`changesFromProposal`, payments-blocked and `AUTH_IMMUTABLE` warnings, `parseSetOptionsXdr`, `recoveryChanges` | PASS |
| 4.3 | `node --test test/xdr-signer.test.js` | passes; recovery XDR decodes with `minSeqNum` = current sequence and `seqNum` > `minSeqNum`; proposal XDR contains the expected `setOptions` fields | 5 tests, 5 pass, 0 fail. Proposal: `setOptions signer=B weight=0 (removes signer)` then `setOptions masterWeight=2 lowThreshold=1 medThreshold=2 highThreshold=4`, sequence 501 from 500, 180 s window, signatures 0. Recovery: `minSeqNum` 123456789 = current sequence, `seqNum` 124456789 (current + 1,000,000), signatures 0, no timebounds, restores masterWeight 1, thresholds 1/2/3 and signers A=1, B=2; with a proposed after-state that removed B and added C, recovery restores B and sets C weight 0; invalid window rejected | PASS |
| 4.4 | UI: SignerCheck with any mainnet multisig account (or a known multisig account) | current state and permission matrix are displayed | headless Chrome, mainnet `GB6M33KMMTBPJWIADNVGJWOVOITQQBDUQFJLVF6V4KUSOWWNGMOXEDVX`: current state lists Master key (weight 0, disabled) and co-signers A 10, B 20, C 10 with keys and types, low/med/high 20/20/20, AUTH_IMMUTABLE not set, sequence; permission matrix shows Low/Medium/High threshold 20, current and after ✓ reachable, total usable weight 40, two heaviest 30 ✓ reaches high; verdict NO LOCKOUT. Also checked: no account → sample multisig button; invalid key → "Not a valid Stellar public key (G...)"; unfunded `GDJWBAPY…ZIUR` → "This account does not exist on mainnet (not funded)"; testnet `GDZRAF…2IYT` loads master 1 + co-signer 1, thresholds 2 | PASS |
| 4.5 | UI: preset "remove last co-signer, raise high" on a 1-of-2 style setup where it locks | red **LOCKOUT DETECTED** callout, signing blocked | testnet `GDZRAF…2IYT` (master 1, co-signer 1, high 2): preset sets co-signer A to 0 → red **LOCKOUT DETECTED**: "remaining signer weights add up to 1, below the high threshold of 2 … Signing is blocked."; matrix after: all three levels ✗ not reachable, total 2 → 1; diff `~ signer GADYF…3A6U: 1 -> 0 (removed)`, "> verdict: BLOCK (lockout) · signing disabled"; Build setOptions XDR and Sign setOptions disabled; message "LOCKOUT DETECTED: building and signing this setOptions change is blocked." Mainnet preset also locks (removes C, high 20 → 31, total 30). Raising mainnet high to 35 → amber ADMIN CONTROL NARROWS (`NARROWED`). Pasting a setOptions XDR that removes the co-signer → LOCKOUT; garbage XDR → decode error. Safe change (master 1 → 2) → NO LOCKOUT, Build enabled, UNSIGNED setOptions XDR with 180 s window, signatures 0. Screenshot: `/workspace/stellar-full-orbit/kestrel-day4-ui.png` | PASS |
| 4.6 | UI: "Generate recovery XDR" | inspector shows unsigned recovery envelope with `minSeqNum` precondition | clicked while the lockout proposal was shown: recovery inspector state `UNSIGNED`; meta minSeqNum 27426196568408065, seqNum 27426196569408065 (current + 1,000,000); inspector lines: `> sequence: 27426196569408065`, `> preconditions: minSeqNum 27426196568408065 · seqNum 27426196569408065 (valid while 27426196568408065 <= account sequence < 27426196569408065; …)`, `1. setOptions masterWeight=1 lowThreshold=2 medThreshold=2 highThreshold=2`, `2. setOptions signer=GADYF2SC…3A6U weight=1`, signatures 0, `> unsigned recovery envelope …`, hash and base64 XDR | PASS |
| 4.7 | UI: PathAudit "Reconcile tx hash" with a real testnet path payment hash | receipt row with quoted, actual, delta bps and hash link | testnet strict-send `0b4011facc3845f83f125bd62925443d614d97e1e2f26e95ae0f59c215ea681e`, quoted 720 → row `1 · testnet · strict-send · 179.89 · USDC -> XLM · 720 · 715.962147 · −56 · FILLED · 0b4011fa…ea681e`, link `https://stellar.expert/explorer/testnet/tx/0b4011fa…`; note: fee paid 200 stroops, 2026-12-22 15:07:07 UTC, effects cross-check agrees. Testnet strict-receive `1b01e217…3de1`, quoted 2.3 → actual 2.3445602, −194 bps. Mainnet `0cfd7bc5…` → `FAILED · LIMIT`, `d51401bf…` → `FAILED`. Bad hash → validation message; unknown hash → not found on testnet. Ledgers are per network, survive reload, Clear receipts empties them | PASS |
| 4.8 | `npm test` and `npm run build` | all pass | 112 tests, 112 pass, 0 fail (79 from Days 1–3 + 12 receipts + 16 signercheck + 5 xdr-signer); build exit 0 | PASS |
| 4.9 | `npm run audit:secrets` | exit 0 | `audit-secrets: clean…`, exit 0; no `.env*` files, no `render.yaml` | PASS |

**Day 4 result: 9 / 9 PASS.**

UI: headless Chrome at 1440×900. Zero console errors and zero page errors across SignerCheck (mainnet multisig, testnet lockout, recovery, safe build, presets, paste XDR, add signer, invalid/unfunded) and PathAudit receipts; the only console message was the browser's "Failed to load resource: 404" for the deliberately unknown transaction hash, which the app handles with a "not found" message.

### Notes and deviations

- `decodeTx` now reads SDK 17.5 preconditions from `tx.minAccountSequence` (the SDK has no `tx.preconditions` object), so `preconditions.minSeqNum` is populated for the recovery envelope.
- Recovery envelope: `minSeqNum` = current account sequence, `seqNum` = current + 1,000,000, no timebounds (it is stored offline). It restores master weight, the three thresholds and every saved signer weight, and sets weight 0 on signers that the proposed after-state adds.
- Lockout uses general-purpose weight only (master if > 0, plus ed25519 and signed-payload signers); hash(x) and pre-authorized-transaction signers are excluded. A no-op proposal is `OK` (nothing to sign).
- "Generate recovery XDR" stays enabled during a LOCKOUT proposal when the current signers can still reach high, because the recovery must be pre-signed before a bad change is applied. It is disabled only when the current signers cannot reach high.
- Receipt reconciliation: strict-send actual = destination `amount` of the path payment operation; strict-receive actual = `source_amount`. Result codes are read from the transaction `result_xdr` (`under_destmin` / `over_sendmax` → `FAILED_LIMIT`). The quoted field is prefilled with the current audited quote and can be edited; with no quoted value the delta is left empty. `FAILED_LIMIT` receipts record a tripped limit, as spec 9.2 asks.
- `parseSetOptionsXdr` (listed for Day 5 in the Day 1 skeleton comments) was implemented on Day 4 because Day 4 detail 6 asks for the paste-XDR input.
- Added `getTransaction` and `getTransactionDetails` to `src/core/horizon.js`. "Execute & record audit receipt" and "Sign setOptions" stay disabled until Day 5 (Freighter signing).

---

## Day 5 · 2026-12-22: Signing, testnet scripts and XDR inspector

| # | Command / check | Expected | Actual | Result |
|---|---|---|---|---|
| 5.1 | `npm run seed:testnet` | exits 0; prints public keys (`G...`) only; creates `testnet-proof.json` with a `seed` section | exited 0; funded 9 ephemeral `Keypair.random()` accounts via Friendbot, seeded USDC legit + SOL/WHARF `*.pages.dev` spam claimable balances, XLM/USDC order book + thin pool, and 2-of-3 multisig; printed `G...` public keys only; wrote `testnet-proof.json` and `public/testnet-proof.json` | PASS |
| 5.2 | `npm run demo:testnet` | exits 0; prints summary with >= 3 tx hashes (batch claim, path payment, safe `setOptions`); lockout proposal BLOCKED / not submitted | exited 0; ClaimBait `2019dccf83e7567462c34abe6ff99536464fe3432f6a451de363d7875288b950`, PathAudit `afef4052f540f072fad67133cc3e2f8977a6cf6a67f59fd9d7b08b35165fb368` (`FILLED`, quoted `1.1904761`, actual `1.1904761`, `0 bps`), SignerCheck safe `setOptions` `91bebb32c974ff890af02b0f3524df2de374727fa028fbeebc233eed90b4ae0f`; lockout proposal reported `LOCKOUT (BLOCKED / not submitted)`; recovery envelope built unsigned (`minSeqNum=27427407749185537`, `seqNum=27427407750185537`) | PASS |
| 5.3 | `grep -Eo 'S[A-Z2-7]{55}' testnet-proof.json; echo "matches=$?"` | `matches=1` (no secret seeds) | `matches=1` (zero matches) | PASS |
| 5.4 | `git status --short \| grep -E '\.env'` | no output | no output | PASS |
| 5.5 | `curl -s https://horizon-testnet.stellar.org/transactions/<H> \| jq .successful` for all 3 hashes | `true` for all 3 | ClaimBait (ledger `6385951`), PathAudit (ledger `6385952`), SignerCheck (ledger `6385953`) all returned `successful: true` | PASS |
| 5.6 | `node --test test/scripts.test.js` | passes; asserts scripts contain no secret key writes or `.secret()` calls | 4/4 tests passed | PASS |
| 5.7 | UI with Freighter on Testnet: ClaimBait build -> sign -> submit | wallet prompt matches inspector; tx hash link; claimed row disappears | Live browser-extension signing cannot be run in headless Chrome without Freighter installed. Headless Playwright verified ClaimBait UI, `#signClaim` wiring, Freighter-missing install fallback, and `CLAIMANT` demo quick-pick (0 console/page errors); `test/freighter.test.js` verified signing & submit adapter | BLOCKED (manual Freighter check required) |
| 5.8 | UI with Freighter: PathAudit execute | tx submits; receipt row appears with quoted vs actual and delta bps | Live browser-extension signing requires Freighter in user Chrome. Headless Playwright verified PathAudit UI, `#execSwap` wiring, and live reconciliation of Testnet proof hash `afef4052...` into `FILLED` receipt row (0 console/page errors) | BLOCKED (manual Freighter check required) |
| 5.9 | UI with Freighter: SignerCheck safe change | submits; LOCKOUT proposal cannot be signed | Live browser-extension signing requires Freighter in user Chrome. Headless Playwright verified SignerCheck with `MULTISIG` demo quick-pick, `#signSetOptions` hard-blocked on LOCKOUT, and `#signRecovery` offline signing button + Copy/Download `.xdr` in `XdrInspector` (0 console/page errors) | BLOCKED (manual Freighter check required) |
| 5.10 | UI: wallet on Mainnet while app is on Testnet | clear network-mismatch warning, no submission | `test/freighter.test.js` verified `checkNetworkMatch("PUBLIC", "testnet")` and `signWithFreighter` reject with `NETWORK_MISMATCH` before calling `signTransaction`; mismatch banner wired in `App.jsx`. Live extension toggle requires Freighter in user Chrome | BLOCKED (manual Freighter check required) |
| 5.11 | `npm test`, `npm run build`, `npm run audit:secrets` | all pass / exit 0 | `npm test` 123/123 passed; `npm run build` exited 0; `npm run audit:secrets` exited 0 | PASS |

### Notes and deviations

- `src/core/xdr.js`: subtracted 5 seconds from `minTime` (`Math.floor(Date.now() / 1000) - 5`) in `buildBatchClaimTx`, `buildPathPaymentTx`, and `buildSetOptionsTx` after live Testnet submission revealed `tx_too_early` when local clock was 1–5 s ahead of the latest closed Stellar ledger. Window remains exact `timeoutSec` (180 s).
- `describeTx` now reflects signed envelopes (`> signed (N signatures)`) so offline-signed recovery envelopes display accurate status in `XdrInspector`.
- `scripts/seed-testnet.mjs` and `scripts/demo-testnet.mjs` write both root `testnet-proof.json` and `public/testnet-proof.json` (public keys/hashes only) so Vite serves the seeded Testnet demo accounts for the `CLAIMANT` and `MULTISIG` quick-pick buttons in `TopBar`.

## Day 6 · Tue Dec 22, 2026: Edge cases, Horizon retry handling, 375px mobile polish, Vercel config

Environment: Node `v24.24.0`. Run by the Grok Bot executor (ahead of the Sun Dec 27 slot). Local deliverables only; the live Vercel checks wait for the owner to connect the repo.

| # | Command / check | Expected | Actual | Result |
|---|---|---|---|---|
| 6.1 | `npm test` | all suites pass; output lists tests for each edge case in section 9 | 158 tests, 158 pass, 0 fail (123 from Days 1–5 + 26 in `test/edge-cases.test.js` + 9 in `test/horizon-retry.test.js`). `test/edge-cases.test.js` names every section 9 edge case: 9.1 no reject operation / leave unclaimed, changeTrust limit 0 only for an existing zero-balance spam trustline, predicate not yet valid or expired, missing trustline + low spare reserve, spendable XLM formula, >100 ops split, TOML slow/hostile (3500 ms, 64 KB, private addresses, 3 redirects, limiter deadline), no home_domain, blocklist unavailable, canonical clawback override, pool share REVIEW, plus the Day 2 custom-domain self-vouching note; 9.2 destMin/sendMax 1%, FAILED_LIMIT receipt, missing destination trustline, hops need no trustline, fee surge p90, bad sequence reload, zero route; 9.3 preauth/hash(x) excluded, recovery slot passed by bumpSequence, several SetOptions in order, sponsored reserves / flag changes not simulated; 9.4 UNSIGNED envelopes + inspector lines, paste-XDR decode; `/api/toml` missing/invalid domain | PASS |
| 6.2 | `npm run build` | exits 0 | exit 0 | PASS |
| 6.3 | `cat vercel.json` | exactly the config in section 4.1 | identical to the section 4.1 block (diff empty). `api/health.js`, `api/toml.js`, `api/blocklist.js` are ESM default-export handlers using only `req`/`res`; the only env read is `process.env.VERCEL` (platform-set, per 7.1) | PASS |
| 6.4 | Vercel `/api/health` runtime | `"vercel"` | `"vercel"` (full body: `{"ok":true,"service":"kestrel","version":"0.1.0",…,"runtime":"vercel","networks":["mainnet","testnet"]}`) | PASS |
| 6.5 | Vercel `/api/toml?domain=centre.io` | `found: true` | `true` | PASS |
| 6.6 | Vercel `/api/blocklist` cache headers | cache-control `s-maxage=3600, stale-while-revalidate=86400`; second request `x-vercel-cache: HIT` | first deploy (`451b3b4`): `cache-control: public, max-age=0, must-revalidate` because Vercel strips `s-maxage` from `Cache-Control` when it is the only cache header (CDN caching itself worked: `x-vercel-cache: HIT`). Fixed in `3a02823` by also sending `Vercel-CDN-Cache-Control: s-maxage=3600, stale-while-revalidate=86400`. After redeploy: `cache-control: s-maxage=3600, stale-while-revalidate=86400`; first request `x-vercel-cache: MISS`, second request `x-vercel-cache: HIT` | PASS |
| 6.7 | Vercel `/pathaudit` | `200` (SPA rewrite) | `200` | PASS |
| 6.8 | 12 parallel Vercel `/api/toml` requests | each well under 10 s | 12 concurrent requests finished in 0.56, 0.58, 0.62, 0.64, 0.97, 0.98, 1.08, 1.10, 1.22, 1.41, 1.67 and 4.04 s; slowest 4.04 s, all well under 10 s | PASS |
| 6.9 | UI on Vercel, all three guards | same behaviour as local | headless Chrome 1440×900 on https://kestrel-green-gamma.vercel.app, compared with local `npm run dev`. 01 ClaimBait mainnet `GA2C…NYWH`: 3 pending (trumpcoin REVIEW, MONEYGRAM REVIEW expired, USDC SAFE), safe claim XDR `UNSIGNED`; testnet demo claimant: WHARF + SOL both SPAM. 02 PathAudit testnet XLM→USDC 100 strict-send: `LIQUIDITY OK`, BEST direct route 3.5418523 USDC, 1.15% impact; with the claimant account and "Add changeTrust" ticked, swap XDR `UNSIGNED`. 03 SignerCheck testnet multisig `GDAV…AUDH`: signer table + thresholds 1/2/2, `NO LOCKOUT`; preset "remove last co-signer, raise high" → `LOCKOUT DETECTED: building and signing this setOptions change is blocked.` with recovery XDR available. Output identical to local apart from the live fee p90 value; zero console/page errors, no HTTP ≥400 responses. Screenshot: `/workspace/stellar-full-orbit/kestrel-day6-vercel.png` | PASS |
| 6.10 | UI at 375 px width | no horizontal overflow; tables scroll inside their own container | headless Chrome at 375×812 and 1440×900 across ClaimBait (idle, invalid, mainnet rows + drawer + built XDR), PathAudit (routes, route table, receipts, built XDR) and SignerCheck (mainnet multisig, recovery, testnet LOCKOUT). Before the fix at 375 px: ClaimBait `scrollWidth` 762, SignerCheck 498. After: `document.documentElement.scrollWidth` = 375 = `innerWidth` in every state, including simulated 429/503/offline error states; ClaimBait table (710>355), PathAudit route table (678>329) and receipts (649>355), SignerCheck signer/permission tables (458>355) scroll inside `.tablewrap`. Zero page errors; the only console messages were browser "Failed to load resource" logs for Horizon 404s (merged/unknown issuer accounts, as on Day 2) and the deliberately simulated 429/503/offline responses. Screenshots: `/workspace/stellar-full-orbit/kestrel-day6-desktop.png`, `/workspace/stellar-full-orbit/kestrel-day6-mobile.png` | PASS |
| 6.11 | `git ls-files \| grep -iE '(^|/)(render\.yaml\|\.env)'` | no output | no output | PASS |
| 6.12 | `npm run audit:secrets` | exit 0 | `audit-secrets: clean…`, exit 0 | PASS |

**Day 6 local result: 6 / 6 local checks PASS (6.1, 6.2, 6.3, 6.10, 6.11, 6.12); 6.4–6.9 BLOCKED pending Vercel connect.**

**Day 6 live Vercel result (Thu Dec 24, 2026): 6 / 6 PASS (6.4–6.9). Day 6 total: 12 / 12 PASS.** Deployed with the Vercel connector as project `kestrel` (team `isaiah-akhuemokhans-projects`, GitHub `DonCarlosz/Stellar-Hacks`, production branch `main`, framework Vite, zero environment variables). Production URL: https://kestrel-green-gamma.vercel.app (also https://kestrel-isaiah-akhuemokhans-projects.vercel.app). The new project inherited Vercel Authentication (`ssoProtection: all_except_custom_domains`), which redirected anonymous requests to a Vercel login (302); it was disabled so judges and `curl` can reach the production URL without signing in.

### Notes and deviations

- Horizon reads (`src/core/horizon.js`) now use a 10 s per-attempt timeout and up to 3 attempts for network errors, timeouts, HTTP 429, 408 and 5xx, backing off 400 ms / 1200 ms and honouring `Retry-After` (capped at 5 s). 404 and other 4xx are not retried. Transaction submission is not retried automatically (a timed-out POST may still have landed).
- New helpers `describeHorizonError`, `horizonErrorKind`, `fetchWithRetry`, `parseRetryAfter` turn failures into actionable messages (rate limit / timeout / unreachable / server error, "after 3 attempts", "press Retry"). ClaimBait, PathAudit (route scan and receipt reconciliation) and SignerCheck show them with a Retry button; loading states note that slow Horizon responses are retried automatically and show a small spinner.
- 375 px fix: grid children default to `min-width: auto`, so wide tables stretched the ClaimBait and SignerCheck panels past the viewport. Panels and grid children now have `min-width: 0`, single-column breakpoints use `minmax(0, 1fr)`, and `.tablewrap` keeps `overflow-x: auto`. Mobile top bar, tabs (descriptions hidden under 600 px), key/value grids and inputs were tightened.
- Day 2 note (custom-domain spam issuers serving their own `stellar.toml`): spec 9.1 has no scoring signal for this, and adding points would change the scoring contract. Scores and verdicts are unchanged; when a non-canonical issuer's own TOML vouches for the asset, the Why Flagged drawer adds a neutral note that the issuer controls the domain and can publish that TOML itself, so vouching alone does not prove legitimacy.
- SignerCheck recovery: added pure helper `recoverySlotStatus(currentSequence, { minSeqNum, seqNum })` (spec 9.3 edge case "recovery slot passed by bumpSequence"); the recovery panel uses it for the existing warning.

## Day 7 · Sun Dec 27, 2026: Clean-clone test and submission docs

Environment: Node `v24.24.0`, npm `11.21.2`. Clean clone of `main` at commit `0fc199a` in `/tmp/kestrel-clone`.

| # | Command / check | Expected | Actual | Result |
|---|---|---|---|---|
| 7.1 | `cd /tmp && rm -rf kestrel-clone && git clone https://github.com/DonCarlosz/Stellar-Hacks kestrel-clone && cd kestrel-clone && npm install && npm run dev` | app runs at `http://localhost:5173`; `/api/health` returns ok | `npm install` exit 0. First start failed with `Port 5173 is already in use` because a stale `npm run dev` of `/workspace/Stellar-Hacks` (started 02:40 WAT) held ports 5173 and 8787; that stale process was stopped and the clone was started again. Then `[kestrel] API dev server listening on http://localhost:8787`, `VITE v6.4.6 ready`, `Local: http://localhost:5173/`; `GET /` 200 with title `Kestrel · Pre-sign safety checks for Stellar`; `curl -s http://localhost:5173/api/health` returned `"ok": true, "service": "kestrel", "runtime": "local"`; headless Chrome showed all three guard tabs with zero console or page errors. Dev server stopped afterwards | PASS |
| 7.2 | In the clone: `npm test && npm run build` | all pass | 158 tests, 158 pass, 0 fail, exit 0; `vite build` exit 0 | PASS |
| 7.3 | In the clone: `npm run demo:testnet` | prints fresh testnet hashes; no secrets printed | exit 0; printed ClaimBait `9fb21e10bd4de53a7a87355246bc50b1687d636e5c93dfbfeb8748b7612a28c4` (ledger 6466784), PathAudit `0da62e6348515c3108fbda51e452f91b1b16a10616d5ed8531260a294a58f6c9` (ledger 6466785, FILLED, 0 bps), SignerCheck safe `setOptions` `ccc2390faeacd73f238cfb02d69c3d226864dd2e52674c98682206d40ea8ca56` (ledger 6466786); all three `successful: true` on Horizon Testnet; lockout proposal `LOCKOUT (BLOCKED / not submitted)`; 0 matches for `S[A-Z2-7]{55}` in the output and in both proof files | PASS |
| 7.4 | In the clone: `npm run audit:secrets` | exit 0 | `audit-secrets: clean. Scanned 87 tracked files plus dist/. No .env* files, no secret seeds, no private keys or tokens.`, exit 0 | PASS |
| 7.5 | `grep -c 'https://stellar.expert/explorer/testnet/tx/\|[0-9a-f]\{64\}' README.md` | at least 3 (batch claim, path payment, setOptions) | `3` (one table row each for the batch claim, the path payment and `setOptions`, each with the full hash and a stellar.expert link) | PASS |
| 7.6 | For each README hash `H`: `curl -s https://horizon-testnet.stellar.org/transactions/H \| jq .successful` | `true` | `24326cacb1b86bd58093196d049f5fe0d6bbe1dc94d5796e6b9a503886661f5e` true (ledger 6466732); `3d3452b966f211a90e52e5c97123a6ba3365c6349f5065cc94864173108855aa` true (ledger 6466733); `56943f554c41f5738b81583f8c51a31bddc3e1b2117b97b6e4b5d3c387cd4afb` true (ledger 6466734) | PASS |
| 7.7 | `grep -ni 'render' README.md AGENTS.md docs/*.md` and `grep -ni '\.env' README.md` | Only "no Render" statements, if any; the README says no `.env` or API keys are needed | Every `render` match is a "no Render" / "no render.yaml" statement or the spec's own check 7.7 text, except `docs/BUILD-LOG.md` line 90, which uses the ordinary verb "renders" ("ClaimBait still renders its rows"). No tracked `.env*` or `render.yaml`. README line 25: "Zero `.env` files, zero API keys, and no external backend or Render service are needed." | PASS |
| 7.8 | README review | includes what it does, who it is for, how to run, limitations, reused-pattern disclosure | README covers what Kestrel does, who it is for, the three guards with `docs/screenshots/*.png`, the live Vercel URL, how to run with zero `.env` files and zero API keys, the verified Testnet hash table, known limitations, reused patterns disclosure, and the MIT license (`LICENSE` added) | PASS |

**Day 7 result: 8 / 8 PASS.**

### Notes and deviations

- Fresh proof run in the working repo on Dec 27, 2026 (about 08:42 WAT) wrote `testnet-proof.json` and `public/testnet-proof.json`; the three guard hashes are the ones listed in the README. Every submitted transaction hash in the proof file (the three guard transactions plus the four setup transactions) returned `successful: true`. The other two 64-character values in the file are the liquidity pool id and the hash of the unsigned, unsubmitted recovery envelope, so neither is an on-chain transaction.
- Screenshots `docs/screenshots/claimbait.png`, `pathaudit.png` and `signercheck.png` are 1440×900 captures of the live Vercel app in headless Chrome, with no horizontal overflow and zero console errors.
- Owner requirement: zero em dashes (U+2014) anywhere in the repository. All 43 occurrences were replaced with colons, commas or plain hyphens (empty table-cell placeholders now use `-`). `git grep` for U+2014 returns no matches, and a scan of all files outside `node_modules`, `.git` and `dist` finds none.
- Live deployment after the Day 7 push: `https://kestrel-green-gamma.vercel.app/api/health` returned `"ok": true, "runtime": "vercel"`, and `/testnet-proof.json` on Vercel serves the fresh proof (`generatedAt` `2026-12-27T07:42:11.056Z`).
- Still manual: live Freighter extension signing (checks 5.7 to 5.10) needs Chrome with the Freighter extension and remains BLOCKED for automated verification, as recorded on Day 5. It is disclosed under Known limitations in the README.

## Post-Day 7: Critical Debug & UI Polish Pass (2026-12-27)

- **SPA URL Routing & Deep Links:** Added `src/lib/routing.js` and wired `App.jsx` to sync the active guard tab with `window.location.pathname` (`/`, `/claimbait`, `/pathaudit`, `/signercheck`) via `history.pushState`, `popstate` (browser Back/Forward), and dynamic `document.title`.
- **PathAudit Live Execution & Validation Fixes:**
  - Wired `#execSwap` ("Execute & record audit receipt") to `executeSwap` with proper primary/ghost button hierarchy (fixing a leftover disabled Day 4 placeholder).
  - Added strict `validateTolerancePct` (0 to 50%, up to 2 decimals) with inline error styling and blocker gating instead of silent fallback to 1%.
  - Added Stellar int64 stroop ceiling validation (`922,337,203,685.4775807`) in `validateAmount`.
  - Parallelized `getAccount` inside `scanPathAudit` and enforced exact source+destination asset matching.
  - Added `reconcileRef` network-switch race guard on receipt reconciliation.
- **Submission Error Decoding & State Preservation:**
  - Added `describeSubmissionError` in `src/core/horizon.js` covering Horizon transaction/operation result codes (`tx_bad_seq`, `tx_bad_auth`, `tx_too_late`, `tx_insufficient_balance`, `op_under_dest_min`, `op_over_source_max`, `op_low_reserve`, `op_no_trust`, `op_too_few_offers`, `op_does_not_exist`, etc.) and Freighter error codes.
  - Fixed post-submission rescan/refresh in ClaimBait, PathAudit, and SignerCheck so refreshing on-chain state no longer wipes the confirmed `SUBMITTED` XDR receipt from `XdrInspector`.
  - Added stale-run guards and busy states to async XDR build/recovery actions and Enter-key submission on SignerCheck's add-signer and paste-XDR inputs.
  - Hardened `api/toml.js` with an explicit catch fallback and enabled multi-part XDR Copy/Download in `XdrInspector.jsx`.
- **Visual & Responsive UI Polish (1440x900, 768x1024, 375x812):**
  - Aligned TopBar controls on a single baseline by adding the Horizon host hint under Network and deduplicating quick-pick buttons.
  - Replaced `word-break: break-all` on `.kv dd` with `overflow-wrap: break-word` (keeping `.break-all` only on raw keys/hashes) to eliminate mid-word breaks in ForensicsDrawer.
  - Grouped Build + Sign buttons in `.btn-group`, wrapped SignerCheck's signers table in `.tablewrap`, moved ReceiptTable's empty state outside the table to prevent 375px clipping, equalized `.two` panel heights, and added clear spacing above recovery metadata.
- **Verification:** 164/164 unit tests pass (including 6 new regression tests in `test/polish-regressions.test.js`), `npm run build` exits 0, `npm run audit:secrets` exits 0, the zero-em-dash grep check returns 0 matches, and Playwright verified zero console errors and zero horizontal overflow across desktop, tablet, and mobile.

## Post-Day 7: Deep Adversarial Protocol & Security Audit (2026-12-27)

- **Browser Crash Fix (Node `Buffer` in `src/core/signercheck.js`):** `bytesToBuf` called `Buffer.from(...)` when decoding pasted `setOptions` XDRs containing `sha256_hash` or `preauth_tx` signers, which threw `ReferenceError: Buffer is not defined` in Vite browser builds (no Node polyfill). Replaced with pure `Uint8Array` (`bytesToU8`) and verified live in headless Chrome.
- **ClaimBait Protocol Fixes (`src/core/claimbait.js`):**
  - Fixed `evaluatePredicate` crashing with `RangeError: Invalid time value` when a claimable balance uses large int64 `abs_before_epoch` values (e.g. `9223372036854775807`) beyond JavaScript `Date` bounds (`+/-8.64e15` ms).
  - Fixed `planBatchClaim` emitting a failing `changeTrust(limit: "0")` (`op_invalid_limit`) when `removeZeroBalanceSpamTrustlines` was enabled and another claimable balance of the same spam asset was selected in the same batch.
- **PathAudit Protocol Guards (`src/core/pathaudit.js`, `src/lib/pathauditScan.js`, `src/core/xdr.js`):**
  - Confirmed `applyLimit` uses exact BigInt stroop math (floor for `destMin`, ceil for `sendMax`) and added a finite-number guard on `toleranceBps`.
  - Added same-asset swap rejection (`XLM -> XLM` or identical `CODE:ISSUER`) directly in `scanPathAudit` and `buildPathPaymentTx` (not just the UI).
- **SignerCheck & XDR Protocol Limits (`src/core/signercheck.js`, `src/core/xdr.js`, `src/components/SignerCheckView.jsx`):**
  - Enforced Stellar's 20-signer cap (`MAX_SIGNERS = 20`, `op_too_many_signers`) in `simulateSignerChange` and `SignerCheckView`.
  - Replaced bare regex validation of `X...`/`T...` signer keys in `isValidSignerKey` with CRC16 checksum verification via `StrKey.decodeSha256Hash` / `StrKey.decodePreAuthTx`.
  - Mapped `setSigner` targeting the account's own master key to `masterWeight` in `setOptionsOpsForChanges` (avoiding on-chain `op_bad_signer`) and enforced Stellar's 100-op-per-transaction cap in `buildSetOptionsTx` and `buildRecoveryTx`.
  - Added signature-based network detection in `parseSetOptionsXdr` so signed Mainnet XDRs pasted on Testnet (and vice versa) surface an explicit wrong-network error, preserved `flags` changes when simulating pasted XDRs, fixed the lockout preset when remaining weight >= 255, and removed the duplicate "Could not decode XDR:" error prefix.
- **Serverless SSRF Hardening (`server/lib/safeFetch.js`):**
  - Stripped trailing dots in `assertPublicHost` so redirects to `localhost.` or `*.internal.` are blocked before DNS.
  - Extended `isPrivateAddress` to catch expanded IPv6-mapped IPv4 (`0:0:0:0:0:ffff:127.0.0.1`, hex forms), IPv6 zone IDs (`fe80::1%eth0`), and RFC 5737 documentation subnets.
  - Blocked redirect targets with non-443 ports or embedded URL credentials.
- **Verification:** 174/174 unit tests pass (10 new tests in `test/adversarial-audit.test.js`), `npm run build` exits 0, `npm run audit:secrets` exits 0, `git grep` for U+2014 returns 0 matches, and Playwright stress tests (unfunded accounts, malformed keys, rapid Mainnet/Testnet toggling, same-asset/invalid amounts, garbage/payment/sha256_hash/wrong-network pasted XDRs) passed with zero overflow at 1440x900, 768x1024, and 375x812.
