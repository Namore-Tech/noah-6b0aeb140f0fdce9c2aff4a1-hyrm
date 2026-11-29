//! Runtime tests: the program runs inside solana-program-test (Solana runtime, system program,
//! rent, PDA checks) via its native entrypoint. Run: `cargo test` in contracts/.
//! The TypeScript suite in contracts/tests/ runs the same scenarios against `anchor test`.

use anchor_lang::{AccountDeserialize, InstructionData, ToAccountMetas};
use buildproof::{accounts as accs, instruction as ixs, BuildProofError, Escrow, Request, RequestStatus, Submission, SubmissionStatus, REVIEW_WINDOW_SECS};
use solana_program_test::{processor, ProgramTest, ProgramTestContext};
use solana_sdk::{
    account_info::AccountInfo,
    clock::Clock,
    entrypoint::ProgramResult,
    instruction::{Instruction, InstructionError},
    pubkey::Pubkey,
    signature::{Keypair, Signer},
    system_instruction, system_program,
    transaction::{Transaction, TransactionError},
};

const SOL: u64 = 1_000_000_000;
const REWARD: u64 = SOL / 2;

// Anchor's entry has stricter lifetimes than processor! expects; leak a copy for the test runtime.
fn entry(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let accounts = Box::leak(Box::new(accounts.to_vec()));
    buildproof::entry(program_id, accounts, data)
}

struct Env {
    ctx: ProgramTestContext,
    requester: Keypair,
    builder_a: Keypair,
    builder_b: Keypair,
    stranger: Keypair,
}

async fn setup() -> Env {
    // Default: run the program natively. With SBF_OUT_DIR=<dir containing buildproof.so>,
    // run the same tests against the compiled on-chain binary instead.
    let use_sbf = std::env::var("SBF_OUT_DIR").is_ok();
    let mut pt = if use_sbf {
        ProgramTest::new("buildproof", buildproof::ID, None)
    } else {
        ProgramTest::new("buildproof", buildproof::ID, processor!(entry))
    };
    pt.prefer_bpf(use_sbf);
    let mut ctx = pt.start_with_context().await;
    let env_keys = [Keypair::new(), Keypair::new(), Keypair::new(), Keypair::new()];
    for k in &env_keys {
        let ix = system_instruction::transfer(&ctx.payer.pubkey(), &k.pubkey(), 10 * SOL);
        let bh = ctx.get_new_latest_blockhash().await.unwrap();
        let tx = Transaction::new_signed_with_payer(&[ix], Some(&ctx.payer.pubkey()), &[&ctx.payer], bh);
        ctx.banks_client.process_transaction(tx).await.unwrap();
    }
    let [requester, builder_a, builder_b, stranger] = env_keys;
    Env { ctx, requester, builder_a, builder_b, stranger }
}

fn request_pda(requester: &Pubkey, id: u64) -> Pubkey {
    Pubkey::find_program_address(&[b"request", requester.as_ref(), &id.to_le_bytes()], &buildproof::ID).0
}
fn escrow_pda(request: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[b"escrow", request.as_ref()], &buildproof::ID).0
}
fn submission_pda(request: &Pubkey, builder: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[b"submission", request.as_ref(), builder.as_ref()], &buildproof::ID).0
}

impl Env {
    async fn now(&mut self) -> i64 {
        self.ctx.banks_client.get_sysvar::<Clock>().await.unwrap().unix_timestamp
    }

    async fn set_time(&mut self, ts: i64) {
        let mut clock = self.ctx.banks_client.get_sysvar::<Clock>().await.unwrap();
        clock.unix_timestamp = ts;
        self.ctx.set_sysvar(&clock);
    }

    /// Fee payer is the test payer so balance assertions on signers are exact.
    async fn send(&mut self, ix: Instruction, signer: &Keypair) -> Result<(), TransactionError> {
        let bh = self.ctx.get_new_latest_blockhash().await.unwrap();
        let tx = Transaction::new_signed_with_payer(&[ix], Some(&self.ctx.payer.pubkey()), &[&self.ctx.payer, signer], bh);
        self.ctx.banks_client.process_transaction(tx).await.map_err(|e| e.unwrap())
    }

    async fn lamports(&mut self, k: &Pubkey) -> u64 {
        self.ctx.banks_client.get_account(*k).await.unwrap().map(|a| a.lamports).unwrap_or(0)
    }

    async fn request(&mut self, k: &Pubkey) -> Request {
        let a = self.ctx.banks_client.get_account(*k).await.unwrap().expect("request account");
        Request::try_deserialize(&mut a.data.as_slice()).unwrap()
    }
    async fn escrow(&mut self, k: &Pubkey) -> Escrow {
        let a = self.ctx.banks_client.get_account(*k).await.unwrap().expect("escrow account");
        Escrow::try_deserialize(&mut a.data.as_slice()).unwrap()
    }
    async fn submission(&mut self, k: &Pubkey) -> Submission {
        let a = self.ctx.banks_client.get_account(*k).await.unwrap().expect("submission account");
        Submission::try_deserialize(&mut a.data.as_slice()).unwrap()
    }

    fn create_ix(&self, requester: &Pubkey, id: u64, title: &str, reward: u64, deadline: i64) -> Instruction {
        let request = request_pda(requester, id);
        Instruction {
            program_id: buildproof::ID,
            accounts: accs::CreateRequest { requester: *requester, request, escrow: escrow_pda(&request), system_program: system_program::ID }.to_account_metas(None),
            data: ixs::CreateRequest {
                request_id: id,
                title: title.to_string(),
                content_uri: "https://buildproof.app/projects/abc".into(),
                metadata_uri: "buildproof:abc".into(),
                reward_lamports: reward,
                deadline,
            }
            .data(),
        }
    }

    async fn create(&mut self, id: u64) -> Pubkey {
        let deadline = self.now().await + 3 * 86_400;
        let ix = self.create_ix(&self.requester.pubkey(), id, "Treasury dashboard", REWARD, deadline);
        let r = self.requester.insecure_clone();
        self.send(ix, &r).await.unwrap();
        request_pda(&self.requester.pubkey(), id)
    }

    fn fund_ix(signer: &Pubkey, request: Pubkey) -> Instruction {
        Instruction {
            program_id: buildproof::ID,
            accounts: accs::FundRequest { requester: *signer, request, escrow: escrow_pda(&request), system_program: system_program::ID }.to_account_metas(None),
            data: ixs::FundRequest {}.data(),
        }
    }

    fn submit_ix(builder: &Pubkey, request: Pubkey, uri: &str) -> Instruction {
        Instruction {
            program_id: buildproof::ID,
            accounts: accs::SubmitWork { builder: *builder, request, submission: submission_pda(&request, builder), system_program: system_program::ID }.to_account_metas(None),
            data: ixs::SubmitWork { metadata_uri: uri.into() }.data(),
        }
    }

    fn revise_ix(builder: &Pubkey, request: Pubkey, submission: Pubkey, uri: &str) -> Instruction {
        Instruction {
            program_id: buildproof::ID,
            accounts: accs::ReviseSubmission { builder: *builder, request, submission }.to_account_metas(None),
            data: ixs::ReviseSubmission { metadata_uri: uri.into() }.data(),
        }
    }

    fn select_ix(signer: &Pubkey, request: Pubkey, submission: Pubkey, escrow: Pubkey) -> Instruction {
        Instruction {
            program_id: buildproof::ID,
            accounts: accs::SelectWinner { requester: *signer, request, submission, escrow }.to_account_metas(None),
            data: ixs::SelectWinner {}.data(),
        }
    }

    fn claim_ix(winner: &Pubkey, request: Pubkey, escrow: Pubkey) -> Instruction {
        Instruction {
            program_id: buildproof::ID,
            accounts: accs::ClaimReward { winner: *winner, request, escrow }.to_account_metas(None),
            data: ixs::ClaimReward {}.data(),
        }
    }

    fn cancel_ix(signer: &Pubkey, request: Pubkey, escrow: Pubkey) -> Instruction {
        Instruction {
            program_id: buildproof::ID,
            accounts: accs::CancelRequest { requester: *signer, request, escrow }.to_account_metas(None),
            data: ixs::CancelRequest {}.data(),
        }
    }
}

fn code(e: BuildProofError) -> u32 {
    6000 + e as u32
}

fn assert_custom(res: Result<(), TransactionError>, expected: u32) {
    match res {
        Err(TransactionError::InstructionError(_, InstructionError::Custom(c))) => assert_eq!(c, expected, "wrong error code"),
        other => panic!("expected custom error {expected}, got {other:?}"),
    }
}

/// Anchor's ConstraintSeeds error code (PDA derivation mismatch).
const CONSTRAINT_SEEDS: u32 = 2006;

fn assert_custom_any(res: Result<(), TransactionError>, allowed: &[u32]) {
    match res {
        Err(TransactionError::InstructionError(_, InstructionError::Custom(c))) => assert!(allowed.contains(&c), "error {c} not in {allowed:?}"),
        other => panic!("expected one of {allowed:?}, got {other:?}"),
    }
}

fn assert_fails(res: Result<(), TransactionError>) {
    assert!(res.is_err(), "expected the transaction to fail");
}

// ------------------------------------------------------------------------------- tests

#[tokio::test]
async fn full_lifecycle_create_fund_submit_select_claim() {
    let mut env = setup().await;
    let (req_kp, a, b) = (env.requester.insecure_clone(), env.builder_a.insecure_clone(), env.builder_b.insecure_clone());
    let request = env.create(1).await;
    let escrow = escrow_pda(&request);
    let r = env.request(&request).await;
    assert_eq!(r.status, RequestStatus::Open);
    assert_eq!(r.reward_lamports, REWARD);
    assert_eq!(r.requester, req_kp.pubkey());

    let requester_before = env.lamports(&req_kp.pubkey()).await;
    let escrow_before = env.lamports(&escrow).await;
    env.send(Env::fund_ix(&req_kp.pubkey(), request), &req_kp).await.unwrap();
    assert_eq!(env.lamports(&escrow).await - escrow_before, REWARD);
    assert_eq!(requester_before - env.lamports(&req_kp.pubkey()).await, REWARD);
    assert_eq!(env.escrow(&escrow).await.amount, REWARD);
    assert_eq!(env.request(&request).await.status, RequestStatus::Funded);

    env.send(Env::submit_ix(&a.pubkey(), request, "https://github.com/a/work"), &a).await.unwrap();
    env.send(Env::submit_ix(&b.pubkey(), request, "https://github.com/b/work"), &b).await.unwrap();
    assert_eq!(env.request(&request).await.submission_count, 2);

    let sub_a = submission_pda(&request, &a.pubkey());
    env.send(Env::select_ix(&req_kp.pubkey(), request, sub_a, escrow), &req_kp).await.unwrap();
    let r = env.request(&request).await;
    assert_eq!(r.status, RequestStatus::WinnerSelected);
    assert_eq!(r.winner, Some(a.pubkey()));
    assert_eq!(r.winning_submission, Some(sub_a));
    assert_eq!(env.submission(&sub_a).await.status, SubmissionStatus::Winner);

    let a_before = env.lamports(&a.pubkey()).await;
    let escrow_lamports_before = env.lamports(&escrow).await;
    env.send(Env::claim_ix(&a.pubkey(), request, escrow), &a).await.unwrap();
    assert_eq!(env.lamports(&a.pubkey()).await - a_before, REWARD);
    assert_eq!(escrow_lamports_before - env.lamports(&escrow).await, REWARD);
    assert_eq!(env.escrow(&escrow).await.amount, 0);
    assert_eq!(env.request(&request).await.status, RequestStatus::Completed);

    // double claim is impossible
    assert_custom(env.send(Env::claim_ix(&a.pubkey(), request, escrow), &a).await, code(BuildProofError::InvalidStatus));
}

#[tokio::test]
async fn create_validates_fields_and_uniqueness() {
    let mut env = setup().await;
    let r = env.requester.insecure_clone();
    let now = env.now().await;
    let pk = r.pubkey();
    assert_custom(env.send(env.create_ix(&pk, 10, "  ", REWARD, now + 1000), &r).await, code(BuildProofError::EmptyTitle));
    assert_custom(env.send(env.create_ix(&pk, 11, &"x".repeat(65), REWARD, now + 1000), &r).await, code(BuildProofError::TitleTooLong));
    assert_custom(env.send(env.create_ix(&pk, 12, "ok", 10, now + 1000), &r).await, code(BuildProofError::RewardTooSmall));
    assert_custom(env.send(env.create_ix(&pk, 13, "ok", REWARD, now - 1), &r).await, code(BuildProofError::DeadlineInPast));
    assert_custom(env.send(env.create_ix(&pk, 14, "ok", REWARD, now + 400 * 86_400), &r).await, code(BuildProofError::DeadlineTooFar));
    env.create(15).await;
    // duplicate request id for the same requester: PDA already initialized
    assert_fails(env.send(env.create_ix(&pk, 15, "again", REWARD, now + 1000), &r).await);
    // the same id is fine for a different requester (PDAs are per requester)
    let s = env.stranger.insecure_clone();
    env.send(env.create_ix(&s.pubkey(), 15, "theirs", REWARD, now + 1000), &s).await.unwrap();
}

#[tokio::test]
async fn funding_requires_requester_and_happens_once() {
    let mut env = setup().await;
    let (r, s) = (env.requester.insecure_clone(), env.stranger.insecure_clone());
    let request = env.create(2).await;
    // a stranger cannot fund someone else's request (has_one requester)
    assert_custom(env.send(Env::fund_ix(&s.pubkey(), request), &s).await, code(BuildProofError::Unauthorized));
    assert_eq!(env.request(&request).await.status, RequestStatus::Open);
    env.send(Env::fund_ix(&r.pubkey(), request), &r).await.unwrap();
    // duplicate funding
    assert_custom(env.send(Env::fund_ix(&r.pubkey(), request), &r).await, code(BuildProofError::InvalidStatus));
    assert_eq!(env.escrow(&escrow_pda(&request)).await.amount, REWARD);
}

#[tokio::test]
async fn submissions_reject_requester_duplicates_and_late_work() {
    let mut env = setup().await;
    let (r, a, b) = (env.requester.insecure_clone(), env.builder_a.insecure_clone(), env.builder_b.insecure_clone());
    let request = env.create(3).await;
    assert_custom(env.send(Env::submit_ix(&r.pubkey(), request, "https://x"), &r).await, code(BuildProofError::RequesterCannotSubmit));
    assert_custom(env.send(Env::submit_ix(&a.pubkey(), request, " "), &a).await, code(BuildProofError::EmptyUri));
    env.send(Env::submit_ix(&a.pubkey(), request, "https://v1"), &a).await.unwrap();
    // duplicate submission account
    assert_fails(env.send(Env::submit_ix(&a.pubkey(), request, "https://v1-again"), &a).await);

    // revisions: only the builder, revision counter increments
    let sub_a = submission_pda(&request, &a.pubkey());
    env.send(Env::revise_ix(&a.pubkey(), request, sub_a, "https://v2"), &a).await.unwrap();
    let s = env.submission(&sub_a).await;
    assert_eq!((s.revision, s.metadata_uri.as_str()), (1, "https://v2"));
    assert_fails(env.send(Env::revise_ix(&b.pubkey(), request, sub_a, "https://hijack"), &b).await);

    // late work
    let deadline = env.request(&request).await.deadline;
    env.set_time(deadline + 1).await;
    assert_custom(env.send(Env::submit_ix(&b.pubkey(), request, "https://late"), &b).await, code(BuildProofError::DeadlinePassed));
    assert_custom(env.send(Env::revise_ix(&a.pubkey(), request, sub_a, "https://late-rev"), &a).await, code(BuildProofError::DeadlinePassed));
    assert_eq!(env.request(&request).await.submission_count, 1);
}

#[tokio::test]
async fn winner_selection_rules() {
    let mut env = setup().await;
    let (r, a, b, s) = (env.requester.insecure_clone(), env.builder_a.insecure_clone(), env.builder_b.insecure_clone(), env.stranger.insecure_clone());
    let request = env.create(4).await;
    let escrow = escrow_pda(&request);
    env.send(Env::submit_ix(&a.pubkey(), request, "https://a"), &a).await.unwrap();
    let sub_a = submission_pda(&request, &a.pubkey());

    // unfunded → cannot select
    assert_custom(env.send(Env::select_ix(&r.pubkey(), request, sub_a, escrow), &r).await, code(BuildProofError::InvalidStatus));
    env.send(Env::fund_ix(&r.pubkey(), request), &r).await.unwrap();

    // only the requester
    assert_custom(env.send(Env::select_ix(&s.pubkey(), request, sub_a, escrow), &s).await, code(BuildProofError::Unauthorized));

    // account substitution: a submission that belongs to another request
    let other = env.create(40).await;
    env.send(Env::submit_ix(&b.pubkey(), other, "https://b-other"), &b).await.unwrap();
    let foreign_sub = submission_pda(&other, &b.pubkey());
    // rejected by PDA re-derivation (seeds bind the submission to this request) or the explicit check
    assert_custom_any(env.send(Env::select_ix(&r.pubkey(), request, foreign_sub, escrow), &r).await, &[CONSTRAINT_SEEDS, code(BuildProofError::SubmissionRequestMismatch)]);
    // escrow of another request
    assert_fails(env.send(Env::select_ix(&r.pubkey(), request, sub_a, escrow_pda(&other)), &r).await);

    env.send(Env::select_ix(&r.pubkey(), request, sub_a, escrow), &r).await.unwrap();
    // second selection
    assert_custom(env.send(Env::select_ix(&r.pubkey(), request, sub_a, escrow), &r).await, code(BuildProofError::InvalidStatus));
}

#[tokio::test]
async fn claim_rules_and_escrow_substitution() {
    let mut env = setup().await;
    let (r, a, b) = (env.requester.insecure_clone(), env.builder_a.insecure_clone(), env.builder_b.insecure_clone());
    let request = env.create(5).await;
    let escrow = escrow_pda(&request);
    env.send(Env::fund_ix(&r.pubkey(), request), &r).await.unwrap();
    env.send(Env::submit_ix(&a.pubkey(), request, "https://a"), &a).await.unwrap();
    env.send(Env::submit_ix(&b.pubkey(), request, "https://b"), &b).await.unwrap();

    // before a winner exists
    assert_custom(env.send(Env::claim_ix(&a.pubkey(), request, escrow), &a).await, code(BuildProofError::InvalidStatus));
    env.send(Env::select_ix(&r.pubkey(), request, submission_pda(&request, &a.pubkey()), escrow), &r).await.unwrap();

    // non-winner, and the requester, cannot claim
    assert_custom(env.send(Env::claim_ix(&b.pubkey(), request, escrow), &b).await, code(BuildProofError::NotWinner));
    assert_custom(env.send(Env::claim_ix(&r.pubkey(), request, escrow), &r).await, code(BuildProofError::NotWinner));

    // a funded escrow from another request cannot be drained through this request
    let other = env.create(50).await;
    env.send(Env::fund_ix(&r.pubkey(), other), &r).await.unwrap();
    assert_fails(env.send(Env::claim_ix(&a.pubkey(), request, escrow_pda(&other)), &a).await);
    assert_eq!(env.escrow(&escrow_pda(&other)).await.amount, REWARD);

    env.send(Env::claim_ix(&a.pubkey(), request, escrow), &a).await.unwrap();
    assert_custom(env.send(Env::claim_ix(&a.pubkey(), request, escrow), &a).await, code(BuildProofError::InvalidStatus));
}

#[tokio::test]
async fn cancel_and_refund_rules() {
    let mut env = setup().await;
    let (r, a, s) = (env.requester.insecure_clone(), env.builder_a.insecure_clone(), env.stranger.insecure_clone());

    // Open (unfunded): cancel, nothing to refund
    let open = env.create(6).await;
    env.send(Env::cancel_ix(&r.pubkey(), open, escrow_pda(&open)), &r).await.unwrap();
    assert_eq!(env.request(&open).await.status, RequestStatus::Cancelled);
    assert_custom(env.send(Env::cancel_ix(&r.pubkey(), open, escrow_pda(&open)), &r).await, code(BuildProofError::AlreadyCancelled));
    assert_custom(env.send(Env::fund_ix(&r.pubkey(), open), &r).await, code(BuildProofError::InvalidStatus));

    // Funded, no submissions: full refund, exactly once
    let funded = env.create(7).await;
    let esc = escrow_pda(&funded);
    env.send(Env::fund_ix(&r.pubkey(), funded), &r).await.unwrap();
    assert_custom(env.send(Env::cancel_ix(&s.pubkey(), funded, esc), &s).await, code(BuildProofError::Unauthorized));
    let before = env.lamports(&r.pubkey()).await;
    env.send(Env::cancel_ix(&r.pubkey(), funded, esc), &r).await.unwrap();
    assert_eq!(env.lamports(&r.pubkey()).await - before, REWARD);
    assert_eq!(env.escrow(&esc).await.amount, 0);
    assert_custom(env.send(Env::cancel_ix(&r.pubkey(), funded, esc), &r).await, code(BuildProofError::AlreadyCancelled));
    assert!(env.lamports(&esc).await > 0, "escrow keeps its rent reserve");

    // Funded with submissions: locked until deadline + review window
    let reviewed = env.create(8).await;
    let esc = escrow_pda(&reviewed);
    env.send(Env::fund_ix(&r.pubkey(), reviewed), &r).await.unwrap();
    env.send(Env::submit_ix(&a.pubkey(), reviewed, "https://a"), &a).await.unwrap();
    assert_custom(env.send(Env::cancel_ix(&r.pubkey(), reviewed, esc), &r).await, code(BuildProofError::ReviewWindowActive));
    let deadline = env.request(&reviewed).await.deadline;
    env.set_time(deadline + REVIEW_WINDOW_SECS - 10).await;
    assert_custom(env.send(Env::cancel_ix(&r.pubkey(), reviewed, esc), &r).await, code(BuildProofError::ReviewWindowActive));
    env.set_time(deadline + REVIEW_WINDOW_SECS + 1).await;
    let before = env.lamports(&r.pubkey()).await;
    env.send(Env::cancel_ix(&r.pubkey(), reviewed, esc), &r).await.unwrap();
    assert_eq!(env.lamports(&r.pubkey()).await - before, REWARD);
}

#[tokio::test]
async fn no_cancellation_after_winner_selected() {
    let mut env = setup().await;
    let (r, a) = (env.requester.insecure_clone(), env.builder_a.insecure_clone());
    let request = env.create(9).await;
    let esc = escrow_pda(&request);
    env.send(Env::fund_ix(&r.pubkey(), request), &r).await.unwrap();
    env.send(Env::submit_ix(&a.pubkey(), request, "https://a"), &a).await.unwrap();
    env.send(Env::select_ix(&r.pubkey(), request, submission_pda(&request, &a.pubkey()), esc), &r).await.unwrap();
    let deadline = env.request(&request).await.deadline;
    env.set_time(deadline + REVIEW_WINDOW_SECS + 100).await;
    assert_custom(env.send(Env::cancel_ix(&r.pubkey(), request, esc), &r).await, code(BuildProofError::WinnerAlreadySelected));
    // winner can still claim after the window
    env.send(Env::claim_ix(&a.pubkey(), request, esc), &a).await.unwrap();
    assert_custom(env.send(Env::cancel_ix(&r.pubkey(), request, esc), &r).await, code(BuildProofError::WinnerAlreadySelected));
}

#[tokio::test]
async fn funding_after_deadline_is_rejected() {
    let mut env = setup().await;
    let r = env.requester.insecure_clone();
    let request = env.create(11).await;
    let deadline = env.request(&request).await.deadline;
    env.set_time(deadline).await;
    assert_custom(env.send(Env::fund_ix(&r.pubkey(), request), &r).await, code(BuildProofError::DeadlinePassed));
}
