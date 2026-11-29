/**
 * BuildProof domain model.
 *
 * Provenance matters in this app, so every record belongs to exactly one layer:
 *  - OFF-CHAIN app data (this file, persisted by the backend or demo adapter)
 *  - ON-CHAIN state (read live from the Anchor program; never stored here as truth)
 *  - x402 records (HTTP payment receipts, stored here, never treated as escrow proof)
 */

export type ID = string;
export type ISODate = string;

export interface Profile {
  id: ID; // wallet address for real users, "demo:<handle>" for demo personas
  wallet?: string;
  username: string;
  displayName: string;
  avatarUrl?: string;
  bio: string;
  skills: string[];
  githubUrl?: string;
  portfolioUrl?: string;
  createdAt: ISODate;
  isDemo: boolean;
}

export type ProjectStatus = "open" | "in_progress" | "review" | "completed" | "cancelled";
export type ParticipationMode = "open" | "restricted";

export interface Deliverable {
  id: ID;
  title: string;
  description: string;
  required: boolean;
}

export type MilestoneStatus = "pending" | "in_progress" | "done";

export interface Milestone {
  id: ID;
  title: string;
  description: string;
  dueDate: ISODate;
  status: MilestoneStatus;
  completedAt?: ISODate;
  /** Participant profile IDs credited with this milestone */
  contributorIds: ID[];
}

export interface ProjectLinks {
  github?: string;
  site?: string;
  demo?: string;
  docs?: string;
}

/** References to the on-chain account. The state itself is always read from chain. */
export interface OnchainRef {
  programId: string;
  /** Request PDA: ["request", requester, request_id] */
  projectPda: string;
  /** u64 request id (decimal string) derived from the project id */
  requestId: string;
  initTx?: string;
}

export interface Project {
  id: ID;
  title: string;
  summary: string;
  description: string;
  problem: string;
  goals: string[];
  deliverables: Deliverable[];
  skills: string[];
  category: string;
  ownerId: ID;
  moderatorIds: ID[];
  createdAt: ISODate;
  deadline: ISODate;
  status: ProjectStatus;
  participation: ParticipationMode;
  maxParticipants: number;
  /** Planned reward in SOL as stated by the owner. NOT proof of funding. */
  plannedRewardSol: number;
  links: ProjectLinks;
  milestones: Milestone[];
  onchain?: OnchainRef;
  isDemo: boolean;
}

/**
 * A file attached to a project brief (spec, design, research...). Every project needs at
 * least one. The bytes live in blob storage (Supabase Storage or local disk); this record
 * holds metadata only. `inline` carries the text of small seeded demo briefs.
 */
export interface ProjectDocument {
  id: ID;
  /** null until attached to a project; unattached uploads are visible only to their uploader. */
  projectId: ID | null;
  /** Set when attached to a startup's financial report (bank statements etc.). */
  reportId?: ID | null;
  name: string;
  mime: string;
  size: number;
  sha256: string;
  uploadedBy: ID;
  uploadedAt: ISODate;
  inline?: string;
  isDemo: boolean;
}

// ---------- Startup share market (devnet TEST market: test USDC, no real securities)
//
// Money is stored in integer cents of test USDC. Shares are whole numbers.
// Trading, balances and dividends are off-chain bookkeeping. On-chain proof comes from the
// company's treasury wallet (read live from Solana), payment records that carry a Solana
// transaction signature (verified against the chain), and financial reports anchored on
// Solana with a Memo transaction holding the report's SHA-256.

export type StartupStatus = "listed" | "halted";

export interface Startup {
  id: ID;
  ownerId: ID;
  name: string;
  ticker: string;
  tagline: string;
  description: string;
  sector: string;
  website?: string;
  /** Company treasury on Solana devnet; balances and payments are checked against it. */
  treasuryWallet?: string;
  totalShares: number;
  listingPriceCents: number;
  status: StartupStatus;
  createdAt: ISODate;
  isDemo: boolean;
  /** Demo market makers only: the price they quote around. */
  botAnchorCents?: number;
}

export interface Offering {
  id: ID;
  startupId: ID;
  sharesOffered: number;
  sharesSold: number;
  priceCents: number;
  minShares: number;
  closesAt: ISODate;
  status: "open" | "closed" | "cancelled";
  createdAt: ISODate;
}

export type OrderSide = "buy" | "sell";

export interface Order {
  id: ID;
  startupId: ID;
  profileId: ID;
  side: OrderSide;
  type: "limit" | "market";
  priceCents: number | null;
  quantity: number;
  filled: number;
  status: "open" | "filled" | "cancelled";
  /** Sum of price × quantity over fills, for the average fill price. */
  filledCents: number;
  createdAt: ISODate;
  updatedAt: ISODate;
  bot: boolean;
}

export interface Trade {
  id: ID;
  startupId: ID;
  priceCents: number;
  quantity: number;
  buyerId: ID;
  sellerId: ID;
  takerSide: OrderSide;
  createdAt: ISODate;
  /** At least one side was a demo market-making bot. */
  bot: boolean;
}

/**
 * 5-minute OHLCV bar compacted from executed trades (older trades are folded in to keep
 * storage small). Never generated: every bar is the aggregate of real fills.
 */
export interface Bar {
  /** `${startupId}:${bucketStartMs}` */
  id: string;
  startupId: ID;
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
  trades: number;
}

export interface Candle {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export interface Position {
  /** `${startupId}:${profileId}` */
  id: string;
  startupId: ID;
  profileId: ID;
  shares: number;
  reservedShares: number;
  costCents: number;
}

/** Test-USDC account. Company accounts use profileId `startup:<startupId>`. */
export interface CashAccount {
  id: string;
  profileId: string;
  balanceCents: number;
  reservedCents: number;
  faucetAt?: ISODate;
}

export interface FinancialReport {
  id: ID;
  startupId: ID;
  period: string;
  periodEnd: ISODate;
  revenueCents: number;
  expensesCents: number;
  netProfitCents: number;
  cashCents: number;
  notes: string;
  /** Bank statements and other evidence (uploaded documents). */
  documentIds: ID[];
  /** SHA-256 of the canonical report (see reportDigestInput), the value anchored on-chain. */
  sha256: string;
  anchor?: { signature: string; wallet: string; at: ISODate };
  publishedAt: ISODate;
  publishedBy: ID;
  isDemo: boolean;
}

export interface Dividend {
  id: ID;
  startupId: ID;
  perShareCents: number;
  totalCents: number;
  reportId?: ID;
  note: string;
  payouts: { profileId: ID; shares: number; amountCents: number }[];
  paidAt: ISODate;
  isDemo: boolean;
}

export interface CompanyPayment {
  id: ID;
  startupId: ID;
  direction: "in" | "out";
  category: "revenue" | "payroll" | "vendor" | "dividend" | "investment" | "tax" | "other";
  amount: number;
  asset: "SOL" | "USDC";
  rail: "solana" | "x402";
  /** Solana transaction signature; verified against the chain in the browser. */
  signature: string;
  counterparty?: string;
  memo: string;
  recordedAt: ISODate;
  recordedBy: ID;
  isDemo: boolean;
}

export interface Team {
  id: ID;
  projectId: ID;
  name: string;
  description: string;
  leadId: ID;
  createdAt: ISODate;
}

export type MemberRole = "owner" | "lead" | "builder" | "collaborator";
export type MemberStatus = "active" | "pending" | "invited" | "left" | "rejected";

export interface Membership {
  id: ID;
  projectId: ID;
  profileId: ID;
  teamId?: ID;
  role: MemberRole;
  status: MemberStatus;
  contribution: string;
  message?: string;
  invitedBy?: ID;
  joinedAt: ISODate;
  updatedAt: ISODate;
}

export type SubmissionStatus = "submitted" | "under_review" | "accepted" | "rejected" | "winner";

export interface Submission {
  id: ID;
  projectId: ID;
  submitterId: ID;
  teamId?: ID;
  title: string;
  description: string;
  deliverableIds: ID[];
  links: string[];
  status: SubmissionStatus;
  createdAt: ISODate;
  reviewedAt?: ISODate;
  reviewNote?: string;
  /** Signature of an on-chain submit_work tx, if the submitter recorded one */
  onchainTx?: string;
}

export type ActivityType =
  | "project_created"
  | "project_updated"
  | "document_added"
  | "startup_listed"
  | "offering_opened"
  | "report_published"
  | "dividend_paid"
  | "payment_recorded"
  | "document_removed"
  | "member_joined"
  | "member_requested"
  | "member_approved"
  | "member_rejected"
  | "member_invited"
  | "member_left"
  | "team_created"
  | "milestone_updated"
  | "submission_created"
  | "submission_reviewed"
  | "forecast_created"
  | "forecast_closed"
  | "forecast_resolved"
  | "onchain_tx"
  | "x402_payment";

export interface Activity {
  id: ID;
  projectId?: ID;
  actorId: ID;
  type: ActivityType;
  message: string;
  createdAt: ISODate;
}

// ---------- QuestPulse (off-chain community forecasting) ----------

export type ForecastStatus = "open" | "closed" | "resolved" | "cancelled";

export interface ForecastOption {
  id: ID;
  label: string;
}

export interface ForecastResult {
  optionId: ID;
  resolvedBy: ID;
  resolvedAt: ISODate;
  note: string;
}

export interface Forecast {
  id: ID;
  projectId: ID;
  milestoneId?: ID;
  question: string;
  description: string;
  creatorId: ID;
  createdAt: ISODate;
  closesAt: ISODate;
  options: ForecastOption[];
  allowVoteChange: boolean;
  resolutionCriteria: string;
  resolverId: ID;
  /** Stored status. "closed" is also derived when now >= closesAt. */
  status: ForecastStatus;
  closedAt?: ISODate;
  result?: ForecastResult;
  updates: { at: ISODate; authorId: ID; text: string }[];
}

export interface Vote {
  id: ID;
  forecastId: ID;
  voterId: ID;
  optionId: ID;
  createdAt: ISODate;
  updatedAt: ISODate;
}

// ---------- x402 ----------

export type ReceiptStatus = "pending" | "settled" | "failed";

export interface X402Receipt {
  id: ID;
  payloadHash: string;
  payer?: string;
  userId?: ID;
  resource: string;
  description: string;
  amount: string; // atomic units
  asset: string; // mint address
  network: string; // CAIP-2
  payTo: string;
  status: ReceiptStatus;
  txSignature?: string;
  error?: string;
  createdAt: ISODate;
  settledAt?: ISODate;
  /** Fulfillment is delivered at most once per payment */
  fulfilled: boolean;
}

// ---------- On-chain tx log (a record of attempts, not state) ----------

export type OnchainTxKind = "create_request" | "fund_request" | "submit_work" | "select_winner" | "claim_reward" | "cancel_request";

export interface OnchainTxRecord {
  id: ID;
  projectId: ID;
  kind: OnchainTxKind;
  signature: string;
  wallet: string;
  cluster: string;
  createdAt: ISODate;
}

export interface Follow {
  projectId: ID;
  profileId: ID;
  createdAt: ISODate;
}

export interface Database {
  version: number;
  profiles: Profile[];
  projects: Project[];
  teams: Team[];
  memberships: Membership[];
  submissions: Submission[];
  activities: Activity[];
  forecasts: Forecast[];
  votes: Vote[];
  receipts: X402Receipt[];
  txRecords: OnchainTxRecord[];
  follows: Follow[];
  documents: ProjectDocument[];
  startups: Startup[];
  offerings: Offering[];
  orders: Order[];
  trades: Trade[];
  bars: Bar[];
  positions: Position[];
  cash: CashAccount[];
  reports: FinancialReport[];
  dividends: Dividend[];
  payments: CompanyPayment[];
}

export interface PublicTrade extends Omit<Trade, "buyerId" | "sellerId"> {
  /** The requester's side of this trade, if any. */
  mySide?: OrderSide;
}

export interface BookLevel {
  priceCents: number;
  quantity: number;
  orders: number;
}

export interface MarketView {
  startups: Startup[];
  offerings: Offering[];
  books: Record<ID, { bids: BookLevel[]; asks: BookLevel[] }>;
  /** Most recent trades per startup (time and sales). Full history: candles endpoint. */
  trades: PublicTrade[];
  stats: Record<ID, { lastCents: number; open24hCents: number; high24hCents: number; low24hCents: number; volume24h: number; trades24h: number }>;
  /** Shareholder register: public, as transparency to shareholders requires. */
  holders: { startupId: ID; profileId: ID; shares: number }[];
  /** Company test-USDC accounts (raised capital, dividends paid from here). */
  companyCash: Record<ID, number>;
  reports: FinancialReport[];
  dividends: Dividend[];
  payments: CompanyPayment[];
  my: {
    cash: CashAccount | null;
    positions: Position[];
    orders: Order[];
  };
}

// ---------- Public view (what clients receive) ----------

export interface ForecastTally {
  forecastId: ID;
  total: number;
  counts: Record<ID, number>;
  percentages: Record<ID, number>;
  /** cumulative votes per option, one point per day since creation */
  timeline: { date: string; counts: Record<ID, number> }[];
}

export interface PublicState {
  profiles: Profile[];
  projects: Project[];
  teams: Team[];
  memberships: Membership[];
  submissions: Submission[];
  activities: Activity[];
  forecasts: Forecast[];
  tallies: Record<ID, ForecastTally>;
  myVotes: Record<ID, Vote>;
  myReceipts: X402Receipt[];
  txRecords: OnchainTxRecord[];
  follows: Follow[];
  documents: Omit<ProjectDocument, "inline">[];
  market: MarketView;
  serverTime: ISODate;
}
