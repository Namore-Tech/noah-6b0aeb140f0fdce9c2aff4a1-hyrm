//! BuildProof — on-chain work requests, SOL reward escrow and winner payout.
//!
//! Scope: this program is the marketplace + reward layer only. Project profiles, teams,
//! milestones and QuestPulse community forecasts are OFF-CHAIN application data. There are
//! deliberately no prediction, voting, betting or forecast instructions here. x402 HTTP
//! payments are verified by the app server/facilitator and never touch this program.
//!
//! Lifecycle:
//!   create_request ─▶ fund_request ─▶ submit_work* ─▶ select_winner ─▶ claim_reward
//!          │               │
//!          └───────────────┴──▶ cancel_request (refunds escrow; never after a winner)
//!
//! PDAs:
//!   request    = ["request", requester, request_id (u64 LE)]
//!   escrow     = ["escrow", request]            (program-owned; holds reward lamports)
//!   submission = ["submission", request, builder]
use anchor_lang::prelude::*;
use anchor_lang::system_program;

declare_id!("F5qCCSXiZTGX8yaWsrZNbpSudVguS86skQBS4QHg3Qd4");

pub const MAX_TITLE_LEN: usize = 64;
pub const MAX_URI_LEN: usize = 200;
pub const MIN_REWARD_LAMPORTS: u64 = 1_000_000; // 0.001 SOL
pub const MAX_DEADLINE_SECS: i64 = 366 * 24 * 60 * 60;
/// After the deadline the requester has this long to pick a winner before a funded request
/// that received submissions may be cancelled (protects builders during review).
pub const REVIEW_WINDOW_SECS: i64 = 7 * 24 * 60 * 60;

#[program]
pub mod buildproof {
    use super::*;

    /// Create a work request. Large content (description, images, team bios) stays off-chain;
    /// only short references are stored.
    pub fn create_request(
        ctx: Context<CreateRequest>,
        request_id: u64,
        title: String,
        content_uri: String,
        metadata_uri: String,
        reward_lamports: u64,
        deadline: i64,
    ) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require!(!title.trim().is_empty(), BuildProofError::EmptyTitle);
        require!(title.len() <= MAX_TITLE_LEN, BuildProofError::TitleTooLong);
        require!(!content_uri.trim().is_empty(), BuildProofError::EmptyUri);
        require!(content_uri.len() <= MAX_URI_LEN && metadata_uri.len() <= MAX_URI_LEN, BuildProofError::UriTooLong);
        require!(reward_lamports >= MIN_REWARD_LAMPORTS, BuildProofError::RewardTooSmall);
        require!(deadline > now, BuildProofError::DeadlineInPast);
        require!(deadline <= now.checked_add(MAX_DEADLINE_SECS).ok_or(BuildProofError::MathOverflow)?, BuildProofError::DeadlineTooFar);

        let request = &mut ctx.accounts.request;
        request.requester = ctx.accounts.requester.key();
        request.request_id = request_id;
        request.title = title;
        request.content_uri = content_uri;
        request.metadata_uri = metadata_uri;
        request.reward_lamports = reward_lamports;
        request.deadline = deadline;
        request.created_at = now;
        request.status = RequestStatus::Open;
        request.winner = None;
        request.winning_submission = None;
        request.submission_count = 0;
        request.bump = ctx.bumps.request;
        request.escrow_bump = ctx.bumps.escrow;

        let escrow = &mut ctx.accounts.escrow;
        escrow.request = request.key();
        escrow.amount = 0;
        escrow.bump = ctx.bumps.escrow;

        emit!(RequestCreated {
            request: request.key(),
            requester: request.requester,
            request_id,
            reward_lamports,
            deadline,
        });
        Ok(())
    }

    /// Move the full reward into the escrow PDA. Only the requester, only once, only while open.
    pub fn fund_request(ctx: Context<FundRequest>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let request = &ctx.accounts.request;
        require!(request.status == RequestStatus::Open, BuildProofError::InvalidStatus);
        require!(now < request.deadline, BuildProofError::DeadlinePassed);
        let amount = request.reward_lamports;

        let escrow_info = ctx.accounts.escrow.to_account_info();
        let before = escrow_info.lamports();
        system_program::transfer(
            CpiContext::new(
                ctx.accounts.system_program.to_account_info(),
                system_program::Transfer {
                    from: ctx.accounts.requester.to_account_info(),
                    to: escrow_info.clone(),
                },
            ),
            amount,
        )?;
        // Never mark funded unless the lamports actually arrived.
        let after = escrow_info.lamports();
        require!(after.checked_sub(before).ok_or(BuildProofError::MathOverflow)? == amount, BuildProofError::FundingMismatch);

        let escrow = &mut ctx.accounts.escrow;
        escrow.amount = escrow.amount.checked_add(amount).ok_or(BuildProofError::MathOverflow)?;
        let request = &mut ctx.accounts.request;
        request.status = RequestStatus::Funded;

        emit!(RequestFunded { request: request.key(), requester: request.requester, amount });
        Ok(())
    }

    /// Submit a deliverable reference. One submission account per builder per request
    /// (use `revise_submission` to update it before the deadline).
    pub fn submit_work(ctx: Context<SubmitWork>, metadata_uri: String) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let request = &mut ctx.accounts.request;
        require!(matches!(request.status, RequestStatus::Open | RequestStatus::Funded), BuildProofError::InvalidStatus);
        require!(now <= request.deadline, BuildProofError::DeadlinePassed);
        require_keys_neq!(ctx.accounts.builder.key(), request.requester, BuildProofError::RequesterCannotSubmit);
        require!(!metadata_uri.trim().is_empty(), BuildProofError::EmptyUri);
        require!(metadata_uri.len() <= MAX_URI_LEN, BuildProofError::UriTooLong);

        request.submission_count = request.submission_count.checked_add(1).ok_or(BuildProofError::MathOverflow)?;

        let submission = &mut ctx.accounts.submission;
        submission.request = request.key();
        submission.builder = ctx.accounts.builder.key();
        submission.metadata_uri = metadata_uri;
        submission.submitted_at = now;
        submission.updated_at = now;
        submission.revision = 0;
        submission.status = SubmissionStatus::Submitted;
        submission.bump = ctx.bumps.submission;

        emit!(WorkSubmitted {
            request: request.key(),
            submission: submission.key(),
            builder: submission.builder,
            revision: 0,
        });
        Ok(())
    }

    /// Revise an existing submission's reference. Only the builder, only before the deadline,
    /// only while no winner is selected.
    pub fn revise_submission(ctx: Context<ReviseSubmission>, metadata_uri: String) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let request = &ctx.accounts.request;
        require!(matches!(request.status, RequestStatus::Open | RequestStatus::Funded), BuildProofError::InvalidStatus);
        require!(now <= request.deadline, BuildProofError::DeadlinePassed);
        require!(!metadata_uri.trim().is_empty(), BuildProofError::EmptyUri);
        require!(metadata_uri.len() <= MAX_URI_LEN, BuildProofError::UriTooLong);

        let submission = &mut ctx.accounts.submission;
        submission.metadata_uri = metadata_uri;
        submission.updated_at = now;
        submission.revision = submission.revision.checked_add(1).ok_or(BuildProofError::MathOverflow)?;

        emit!(WorkSubmitted {
            request: request.key(),
            submission: submission.key(),
            builder: submission.builder,
            revision: submission.revision,
        });
        Ok(())
    }

    /// Requester picks the winning submission of a fully funded request.
    pub fn select_winner(ctx: Context<SelectWinner>) -> Result<()> {
        let request = &ctx.accounts.request;
        require!(request.status == RequestStatus::Funded, BuildProofError::InvalidStatus);
        require!(request.winner.is_none(), BuildProofError::WinnerAlreadySelected);
        require!(ctx.accounts.escrow.amount >= request.reward_lamports, BuildProofError::InsufficientEscrow);

        let submission = &mut ctx.accounts.submission;
        submission.status = SubmissionStatus::Winner;
        let winner = submission.builder;
        let submission_key = submission.key();

        let request = &mut ctx.accounts.request;
        request.winner = Some(winner);
        request.winning_submission = Some(submission_key);
        request.status = RequestStatus::WinnerSelected;

        emit!(WinnerSelected {
            request: request.key(),
            requester: request.requester,
            submission: submission_key,
            winner,
            amount: request.reward_lamports,
        });
        Ok(())
    }

    /// The recorded winner withdraws the escrowed reward. Exactly once.
    pub fn claim_reward(ctx: Context<ClaimReward>) -> Result<()> {
        let request = &ctx.accounts.request;
        require!(request.status == RequestStatus::WinnerSelected, BuildProofError::InvalidStatus);
        require!(request.winner == Some(ctx.accounts.winner.key()), BuildProofError::NotWinner);
        let amount = ctx.accounts.escrow.amount;
        require!(amount >= request.reward_lamports && amount > 0, BuildProofError::InsufficientEscrow);

        move_from_escrow(&ctx.accounts.escrow.to_account_info(), &ctx.accounts.winner.to_account_info(), amount)?;
        ctx.accounts.escrow.amount = 0;
        let request = &mut ctx.accounts.request;
        request.status = RequestStatus::Completed;

        emit!(RewardClaimed { request: request.key(), winner: ctx.accounts.winner.key(), amount });
        Ok(())
    }

    /// Requester cancels and is refunded whatever is in escrow.
    /// Allowed: Open; Funded with no submissions; Funded with submissions only after
    /// deadline + REVIEW_WINDOW_SECS. Never after a winner is selected.
    pub fn cancel_request(ctx: Context<CancelRequest>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let request = &ctx.accounts.request;
        match request.status {
            RequestStatus::Open => {}
            RequestStatus::Funded => {
                if request.submission_count > 0 {
                    let unlock = request.deadline.checked_add(REVIEW_WINDOW_SECS).ok_or(BuildProofError::MathOverflow)?;
                    require!(now > unlock, BuildProofError::ReviewWindowActive);
                }
            }
            RequestStatus::WinnerSelected | RequestStatus::Completed => return err!(BuildProofError::WinnerAlreadySelected),
            RequestStatus::Cancelled => return err!(BuildProofError::AlreadyCancelled),
        }

        let refund = ctx.accounts.escrow.amount;
        if refund > 0 {
            move_from_escrow(&ctx.accounts.escrow.to_account_info(), &ctx.accounts.requester.to_account_info(), refund)?;
            ctx.accounts.escrow.amount = 0;
        }
        let request = &mut ctx.accounts.request;
        request.status = RequestStatus::Cancelled;

        emit!(RequestCancelled { request: request.key(), requester: request.requester });
        if refund > 0 {
            emit!(RewardRefunded { request: request.key(), requester: request.requester, amount: refund });
        }
        Ok(())
    }
}

/// Debit the program-owned escrow PDA and credit `to`. The escrow keeps its rent-exempt
/// reserve because only the tracked `amount` (funded lamports) is ever moved.
fn move_from_escrow(escrow: &AccountInfo, to: &AccountInfo, amount: u64) -> Result<()> {
    let rent_floor = Rent::get()?.minimum_balance(escrow.data_len());
    let remaining = escrow.lamports().checked_sub(amount).ok_or(BuildProofError::InsufficientEscrow)?;
    require!(remaining >= rent_floor, BuildProofError::InsufficientEscrow);
    **escrow.try_borrow_mut_lamports()? = remaining;
    **to.try_borrow_mut_lamports()? = to.lamports().checked_add(amount).ok_or(BuildProofError::MathOverflow)?;
    Ok(())
}

// ------------------------------------------------------------------------------- accounts

#[derive(Accounts)]
#[instruction(request_id: u64)]
pub struct CreateRequest<'info> {
    #[account(mut)]
    pub requester: Signer<'info>,
    #[account(
        init,
        payer = requester,
        space = 8 + Request::INIT_SPACE,
        seeds = [b"request", requester.key().as_ref(), &request_id.to_le_bytes()],
        bump
    )]
    pub request: Account<'info, Request>,
    #[account(
        init,
        payer = requester,
        space = 8 + Escrow::INIT_SPACE,
        seeds = [b"escrow", request.key().as_ref()],
        bump
    )]
    pub escrow: Account<'info, Escrow>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct FundRequest<'info> {
    #[account(mut)]
    pub requester: Signer<'info>,
    #[account(
        mut,
        has_one = requester @ BuildProofError::Unauthorized,
        seeds = [b"request", request.requester.as_ref(), &request.request_id.to_le_bytes()],
        bump = request.bump
    )]
    pub request: Account<'info, Request>,
    #[account(
        mut,
        seeds = [b"escrow", request.key().as_ref()],
        bump = request.escrow_bump,
        constraint = escrow.request == request.key() @ BuildProofError::EscrowMismatch
    )]
    pub escrow: Account<'info, Escrow>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SubmitWork<'info> {
    #[account(mut)]
    pub builder: Signer<'info>,
    #[account(
        mut,
        seeds = [b"request", request.requester.as_ref(), &request.request_id.to_le_bytes()],
        bump = request.bump
    )]
    pub request: Account<'info, Request>,
    #[account(
        init,
        payer = builder,
        space = 8 + Submission::INIT_SPACE,
        seeds = [b"submission", request.key().as_ref(), builder.key().as_ref()],
        bump
    )]
    pub submission: Account<'info, Submission>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ReviseSubmission<'info> {
    pub builder: Signer<'info>,
    #[account(
        seeds = [b"request", request.requester.as_ref(), &request.request_id.to_le_bytes()],
        bump = request.bump
    )]
    pub request: Account<'info, Request>,
    #[account(
        mut,
        has_one = builder @ BuildProofError::Unauthorized,
        constraint = submission.request == request.key() @ BuildProofError::SubmissionRequestMismatch,
        seeds = [b"submission", request.key().as_ref(), builder.key().as_ref()],
        bump = submission.bump
    )]
    pub submission: Account<'info, Submission>,
}

#[derive(Accounts)]
pub struct SelectWinner<'info> {
    pub requester: Signer<'info>,
    #[account(
        mut,
        has_one = requester @ BuildProofError::Unauthorized,
        seeds = [b"request", request.requester.as_ref(), &request.request_id.to_le_bytes()],
        bump = request.bump
    )]
    pub request: Account<'info, Request>,
    #[account(
        mut,
        constraint = submission.request == request.key() @ BuildProofError::SubmissionRequestMismatch,
        seeds = [b"submission", request.key().as_ref(), submission.builder.as_ref()],
        bump = submission.bump
    )]
    pub submission: Account<'info, Submission>,
    #[account(
        seeds = [b"escrow", request.key().as_ref()],
        bump = request.escrow_bump,
        constraint = escrow.request == request.key() @ BuildProofError::EscrowMismatch
    )]
    pub escrow: Account<'info, Escrow>,
}

#[derive(Accounts)]
pub struct ClaimReward<'info> {
    #[account(mut)]
    pub winner: Signer<'info>,
    #[account(
        mut,
        seeds = [b"request", request.requester.as_ref(), &request.request_id.to_le_bytes()],
        bump = request.bump
    )]
    pub request: Account<'info, Request>,
    #[account(
        mut,
        seeds = [b"escrow", request.key().as_ref()],
        bump = request.escrow_bump,
        constraint = escrow.request == request.key() @ BuildProofError::EscrowMismatch
    )]
    pub escrow: Account<'info, Escrow>,
}

#[derive(Accounts)]
pub struct CancelRequest<'info> {
    #[account(mut)]
    pub requester: Signer<'info>,
    #[account(
        mut,
        has_one = requester @ BuildProofError::Unauthorized,
        seeds = [b"request", request.requester.as_ref(), &request.request_id.to_le_bytes()],
        bump = request.bump
    )]
    pub request: Account<'info, Request>,
    #[account(
        mut,
        seeds = [b"escrow", request.key().as_ref()],
        bump = request.escrow_bump,
        constraint = escrow.request == request.key() @ BuildProofError::EscrowMismatch
    )]
    pub escrow: Account<'info, Escrow>,
}

// ------------------------------------------------------------------------------- state

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum RequestStatus {
    Open,
    Funded,
    WinnerSelected,
    Completed,
    Cancelled,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum SubmissionStatus {
    Submitted,
    Winner,
}

#[account]
#[derive(InitSpace)]
pub struct Request {
    pub requester: Pubkey,
    pub request_id: u64,
    #[max_len(MAX_TITLE_LEN)]
    pub title: String,
    #[max_len(MAX_URI_LEN)]
    pub content_uri: String,
    #[max_len(MAX_URI_LEN)]
    pub metadata_uri: String,
    pub reward_lamports: u64,
    pub deadline: i64,
    pub created_at: i64,
    pub status: RequestStatus,
    pub winner: Option<Pubkey>,
    pub winning_submission: Option<Pubkey>,
    pub submission_count: u32,
    pub bump: u8,
    pub escrow_bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Escrow {
    pub request: Pubkey,
    /// Lamports deposited as reward (excludes the account's rent-exempt reserve).
    pub amount: u64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Submission {
    pub request: Pubkey,
    pub builder: Pubkey,
    #[max_len(MAX_URI_LEN)]
    pub metadata_uri: String,
    pub submitted_at: i64,
    pub updated_at: i64,
    pub revision: u16,
    pub status: SubmissionStatus,
    pub bump: u8,
}

// ------------------------------------------------------------------------------- events

#[event]
pub struct RequestCreated {
    pub request: Pubkey,
    pub requester: Pubkey,
    pub request_id: u64,
    pub reward_lamports: u64,
    pub deadline: i64,
}

#[event]
pub struct RequestFunded {
    pub request: Pubkey,
    pub requester: Pubkey,
    pub amount: u64,
}

#[event]
pub struct WorkSubmitted {
    pub request: Pubkey,
    pub submission: Pubkey,
    pub builder: Pubkey,
    pub revision: u16,
}

#[event]
pub struct WinnerSelected {
    pub request: Pubkey,
    pub requester: Pubkey,
    pub submission: Pubkey,
    pub winner: Pubkey,
    pub amount: u64,
}

#[event]
pub struct RewardClaimed {
    pub request: Pubkey,
    pub winner: Pubkey,
    pub amount: u64,
}

#[event]
pub struct RequestCancelled {
    pub request: Pubkey,
    pub requester: Pubkey,
}

#[event]
pub struct RewardRefunded {
    pub request: Pubkey,
    pub requester: Pubkey,
    pub amount: u64,
}

// ------------------------------------------------------------------------------- errors

#[error_code]
pub enum BuildProofError {
    #[msg("Title must not be empty")]
    EmptyTitle,
    #[msg("Title is too long")]
    TitleTooLong,
    #[msg("URI must not be empty")]
    EmptyUri,
    #[msg("URI is too long")]
    UriTooLong,
    #[msg("Reward is below the minimum")]
    RewardTooSmall,
    #[msg("Deadline must be in the future")]
    DeadlineInPast,
    #[msg("Deadline is too far in the future")]
    DeadlineTooFar,
    #[msg("The deadline has passed")]
    DeadlinePassed,
    #[msg("Signer is not authorized for this action")]
    Unauthorized,
    #[msg("Request is not in a valid status for this action")]
    InvalidStatus,
    #[msg("Escrow transfer did not match the reward amount")]
    FundingMismatch,
    #[msg("Escrow account does not belong to this request")]
    EscrowMismatch,
    #[msg("Submission does not belong to this request")]
    SubmissionRequestMismatch,
    #[msg("The requester cannot submit to their own request")]
    RequesterCannotSubmit,
    #[msg("A winner has already been selected")]
    WinnerAlreadySelected,
    #[msg("Escrow does not hold enough lamports")]
    InsufficientEscrow,
    #[msg("Signer is not the selected winner")]
    NotWinner,
    #[msg("Request is already cancelled")]
    AlreadyCancelled,
    #[msg("Submissions are under review; cancellation unlocks after the review window")]
    ReviewWindowActive,
    #[msg("Arithmetic overflow")]
    MathOverflow,
}
