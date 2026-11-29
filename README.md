# BuildProof + QuestPulse

**Bring an idea. Find a builder. Prove what you can create.**

BuildProof is a Solana-native project marketplace. Owners publish projects with deliverables and deadlines, builders join individually or as teams and submit proof of work, and owners review submissions and select winners. SOL rewards are escrowed and paid by a separately built Anchor program. **QuestPulse**, built into every project page, lets the community forecast project progress with free, off-chain votes. **x402** powers paid research and API resources for people and agents.

Stack: React 19 · TypeScript · Vite · Tailwind + shadcn/ui · Framer Motion · Lucide · Solana wallet adapter · Anchor 0.31 program + client · x402 V2 SDKs · Express API.

## Quick start

```bash
npm install                 # .npmrc sets legacy-peer-deps (the starter's pinned deps)
cp .env.example .env        # then edit

# Option A: demo mode (no backend): data lives in your browser, clearly labeled
VITE_API_URL= npm run dev

# Option B: shared backend (recommended)
npm run dev:all             # Vite on :5173 + API on :8787 (set VITE_API_URL=http://localhost:8787)
```

Other scripts: `npm run build` · `npm run typecheck` · `npm test` · `npm run start:api` · `npm run contracts:build` · `npm run contracts:test`.

The Anchor program, its tests and Devnet deployment steps are in [`contracts/README.md`](contracts/README.md).

### Modes

| | Demo mode (`VITE_API_URL` empty) | API mode |
|---|---|---|
| Storage | `localStorage` in this browser | **Supabase** (`bp_records` + atomic `bp_apply` commits), or a local JSON file when Supabase isn't configured |
| Identity | Connected wallet, or a **demo persona** from the "Demo" menu | Connected wallet, verified by signing a message (no tx) |
| Rules | Same domain code as the server | Enforced server-side |
| x402 | Disabled (never simulated) | Enabled when `X402_PAY_TO` is set |
| Labels | Banner, "Demo" badges on every seeded person/project | "Shared backend" |

On-chain escrow works in both modes once `VITE_BUILDPROOF_PROGRAM_ID` is set, and always uses a real wallet.

## Deploy the frontend to Vercel

`vercel.json` is included. It builds with Vite to `dist/` and rewrites routes to `index.html` so deep links work.

1. Push this branch to GitHub, then in Vercel choose **Add New → Project** and import the repo (framework: Vite).
2. Add environment variables (Production and Preview):
   - `VITE_REACT_APP_SOLANA_RPC_URL`: a devnet RPC. Use a **domain-restricted** key, because it ships to browsers.
   - `VITE_BUILDPROOF_PROGRAM_ID`: your deployed program (see `contracts/README.md`).
   - `VITE_API_URL`: the URL of the BuildProof API (below). Leave it empty for demo mode.
3. Deploy. Every push to the branch then gets a preview URL.

### API on Render

`render.yaml` is a Render Blueprint for the API (`server/`). It sets up a Node web service with `npm ci`, `npm run start:api`, and a `/api/health` check.

1. In Render, choose **New → Blueprint**, select this repo, and use branch `feat/buildproof`.
2. Fill in the secret values Render asks for:
   - `SUPABASE_SERVICE_ROLE_KEY`: from Supabase → Project Settings → API Keys.
   - `CORS_ORIGINS`: your Vercel URL.
   - `X402_PAY_TO`: your devnet wallet that receives USDC.
   - `ANTHROPIC_API_KEY`: optional.
3. Deploy, then open `https://<service>.onrender.com/api/health`. It should show `"store":"supabase"` and `"x402":{"enabled":true}`.
4. Set `VITE_API_URL=https://<service>.onrender.com` in Vercel and redeploy the frontend.

Render's free plan sleeps when idle, so the first request after a pause takes about 30–60 seconds. Data is safe because it lives in Supabase, not on the instance.

## Hackathon demo script

1. **Dashboard.** Point out the provenance legend: On-chain, Off-chain, Community opinion, x402.
2. **Discover → Treasury Pulse.** Walk the proof strip (Built / Escrow / Pulse), then the **Team** tab: who's involved, each person's role, skills, contribution and milestone credits.
3. Open **QuestPulse** in the nav to see the analytics, then pick a forecast. Use **Demo → Omar** to vote on its page. The tally updates and no wallet prompt appears; switching your vote is allowed until close.
4. Open **Demo → Amara (owner)**. Create a forecast (try **Draft** from a milestone), close voting, then resolve it with evidence.
5. **Submissions → Run review assistant** on the Anchor Audit project (as Kenji) to show the missing-deliverables rubric.
6. Switch to **your wallet**, publish a project, open **Funding**, then create and fund the escrow on devnet. The confirmed signature links to the explorer, and the escrow lane turns "verified". A second wallet joins and submits on-chain, you select it as winner, and it claims.
7. **Agents → Paid Research.** See the price before paying, the limits, approval, wallet signature and settlement tx; the receipt appears in the **Ledger**.

## Implemented features

- **Dashboard:** owned/joined projects, funding txs and wins (labeled by source), forecast votes, invitations and requests to answer, upcoming deadlines, Scout recommendations, activity feed.
- **Discovery:** search plus filters for category, skills, status, deadline, planned reward, team size, open slots and completion; four sort orders. Cards show status, owner, deadline, reward, participants/teams, milestone progress, submissions and forecast headline.
- **Project detail:** description, problem, goals, deliverables (with submitted state), skills, category, owner, dates, status, links, milestones, a three-lane proof strip, and tabs for Overview, Team, Milestones, Submissions, QuestPulse, Funding and Activity.
- **Team & participants:** owner, teams (lead first) and individual builders, each with avatar, name/@username, role, moderator badge, status, bio, skills (project-relevant ones highlighted), editable contribution, milestone credits, submissions, GitHub and portfolio links, and a clickable profile. Pending requests and invites are shown to the people who can act on them.
- **Participation:** join open projects, request access to restricted ones, form teams, invite collaborators (by @username, optionally to a team), request to join a team, approve/decline, accept/decline invites, leave or withdraw, and follow. Duplicate participation, capacity, deadlines and permissions are enforced.
- **Submissions:** claim deliverables with links (http/https), one open submission per person or team, owner review (under review / accept / don't accept / winner), one winner per project.
- **QuestPulse hub (`/questpulse`):** its own section in the nav. It has KPIs (open forecasts, votes in the last 7 days vs the previous week, votes per forecast, and community accuracy, meaning how often the community's leading option matched the resolved result), a votes-per-day chart, sentiment by project, and a filterable list (status, project, search). Each forecast has its own page (`/questpulse/:id`) with the voting panel, a stat rail (votes, leader and margin, time left, vote-change policy), a cumulative vote-trend chart with a crosshair tooltip, a table view and related forecasts. Charts use a categorical palette validated for colorblind separation, in light and dark. The project page's QuestPulse tab shows compact tiles that link to each forecast's page.
- **QuestPulse rules:** owner and moderators create forecasts (Yes/No or 2–6 options, closing time, vote-change setting, resolution criteria, named resolver, optional milestone link). Members vote, see their own vote, totals, percentages and a cumulative trend chart. Closing is automatic at the deadline or manual; resolution records evidence and shows the community's lean next to the result. Updates and cancellation are supported. Votes are **off-chain** and never touch Solana; a static test and an end-to-end network check confirm it.
- **Solana:** wallet connect/disconnect (Phantom plus Wallet Standard wallets), message-signature sign-in, and Anchor client calls for init, fund, submit, select winner, claim and cancel/refund. Transaction states, explorer links, readable errors, and live account and vault reads mean a reward shows as "funded" only when verified on-chain.
- **x402:** a V2 `exact` scheme on Solana devnet via the official SDKs. The catalog shows prices before payment. The paid endpoints are a project analysis report and marketplace research. The flow includes verification, settlement, receipts, at-most-once fulfillment, fail-closed behavior, failure and pending states, and an approval dialog with per-request and session limits.
- **Agents:** **Project Scout** (skill/time/slot scoring with explanations), **Submission Review Assistant** (deliverable coverage rubric; owner decides), **Milestone Assistant** (measurable milestones plus forecast questions and criteria), and the **Paid Research Agent** (x402, user-approved limits, report of resources used). The first three are rule-based and labeled as such. An optional LLM narrative is added to paid analysis reports when `ANTHROPIC_API_KEY` is set server-side.
- **Ledger:** on-chain tx log kept separate from x402 receipts.
- **Project documents:** every project needs at least one brief document (PDF, DOCX, Markdown, text or image, 10 MB each, up to 8). Files are checked by their leading bytes, stored in a private Supabase Storage bucket (local disk in development), private to the uploader until attached, and downloaded with `attachment` and `nosniff` headers.
- **Project Review agent:** a rule-based readiness check of a brief, documents, deliverables, timeline, reward and team, with a score and the fixes to make first. Opened from any project page.
- **Startup share market (`/market`, devnet test market):** startups list, sell shares through offerings and trade on an order book with live candlestick charts (M1–D1), depth and a trade tape, in an MT5-style terminal. Founders publish self-reported financial reports with bank statements, anchor each report's hash on Solana with a Memo transaction, pay dividends, and record treasury payments that every visitor's browser checks against Solana. Balances are test USDC and shares aren't securities. See [`docs/MARKET.md`](docs/MARKET.md).
- **Design:** graphite light theme and midnight-black dark theme with one light-blue accent, solid panels with hairline borders, and blur only on the top bar and overlays. Radius is set by element size, Geist is self-hosted, and the theme is applied before first paint. Tokens live in `src/index.css` and `tailwind.config.js`. Motion is limited to a page entrance and responses to actions, and respects `prefers-reduced-motion`. In-app confirm and prompt dialogs replace the browser's own.
- **Accessibility and responsiveness:** responsive layout (collapsing sidebar on desktop, bottom nav on mobile), skip link, visible focus, aria labels, and loading, empty and error states.
- **Anchor program** (`contracts/`): `create_request`, `fund_request`, `submit_work`, `revise_submission`, `select_winner`, `claim_reward`, `cancel_request`. It uses a program-owned escrow PDA, verified funding, a review window before cancellation, and 7 events. It builds to SBF and is ready to deploy to Devnet.

## Testing

`npm test` runs 65 tests (5 more run once the program binary is built):
- `tests/market.test.ts`: listing and offerings, price-time matching, holds and cancels, no self-trades, cash and share conservation, halts, dividends, report hashes, payment validation, faucet limits, demo bots trading demo startups only, compaction keeping candles identical, and the candles API.
- `tests/domain.test.ts`: participation (duplicates, capacity, approvals, teams, invites, leaving), submissions, forecast create/vote/duplicate/lock/close/resolve, vote privacy, atomic failures, labeled seed, agents.
- `tests/server.test.ts`: wallet sign-in (forged signature and nonce replay rejected), command auth and HTTP errors, API vote duplicate prevention, x402 not-configured → 503, duplicate payment → 409, malformed header → 400.
- `tests/x402-flow.test.ts`: against a mock facilitator: 402 requirements (USDC devnet amount, payTo, network), verify → fulfill → settle → receipt, reuse rejected, settlement failure withholds content, 404 not charged.
- `tests/questpulse-offchain.test.ts`: vote code paths import no Solana/Anchor code.
- `tests/supabase-store.test.ts`: the Supabase store against a fake with the same compare-and-swap rules as `bp_apply`. It covers seeding once, committing only changed rows, two API instances racing with no lost updates and duplicates still rejected, deletions, and the API end to end.
- `tests/questpulse-analytics.test.ts`: hub statistics, community accuracy, votes per day (switched votes counted once), option series and project sentiment.
- `tests/onchain-client.test.ts`: the app's own transaction builders against the **compiled program** in LiteSVM. It runs the full demo flow with exact balance checks, plus unauthorized, duplicate, refund and UTF-8 cases. It's skipped until `contracts/target/deploy/buildproof.so` is built.

`npm run contracts:test` runs the program's 9 integration test suites (solana-program-test). Run them again against the compiled binary with `SBF_OUT_DIR=contracts/target/deploy`.

## External configuration you must provide

| What | Why | Where |
|---|---|---|
| Nothing for escrow: deployed at `F5qCCSXiZTGX8yaWsrZNbpSudVguS86skQBS4QHg3Qd4` | On-chain escrow | Only set `VITE_BUILDPROOF_PROGRAM_ID` if you deploy your own build ([`contracts/README.md`](contracts/README.md#deploy-to-devnet)) |
| x402 recipient address (with devnet USDC ATA) | Enable paid resources | `X402_PAY_TO` |
| x402 facilitator supporting Solana devnet `exact` | Verify/settle payments | `X402_FACILITATOR_URL` (default x402.org) |
| Devnet SOL + devnet USDC in test wallets | Fees, escrow, x402 payments | faucets |
| Hosting for the API (Node 20+) | API mode | `npm run start:api`; set `CORS_ORIGINS` |
| Supabase service-role key | Persistence, sessions and document storage (schema and bucket already applied to project *Build Proof*) | `SUPABASE_SERVICE_ROLE_KEY` on the API host (server only) |
| Optional: Anthropic API key | Narrative in paid reports | `ANTHROPIC_API_KEY` |

## Known limits

- The escrow program is deployed on Devnet at `F5qCCSXiZTGX8yaWsrZNbpSudVguS86skQBS4QHg3Qd4` (upgrade authority `142EXUodm49DUVQ4EXqdPiMUPaMXhuKE5LJZysMRvfj8`, deployed in slot 527459876). It's also covered by native tests, tests against the compiled `.so`, and the frontend-client test in LiteSVM.
- Sign-in sessions persist in Supabase when the API runs with Supabase; with the file store they're in memory.
- The startup market is a test market. Real share sales need licensing and investor checks before any of this handles real money.
- The market keeps all data in the same JSON-row store as the rest of the app, which suits demo-scale volume. A production exchange would need a dedicated matching service and time-series storage.
- Scout, Review and Milestone assistants are heuristics, not LLMs, and the UI says so.

More detail: [docs/DATA_MODEL.md](docs/DATA_MODEL.md) · [docs/SOLANA_X402.md](docs/SOLANA_X402.md)
