import { describe, expect, it } from "vitest";
import request from "supertest";
import nacl from "tweetnacl";
import bs58 from "bs58";
import { encodePaymentSignatureHeader } from "@x402/core/http";
import { createApp } from "../server/app";
import { MemoryStore } from "../server/store";
import { payloadHashOf, newReceipt, x402ConfigFromEnv } from "../server/x402";
import { emptyDatabase } from "../shared/domain";

const disabledX402 = x402ConfigFromEnv({});
const enabledX402 = x402ConfigFromEnv({ X402_PAY_TO: "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin" });

async function signIn(app: any) {
  const kp = nacl.sign.keyPair();
  const wallet = bs58.encode(kp.publicKey);
  const { body } = await request(app).post("/api/auth/nonce").send({ wallet });
  const sig = nacl.sign.detached(new TextEncoder().encode(body.message), kp.secretKey);
  const res = await request(app).post("/api/auth/verify").send({ wallet, nonce: body.nonce, signature: bs58.encode(sig) });
  expect(res.status).toBe(200);
  return { wallet, token: res.body.token as string, kp };
}

describe("API", () => {
  it("wallet sign-in verifies signatures and rejects nonce replay / forged signatures", async () => {
    const app = createApp({ store: new MemoryStore(), x402: disabledX402 });
    const kp = nacl.sign.keyPair();
    const wallet = bs58.encode(kp.publicKey);
    const { body } = await request(app).post("/api/auth/nonce").send({ wallet });
    const forged = nacl.sign.detached(new TextEncoder().encode(body.message), nacl.sign.keyPair().secretKey);
    const bad = await request(app).post("/api/auth/verify").send({ wallet, nonce: body.nonce, signature: bs58.encode(forged) });
    expect(bad.status).toBe(401);
    // nonce is single-use even after a failure
    const sig = nacl.sign.detached(new TextEncoder().encode(body.message), kp.secretKey);
    const replay = await request(app).post("/api/auth/verify").send({ wallet, nonce: body.nonce, signature: bs58.encode(sig) });
    expect(replay.status).toBe(401);
  });

  it("commands require auth, persist, and map domain errors to HTTP codes", async () => {
    const store = new MemoryStore();
    const app = createApp({ store, x402: disabledX402 });
    const anon = await request(app).post("/api/commands/upsertProfile").send({ username: "abc", displayName: "Abc" });
    expect(anon.status).toBe(401);
    const { token, wallet } = await signIn(app);
    const auth = { Authorization: `Bearer ${token}` };
    expect((await request(app).post("/api/commands/upsertProfile").set(auth).send({ username: "abc", displayName: "Abc" })).status).toBe(200);
    expect((await request(app).post("/api/commands/nope").set(auth).send({})).status).toBe(404);
    const state = await request(app).get("/api/state").set(auth);
    expect(state.body.profiles[0].id).toBe(wallet);
    expect(state.body.votes).toBeUndefined();
  });

  it("votes are stored off-chain via the API with duplicate prevention", async () => {
    const store = new MemoryStore();
    const app = createApp({ store, x402: disabledX402 });
    const owner = await signIn(app);
    const voter = await signIn(app);
    const o = { Authorization: `Bearer ${owner.token}` };
    const v = { Authorization: `Bearer ${voter.token}` };
    await request(app).post("/api/commands/upsertProfile").set(o).send({ username: "owner1", displayName: "Owner" });
    await request(app).post("/api/commands/upsertProfile").set(v).send({ username: "voter1", displayName: "Voter" });
    const proj = await request(app).post("/api/commands/createProject").set(o).send({
      title: "Proj", summary: "Summary long enough", description: "Description long enough for validation.", problem: "A real problem",
      goals: ["g"], deliverables: [{ title: "Thing", required: true }], skills: ["x"], category: "Tools",
      deadline: new Date(Date.now() + 9 * 86400000).toISOString(), participation: "open", maxParticipants: 3, plannedRewardSol: 0,
    });
    const fc = await request(app).post("/api/commands/createForecast").set(o).send({
      projectId: proj.body.result.id, question: "Will it ship this week?", closesAt: new Date(Date.now() + 86400000).toISOString(),
      resolutionCriteria: "YES when the owner marks the milestone done.", allowVoteChange: false,
    });
    const state = await request(app).get("/api/state").set(v);
    const opt = state.body.forecasts[0].options[0].id;
    expect((await request(app).post("/api/commands/castVote").set(v).send({ forecastId: fc.body.result.id, optionId: opt })).status).toBe(200);
    const dup = await request(app).post("/api/commands/castVote").set(v).send({ forecastId: fc.body.result.id, optionId: opt });
    expect(dup.status).toBe(409);
    expect(dup.body.error).toBe("DUPLICATE_VOTE");
    expect((await store.read()).votes).toHaveLength(1);
  });

  it("paid resources return 503 when x402 is not configured (no fake access)", async () => {
    const app = createApp({ store: new MemoryStore(), x402: disabledX402 });
    const r = await request(app).get("/api/paid/market-research");
    expect(r.status).toBe(503);
    expect(r.body.error).toBe("x402_not_configured");
    expect(r.body.missing).toContain("X402_PAY_TO");
    const cat = await request(app).get("/api/x402/catalog");
    expect(cat.body.enabled).toBe(false);
    expect(cat.body.resources.length).toBe(2);
  });

  it("rejects reuse of an already-settled payment payload (duplicate fulfillment)", async () => {
    const payload = { x402Version: 2, accepted: { scheme: "exact", network: enabledX402.network, asset: "mint", amount: "50000", payTo: enabledX402.payTo!, maxTimeoutSeconds: 60, extra: {} }, payload: { transaction: "AAAA" } };
    const db = emptyDatabase();
    db.receipts.push(newReceipt(payloadHashOf(payload.payload), payload.accepted, "settled", { fulfilled: true }));
    const app = createApp({ store: new MemoryStore(db), x402: enabledX402 });
    const r = await request(app).get("/api/paid/market-research").set("PAYMENT-SIGNATURE", encodePaymentSignatureHeader(payload as any));
    expect(r.status).toBe(409);
    expect(r.body.error).toBe("duplicate_payment");
  });

  it("rejects malformed payment headers", async () => {
    const app = createApp({ store: new MemoryStore(), x402: enabledX402 });
    const r = await request(app).get("/api/paid/market-research").set("PAYMENT-SIGNATURE", "not-base64-json");
    expect(r.status).toBe(400);
  });
});
