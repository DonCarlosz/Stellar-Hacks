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
