# Stellar Hacks: Full Orbit — Hackathon Guide

Everything needed to plan, build and submit an entry to **Stellar Hacks: Full Orbit**, the last Stellar Hacks of 2026.
All times are **WAT (West Africa Time, UTC+1)**. Compiled Tue Dec 22, 2026 from the official DoraHacks pages listed at the end. If anything here conflicts with the live DoraHacks page, the live page wins.

**Our entry:** *Kestrel: Pre-Sign Safety Checks for Stellar*, in [\`DonCarlosz/Stellar-Hacks\`](https://github.com/DonCarlosz/Stellar-Hacks). See [\`KESTREL-SPEC.md\`](./KESTREL-SPEC.md) and the interactive wireframe [\`kestrel-wireframe.html\`](./kestrel-wireframe.html).

---

## 1. At a glance

| Item | Detail |
|---|---|
| Event | Stellar Hacks: Full Orbit ("The 2026 Year in Review Hackathon") |
| Sponsor | Stellar Development Foundation (SDF), which funds the prizes |
| Organizer | The Stellar Hacks team, running it on SDF's behalf |
| Platform | DoraHacks (host only; not a sponsor) |
| Theme | **Open.** No required theme, no required tech |
| Prize pool | **$10,000**, paid in XLM, to the **top 10** projects |
| Submissions open | Mon Dec 14, 2026, 5:00 PM WAT |
| **Submission deadline** | **Tue Dec 29, 2026, 9:00 PM WAT (20:00 UTC)** |
| Official clock | The DoraHacks countdown. Late submissions are not accepted |
| Judging date | Not published |
| Nigeria eligible? | **Yes** (open worldwide except sanctioned regions) |

---

## 2. Timeline (WAT)

| When (WAT) | What |
|---|---|
| Wed Dec 9, 2026 | Official Rules last updated |
| Thu Dec 10, 2026, 5:00 PM | DoraHacks timeline start (page opened) |
| Mon Dec 14, 2026, 5:00 PM | **Submissions open.** Only work done from here on is scored |
| **Tue Dec 29, 2026, 9:00 PM** | **Submission deadline** (20:00 UTC). The repo as it stands at the deadline is what gets judged |
| After the deadline | Judges clone, build and run submissions and verify on-chain references |
| Winners announced | Date not published |
| Within 14 days of winner notice | Payee must finish Didit KYC, give a Stellar address and any tax forms, or the prize is forfeited |
| After verification | Prize sent, usually within a few days, normally within 30 days |

**Suggested internal schedule for our build:** code freeze **Tue Dec 29, 6:00 PM WAT**, leaving a 3-hour buffer before the 9:00 PM deadline. Day-by-day plan is in \`KESTREL-SPEC.md\`.

---

## 3. Eligibility

You can enter solo or as a team if, both when you enter and when a prize is paid:

- You are **at least 18** and have reached the age of majority where you live.
- You are **not** a citizen of, located in, or ordinarily resident in Cuba, Iran, North Korea, Syria, any Russian-controlled region of Ukraine (including Crimea, Donetsk and Luhansk), or any other region under comprehensive U.S. sanctions.
- You are not on, or controlled by anyone on, the U.S. SDN list or any U.S., UN, EU or UK sanctions or restricted-party list.
- You do not live where holding cryptocurrency is illegal or requires a license you don't have.
- You are not an SDF employee, Stellar Hacks team member, judge, or an immediate family or household member of any of them.
- Taking part doesn't break any agreement with an employer or anyone else.

**Teams:** solo or team, no team-size limit is stated. Each winning project names **one payee** who receives the full prize; the team splits it among themselves.

**One account only.** The rules disqualify "using several accounts". The rules do **not** state a one-submission-per-person limit; Section 4 only says *"Each project can win only one prize."* If more than one project were ever submitted, they would have to come from the same DoraHacks account. Ask in the [Stellar Hacks Telegram](https://t.me/+xbR70co9lYU1YmQx) before relying on that. Our plan is **one project, built rock solid**.

---

## 4. Prizes

Prizes are valued in U.S. dollars and paid in XLM. Total pool **$10,000**, **10 winners**, **no side bounties or sponsor tracks**.

| Place | Prize (USD value, paid in XLM) |
|---|---|
| 1st | $3,000 |
| 2nd | $2,000 |
| 3rd | $1,250 |
| 4th | $1,000 |
| 5th | $750 |
| 6th – 10th | $400 each |
| **Total** | **$10,000** |

Payout rules:

- The XLM amount is the USD prize converted at a public market rate (such as CoinGecko's) **on the day the prize is sent**.
- Prizes are awarded **per project**. **Each project can win only one prize.**
- Paid only to a **Stellar account the verified payee controls**. If you give an exchange deposit address, include the correct **memo**. The Organizer may send a small test payment first.
- A prize sent to the address and memo you provided is **not re-sent** if it is lost.
- If fewer than ten eligible submissions meet the requirements, the remaining prizes are not awarded.
- XLM is volatile; winners handle their own taxes. SDF or the Organizer may report or withhold tax where required.

---

## 5. Winner verification and payout

1. **Notice.** Potential winners are contacted through DoraHacks or their registration contact details.
2. **Payee.** Each winning project names one team member as payee (solo entrants are their own payee).
3. **Identity check (Didit).** Government photo ID, a live selfie matched to the ID, sanctions / PEP / watchlist screening, possibly device and location checks.
4. **Team eligibility.** The payee confirms every team member meets the eligibility rules; any member may be asked to verify too.
5. **Payment details and tax forms.** A Stellar address the payee controls, plus tax documentation if requested (**W-8BEN** for non-U.S. persons, W-9 for U.S. persons).
6. **Deadline.** Steps 3–5 must be done **within 14 days of notice**, or the prize is forfeited and may go to the next-highest eligible project.

---

## 6. Judging rubric (100 points)

Judges chosen by the Organizer **clone, build and run** submissions, **check on-chain references**, and score each eligible project out of 100.

| Criterion | Points | The question judges ask |
|---|---|---|
| **Working product** | **30** | Does it build, run and do what the README says? |
| **Innovation** | 25 | Is this new for Stellar, or a real twist on a known idea? |
| **Market fit** | 25 | Who is it for, and would they actually use it? |
| **Code quality** | 20 | Would another developer trust it and build on it? |

Key judging rules:

- **What actually runs counts for more than what's claimed.** *Claims the judges can't confirm count as not done.*
- **Ties go to the higher Working product score.** Working product is effectively the most important 30 points.
- **Only work done during the submission period (Dec 14–29) is scored.** The repository as it stood at the deadline is what gets judged.
- Disqualification for manipulating judging: hidden or misleading content, **fake or borrowed on-chain evidence**, or **using several accounts**.
- Judges' decisions are final.

---

## 7. Submission requirements and checklist

### Required

- [ ] **Register on DoraHacks** and submit the project as a **BUIDL** before the deadline. The registration form asks whether you joined the Stellar Hacks Telegram group.
- [ ] **Public source repository** (GitHub, GitLab or Bitbucket) with the full source code.
- [ ] **Clear README**: what it does, who it is for, and how to run it. If something is unfinished or mocked, **say so**; an honest work-in-progress beats a polished mystery.
- [ ] **"How to run"** section in the README or an **\`AGENTS.md\`**: setup steps, environment variables (**no secrets**) and **the one command** that starts the demo. A live link also works.
- [ ] **Something that runs on Stellar**, testnet or mainnet. Include **contract IDs or a few transaction hashes** so judges can verify it.
- [ ] Original work, or third-party code used under its license. No malware, no exposed secrets or private keys.

### Optional

- [ ] Demo video (optional, but useful for showing the flow).
- [ ] No pitch deck or social post is required.

### Our submission checklist for Kestrel

- [ ] \`README.md\`: problem, users, the three guards, screenshots, **testnet transaction hashes** for a batch claim, a path payment and a multisig change, "How to run", known limitations / mocked parts, note on any patterns reused from \`nchedo\` / \`talvo\`.
- [ ] \`AGENTS.md\`: clean-clone steps (Node 22.12+, \`npm install\`, \`npm run dev\`, \`npm run demo:testnet\`, \`npm test\`).
- [ ] **No `.env` file at all** (strict zero-`.env` policy); `.gitignore` ignores `.env*`.
- [ ] \`npm run audit:secrets\` passes.
- [ ] Fresh-machine clean-clone test following only \`AGENTS.md\`.
- [ ] Live deploy link (**Vercel**, hosting both the frontend and the `/api/*` serverless functions), if it works reliably.
- [ ] Submit the BUIDL on DoraHacks before **Tue Dec 29, 6:00 PM WAT** (internal freeze).

---

## 8. Tech stack notes

- **Soroban is not mandatory.** A classic Stellar app built with the JavaScript SDK against Horizon qualifies; on-chain proof is then a set of **transaction hashes**.
- **Protocol:** mainnet and testnet both run **Protocol 30 "Bell"**.
- **SDK versions:** the Resources tab lists **JavaScript SDK 17.4.0 (Node 22.12 or later)**, Stellar CLI 30.0.1 and Soroban Rust SDK 30.0.0. On Dec 22 the current npm release of \`@stellar/stellar-sdk\` is **17.5.0** (Node 22.12+). Pin whichever is installed and record it in the README. Current versions: https://developers.stellar.org/docs/networks/software-versions
- **Classic vs contracts:** Horizon serves classic data (accounts, trustlines, claimable balances, payments, path payments, order books, liquidity pools). Soroban RPC is only needed for smart contracts.
- **Horizon endpoints:**
  - Mainnet: \`https://horizon.stellar.org\`
  - Testnet: \`https://horizon-testnet.stellar.org\`
- **Protocol 30 features** available if wanted: muxed contract addresses, ML-DSA post-quantum signature verification, millisecond timestamps. Earlier in 2026: BN254/Poseidon (P25), contract-created trustlines and accounts (P26), delegated auth for smart accounts (P27), faster ledgers (P28).
- **Wallets:** Stellar Wallets Kit connects the major wallets; Freighter is now called **Varial**.

---

## 9. Official links and resources

**Hackathon pages**

- Details: https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail
- Official Rules: https://dorahacks.io/hackathon/stellar-hacks-full-orbit/rules
- Ideas: https://dorahacks.io/hackathon/stellar-hacks-full-orbit/ideas
- Resources: https://dorahacks.io/hackathon/stellar-hacks-full-orbit/resources
- Competitor list (StellarLight): https://stellarlight.xyz/hackathons/stellar-hacks-full-orbit

**Support**

- Stellar Hacks Telegram group: https://t.me/+xbR70co9lYU1YmQx
- Stellar Dev Discord: https://discord.gg/stellardev
- Scam warning from the organizers: the team will never DM first asking for keys, seed phrases or payment.

**Developer resources**

- Stellar Docs: https://developers.stellar.org/
- Stellar Lab (fund testnet accounts, inspect transactions): https://lab.stellar.org
- SDKs: https://developers.stellar.org/docs/tools/sdks
- Stellar CLI: https://developers.stellar.org/docs/tools/cli
- Stellar Skills (agent-readable guides): https://skills.stellar.org/
- Stellar Raven MCP: https://raven.stellar.org (endpoint https://raven.stellar.org/mcp)
- llms.txt: https://developers.stellar.org/llms.txt
- Stellar Ecosystem DB (check existing work): https://github.com/lumenloop/stellar-ecosystem-db
- Stellar Ecosystem Resources: https://github.com/stellar/ecosystem-resources/
- Stellar Hackathon FAQ: https://github.com/briwylde08/stellar-hackathon-faq
- Stellar Wallets Kit: https://stellarwalletskit.dev
- Protocol upgrades: https://stellar.org/protocol-upgrades · Network limits: https://lab.stellar.org/network-limits
- DeFi security standards: https://stellar.org/blog/ecosystem/stellar-defi-security-standards-and-best-practices

---

## 10. What to build: official guidance

- The theme is wide open: payments, DeFi tools, agents, games, developer tooling, or something that connects two 2026 releases.
- The Ideas tab sorts prompts from mild to wild and says: *"A sharp, working 'mild' project beats an unfinished moonshot."*
- **Already built a lot this year** (originality is judged against what exists): shielded pools and mixers, x402 paywalls, agent registries and marketplaces, ZK KYC gates, proof-of-reserves demos, and Battleship or poker clones.

---

## 11. Competition landscape

Snapshot of the StellarLight competitor list saved on **Tue Dec 22, 2026**: **742 builds** listed. Keyword counts below scan each build's name and blurb, so treat them as rough signals.

| Area | Builds matching (approx.) | Note |
|---|---|---|
| AI agents / x402 / MCP | ~300 | Heavily flooded |
| Escrow / milestones | ~140 | Flooded |
| Claimable balances | ~30 | Mostly escrow, gifts and payroll fallbacks, not pre-claim scam checks |
| Multisig / signers / thresholds | ~23 | Includes **Keyshift** (team signer availability) |
| RWA | ~21 | Crowded |
| Muxed addresses | ~20 | Flooded |
| Preflight / pre-sign / simulation | ~17 | Mostly agent-payment guards and Soroban simulators (e.g. Stellar Preflight, Vesper, SoroGuard) |
| Reconciliation | ~16 | Flooded |
| Trustline health | ~6 | Wallet-health style reports |
| Counterfeit assets | 1 | **Stellar Token Scout** (AI/x402 agent feed) |
| Slippage | ~1–4 | Very few |
| Impermanent loss | 0 | |
| Channel accounts | 0 | |

**Adjacent competitors to be aware of**

- *Stellar Token Scout*: counterfeit asset feed and pre-sign guard for AI agents over MCP/x402.
- *Stellar Preflight*: safety SDK for wallet send screens.
- *Keyshift*: checks whether a team can pay and change signers on a shared account when someone is away (overlaps signer simulation).
- *DepthAtlas*: LP funding and route depth decisions for issuers.
- Ecosystem cleanup tools such as StellarPrune and LumenWipe remove bad trustlines **after** the damage; they do not check a claimable balance before it is claimed.

**Mainnet evidence behind the ClaimBait idea (sampled Dec 22)**

- In the latest ~1,000 mainnet claimable balances, spam issuers pushed lookalike tickers (e.g. \`SOL\`, \`XRP\`, \`GOLD\`, \`BANK\`).
- Most spam issuers used free-hosting \`home_domain\` values such as \`*.pages.dev\` or \`*.vercel.app\`.
- Only **3 of 40** checked spam issuer domains were on the StellarExpert blocked-domains list, so a blocklist alone misses most of them.
- Claiming an asset you don't trust yet requires opening a trustline, which locks **0.5 XLM** of base reserve.

---

## 12. Rules to remember while building

1. **Fresh work only.** Start from the empty \`Stellar-Hacks\` repo. If patterns are reused from \`nchedo\` or \`talvo\` (for example the server security helpers or \`audit-secrets.js\`), disclose it in the README.
2. **Judges run it.** Make the clean-clone path bulletproof and state anything mocked.
3. **Real on-chain proof.** Use our own testnet transactions; never borrow hashes.
4. **One account.** Never use multiple DoraHacks accounts.
5. **No secrets** in the repo, README, demo or history.
6. **Submit early.** Target 6:00 PM WAT on Dec 29, three hours before the hard 9:00 PM WAT deadline.
