# BuildProof data model

BuildProof keeps three kinds of records apart. The UI labels every number with its source.

| Layer | Where it lives | Authoritative for | Never used as |
|---|---|---|---|
| **Off-chain app data** | Backend store (JSON file or Supabase) or, in demo mode, browser `localStorage` | Profiles, projects, teams, memberships, milestones, deliverables, submissions, activity, QuestPulse forecasts/votes/resolutions | Proof of funding or payout |
| **On-chain state** | BuildProof Anchor program on Solana devnet | Escrowed reward, funded lamports, winner, payout, cancellation/refund | — |
| **x402 records** | Backend store (`receipts`) | Which HTTP resources were paid for, settlement tx, at-most-once fulfillment | Escrow funding |

Type definitions: [`shared/types.ts`](../shared/types.ts). All mutations go through the commands in [`shared/domain.ts`](../shared/domain.ts). The server and demo mode run the same code.

## Entities

```
Profile ─┬─< Membership >─┬─ Project ─┬─< Deliverable (embedded)
         │                │           ├─< Milestone (embedded, contributorIds → Profile)
         │   Team >───────┘           ├─< Team (leadId → Profile)
         │                            ├─< Submission (submitterId, teamId?, deliverableIds)
         │                            ├─< Forecast ─< Vote (voterId → Profile; unique per forecast+voter)
         │                            ├─< OnchainTxRecord (log of signatures; state read from chain)
         │                            └─  onchain?: { programId, projectPda (request PDA), requestId, initTx }
         ├─< Follow
         └─< X402Receipt (userId / payer)
Activity (projectId?, actorId)
```

| Entity | Key fields | Rules (enforced in `shared/domain.ts`) |
|---|---|---|
| `Profile` | `id` (wallet address, or `demo:<handle>` for demo personas), `username` (unique), `skills`, links, `isDemo` | Must exist before joining, voting, creating or submitting |
| `Project` | `ownerId`, `moderatorIds`, `status` (`open → in_progress → review → completed`, any → `cancelled`), `participation` (`open`/`restricted`), `maxParticipants`, `plannedRewardSol` (owner's stated intention, **not** funding), `deliverables[]`, `milestones[]`, `links`, `onchain?` | Deadline in the future; milestones due ≤ deadline; only the owner edits or changes status |
| `Membership` | `projectId`, `profileId`, `teamId?`, `role` (`owner`/`lead`/`builder`/`collaborator`), `status` (`active`/`pending`/`invited`/`left`/`rejected`), `contribution` | One live membership per person per project (no duplicates); capacity enforced; restricted projects and team joins need approval; owners can't leave; team leads hand over first |
| `Team` | `projectId`, `name` (unique in project), `leadId` | Creator must be an active participant; one team led per person per project |
| `Submission` | `submitterId`, `teamId?`, `deliverableIds`, `links` (http/https only), `status`, `reviewNote`, `onchainTx?` | Active participants only, before the deadline; one open submission per person/team at a time; only the owner reviews; one winner per project |
| `Forecast` | `question`, `options[]` (default Yes/No), `closesAt`, `allowVoteChange`, `resolutionCriteria`, `resolverId`, `status`, `result?`, `updates[]`, `milestoneId?` | Only owner/moderators create; criteria ≥ 20 chars; resolver must be owner/moderator; status becomes `closed` automatically at `closesAt` |
| `Vote` | `forecastId`, `voterId`, `optionId` | One per voter per forecast; same-option revote → `DUPLICATE_VOTE`; change only if `allowVoteChange`; no votes after close; **individual votes are never returned to clients**, only tallies plus the requester's own vote |
| `X402Receipt` | `payloadHash` (sha256 of the payment payload), `resource`, `amount`, `asset`, `network`, `payTo`, `status` (`pending`/`settled`/`failed`), `txSignature`, `fulfilled` | A payment payload unlocks one response (409 on reuse); failed settlement → content withheld, `fulfilled=false` |
| `OnchainTxRecord` | `kind`, `signature`, `wallet`, `cluster` | A log only. Deduplicated by signature. The UI reads state from the program, never from this log |

## Persistence

* **File store** (default): `data/buildproof-db.json`, written atomically (temp file + rename) through a serialized write queue.
* **Supabase store** (recommended for deployment): set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` on the API host. The project **Build Proof** (`lndalpbbsgiigoxsctlb`) already has the schema applied ([`supabase/migrations/20261128210000_buildproof_app_store.sql`](../supabase/migrations/20261128210000_buildproof_app_store.sql)):
  * `bp_records(collection, id, data jsonb)` has one row per entity (profile, project, membership, vote and so on).
  * `bp_meta(version, seeded)` is a single row holding the commit counter.
  * `bp_apply(expected_version, upserts, deletes, mark_seeded)` applies one command's changes **atomically** and raises `40001` if another writer committed first. The API then re-runs the command on fresh state (optimistic concurrency), so several API instances are safe.
  * RLS is enabled with no policies, and `anon`/`authenticated` have no grants. Only the server's service-role key can read or write, so individual votes never reach browsers.
  * On first boot the API seeds the labeled demo data once (`SEED_DEMO_DATA=false` to skip).
  * The project also contains an older, separately designed set of tables (`profiles`, `projects`, `forecasts`, … with `SECURITY DEFINER` RPCs). The BuildProof API does not use or modify them.

* **Demo mode** (no `VITE_API_URL`): `localStorage["buildproof.demo.db.v1"]`, seeded from `shared/seed.ts`. Every seeded person is a `demo:` persona and every seeded project has `isDemo: true`. Both are badged "Demo" everywhere.

## Authentication

API mode: the wallet signs a one-time sign-in message (`POST /api/auth/nonce` → sign → `POST /api/auth/verify`). This is not a transaction and costs nothing. The server verifies the ed25519 signature with `tweetnacl` and returns a bearer token (7-day, in memory; users re-sign after a server restart). Commands run as the wallet that signed.

## API

| Method | Path | Notes |
|---|---|---|
| GET | `/api/health` | store kind, x402 status |
| POST | `/api/auth/nonce`, `/api/auth/verify`, `/api/auth/logout` · GET `/api/auth/me` | wallet message sign-in |
| GET | `/api/state` | public view (tallies, own votes, own receipts) |
| POST | `/api/commands/:name` | any command in `COMMANDS` (`createProject`, `joinProject`, `castVote`, …). Domain errors → 4xx `{ error, message }` |
| GET | `/api/x402/catalog` | paid resources, prices, network, payTo |
| GET | `/api/x402/receipts` | caller's receipts |
| GET | `/api/paid/project-analysis?projectId=` | x402-protected |
| GET | `/api/paid/market-research?category=` | x402-protected |
