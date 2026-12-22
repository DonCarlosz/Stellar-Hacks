# Kestrel build log

Per-day record of every verification command and its result (PASS / FAIL / BLOCKED), as required by [`AGENTS.md`](../AGENTS.md).

## Day 1 · Tue Dec 22, 2026 — Scaffold and foundations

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

## Day 2 · Tue Dec 22, 2026 — ClaimBait end to end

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
