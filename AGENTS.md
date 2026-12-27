# AGENTS.md for Kestrel (Stellar Hacks: Full Orbit)

This file is for two readers:

1. **Antigravity**, the autonomous coding agent that builds Kestrel in this repository.
2. **Hackathon judges**, who clone the repository and run it. See [Clean-clone run instructions for judges](#clean-clone-run-instructions-for-judges) at the end.

**Project:** Kestrel, pre-sign safety checks for classic Stellar, with three guards: **ClaimBait** (before you claim), **PathAudit** (before you swap) and **SignerCheck** (before you change signers).
**Deadline:** Tue Dec 29, 2026, 9:00 PM WAT.

---

## 1. Where everything lives

| File | What it contains |
|---|---|
| [\`docs/STELLAR-HACKS-GUIDE.md\`](./docs/STELLAR-HACKS-GUIDE.md) | Hackathon rules, timeline (WAT), eligibility, prizes, judging rubric, submission checklist, resources, competition landscape |
| [\`docs/KESTREL-SPEC.md\`](./docs/KESTREL-SPEC.md) | The full build specification: decisions, architecture, API contracts, core engine contracts, module rules and edge cases, testnet proof harness, and the **day-by-day plan with pass/fail tests** (section 12) |
| [\`docs/kestrel-wireframe.html\`](./docs/kestrel-wireframe.html) | Interactive wireframe of the UI (open in a browser). Sample data only; the real app reads live data but must match this layout and flow |
| \`docs/BUILD-LOG.md\` | Created by the agent: per-day record of each verification command and PASS/FAIL |

Read all three docs before writing code. If anything conflicts, \`docs/KESTREL-SPEC.md\` section 4 (non-negotiable decisions) wins for engineering choices, and the official DoraHacks rules win for hackathon rules.

---

## 2. Non-negotiable engineering rules

1. **Language and runtime:** plain **JavaScript ESM** (\`"type": "module"\`), no TypeScript. **Node 22.12 or newer**.
2. **Stellar SDK:** \`@stellar/stellar-sdk\` pinned to **\`17.5.0\`**.
3. **Frontend:** Vite 6, React 19, Tailwind 4, lucide-react, same stack as the owner's \`nchedo\` and \`talvo\`.
4. **All-Vercel deployment, no Render:**
   - Frontend and backend both on Vercel. Backend = Vercel Serverless Functions \`api/health.js\`, \`api/toml.js\`, \`api/blocklist.js\`.
   - \`vercel.json\` exactly as given in \`docs/KESTREL-SPEC.md\` section 4.1. Never add \`render.yaml\`.
   - \`/api/blocklist\` sends \`Cache-Control: s-maxage=3600, stale-while-revalidate=86400\`.
   - \`/api/toml\` uses \`AbortSignal.timeout(3500)\` and bounded concurrency.
   - **Local parity:** \`server/dev-server.js\` (Express) mounts the exact same \`api/*.js\` handlers, so \`npm install && npm run dev\` runs the whole app locally.
5. **Zero \`.env\`, zero secrets:**
   - Never require, create, commit or expose any \`.env\` file, including \`.env.example\`. \`.gitignore\` ignores \`.env*\`.
   - Horizon, StellarExpert blocked-domains, issuer \`stellar.toml\` and Friendbot are public; no API keys exist or are needed.
   - \`scripts/seed-testnet.mjs\` and \`scripts/demo-testnet.mjs\` create ephemeral \`Keypair.random()\` accounts in memory, funded by Friendbot, and never save or print secret keys.
   - The browser signs with Freighter; the app never holds secret keys.
   - \`npm run audit:secrets\` must fail if any \`.env*\` file is tracked or any Stellar secret seed (\`S[A-Z2-7]{55}\`) or other private key/token appears in tracked files.
6. **Classic Stellar only. No Soroban contracts.**
7. **Stellar has no operation to reject a claimable balance.** "Reject" means leave it unclaimed; only remove an existing trustline that holds none of the asset.
8. **No fake or borrowed transaction hashes.** Every hash in the README or \`testnet-proof.json\` must come from transactions this project submitted.
9. **UI:** match the light instrument-panel look of \`docs/kestrel-wireframe.html\` (white panels, steel hairlines, left sentinel rail, Space Grotesk headings, JetBrains Mono data, verdict words in fixed columns, an XDR inspector strip at the end of every guard).
10. **Fresh work:** only work done Dec 14–29 is scored. If patterns are reused from \`nchedo\` or \`talvo\` (for example the secrets scanner), disclose it in the README.
11. **Contracts first:** implement \`/api/*\` exactly as in spec section 7 and \`src/core/*\` exactly as in spec section 8 (export names, input shapes, return shapes).

---

## 3. Agent execution loop

Repeat for each day in order: **Day 1 (Dec 22) → Day 2 (Dec 23) → Day 3 (Dec 24) → Day 4 (Dec 25) → Day 5 (Dec 26) → Day 6 (Dec 27) → Day 7 (Dec 28) → Submit Day (Dec 29)**.

1. **Read the day.** Open \`docs/KESTREL-SPEC.md\` section 12 and read that day's **Goal**, **Exact files to create/edit**, **Implementation details** and **Pass/Fail Verification Tests**.
2. **Build the day.** Create or edit only what that day lists, following the contracts and rules above. Do not start the next day's features unless the current day passes.
3. **Run every verification test for that day**, exactly as written: CLI commands, \`curl\` checks, \`npm test\` assertions and UI checks. For UI checks, open the app and confirm the expected result; take a screenshot when useful.
4. **Fix and re-run.** If any test fails, fix the cause and re-run **all** of that day's tests, not just the failed one.
5. **Never mark a day done if any test fails.** If a test cannot be run (for example Freighter is not available in the environment, or the Vercel project is not connected yet), record it as **BLOCKED** with the reason in \`docs/BUILD-LOG.md\`; do not record it as PASS.
6. **Log results.** Append to \`docs/BUILD-LOG.md\`:
   \`\`\`
   ## Day N · <date>
   | # | Command / check | Expected | Actual | Result |
   |---|---|---|---|---|
   | N.1 | ... | ... | ... | PASS / FAIL / BLOCKED |
   \`\`\`
7. **Audit before committing.** Run \`npm run audit:secrets\` and make sure it exits 0 before **every** commit. Commit with a clear message such as \`Day 2: ClaimBait scoring, batch claim XDR and UI\`.
8. **Report.** Summarize the day's result (tests passed, failed or blocked) so the owner can re-run the same commands and confirm.

If you are behind schedule, keep the order but cut stretch goals (such as paste-XDR extras) before cutting tests, and disclose anything unfinished in the README.

---

## 4. Commands

| Command | Purpose |
|---|---|
| \`npm install\` | Install dependencies |
| \`npm run dev\` | Start the local Express API (port 8787) and Vite (port 5173) together |
| \`npm run build\` | Build the frontend into \`dist/\` |
| \`npm test\` | Run \`node --test test/\` |
| \`npm run seed:testnet\` | Create ephemeral testnet demo accounts and conditions |
| \`npm run demo:testnet\` | Run all three guards on testnet and print real transaction hashes |
| \`npm run audit:secrets\` | Zero-\`.env\` / zero-secrets check |

---

## 5. Clean-clone run instructions for judges

These steps were verified on a fresh clone of `main` on Day 7 (see `docs/BUILD-LOG.md`).

**Requirements:** Node 22.12 or newer, npm, `git`, and internet access (npm registry, Horizon, StellarExpert, issuer `stellar.toml` files, and Friendbot for the Testnet proof). **No `.env` file, no API keys and no external backend are needed.** Do not create a `.env` file.

### 1. Clone, install and run

```bash
git clone https://github.com/DonCarlosz/Stellar-Hacks.git
cd Stellar-Hacks
npm install && npm run dev
```

Expected output includes `API dev server listening on http://localhost:8787` and `VITE ... ready` with `Local: http://localhost:5173/`.

- Open http://localhost:5173. The app starts on **01 ClaimBait**; use the tabs for **02 PathAudit** and **03 SignerCheck**.
- The local Express API runs on port 8787; the browser reaches it through the Vite proxy at `/api/*`.
- Check the API: `curl -s http://localhost:5173/api/health` returns JSON with `"ok": true`, `"service": "kestrel"` and `"runtime": "local"`.
- Try an account: on Mainnet, `GA2CET3JJEEQAKONGB3EGLSKF7HO2VUULUHTFGJLBTSAYVXFWDLINYWH` has pending claimable balances. On Testnet, the `CLAIMANT` and `MULTISIG` quick-pick buttons load the demo accounts from `public/testnet-proof.json`.
- Stop the dev server with `Ctrl+C`.

### 2. Tests and build (in a second terminal, from the repo root)

```bash
npm test
npm run build
```

Expected: every test passes (`fail 0`), and the build exits 0 and writes `dist/`.

### 3. Reproduce the on-chain Testnet proof

```bash
npm run demo:testnet
```

This creates ephemeral Testnet accounts in memory (funded by Friendbot), submits a safe batch claim (ClaimBait), a strict-send path payment (PathAudit) and a safe multisig `setOptions` (SignerCheck), and prints a summary table with the new transaction hashes. The lockout proposal is simulated and deliberately not submitted. Secret keys are never printed or saved. The run rewrites `testnet-proof.json` and `public/testnet-proof.json`.

Verify any printed hash `H`:

```bash
curl -s https://horizon-testnet.stellar.org/transactions/H | jq .successful
```

Expected: `true`.

### 4. Secrets check

```bash
npm run audit:secrets; echo $?
```

Expected: a clean result and exit code `0`.

### 5. Live deployment

https://kestrel-green-gamma.vercel.app (Vercel, frontend plus `/api/*` serverless functions, no environment variables). `curl -s https://kestrel-green-gamma.vercel.app/api/health` returns `"runtime": "vercel"`.

Signing in the browser uses the Freighter wallet extension on Testnet or Mainnet. Without Freighter, every guard still scans, simulates and builds unsigned XDR, and `npm run demo:testnet` provides signed on-chain proof.
