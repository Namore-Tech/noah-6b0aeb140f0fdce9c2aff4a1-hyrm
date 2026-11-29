/**
 * Server-side x402 flow against a local MOCK facilitator (test-only; the real app uses the
 * facilitator in X402_FACILITATOR_URL). Verifies: 402 + PAYMENT-REQUIRED header with Solana
 * exact requirements, verify → fulfill → settle → receipt stored, duplicate payload rejected,
 * and settlement failure withholds the response and marks the receipt failed.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import request from "supertest";
import { decodePaymentRequiredHeader, encodePaymentSignatureHeader } from "@x402/core/http";
import { createApp } from "../server/app";
import { MemoryStore } from "../server/store";
import { x402ConfigFromEnv, SOLANA_DEVNET } from "../server/x402";
import { createDemoDatabase } from "../shared/seed";

const PAY_TO = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const FEE_PAYER = "FeePayer1111111111111111111111111111111111";
let server: Server;
let url = "";
let settleShouldFail = false;
const calls = { verify: 0, settle: 0 };

beforeAll(async () => {
  const f = express();
  f.use(express.json());
  f.get("/supported", (_req, res) => res.json({ kinds: [{ x402Version: 2, scheme: "exact", network: SOLANA_DEVNET, extra: { feePayer: FEE_PAYER } }], extensions: [], signers: {} }));
  f.post("/verify", (_req, res) => {
    calls.verify++;
    res.json({ isValid: true, payer: "PayerWa11et1111111111111111111111111111111" });
  });
  f.post("/settle", (_req, res) => {
    calls.settle++;
    if (settleShouldFail) res.json({ success: false, errorReason: "insufficient_funds", transaction: "", network: SOLANA_DEVNET });
    else res.json({ success: true, transaction: "5" + "x".repeat(10) + calls.settle, network: SOLANA_DEVNET, payer: "PayerWa11et1111111111111111111111111111111" });
  });
  await new Promise<void>((r) => (server = f.listen(0, () => r())));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server?.close());

function makeApp() {
  const store = new MemoryStore(createDemoDatabase());
  const app = createApp({ store, x402: x402ConfigFromEnv({ X402_PAY_TO: PAY_TO, X402_FACILITATOR_URL: url, X402_PRICE_MARKET_RESEARCH: "$0.10" }) });
  return { app, store };
}

async function requirementsFrom(app: any) {
  const r = await request(app).get("/api/paid/market-research");
  expect(r.status).toBe(402);
  const pr = decodePaymentRequiredHeader(r.headers["payment-required"]);
  return pr;
}

describe("x402 paid resource flow (mock facilitator)", () => {
  it("advertises Solana exact payment requirements before payment", async () => {
    const { app } = makeApp();
    const pr = await requirementsFrom(app);
    const req = pr.accepts[0];
    expect(pr.x402Version).toBe(2);
    expect(req.scheme).toBe("exact");
    expect(req.network).toBe(SOLANA_DEVNET);
    expect(req.payTo).toBe(PAY_TO);
    expect(req.amount).toBe("100000"); // $0.10 in 6-decimal USDC
    expect(req.asset).toBe("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");
    expect(pr.resource.description).toMatch(/Marketplace research/);
  });

  it("verifies, fulfills once, settles and stores a receipt; rejects reuse", async () => {
    settleShouldFail = false;
    const { app, store } = makeApp();
    const pr = await requirementsFrom(app);
    const header = encodePaymentSignatureHeader({ x402Version: 2, resource: pr.resource, accepted: pr.accepts[0], payload: { transaction: "base64-signed-tx-A" } } as any);
    const r = await request(app).get("/api/paid/market-research").set("PAYMENT-SIGNATURE", header);
    expect(r.status).toBe(200);
    expect(r.body.skillDemand).toBeDefined();
    expect(r.headers["payment-response"]).toBeTruthy();
    const db = await store.read();
    expect(db.receipts).toHaveLength(1);
    expect(db.receipts[0]).toMatchObject({ status: "settled", fulfilled: true, amount: "100000", payTo: PAY_TO });
    expect(db.receipts[0].txSignature).toBeTruthy();

    const again = await request(app).get("/api/paid/market-research").set("PAYMENT-SIGNATURE", header);
    expect(again.status).toBe(409);
    expect((await store.read()).receipts).toHaveLength(1);
  });

  it("withholds the resource and marks the receipt failed when settlement fails", async () => {
    settleShouldFail = true;
    const { app, store } = makeApp();
    const pr = await requirementsFrom(app);
    const header = encodePaymentSignatureHeader({ x402Version: 2, resource: pr.resource, accepted: pr.accepts[0], payload: { transaction: "base64-signed-tx-B" } } as any);
    const r = await request(app).get("/api/paid/market-research").set("PAYMENT-SIGNATURE", header);
    expect(r.status).toBe(402);
    expect(r.body.skillDemand).toBeUndefined();
    const rec = (await store.read()).receipts[0];
    expect(rec.status).toBe("failed");
    expect(rec.fulfilled).toBe(false);
    settleShouldFail = false;
  });

  it("does not charge for unknown projects (404 before fulfillment)", async () => {
    const { app, store } = makeApp();
    const r0 = await request(app).get("/api/paid/project-analysis?projectId=nope");
    const pr = decodePaymentRequiredHeader(r0.headers["payment-required"]);
    const before = calls.settle;
    const header = encodePaymentSignatureHeader({ x402Version: 2, resource: pr.resource, accepted: pr.accepts[0], payload: { transaction: "base64-signed-tx-C" } } as any);
    const r = await request(app).get("/api/paid/project-analysis?projectId=nope").set("PAYMENT-SIGNATURE", header);
    expect(r.status).toBe(404);
    expect(calls.settle).toBe(before);
    expect((await store.read()).receipts).toHaveLength(0);
  });
});
