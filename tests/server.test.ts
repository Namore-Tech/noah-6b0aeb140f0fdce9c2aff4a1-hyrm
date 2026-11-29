import { describe, expect, it } from "vitest";
import request from "supertest";
import nacl from "tweetnacl";
import bs58 from "bs58";
import { encodePaymentSignatureHeader } from "@x402/core/http";
import { createApp } from "../server/app";
import { AuthService, MemorySessionBackend } from "../server/auth";
import { MemoryBlobStore } from "../server/blobs";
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

const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
async function uploadPdf(app: any, auth: Record<string, string>, name = "brief.pdf") {
  const r = await request(app).post("/api/documents").set(auth).set("Content-Type", "application/pdf").set("X-File-Name", encodeURIComponent(name)).send(PDF);
  expect(r.status).toBe(201);
  return r.body.result as { id: string; sha256: string; projectId: string | null };
}

describe("project documents API", () => {
  it("uploads need a session and a real file of an allowed type", async () => {
    const app = createApp({ store: new MemoryStore(), x402: disabledX402 });
    const anon = await request(app).post("/api/documents").set("X-File-Name", "a.pdf").set("Content-Type", "application/pdf").send(PDF);
    expect(anon.status).toBe(401);
    const { token } = await signIn(app);
    const o = { Authorization: `Bearer ${token}` };
    expect((await uploadPdfRaw(app, o, "a.pdf", PDF)).status).toBe(403); // profile required first
    await request(app).post("/api/commands/upsertProfile").set(o).send({ username: "up1", displayName: "Up" });
    // an executable renamed to .pdf is rejected by its leading bytes
    expect((await uploadPdfRaw(app, o, "spec.pdf", Buffer.from("MZ\x90\x00binary"))).status).toBe(400);
    expect((await uploadPdfRaw(app, o, "tool.exe", PDF)).status).toBe(400);
    const ok = await uploadPdf(app, o);
    expect(ok.projectId).toBeNull();
    expect(ok.sha256).toMatch(/^[0-9a-f]{64}$/);
    // registerDocument can't be called directly (it would skip storing the file)
    expect((await request(app).post("/api/commands/registerDocument").set(o).send({ name: "x.pdf", size: 1, sha256: "a".repeat(64) })).status).toBe(404);
  });

  it("unattached uploads are private; attached ones download for anyone with safe headers", async () => {
    const blobs = new MemoryBlobStore();
    const app = createApp({ store: new MemoryStore(), x402: disabledX402, blobs });
    const owner = await signIn(app);
    const other = await signIn(app);
    const o = { Authorization: `Bearer ${owner.token}` };
    await request(app).post("/api/commands/upsertProfile").set(o).send({ username: "own2", displayName: "Own" });
    const doc = await uploadPdf(app, o, "Spec v2 (final).pdf");
    expect((await request(app).get(`/api/documents/${doc.id}`)).status).toBe(404);
    expect((await request(app).get(`/api/documents/${doc.id}`).set({ Authorization: `Bearer ${other.token}` })).status).toBe(404);
    expect((await request(app).get(`/api/documents/${doc.id}`).set(o)).status).toBe(200);
    const created = await request(app).post("/api/commands/createProject").set(o).send({
      title: "Docs proj", summary: "Summary long enough", description: "Description long enough for validation.", problem: "A real problem",
      goals: ["g"], deliverables: [{ title: "Thing", required: true }], skills: ["x"], category: "Tools", documentIds: [doc.id],
      deadline: new Date(Date.now() + 9 * 86400000).toISOString(), participation: "open", maxParticipants: 3, plannedRewardSol: 0,
    });
    expect(created.status).toBe(200);
    const dl = await request(app).get(`/api/documents/${doc.id}`).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => cb(null, Buffer.concat(chunks)));
    });
    expect(dl.status).toBe(200);
    expect(Buffer.compare(dl.body, PDF)).toBe(0);
    expect(dl.headers["content-disposition"]).toMatch(/^attachment; filename\*=UTF-8''Spec%20v2%20\(final\)\.pdf$/);
    expect(dl.headers["x-content-type-options"]).toBe("nosniff");
  });
});

async function uploadPdfRaw(app: any, auth: Record<string, string>, name: string, body: Buffer) {
  return request(app).post("/api/documents").set(auth).set("Content-Type", "application/octet-stream").set("X-File-Name", encodeURIComponent(name)).send(body);
}

describe("sessions", () => {
  it("survive an API restart when the backend persists them, and only token hashes are stored", async () => {
    const backend = new MemorySessionBackend();
    const store = new MemoryStore();
    const first = createApp({ store, x402: disabledX402, auth: new AuthService(backend) });
    const { token, wallet } = await signIn(first);
    const stored = (backend as any).sessions as Map<string, unknown>;
    expect(stored.has(token)).toBe(false);
    expect([...stored.keys()][0]).toMatch(/^[0-9a-f]{64}$/);
    // "restart": new process, new AuthService, same persistent backend
    const second = createApp({ store, x402: disabledX402, auth: new AuthService(backend) });
    expect((await request(second).get("/api/auth/me").set({ Authorization: `Bearer ${token}` })).body.wallet).toBe(wallet);
    await request(second).post("/api/auth/logout").set({ Authorization: `Bearer ${token}` });
    expect((await request(second).get("/api/auth/me").set({ Authorization: `Bearer ${token}` })).body.wallet).toBeNull();
    expect(stored.size).toBe(0);
  });
});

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
    const brief = await uploadPdf(app, o);
    const proj = await request(app).post("/api/commands/createProject").set(o).send({
      documentIds: [brief.id],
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
