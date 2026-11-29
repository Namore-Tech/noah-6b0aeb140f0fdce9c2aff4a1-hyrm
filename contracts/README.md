# BuildProof Anchor program

On-chain marketplace and reward layer for BuildProof. Requesters publish work requests, fund a SOL reward into a program-controlled escrow, builders submit deliverables, the requester selects a winner, and the winner claims the reward.

**Scope.** Project profiles, teams, bios, milestones and **QuestPulse forecasts are off-chain app data**. This program has no prediction, voting, betting, deposit or forecast instructions, accounts or events. **x402** payments for HTTP resources are verified by the app server and its facilitator. They never touch this program, and nothing here trusts an HTTP or frontend "payment succeeded" flag.

- Anchor `0.31.1` · Solana `2.3` · source: [`programs/buildproof/src/lib.rs`](programs/buildproof/src/lib.rs)
- IDL: `../src/lib/solana/idl/buildproof.json` (identical to the generated `target/idl/buildproof.json`)

## Escrow lifecycle

```
create_request ──▶ fund_request ──▶ submit_work (×N, revise_submission) ──▶ select_winner ──▶ claim_reward
   Open              Funded                                                  WinnerSelected     Completed
     │                  │
     └──────────────────┴──▶ cancel_request ──▶ Cancelled   (refunds escrow; never after a winner)
```

| Instruction | Signer | Allowed when | Effect | Event |
|---|---|---|---|---|
| `create_request(request_id: u64, title, content_uri, metadata_uri, reward_lamports: u64, deadline: i64)` | requester | always (unique `request_id` per requester) | inits `Request` + `Escrow` PDAs | `RequestCreated` |
| `fund_request()` | requester (`has_one`) | `Open`, before deadline | transfers exactly `reward_lamports` into the escrow, **verifies the lamports arrived**, then `Funded` | `RequestFunded` |
| `submit_work(metadata_uri)` | builder ≠ requester | `Open`/`Funded`, `now ≤ deadline` | inits one `Submission` PDA per builder | `WorkSubmitted` (revision 0) |
| `revise_submission(metadata_uri)` | that builder | `Open`/`Funded`, `now ≤ deadline` | updates URI, `revision += 1` | `WorkSubmitted` |
| `select_winner()` | requester | `Funded`, no winner yet, escrow ≥ reward | records winner + winning submission, `WinnerSelected` | `WinnerSelected` |
| `claim_reward()` | recorded winner | `WinnerSelected` | moves the escrowed amount to the winner, `amount = 0`, `Completed` | `RewardClaimed` |
| `cancel_request()` | requester | `Open`; `Funded` with 0 submissions; `Funded` with submissions only after `deadline + 7 days` | refunds the escrowed amount, `Cancelled` | `RequestCancelled` (+ `RewardRefunded` if > 0) |

The 7-day review window means a requester can't cancel and reclaim funds the moment builders deliver. If the requester never picks a winner, the funds aren't locked forever either: cancellation unlocks after `deadline + 7 days`.

## PDAs and accounts

| Account | Seeds | Fields |
|---|---|---|
| `Request` | `["request", requester, request_id.to_le_bytes()]` | requester, request_id, title (≤ 64 B), content_uri (≤ 200 B), metadata_uri (≤ 200 B), reward_lamports, deadline, created_at, status, winner, winning_submission, submission_count, bump, escrow_bump |
| `Escrow` | `["escrow", request]` | request, amount (escrowed lamports, excluding its rent reserve), bump |
| `Submission` | `["submission", request, builder]` | request, builder, metadata_uri (≤ 200 B), submitted_at, updated_at, revision, status (`Submitted`/`Winner`), bump |

The escrow is a **program-owned** PDA. Payouts debit only the tracked `amount`, never the rent reserve, so the account stays rent-exempt. Large content (descriptions, images, team bios) stays off-chain; the request stores short URIs. The app derives `request_id` as the first 8 bytes (LE) of `sha256("buildproof:" + projectId)`.

Status enums: `RequestStatus { Open, Funded, WinnerSelected, Completed, Cancelled }`, `SubmissionStatus { Submitted, Winner }`.

## Security properties (each one covered by a failing-case test)

- **Authority:** `has_one = requester` on fund/select/cancel; the winner's key must equal `request.winner` to claim; only the builder can revise their submission.
- **Account substitution:** every account is re-derived from its seeds with the stored bump. Escrow and submission also check their back-reference (`escrow.request == request`, `submission.request == request`). A submission or escrow from another request is rejected.
- **No double operations:** duplicate request IDs and duplicate submissions fail at `init`. Duplicate funding, double claim and double refund fail on status.
- **Funding is real:** the status changes to `Funded` only after the system-program transfer, and only if the escrow balance increased by exactly the reward.
- **Deadlines:** no funding or submissions or revisions after the deadline, so late work is rejected.
- **Never pays a non-winner, never pays twice, never cancels after a winner is selected.**
- Checked arithmetic everywhere, release builds have `overflow-checks = true`, and there are no unchecked accounts.

Errors (`6000+`): `EmptyTitle, TitleTooLong, EmptyUri, UriTooLong, RewardTooSmall (< 0.001 SOL), DeadlineInPast, DeadlineTooFar (> 366 d), DeadlinePassed, Unauthorized, InvalidStatus, FundingMismatch, EscrowMismatch, SubmissionRequestMismatch, RequesterCannotSubmit, WinnerAlreadySelected, InsufficientEscrow, NotWinner, AlreadyCancelled, ReviewWindowActive, MathOverflow`. The frontend maps them to readable messages.

## Build and test

Prerequisites: Rust, Solana CLI 2.3 (`agave-install init 2.3.13`), optionally Anchor CLI 0.31.1.

```bash
cd contracts

# Build the on-chain binary → target/deploy/buildproof.so (+ program keypair on first build)
cargo build-sbf --manifest-path programs/buildproof/Cargo.toml        # or: anchor build

# Integration tests (solana-program-test), 9 suites incl. every failure case above
cd tests-native && cargo test                                         # native execution
SBF_OUT_DIR=../target/deploy cargo test                               # same tests against the compiled .so

# Frontend client ↔ compiled program (LiteSVM), from the repo root
cd ../.. && npx vitest run tests/onchain-client.test.ts
```

Why two workspaces: `cargo build-sbf` uses the Solana platform toolchain (Cargo 1.84) and must parse every crate in the lockfile. Keeping the test-only `solana-program-test` tree in `tests-native/` (its own lockfile) keeps the program's dependency graph to Anchor only. `.cargo/config.toml` selects crate versions compatible with Rust 1.84, and `blake3` is pinned to `1.8.2` so `digest 0.11` (edition 2024) stays out.

Regenerate the IDL without the Anchor CLI:

```bash
cargo test -p buildproof --lib --features idl-build __anchor_private_print_idl -- --show-output --quiet > /tmp/idl-raw.txt
python3 scripts/assemble_idl.py /tmp/idl-raw.txt > target/idl/buildproof.json
cp target/idl/buildproof.json ../src/lib/solana/idl/buildproof.json
```

## Deploy to Devnet

**Deployed on Devnet at `F5qCCSXiZTGX8yaWsrZNbpSudVguS86skQBS4QHg3Qd4`** (upgrade authority `142EXUodm49DUVQ4EXqdPiMUPaMXhuKE5LJZysMRvfj8`, slot 527459876). It's set in `lib.rs`,
`Anchor.toml`, the frontend IDL and `src/lib/config.ts` (the app's default). Deploying at that
address needs its keypair, `buildproof-keypair.json`, which is kept out of git and was handed
to the repo owner separately. Put it at `contracts/target/deploy/buildproof-keypair.json`.

```bash
solana config set --url devnet
solana-keygen new -o ~/.config/solana/id.json           # deployer wallet, if you don't have one
solana airdrop 2 && solana airdrop 2                     # or https://faucet.solana.com (~2.4 SOL for a 330 KB program)

cd contracts
cargo build-sbf --manifest-path programs/buildproof/Cargo.toml   # or use the buildproof.so you were given
solana program deploy target/deploy/buildproof.so --program-id target/deploy/buildproof-keypair.json
solana program show F5qCCSXiZTGX8yaWsrZNbpSudVguS86skQBS4QHg3Qd4   # confirm
```

The deployer wallet becomes the upgrade authority. The app's Ledger page and each project's
Funding tab show the address and check live whether it's deployed.

**Using your own address instead:** create a new keypair
(`solana-keygen new -o target/deploy/buildproof-keypair.json --force`), run
`./scripts/sync-program-id.sh` (updates lib.rs, Anchor.toml, IDL, tests, `src/lib/config.ts`,
`.env.example`), rebuild, deploy, and set `VITE_BUILDPROOF_PROGRAM_ID` on Vercel.

## Frontend integration

The app's client is [`src/lib/solana/program.ts`](../src/lib/solana/program.ts). It builds unsigned transactions; the wallet adapter signs and sends them; `useOnchainTx` tracks *preparing → approve in wallet → submitted → confirmed / failed*.

```ts
import { ix, fetchOnchainProject } from "@/lib/solana/program";

// requester
const { tx, request } = await ix.createRequest(connection, wallet, { id: project.id, title: project.title, rewardSol: 1, deadline, contentUri });
await sendAndConfirm(tx);
await sendAndConfirm((await ix.fundRequest(connection, wallet, request)).tx);

// builder
await sendAndConfirm((await ix.submitWork(connection, wallet, request, "https://github.com/me/work")).tx);

// requester picks a builder (by wallet), winner claims
await sendAndConfirm((await ix.selectWinner(connection, wallet, request, builderWallet)).tx);
await sendAndConfirm((await ix.claimReward(connection, winnerWallet, request)).tx);

// read state (never from the app database)
const s = await fetchOnchainProject(connection, request);
s.verifiedFunded; // true only if status is Funded/WinnerSelected AND escrow.amount ≥ reward AND the escrow holds the lamports
```

`tests/onchain-client.test.ts` runs exactly these builders against the compiled program: the full demo flow with exact balance checks, plus unauthorized, duplicate, refund and UTF-8 byte-limit cases.
