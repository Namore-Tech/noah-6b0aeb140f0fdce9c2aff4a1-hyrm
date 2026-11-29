import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import nacl from "tweetnacl";
import bs58 from "bs58";
import { emptyDatabase, runCommand, DomainError, type CommandName } from "../shared/domain";
import { BOT_IDS, buildCandles, compactTrades, marketBotTickInternal, reportDigestInput, rng } from "../shared/market";
import { sha256Hex } from "../shared/sha256";
import { createDemoDatabase } from "../shared/seed";
import { buildPublicState } from "../shared/view";
import type { Database } from "../shared/types";
import { createApp } from "../server/app";
import { MemoryStore } from "../server/store";
import { x402ConfigFromEnv } from "../server/x402";

let db: Database;
let clock = Date.parse("2026-11-01T12:00:00Z");
let seq = 0;
const newId = () => `id-${++seq}`;

function run(actor: string | null, name: CommandName, input: unknown = {}): any {
  const out = runCommand(name, { db, actorId: actor, now: new Date(clock), newId }, input);
  db = out.db;
  return out.result;
}
function code(fn: () => unknown) {
  try {
    fn();
  } catch (e) {
    return (e as DomainError).code;
  }
  return "OK";
}
const cashOf = (id: string) => db.cash.find((c) => c.id === id);
const sharesOf = (startupId: string, id: string) => db.positions.find((p) => p.id === `${startupId}:${id}`)?.shares ?? 0;
const totalCash = () => db.cash.reduce((a, c) => a + c.balanceCents, 0);

let S: string;
beforeEach(() => {
  db = emptyDatabase();
  seq = 0;
  for (const u of ["founder", "alice", "bob"]) run(u, "upsertProfile", { username: u + "1", displayName: u });
  S = run("founder", "listStartup", { name: "Acme", ticker: "ACME", sector: "Tools", tagline: "Tools for the test market", description: "A company that exists only in this test suite to exercise the engine.", totalShares: 10_000, listingPriceCents: 100 }).id;
  run("alice", "claimTestFunds");
  run("bob", "claimTestFunds");
});

describe("listing and offerings", () => {
  it("founder starts with every share; tickers are unique", () => {
    expect(sharesOf(S, "founder")).toBe(10_000);
    expect(code(() => run("alice", "listStartup", { name: "Dup", ticker: "ACME", sector: "x", tagline: "duplicate ticker test", description: "x".repeat(50), totalShares: 1000, listingPriceCents: 1 }))).toBe("DUPLICATE");
  });

  it("offering moves shares from the founder and money to the company account", () => {
    const { id } = run("founder", "openOffering", { startupId: S, sharesOffered: 2000, priceCents: 150, minShares: 10, closesAt: new Date(clock + 86_400_000).toISOString() });
    expect(code(() => run("founder", "buyOffering", { offeringId: id, shares: 10 }))).toBe("FORBIDDEN");
    expect(code(() => run("alice", "buyOffering", { offeringId: id, shares: 5 }))).toBe("INVALID_INPUT"); // below minimum
    run("alice", "buyOffering", { offeringId: id, shares: 100 });
    expect(sharesOf(S, "alice")).toBe(100);
    expect(sharesOf(S, "founder")).toBe(9_900);
    expect(cashOf(`startup:${S}`)!.balanceCents).toBe(15_000);
    // founder can't sell the shares set aside for the offering on the book
    expect(code(() => run("founder", "placeOrder", { startupId: S, side: "sell", type: "limit", priceCents: 200, quantity: 9_000 }))).toBe("INSUFFICIENT_SHARES");
    clock += 2 * 86_400_000;
    expect(code(() => run("bob", "buyOffering", { offeringId: id, shares: 100 }))).toBe("OFFERING_CLOSED");
  });
});

describe("order matching", () => {
  beforeEach(() => {
    // give alice shares to sell
    const { id } = run("founder", "openOffering", { startupId: S, sharesOffered: 1000, priceCents: 100, minShares: 1, closesAt: new Date(clock + 86_400_000).toISOString() });
    run("alice", "buyOffering", { offeringId: id, shares: 500 });
  });

  it("matches at the resting price, price-time priority, with holds released correctly", () => {
    const before = totalCash();
    run("alice", "placeOrder", { startupId: S, side: "sell", type: "limit", priceCents: 120, quantity: 100 });
    clock += 1000;
    run("alice", "placeOrder", { startupId: S, side: "sell", type: "limit", priceCents: 110, quantity: 100 });
    expect(db.positions.find((p) => p.id === `${S}:alice`)!.reservedShares).toBe(200);

    const bobBefore = cashOf("bob")!.balanceCents;
    const r = run("bob", "placeOrder", { startupId: S, side: "buy", type: "limit", priceCents: 125, quantity: 150 });
    expect(r.filled).toBe(150);
    expect(db.trades.map((t) => [t.priceCents, t.quantity])).toEqual([
      [110, 100],
      [120, 50],
    ]);
    expect(r.avgPriceCents).toBe(Math.round((110 * 100 + 120 * 50) / 150));
    expect(cashOf("bob")!.balanceCents).toBe(bobBefore - (110 * 100 + 120 * 50));
    expect(cashOf("bob")!.reservedCents).toBe(0);
    expect(sharesOf(S, "bob")).toBe(150);
    expect(totalCash()).toBe(before); // cash is only moved, never created
  });

  it("resting buys hold funds; cancelling releases them; no self-trades", () => {
    run("bob", "placeOrder", { startupId: S, side: "buy", type: "limit", priceCents: 90, quantity: 100 });
    expect(cashOf("bob")!.reservedCents).toBe(9_000);
    run("bob", "placeOrder", { startupId: S, side: "buy", type: "limit", priceCents: 95, quantity: 10 });
    const order = db.orders.find((o) => o.profileId === "bob" && o.priceCents === 90)!;
    expect(code(() => run("alice", "cancelOrder", { orderId: order.id }))).toBe("NOT_FOUND");
    run("bob", "cancelOrder", { orderId: order.id });
    expect(cashOf("bob")!.reservedCents).toBe(950);
    // alice's own resting sell is skipped by her own buy
    run("alice", "placeOrder", { startupId: S, side: "sell", type: "limit", priceCents: 100, quantity: 10 });
    run("alice", "placeOrder", { startupId: S, side: "buy", type: "limit", priceCents: 100, quantity: 10 });
    expect(db.trades.some((t) => t.buyerId === t.sellerId)).toBe(false);
  });

  it("selling into a resting bid releases the buyer's hold at the bid price", () => {
    run("bob", "placeOrder", { startupId: S, side: "buy", type: "limit", priceCents: 105, quantity: 50 });
    run("alice", "placeOrder", { startupId: S, side: "sell", type: "market", quantity: 80 });
    expect(sharesOf(S, "bob")).toBe(50);
    expect(cashOf("bob")!.reservedCents).toBe(0);
    const aliceOrder = db.orders.find((o) => o.profileId === "alice" && o.type === "market")!;
    expect(aliceOrder.filled).toBe(50); // the unfilled 30 were cancelled
    expect(db.positions.find((p) => p.id === `${S}:alice`)!.reservedShares).toBe(0);
  });

  it("rejects orders the account can't cover, and halted symbols", () => {
    expect(code(() => run("bob", "placeOrder", { startupId: S, side: "buy", type: "limit", priceCents: 100_000, quantity: 1_000 }))).toBe("INSUFFICIENT_FUNDS");
    expect(code(() => run("bob", "placeOrder", { startupId: S, side: "sell", type: "limit", priceCents: 100, quantity: 1 }))).toBe("INSUFFICIENT_SHARES");
    run("founder", "updateStartup", { startupId: S, status: "halted" });
    expect(code(() => run("alice", "placeOrder", { startupId: S, side: "sell", type: "limit", priceCents: 100, quantity: 1 }))).toBe("TRADING_HALTED");
    expect(code(() => run("alice", "updateStartup", { startupId: S, status: "listed" }))).toBe("FORBIDDEN");
  });
});

describe("company reporting", () => {
  it("dividends pay outside holders pro rata from the company account", () => {
    const { id } = run("founder", "openOffering", { startupId: S, sharesOffered: 1000, priceCents: 100, minShares: 1, closesAt: new Date(clock + 86_400_000).toISOString() });
    run("alice", "buyOffering", { offeringId: id, shares: 300 });
    run("bob", "buyOffering", { offeringId: id, shares: 100 });
    const a = cashOf("alice")!.balanceCents;
    const d = run("founder", "declareDividend", { startupId: S, perShareCents: 5 });
    expect(d).toMatchObject({ totalCents: 2_000, holders: 2 });
    expect(cashOf("alice")!.balanceCents - a).toBe(1_500);
    expect(cashOf(`startup:${S}`)!.balanceCents).toBe(40_000 - 2_000);
    expect(code(() => run("founder", "declareDividend", { startupId: S, perShareCents: 100_00 }))).toBe("INSUFFICIENT_FUNDS");
  });

  it("reports need evidence; the stored hash is recomputable from the published data", () => {
    const doc = run("founder", "registerDocument", { name: "statement.pdf", size: 2000, sha256: "c".repeat(64) });
    expect(code(() => run("founder", "publishReport", { startupId: S, period: "2026-Q3", periodEnd: "2026-09-30", revenueCents: 1000, expensesCents: 400, cashCents: 900, documentIds: [] }))).toBe("INVALID_INPUT");
    const r = run("founder", "publishReport", { startupId: S, period: "2026-Q3", periodEnd: "2026-09-30", revenueCents: 1000, expensesCents: 400, cashCents: 900, documentIds: [doc.id] });
    const report = db.reports[0];
    expect(report.netProfitCents).toBe(600);
    expect(sha256Hex(reportDigestInput(report, ["c".repeat(64)]))).toBe(r.sha256);
    expect(r.memo).toBe(`buildproof:report:v1:${r.sha256}`);
    expect(db.documents[0].reportId).toBe(report.id);
    expect(buildPublicState(db, null, new Date(clock)).documents.map((d) => d.id)).toContain(doc.id); // evidence is public
    expect(code(() => run("founder", "anchorReport", { reportId: report.id, signature: "not-a-signature" }))).toBe("INVALID_INPUT");
  });

  it("payments need a treasury wallet and a well-formed signature, recorded once", () => {
    const sig = bs58.encode(nacl.randomBytes(64));
    const pay = { startupId: S, direction: "out", category: "vendor", amount: 10, asset: "USDC", signature: sig };
    expect(code(() => run("founder", "recordPayment", pay))).toBe("INVALID_STATE");
    run("founder", "updateStartup", { startupId: S, treasuryWallet: bs58.encode(nacl.randomBytes(32)) });
    run("founder", "recordPayment", pay);
    expect(code(() => run("founder", "recordPayment", pay))).toBe("DUPLICATE");
    expect(code(() => run("alice", "recordPayment", { ...pay, signature: bs58.encode(nacl.randomBytes(64)) }))).toBe("FORBIDDEN");
  });

  it("test funds are rate limited", () => {
    expect(code(() => run("alice", "claimTestFunds"))).toBe("RATE_LIMITED");
  });
});

describe("demo bots, compaction and candles", () => {
  it("bots trade demo startups only, conserve shares, and candles come from fills", () => {
    const demo = createDemoDatabase(new Date(clock));
    const real = { ...demo.startups[0], id: "real", ticker: "REAL", isDemo: false };
    demo.startups.push(real);
    const rand = rng(7);
    let t = clock;
    for (let i = 0; i < 60; i++) marketBotTickInternal(demo, new Date((t += 10_000)), newId, rand);
    expect(demo.trades.some((x) => x.startupId === "real")).toBe(false);
    for (const s of demo.startups.filter((x) => x.isDemo)) {
      expect(demo.positions.filter((p) => p.startupId === s.id).reduce((a, p) => a + p.shares, 0)).toBe(s.totalShares);
    }
    expect(demo.cash.every((c) => c.balanceCents >= 0 && c.reservedCents >= 0)).toBe(true);
    expect(demo.trades.filter((x) => x.bot).length).toBeGreaterThan(0);
  });

  it("compaction keeps OHLCV identical", () => {
    const demo = createDemoDatabase(new Date(clock));
    const s = demo.startups[0].id;
    const before = buildCandles(demo, s, "H1", 1000);
    compactTrades(demo, new Date(clock + 3 * 3_600_000)); // everything is now older than the raw window
    expect(demo.trades.filter((x) => x.startupId === s).length).toBe(0);
    const after = buildCandles(demo, s, "H1", 1000);
    expect(after).toEqual(before);
  });

  it("bot ids never receive dividends", () => {
    const demo = createDemoDatabase(new Date(clock));
    for (const d of demo.dividends) expect(d.payouts.some((p) => BOT_IDS.includes(p.profileId))).toBe(false);
  });
});

describe("market API", () => {
  it("serves candles and refuses the internal bot command", async () => {
    const store = new MemoryStore(createDemoDatabase(new Date()));
    const app = createApp({ store, x402: x402ConfigFromEnv({}) });
    const state = await request(app).get("/api/state");
    const id = state.body.market.startups[0].id;
    const c = await request(app).get(`/api/market/${id}/candles?tf=H1`);
    expect(c.status).toBe(200);
    expect(c.body.candles.length).toBeGreaterThan(10);
    expect(c.body.candles[0]).toMatchObject({ t: expect.any(Number), o: expect.any(Number), v: expect.any(Number) });
    expect((await request(app).get(`/api/market/${id}/candles?tf=Y1`)).status).toBe(400);
    expect((await request(app).post("/api/commands/marketBotTick").send({})).status).toBe(404);
    // trades in public state never reveal counterparties
    expect(JSON.stringify(state.body.market.trades)).not.toMatch(/buyerId|sellerId/);
  });
});
