/**
 * Startup share market: a devnet TEST market.
 *
 * - Balances are test USDC (integer cents) with no value; shares are not real securities.
 * - Orders match on a price-time priority book. Every candle on the chart comes from a
 *   trade this engine actually executed. Demo market-making bots (clearly labeled, demo
 *   startups only) keep demo charts moving; their trades carry `bot: true`.
 * - Financial reports, bank statements and profits are self-reported by the company.
 *   What is verifiable is on Solana: the treasury wallet, payment signatures, and the
 *   report hash anchored in a Memo transaction (checked in the browser against the chain).
 *
 * Same code runs on the server (authoritative) and in the browser demo adapter.
 */
import type {
  Bar,
  BookLevel,
  Candle,
  CashAccount,
  CompanyPayment,
  Database,
  Dividend,
  FinancialReport,
  ID,
  MarketView,
  Offering,
  Order,
  OrderSide,
  Position,
  Startup,
  Trade,
} from "./types";
import { BASE58_ADDR_RE, BASE58_SIG_RE, DomainError, asObject, date, num, oneOf, optUrl, requireActor, requireProfile, str, strList, type Ctx } from "./core";
import { sha256Hex } from "./sha256";

export const MARKET = {
  faucetCents: 10_000_00, // 10,000 test USDC
  faucetEveryMs: 24 * 3_600_000,
  maxShares: 100_000_000,
  maxPriceCents: 1_000_000_00,
  bookDepth: 12,
  /** Trades older than this, or beyond the newest `rawTradesPerStartup`, are folded into 5-minute bars. */
  rawTradeWindowMs: 2 * 3_600_000,
  rawTradesPerStartup: 1500,
  barMs: 5 * 60_000,
  barRetentionMs: 14 * 86_400_000,
  tapeSize: 60,
};

export const companyAccountId = (startupId: ID) => `startup:${startupId}`;
const positionId = (startupId: ID, profileId: ID) => `${startupId}:${profileId}`;
const TICKER_RE = /^[A-Z][A-Z0-9]{1,5}$/;

// ---------------------------------------------------------------- accounts

function cashOf(db: Database, profileId: string): CashAccount {
  let a = db.cash.find((c) => c.id === profileId);
  if (!a) {
    a = { id: profileId, profileId, balanceCents: 0, reservedCents: 0 };
    db.cash.push(a);
  }
  return a;
}

function positionOf(db: Database, startupId: ID, profileId: ID): Position {
  const id = positionId(startupId, profileId);
  let p = db.positions.find((x) => x.id === id);
  if (!p) {
    p = { id, startupId, profileId, shares: 0, reservedShares: 0, costCents: 0 };
    db.positions.push(p);
  }
  return p;
}

const available = (a: CashAccount) => a.balanceCents - a.reservedCents;
const availableShares = (p: Position) => p.shares - p.reservedShares;

function dropEmptyPosition(db: Database, p: Position) {
  if (p.shares === 0 && p.reservedShares === 0) db.positions = db.positions.filter((x) => x !== p);
}

function getStartup(db: Database, id: unknown): Startup {
  const s = db.startups.find((x) => x.id === id || x.ticker === id);
  if (!s) throw new DomainError("NOT_FOUND", "Startup not found", 404);
  return s;
}

function requireFounder(ctx: Ctx, s: Startup) {
  if (requireActor(ctx) !== s.ownerId) throw new DomainError("FORBIDDEN", "Only the company's founder account can do this", 403);
}

// ---------------------------------------------------------------- price helpers

export function lastPriceCents(db: Pick<Database, "trades" | "startups" | "bars">, startupId: ID): number {
  let best: Trade | undefined;
  for (const t of db.trades) if (t.startupId === startupId && (!best || t.createdAt >= best.createdAt)) best = t;
  if (best) return best.priceCents;
  let bar: Bar | undefined;
  for (const b of db.bars ?? []) if (b.startupId === startupId && (!bar || b.t > bar.t)) bar = b;
  return bar?.c ?? db.startups.find((s) => s.id === startupId)?.listingPriceCents ?? 0;
}

/** Folds old trades into 5-minute bars. Bars hold exactly the fills they replace. */
export function compactTrades(db: Database, now: Date) {
  const cutoff = new Date(now.getTime() - MARKET.rawTradeWindowMs).toISOString();
  const keep = new Set<Trade>();
  const perStartup = new Map<ID, Trade[]>();
  for (const t of db.trades) {
    const list = perStartup.get(t.startupId) ?? [];
    list.push(t);
    perStartup.set(t.startupId, list);
  }
  for (const list of perStartup.values()) {
    list.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    list.slice(-MARKET.rawTradesPerStartup).forEach((t) => t.createdAt >= cutoff && keep.add(t));
  }
  if (keep.size === db.trades.length) return;
  const byId = new Map(db.bars.map((b) => [b.id, b]));
  const sorted = db.trades.filter((t) => !keep.has(t)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (const t of sorted) {
    const bucket = Math.floor(Date.parse(t.createdAt) / MARKET.barMs) * MARKET.barMs;
    const id = `${t.startupId}:${bucket}`;
    const b = byId.get(id);
    if (!b) {
      const nb: Bar = { id, startupId: t.startupId, t: bucket, o: t.priceCents, h: t.priceCents, l: t.priceCents, c: t.priceCents, v: t.quantity, trades: 1 };
      byId.set(id, nb);
      db.bars.push(nb);
    } else {
      b.h = Math.max(b.h, t.priceCents);
      b.l = Math.min(b.l, t.priceCents);
      b.c = t.priceCents;
      b.v += t.quantity;
      b.trades++;
    }
  }
  db.trades = db.trades.filter((t) => keep.has(t));
  const barCutoff = now.getTime() - MARKET.barRetentionMs;
  db.bars = db.bars.filter((b) => b.t >= barCutoff);
}

export const TIMEFRAMES = { M1: 60_000, M5: 300_000, M15: 900_000, H1: 3_600_000, H4: 14_400_000, D1: 86_400_000 } as const;
export type Timeframe = keyof typeof TIMEFRAMES;

/** OHLCV candles from stored bars plus raw trades. M1 only has detail for the raw-trade window. */
export function buildCandles(db: Pick<Database, "trades" | "bars">, startupId: ID, tf: Timeframe, limit = 240): Candle[] {
  const size = TIMEFRAMES[tf];
  const map = new Map<number, Candle>();
  const add = (t: number, o: number, h: number, l: number, c: number, v: number) => {
    const k = Math.floor(t / size) * size;
    const x = map.get(k);
    if (!x) map.set(k, { t: k, o, h, l, c, v });
    else {
      x.h = Math.max(x.h, h);
      x.l = Math.min(x.l, l);
      x.c = c;
      x.v += v;
    }
  };
  const bars = (db.bars ?? []).filter((b) => b.startupId === startupId).sort((a, b) => a.t - b.t);
  if (size >= MARKET.barMs) for (const b of bars) add(b.t, b.o, b.h, b.l, b.c, b.v);
  const trades = db.trades.filter((t) => t.startupId === startupId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (const t of trades) {
    const ms = Date.parse(t.createdAt);
    add(ms, t.priceCents, t.priceCents, t.priceCents, t.priceCents, t.quantity);
  }
  return [...map.values()].sort((a, b) => a.t - b.t).slice(-limit);
}

function stats24h(db: Database, startupId: ID, now: Date) {
  const from = now.getTime() - 86_400_000;
  const c = buildCandles(db, startupId, "M5", 400).filter((x) => x.t >= from);
  const last = lastPriceCents(db, startupId);
  if (!c.length) return { lastCents: last, open24hCents: last, high24hCents: last, low24hCents: last, volume24h: 0, trades24h: 0 };
  return {
    lastCents: last,
    open24hCents: c[0].o,
    high24hCents: Math.max(...c.map((x) => x.h)),
    low24hCents: Math.min(...c.map((x) => x.l)),
    volume24h: c.reduce((a, x) => a + x.v, 0),
    trades24h: db.trades.filter((t) => t.startupId === startupId && Date.parse(t.createdAt) >= from).length + (db.bars ?? []).filter((b) => b.startupId === startupId && b.t >= from).reduce((a, b) => a + b.trades, 0),
  };
}

function bookOf(orders: Order[], startupId: ID, side: OrderSide) {
  return orders
    .filter((o) => o.startupId === startupId && o.side === side && o.status === "open" && o.type === "limit")
    .sort((a, b) => (side === "buy" ? b.priceCents! - a.priceCents! : a.priceCents! - b.priceCents!) || a.createdAt.localeCompare(b.createdAt));
}

function levels(orders: Order[], depth: number): BookLevel[] {
  const out: BookLevel[] = [];
  for (const o of orders) {
    const q = o.quantity - o.filled;
    const last = out[out.length - 1];
    if (last && last.priceCents === o.priceCents) {
      last.quantity += q;
      last.orders++;
    } else {
      if (out.length === depth) break;
      out.push({ priceCents: o.priceCents!, quantity: q, orders: 1 });
    }
  }
  return out;
}

// ---------------------------------------------------------------- matching engine

interface PlaceInput {
  startupId: ID;
  profileId: ID;
  side: OrderSide;
  type: "limit" | "market";
  priceCents: number | null;
  quantity: number;
  bot?: boolean;
}

/** Places an order and matches it. Exported for the demo bots and tests; commands validate first. */
export function placeOrderInternal(db: Database, now: Date, newId: () => string, inp: PlaceInput) {
  const startup = getStartup(db, inp.startupId);
  if (startup.status !== "listed") throw new DomainError("TRADING_HALTED", `${startup.ticker} trading is halted`, 409);
  const at = now.toISOString();
  const cash = cashOf(db, inp.profileId);
  const pos = positionOf(db, startup.id, inp.profileId);

  if (inp.side === "buy" && inp.type === "limit" && available(cash) < inp.priceCents! * inp.quantity) {
    throw new DomainError("INSUFFICIENT_FUNDS", `Not enough test USDC: this order needs ${fmtUsd(inp.priceCents! * inp.quantity)}, you have ${fmtUsd(available(cash))} available`, 409);
  }
  if (inp.side === "sell" && availableShares(pos) < inp.quantity) {
    throw new DomainError("INSUFFICIENT_SHARES", `You have ${availableShares(pos)} ${startup.ticker} shares available to sell`, 409);
  }
  if (inp.side === "buy" && inp.type === "market" && available(cash) <= 0) throw new DomainError("INSUFFICIENT_FUNDS", "No test USDC available. Claim test funds first", 409);

  const order: Order = {
    id: newId(),
    startupId: startup.id,
    profileId: inp.profileId,
    side: inp.side,
    type: inp.type,
    priceCents: inp.type === "limit" ? inp.priceCents : null,
    quantity: inp.quantity,
    filled: 0,
    status: "open",
    filledCents: 0,
    createdAt: at,
    updatedAt: at,
    bot: !!inp.bot,
  };
  if (inp.side === "sell") pos.reservedShares += inp.quantity; // released as it fills or on cancel

  const trades: Trade[] = [];
  const opposite = bookOf(db.orders, startup.id, inp.side === "buy" ? "sell" : "buy");
  for (const maker of opposite) {
    const remaining = order.quantity - order.filled;
    if (!remaining) break;
    if (maker.profileId === order.profileId) continue; // no self-trades
    const price = maker.priceCents!;
    if (order.type === "limit" && (order.side === "buy" ? price > order.priceCents! : price < order.priceCents!)) break;
    let qty = Math.min(remaining, maker.quantity - maker.filled);
    if (order.side === "buy" && order.type === "market") qty = Math.min(qty, Math.floor(available(cash) / price));
    if (qty <= 0) break;

    const buyerId = order.side === "buy" ? order.profileId : maker.profileId;
    const sellerId = order.side === "sell" ? order.profileId : maker.profileId;
    settle(db, startup.id, buyerId, sellerId, price, qty, { buyerReservedAt: order.side === "buy" ? null : maker.priceCents });
    order.filled += qty;
    order.filledCents += price * qty;
    maker.filled += qty;
    maker.filledCents = (maker.filledCents ?? 0) + price * qty;
    maker.updatedAt = at;
    if (maker.filled === maker.quantity) maker.status = "filled";
    const t: Trade = { id: newId(), startupId: startup.id, priceCents: price, quantity: qty, buyerId, sellerId, takerSide: order.side, createdAt: at, bot: order.bot || maker.bot };
    db.trades.push(t);
    trades.push(t);
  }

  const left = order.quantity - order.filled;
  if (left === 0) order.status = "filled";
  else if (order.type === "market") {
    order.status = order.filled ? "filled" : "cancelled"; // unfilled market remainder is cancelled
    if (order.side === "sell") pos.reservedShares -= left;
    order.quantity = order.filled || order.quantity;
  } else if (order.side === "buy") {
    cash.reservedCents += left * order.priceCents!; // rest on the book with funds held
  }
  order.updatedAt = at;
  db.orders.push(order);
  if (order.bot && order.status !== "open") db.orders = db.orders.filter((o) => o !== order);
  // Filled bot maker orders aren't needed for history.
  db.orders = db.orders.filter((o) => !(o.bot && o.status !== "open"));
  return { order, trades };
}

/** Moves cash and shares for one fill. The seller's shares were reserved when the sell order was placed. */
function settle(db: Database, startupId: ID, buyerId: ID, sellerId: ID, price: number, qty: number, o: { buyerReservedAt: number | null }) {
  const amount = price * qty;
  const buyerCash = cashOf(db, buyerId);
  const sellerCash = cashOf(db, sellerId);
  if (o.buyerReservedAt !== null) buyerCash.reservedCents -= o.buyerReservedAt * qty; // resting buy: release its hold
  buyerCash.balanceCents -= amount;
  sellerCash.balanceCents += amount;

  const sp = positionOf(db, startupId, sellerId);
  const costOut = sp.shares ? Math.round((sp.costCents * qty) / sp.shares) : 0;
  sp.shares -= qty;
  sp.reservedShares -= qty;
  sp.costCents -= costOut;
  const bp = positionOf(db, startupId, buyerId);
  bp.shares += qty;
  bp.costCents += amount;
  dropEmptyPosition(db, sp);
}

function cancelOrderInternal(db: Database, order: Order, at: string) {
  if (order.status !== "open") throw new DomainError("INVALID_STATE", "Order is no longer open", 409);
  const left = order.quantity - order.filled;
  if (order.side === "buy") cashOf(db, order.profileId).reservedCents -= left * order.priceCents!;
  else {
    const p = positionOf(db, order.startupId, order.profileId);
    p.reservedShares -= left;
    dropEmptyPosition(db, p);
  }
  order.status = "cancelled";
  order.updatedAt = at;
  if (order.bot) db.orders = db.orders.filter((o) => o !== order);
}

// ---------------------------------------------------------------- commands

function claimTestFunds(ctx: Ctx) {
  const me = requireProfile(ctx);
  const acct = cashOf(ctx.db, me.id);
  if (acct.faucetAt && ctx.now.getTime() - new Date(acct.faucetAt).getTime() < MARKET.faucetEveryMs && acct.balanceCents >= 100_00) {
    throw new DomainError("RATE_LIMITED", "Test funds can be claimed once a day, or sooner when your balance is under 100 test USDC", 429);
  }
  acct.balanceCents += MARKET.faucetCents;
  acct.faucetAt = ctx.now.toISOString();
  return { balanceCents: acct.balanceCents };
}

function listStartup(ctx: Ctx, raw: unknown) {
  const me = requireProfile(ctx);
  const input = asObject(raw);
  const ticker = str(input, "ticker", { min: 2, max: 6 }).toUpperCase();
  if (!TICKER_RE.test(ticker)) throw new DomainError("INVALID_INPUT", "Ticker: 2–6 capital letters or digits, starting with a letter");
  if (ctx.db.startups.some((s) => s.ticker === ticker)) throw new DomainError("DUPLICATE", `${ticker} is taken`, 409);
  if (ctx.db.startups.filter((s) => s.ownerId === me.id).length >= 3) throw new DomainError("RATE_LIMITED", "One account can list up to 3 startups", 429);
  const treasury = str(input, "treasuryWallet", { optional: true, max: 44 });
  if (treasury && !BASE58_ADDR_RE.test(treasury)) throw new DomainError("INVALID_INPUT", "Treasury wallet must be a Solana address");
  const totalShares = num(input, "totalShares", { min: 1_000, max: MARKET.maxShares, int: true });
  const listingPriceCents = num(input, "listingPriceCents", { min: 1, max: MARKET.maxPriceCents, int: true });
  const s: Startup = {
    id: ctx.newId(),
    ownerId: me.id,
    name: str(input, "name", { min: 2, max: 60 }),
    ticker,
    tagline: str(input, "tagline", { min: 10, max: 140 }),
    description: str(input, "description", { min: 40, max: 5000 }),
    sector: str(input, "sector", { min: 2, max: 40 }),
    website: optUrl(input, "website"),
    treasuryWallet: treasury || undefined,
    totalShares,
    listingPriceCents,
    status: "listed",
    createdAt: ctx.now.toISOString(),
    isDemo: me.isDemo,
  };
  ctx.db.startups.push(s);
  positionOf(ctx.db, s.id, me.id).shares = totalShares; // founder holds all shares until an offering sells some
  cashOf(ctx.db, companyAccountId(s.id));
  activity(ctx, "startup_listed", `Listed ${s.name} (${s.ticker}) on the test market`);
  return { id: s.id, ticker };
}

function updateStartup(ctx: Ctx, raw: unknown) {
  const input = asObject(raw);
  const s = getStartup(ctx.db, input.startupId);
  requireFounder(ctx, s);
  if (input.tagline !== undefined) s.tagline = str(input, "tagline", { min: 10, max: 140 });
  if (input.description !== undefined) s.description = str(input, "description", { min: 40, max: 5000 });
  if (input.website !== undefined) s.website = optUrl(input, "website");
  if (input.treasuryWallet !== undefined) {
    const t = str(input, "treasuryWallet", { optional: true, max: 44 });
    if (t && !BASE58_ADDR_RE.test(t)) throw new DomainError("INVALID_INPUT", "Treasury wallet must be a Solana address");
    s.treasuryWallet = t || undefined;
  }
  if (input.status !== undefined) s.status = oneOf(input, "status", ["listed", "halted"] as const);
  return { id: s.id };
}

function openOffering(ctx: Ctx, raw: unknown) {
  const input = asObject(raw);
  const s = getStartup(ctx.db, input.startupId);
  requireFounder(ctx, s);
  if (ctx.db.offerings.some((o) => o.startupId === s.id && o.status === "open")) throw new DomainError("INVALID_STATE", "Close the current offering before opening another", 409);
  const founderPos = positionOf(ctx.db, s.id, s.ownerId);
  const sharesOffered = num(input, "sharesOffered", { min: 1, max: availableShares(founderPos), int: true });
  const closesAt = date(input, "closesAt")!;
  if (new Date(closesAt) <= ctx.now) throw new DomainError("INVALID_INPUT", "Closing date must be in the future");
  const o: Offering = {
    id: ctx.newId(),
    startupId: s.id,
    sharesOffered,
    sharesSold: 0,
    priceCents: num(input, "priceCents", { min: 1, max: MARKET.maxPriceCents, int: true }),
    minShares: num(input, "minShares", { min: 1, max: sharesOffered, int: true }),
    closesAt,
    status: "open",
    createdAt: ctx.now.toISOString(),
  };
  founderPos.reservedShares += sharesOffered; // set aside for investors
  ctx.db.offerings.push(o);
  activity(ctx, "offering_opened", `${s.ticker} opened an offering: ${sharesOffered.toLocaleString("en-US")} shares at ${fmtUsd(o.priceCents)}`);
  return { id: o.id };
}

function closeOffering(ctx: Ctx, raw: unknown) {
  const input = asObject(raw);
  const o = ctx.db.offerings.find((x) => x.id === input.offeringId);
  if (!o) throw new DomainError("NOT_FOUND", "Offering not found", 404);
  const s = getStartup(ctx.db, o.startupId);
  requireFounder(ctx, s);
  if (o.status !== "open") throw new DomainError("INVALID_STATE", "Offering is not open", 409);
  closeOfferingInternal(ctx.db, o, "closed");
  return { id: o.id };
}

function closeOfferingInternal(db: Database, o: Offering, status: "closed" | "cancelled") {
  const s = getStartup(db, o.startupId);
  positionOf(db, s.id, s.ownerId).reservedShares -= o.sharesOffered - o.sharesSold;
  o.status = status;
}

/** Investor buys newly offered shares at the offering price; the money goes to the company account. */
function buyOffering(ctx: Ctx, raw: unknown) {
  const me = requireProfile(ctx);
  const input = asObject(raw);
  const o = ctx.db.offerings.find((x) => x.id === input.offeringId);
  if (!o) throw new DomainError("NOT_FOUND", "Offering not found", 404);
  const s = getStartup(ctx.db, o.startupId);
  if (o.status === "open" && new Date(o.closesAt) <= ctx.now) closeOfferingInternal(ctx.db, o, "closed");
  if (o.status !== "open") throw new DomainError("OFFERING_CLOSED", "This offering has closed", 409);
  if (me.id === s.ownerId) throw new DomainError("FORBIDDEN", "Founders can't buy their own offering", 403);
  const left = o.sharesOffered - o.sharesSold;
  const shares = num(input, "shares", { min: Math.min(o.minShares, left), max: left, int: true });
  const cost = shares * o.priceCents;
  const cash = cashOf(ctx.db, me.id);
  if (available(cash) < cost) throw new DomainError("INSUFFICIENT_FUNDS", `This needs ${fmtUsd(cost)}; you have ${fmtUsd(available(cash))} available`, 409);
  cash.balanceCents -= cost;
  cashOf(ctx.db, companyAccountId(s.id)).balanceCents += cost;
  const founder = positionOf(ctx.db, s.id, s.ownerId);
  const costOut = founder.shares ? Math.round((founder.costCents * shares) / founder.shares) : 0;
  founder.shares -= shares;
  founder.reservedShares -= shares;
  founder.costCents -= costOut;
  const mine = positionOf(ctx.db, s.id, me.id);
  mine.shares += shares;
  mine.costCents += cost;
  o.sharesSold += shares;
  if (o.sharesSold === o.sharesOffered) o.status = "closed";
  return { shares, costCents: cost };
}

function placeOrder(ctx: Ctx, raw: unknown) {
  const me = requireProfile(ctx);
  const input = asObject(raw);
  const s = getStartup(ctx.db, input.startupId);
  const type = oneOf(input, "type", ["limit", "market"] as const);
  const { order, trades } = placeOrderInternal(ctx.db, ctx.now, ctx.newId, {
    startupId: s.id,
    profileId: me.id,
    side: oneOf(input, "side", ["buy", "sell"] as const),
    type,
    priceCents: type === "limit" ? num(input, "priceCents", { min: 1, max: MARKET.maxPriceCents, int: true }) : null,
    quantity: num(input, "quantity", { min: 1, max: 1_000_000, int: true }),
  });
  return { orderId: order.id, status: order.status, filled: order.filled, trades: trades.length, avgPriceCents: trades.length ? Math.round(trades.reduce((a, t) => a + t.priceCents * t.quantity, 0) / order.filled) : null };
}

function cancelOrder(ctx: Ctx, raw: unknown) {
  const actor = requireActor(ctx);
  const input = asObject(raw);
  const o = ctx.db.orders.find((x) => x.id === input.orderId);
  if (!o || o.profileId !== actor) throw new DomainError("NOT_FOUND", "Order not found", 404);
  cancelOrderInternal(ctx.db, o, ctx.now.toISOString());
  return { id: o.id };
}

/** The exact text whose SHA-256 is anchored on Solana. Anyone can recompute it. */
export function reportDigestInput(r: Pick<FinancialReport, "startupId" | "period" | "periodEnd" | "revenueCents" | "expensesCents" | "netProfitCents" | "cashCents" | "notes">, docHashes: string[]) {
  return JSON.stringify({
    v: 1,
    startupId: r.startupId,
    period: r.period,
    periodEnd: r.periodEnd,
    revenueCents: r.revenueCents,
    expensesCents: r.expensesCents,
    netProfitCents: r.netProfitCents,
    cashCents: r.cashCents,
    notes: r.notes,
    documents: [...docHashes].sort(),
  });
}

export const MEMO_PREFIX = "buildproof:report:v1:";

function publishReport(ctx: Ctx, raw: unknown) {
  const me = requireProfile(ctx);
  const input = asObject(raw);
  const s = getStartup(ctx.db, input.startupId);
  requireFounder(ctx, s);
  const period = str(input, "period", { min: 4, max: 20 });
  if (ctx.db.reports.some((r) => r.startupId === s.id && r.period === period)) throw new DomainError("DUPLICATE", `A report for ${period} already exists`, 409);
  const revenueCents = num(input, "revenueCents", { min: 0, max: 1e13, int: true });
  const expensesCents = num(input, "expensesCents", { min: 0, max: 1e13, int: true });
  const docIds = strList(input, "documentIds", { min: 1, max: 6 });
  const docs = docIds.map((id) => {
    const d = ctx.db.documents.find((x) => x.id === id);
    if (!d || d.uploadedBy !== me.id) throw new DomainError("NOT_FOUND", "Document not found; upload it again", 404);
    if (d.projectId || d.reportId) throw new DomainError("INVALID_STATE", `${d.name} is already attached elsewhere`, 409);
    return d;
  });
  const r: FinancialReport = {
    id: ctx.newId(),
    startupId: s.id,
    period,
    periodEnd: date(input, "periodEnd")!,
    revenueCents,
    expensesCents,
    netProfitCents: revenueCents - expensesCents,
    cashCents: num(input, "cashCents", { min: 0, max: 1e13, int: true }),
    notes: str(input, "notes", { optional: true, max: 4000 }),
    documentIds: docIds,
    sha256: "",
    publishedAt: ctx.now.toISOString(),
    publishedBy: me.id,
    isDemo: s.isDemo,
  };
  r.sha256 = sha256Hex(reportDigestInput(r, docs.map((d) => d.sha256)));
  for (const d of docs) d.reportId = r.id;
  ctx.db.reports.push(r);
  activity(ctx, "report_published", `${s.ticker} published its ${period} report: net ${r.netProfitCents < 0 ? "loss" : "profit"} ${fmtUsd(Math.abs(r.netProfitCents))} (self-reported)`);
  return { id: r.id, sha256: r.sha256, memo: `${MEMO_PREFIX}${r.sha256}` };
}

/** Records the Solana Memo transaction that anchors a report hash. The browser verifies it against the chain. */
function anchorReport(ctx: Ctx, raw: unknown) {
  const input = asObject(raw);
  const r = ctx.db.reports.find((x) => x.id === input.reportId);
  if (!r) throw new DomainError("NOT_FOUND", "Report not found", 404);
  const s = getStartup(ctx.db, r.startupId);
  requireFounder(ctx, s);
  if (r.anchor) throw new DomainError("INVALID_STATE", "This report is already anchored", 409);
  const signature = str(input, "signature", { min: 64, max: 90 });
  if (!BASE58_SIG_RE.test(signature)) throw new DomainError("INVALID_INPUT", "Not a Solana transaction signature");
  r.anchor = { signature, wallet: requireActor(ctx), at: ctx.now.toISOString() };
  return { id: r.id };
}

/** Pays a dividend from the company's test-USDC account to every outside shareholder pro rata. Demo bots are market makers, not holders, and get nothing. */
function declareDividend(ctx: Ctx, raw: unknown) {
  const input = asObject(raw);
  const s = getStartup(ctx.db, input.startupId);
  requireFounder(ctx, s);
  const perShareCents = num(input, "perShareCents", { min: 1, max: 1_000_00, int: true });
  const holders = ctx.db.positions.filter((p) => p.startupId === s.id && p.shares > 0 && p.profileId !== s.ownerId && !BOT_IDS.includes(p.profileId));
  if (!holders.length) throw new DomainError("INVALID_STATE", "There are no outside shareholders to pay yet", 409);
  const payouts = holders.map((p) => ({ profileId: p.profileId, shares: p.shares, amountCents: p.shares * perShareCents }));
  const total = payouts.reduce((a, p) => a + p.amountCents, 0);
  const company = cashOf(ctx.db, companyAccountId(s.id));
  if (available(company) < total) throw new DomainError("INSUFFICIENT_FUNDS", `The company account holds ${fmtUsd(available(company))}; this dividend needs ${fmtUsd(total)}`, 409);
  const reportId = typeof input.reportId === "string" && ctx.db.reports.some((r) => r.id === input.reportId && r.startupId === s.id) ? input.reportId : undefined;
  company.balanceCents -= total;
  for (const p of payouts) cashOf(ctx.db, p.profileId).balanceCents += p.amountCents;
  const d: Dividend = { id: ctx.newId(), startupId: s.id, perShareCents, totalCents: total, reportId, note: str(input, "note", { optional: true, max: 280 }), payouts, paidAt: ctx.now.toISOString(), isDemo: s.isDemo };
  ctx.db.dividends.push(d);
  activity(ctx, "dividend_paid", `${s.ticker} paid a dividend of ${fmtUsd(perShareCents)} per share to ${payouts.length} shareholder${payouts.length === 1 ? "" : "s"}`);
  return { id: d.id, totalCents: total, holders: payouts.length };
}

function recordPayment(ctx: Ctx, raw: unknown) {
  const input = asObject(raw);
  const s = getStartup(ctx.db, input.startupId);
  requireFounder(ctx, s);
  if (!s.treasuryWallet) throw new DomainError("INVALID_STATE", "Set the company's treasury wallet first, so payments can be checked against it", 409);
  const signature = str(input, "signature", { min: 64, max: 90 });
  if (!BASE58_SIG_RE.test(signature)) throw new DomainError("INVALID_INPUT", "Not a Solana transaction signature");
  if (ctx.db.payments.some((p) => p.signature === signature)) throw new DomainError("DUPLICATE", "This transaction is already recorded", 409);
  const counterparty = str(input, "counterparty", { optional: true, max: 44 });
  if (counterparty && !BASE58_ADDR_RE.test(counterparty)) throw new DomainError("INVALID_INPUT", "Counterparty must be a Solana address");
  const p: CompanyPayment = {
    id: ctx.newId(),
    startupId: s.id,
    direction: oneOf(input, "direction", ["in", "out"] as const),
    category: oneOf(input, "category", ["revenue", "payroll", "vendor", "dividend", "investment", "tax", "other"] as const),
    amount: num(input, "amount", { min: 0.000001, max: 1e12 }),
    asset: oneOf(input, "asset", ["SOL", "USDC"] as const),
    rail: oneOf(input, "rail", ["solana", "x402"] as const, "solana"),
    signature,
    counterparty: counterparty || undefined,
    memo: str(input, "memo", { optional: true, max: 200 }),
    recordedAt: ctx.now.toISOString(),
    recordedBy: requireActor(ctx),
    isDemo: s.isDemo,
  };
  ctx.db.payments.push(p);
  activity(ctx, "payment_recorded", `${s.ticker} recorded ${p.direction === "in" ? "an incoming" : "an outgoing"} ${p.category} payment of ${p.amount} ${p.asset}`);
  return { id: p.id };
}

function activity(ctx: Ctx, type: "startup_listed" | "offering_opened" | "report_published" | "dividend_paid" | "payment_recorded", message: string) {
  ctx.db.activities.unshift({ id: ctx.newId(), actorId: ctx.actorId ?? "system", type, message, createdAt: ctx.now.toISOString() });
  if (ctx.db.activities.length > 2000) ctx.db.activities.length = 2000;
}

// ---------------------------------------------------------------- demo market makers

export const BOT_IDS = ["demo:bot-maker", "demo:bot-flow-1", "demo:bot-flow-2"];

/** Deterministic PRNG so seeded history is reproducible. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Gives the demo bots a fixed share allocation from the founder (seed only). */
export function allocateBotInventory(db: Database, startupId: ID, sharesEach: number) {
  const s = getStartup(db, startupId);
  const founder = positionOf(db, s.id, s.ownerId);
  for (const id of BOT_IDS) {
    if (availableShares(founder) < sharesEach) break;
    founder.shares -= sharesEach;
    const p = positionOf(db, s.id, id);
    p.shares += sharesEach;
    p.costCents += sharesEach * s.listingPriceCents;
  }
}

/**
 * One tick of the labeled demo bots, on DEMO startups only: a maker quotes both sides around
 * a slowly drifting anchor, and two flow bots send small market orders. Every resulting
 * candle comes from trades this engine matched. Also prunes old trades and finished orders.
 */
export function marketBotTickInternal(db: Database, now: Date, newId: () => string, rand: () => number = Math.random) {
  const at = now.toISOString();
  for (const id of BOT_IDS) {
    const c = cashOf(db, id);
    if (c.balanceCents < 5_000_000_00) c.balanceCents += 10_000_000_00;
  }
  for (const s of db.startups) {
    if (!s.isDemo || s.status !== "listed") continue;
    // Anchor: geometric random walk with mild mean reversion to the listing price.
    const anchor = s.botAnchorCents ?? lastPriceCents(db, s.id);
    const drift = (rand() - 0.5) * 0.012 + Math.log(s.listingPriceCents / anchor) * 0.004;
    s.botAnchorCents = Math.max(5, Math.round(anchor * Math.exp(drift)));

    // The maker rebalances inventory with the flow bots (shares only move between bots).
    const maker = positionOf(db, s.id, BOT_IDS[0]);
    for (const flow of BOT_IDS.slice(1)) {
      const fp = positionOf(db, s.id, flow);
      const want = Math.floor((availableShares(maker) + availableShares(fp)) / 2) - availableShares(maker);
      if (want > 0 && availableShares(fp) >= want) {
        fp.shares -= want;
        maker.shares += want;
        const c = fp.shares + want ? Math.round((fp.costCents * want) / (fp.shares + want)) : 0;
        fp.costCents -= c;
        maker.costCents += c;
      }
    }
    // Maker: refresh quotes.
    for (const o of db.orders.filter((x) => x.startupId === s.id && x.profileId === BOT_IDS[0] && x.status === "open")) cancelOrderInternal(db, o, at);
    const spread = Math.max(1, Math.round(s.botAnchorCents * (0.003 + rand() * 0.004)));
    for (let lvl = 0; lvl < 4; lvl++) {
      const step = spread * (lvl + 1);
      const qty = Math.round(40 + rand() * 160) * (lvl + 1);
      placeOrderInternal(db, now, newId, { startupId: s.id, profileId: BOT_IDS[0], side: "buy", type: "limit", priceCents: Math.max(1, s.botAnchorCents - step), quantity: qty, bot: true });
      if (availableShares(positionOf(db, s.id, BOT_IDS[0])) >= qty) placeOrderInternal(db, now, newId, { startupId: s.id, profileId: BOT_IDS[0], side: "sell", type: "limit", priceCents: s.botAnchorCents + step, quantity: qty, bot: true });
    }
    // Flow: small market orders, biased toward the anchor's direction.
    for (const flow of BOT_IDS.slice(1)) {
      if (rand() < 0.45) continue;
      let side: OrderSide = rand() < 0.5 + drift * 20 ? "buy" : "sell";
      const qty = Math.round(10 + rand() * 90);
      if (side === "sell" && availableShares(positionOf(db, s.id, flow)) < qty) side = "buy";
      try {
        placeOrderInternal(db, now, newId, { startupId: s.id, profileId: flow, side, type: "market", priceCents: null, quantity: qty, bot: true });
      } catch {
        /* empty book on that side; skip */
      }
    }
  }
  // Retention.
  compactTrades(db, now);
  const orderCutoff = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  db.orders = db.orders.filter((o) => o.status === "open" || o.updatedAt >= orderCutoff);
  return { ok: true };
}

function marketBotTick(ctx: Ctx) {
  return marketBotTickInternal(ctx.db, ctx.now, ctx.newId);
}

export const MARKET_COMMANDS = {
  claimTestFunds,
  listStartup,
  updateStartup,
  openOffering,
  closeOffering,
  buyOffering,
  placeOrder,
  cancelOrder,
  publishReport,
  anchorReport,
  declareDividend,
  recordPayment,
  marketBotTick,
};

/** Never callable over HTTP. */
export const MARKET_INTERNAL = ["marketBotTick"];

// ---------------------------------------------------------------- public view

export function buildMarketView(db: Database, actorId: ID | null, now = new Date()): MarketView {
  const books: MarketView["books"] = {};
  for (const s of db.startups) {
    books[s.id] = { bids: levels(bookOf(db.orders, s.id, "buy"), MARKET.bookDepth), asks: levels(bookOf(db.orders, s.id, "sell"), MARKET.bookDepth) };
  }
  const companyCash: Record<ID, number> = {};
  for (const s of db.startups) companyCash[s.id] = db.cash.find((c) => c.id === companyAccountId(s.id))?.balanceCents ?? 0;
  return {
    startups: db.startups,
    offerings: db.offerings,
    books,
    trades: db.startups.flatMap((s) =>
      db.trades
        .filter((t) => t.startupId === s.id)
        .slice(-MARKET.tapeSize)
        .reverse()
        .map(({ buyerId, sellerId, ...t }) => (actorId && (buyerId === actorId || sellerId === actorId) ? { ...t, mySide: buyerId === actorId ? ("buy" as const) : ("sell" as const) } : t)),
    ),
    stats: Object.fromEntries(db.startups.map((s) => [s.id, stats24h(db, s.id, now)])),
    holders: db.positions.filter((p) => p.shares > 0).map((p) => ({ startupId: p.startupId, profileId: p.profileId, shares: p.shares })),
    companyCash,
    reports: db.reports,
    dividends: db.dividends,
    payments: db.payments,
    my: {
      cash: actorId ? db.cash.find((c) => c.id === actorId) ?? null : null,
      positions: actorId ? db.positions.filter((p) => p.profileId === actorId) : [],
      orders: actorId ? db.orders.filter((o) => o.profileId === actorId).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 200) : [],
    },
  };
}

// ---------------------------------------------------------------- formatting

export function fmtUsd(cents: number) {
  const sign = cents < 0 ? "-" : "";
  return `${sign}$${(Math.abs(cents) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
