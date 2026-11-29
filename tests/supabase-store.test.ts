import { describe, expect, it } from "vitest";
import request from "supertest";
import { SupabaseStore, VersionConflict, diffDatabases, type RecordBackend, type RecordRow, type CollectionName } from "../server/store";
import { createApp } from "../server/app";
import { x402ConfigFromEnv } from "../server/x402";
import { runCommand, type CommandName } from "../shared/domain";
import type { Database } from "../shared/types";

/** In-memory stand-in for bp_records/bp_meta/bp_apply with the same CAS semantics as the SQL. */
class FakeBackend implements RecordBackend {
  version = 0;
  seeded = false;
  rows = new Map<string, RecordRow>();
  applies = 0;
  async getMeta() {
    return { version: this.version, seeded: this.seeded };
  }
  async listRecords() {
    return [...this.rows.values()].map((r) => structuredClone(r));
  }
  async apply(expected: number, upserts: RecordRow[], deletes: { collection: CollectionName; id: string }[], markSeeded: boolean) {
    if (expected !== this.version) throw new VersionConflict();
    this.applies++;
    this.version++;
    this.seeded ||= markSeeded;
    for (const u of upserts) this.rows.set(`${u.collection}/${u.id}`, structuredClone(u));
    for (const d of deletes) this.rows.delete(`${d.collection}/${d.id}`);
    return this.version;
  }
}

const NOW = () => new Date();
let n = 0;
const run = (store: SupabaseStore, actor: string, name: CommandName, input: unknown) =>
  store.mutate((db: Database) => runCommand(name, { db, actorId: actor, now: NOW(), newId: () => `id-${++n}` }, input));

describe("SupabaseStore (entity rows + optimistic concurrency)", () => {
  it("seeds labeled demo data exactly once and round-trips it", async () => {
    const backend = new FakeBackend();
    const a = new SupabaseStore(backend, true, 0);
    const db = await a.read();
    expect(db.projects.length).toBeGreaterThanOrEqual(3);
    expect(backend.seeded).toBe(true);
    const appliesAfterSeed = backend.applies;
    const b = new SupabaseStore(backend, true, 0); // second instance must not re-seed
    const db2 = await b.read();
    expect(backend.applies).toBe(appliesAfterSeed);
    expect(db2.projects.map((p) => p.id).sort()).toEqual(db.projects.map((p) => p.id).sort());
    expect(db2.votes.length).toBe(db.votes.length);
  });

  it("commits only changed entities", async () => {
    const backend = new FakeBackend();
    const store = new SupabaseStore(backend, true, 0);
    const before = await store.read();
    await run(store, "demo:omar", "follow", { projectId: before.projects[1].id });
    // one follow row + nothing else
    const follows = [...backend.rows.values()].filter((r) => r.collection === "follows");
    expect(follows.some((r) => r.id === `${before.projects[1].id}:demo:omar`)).toBe(true);
    const d = diffDatabases(before, await store.read());
    expect(d.upserts.map((u) => u.collection)).toEqual(["follows"]);
    expect(d.deletes).toHaveLength(0);
  });

  it("two API instances racing: the loser re-runs on fresh state, no lost updates, duplicates still rejected", async () => {
    const backend = new FakeBackend();
    const a = new SupabaseStore(backend, true, 60_000); // long TTL → stale caches on purpose
    const b = new SupabaseStore(backend, true, 60_000);
    const seeded = await a.read();
    await b.read();
    const f = seeded.forecasts.find((x) => x.status === "open" && x.question.includes("rule engine"))!;
    // both instances accept a vote from different voters using stale caches
    await run(a, "demo:omar", "castVote", { forecastId: f.id, optionId: f.options[0].id });
    await run(b, "demo:lucia", "castVote", { forecastId: f.id, optionId: f.options[1].id });
    const finalDb = await new SupabaseStore(backend, true, 0).read();
    const votes = finalDb.votes.filter((v) => v.forecastId === f.id);
    expect(votes.map((v) => v.voterId).sort()).toEqual(["demo:lucia", "demo:omar"]);
    // the same voter voting again through the other (stale) instance is still a duplicate
    await expect(run(b, "demo:omar", "castVote", { forecastId: f.id, optionId: f.options[0].id })).rejects.toThrow(/already voted/i);
  });

  it("deletes rows the domain removes", async () => {
    const backend = new FakeBackend();
    const store = new SupabaseStore(backend, true, 0);
    const db = await store.read();
    const pid = db.projects[2].id;
    await run(store, "demo:omar", "follow", { projectId: pid, follow: false });
    expect(backend.rows.has(`follows/${pid}:demo:omar`)).toBe(false);
  });

  it("serves the API end to end with Supabase persistence", async () => {
    const backend = new FakeBackend();
    const app = createApp({ store: new SupabaseStore(backend, true, 0), x402: x402ConfigFromEnv({}) });
    const res = await request(app).get("/api/state");
    expect(res.status).toBe(200);
    expect(res.body.projects.length).toBeGreaterThanOrEqual(3);
    expect(res.body.votes).toBeUndefined(); // individual votes stay private
    expect([...backend.rows.values()].some((r) => r.collection === "votes")).toBe(true);
  });
});
