import { promises as fs } from "node:fs";
import path from "node:path";
import type { Database } from "../shared/types";
import { emptyDatabase, normalizeDatabase } from "../shared/domain";
import { createDemoDatabase } from "../shared/seed";

/**
 * Persistence for off-chain app data. All writes are serialized through `mutate` so commands
 * and x402 settlement hooks never interleave.
 */
export interface Store {
  read(): Promise<Database>;
  mutate<T>(fn: (db: Database) => Promise<{ db: Database; result: T }> | { db: Database; result: T }): Promise<T>;
  kind: string;
}

abstract class SerializedStore implements Store {
  abstract kind: string;
  private queue: Promise<unknown> = Promise.resolve();
  protected abstract load(): Promise<Database>;
  protected abstract persist(db: Database): Promise<void>;

  read() {
    return this.load();
  }

  mutate<T>(fn: (db: Database) => Promise<{ db: Database; result: T }> | { db: Database; result: T }): Promise<T> {
    const job = this.queue.then(async () => {
      const current = await this.load();
      const { db, result } = await fn(current);
      if (db !== current) await this.persist(db);
      return result;
    });
    this.queue = job.catch(() => undefined);
    return job;
  }
}

export class MemoryStore extends SerializedStore {
  kind = "memory";
  constructor(private db: Database = emptyDatabase()) {
    super();
  }
  protected async load() {
    return this.db;
  }
  protected async persist(db: Database) {
    this.db = db;
  }
}

/** JSON file store with atomic writes (write temp file, then rename). */
export class FileStore extends SerializedStore {
  kind = "file";
  private cache: Database | null = null;
  constructor(
    private file: string,
    private seedDemo: boolean,
  ) {
    super();
  }
  protected async load() {
    if (this.cache) return this.cache;
    try {
      this.cache = normalizeDatabase(JSON.parse(await fs.readFile(this.file, "utf8")) as Database);
    } catch (e: any) {
      if (e?.code !== "ENOENT") throw e;
      this.cache = this.seedDemo ? createDemoDatabase() : emptyDatabase();
      await this.persist(this.cache);
    }
    return this.cache;
  }
  protected async persist(db: Database) {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(db, null, 2));
    await fs.rename(tmp, this.file);
    this.cache = db;
  }
}

// ------------------------------------------------------------------ Supabase

export type CollectionName = Exclude<keyof Database, "version">;
export const COLLECTIONS: CollectionName[] = ["profiles", "projects", "teams", "memberships", "submissions", "activities", "forecasts", "votes", "receipts", "txRecords", "follows", "documents", "startups", "offerings", "orders", "trades", "bars", "positions", "cash", "reports", "dividends", "payments"];

export interface RecordRow {
  collection: CollectionName;
  id: string;
  data: unknown;
}

/** The three database operations the store needs (real: supabase-js; tests: in-memory fake). */
export interface RecordBackend {
  getMeta(): Promise<{ version: number; seeded: boolean }>;
  listRecords(): Promise<RecordRow[]>;
  /** Atomic commit; must throw VersionConflict if `expected` is no longer the current version. */
  apply(expected: number, upserts: RecordRow[], deletes: { collection: CollectionName; id: string }[], markSeeded: boolean): Promise<number>;
}

export class VersionConflict extends Error {
  constructor() {
    super("bp_version_conflict");
  }
}

const keyOf = (c: CollectionName, item: any): string => (c === "follows" ? `${item.projectId}:${item.profileId}` : String(item.id));

/** Per-entity changes between two database snapshots. */
export function diffDatabases(prev: Database, next: Database) {
  const upserts: RecordRow[] = [];
  const deletes: { collection: CollectionName; id: string }[] = [];
  for (const c of COLLECTIONS) {
    const before = new Map<string, string>((prev[c] as any[]).map((x) => [keyOf(c, x), JSON.stringify(x)]));
    const seen = new Set<string>();
    for (const item of next[c] as any[]) {
      const k = keyOf(c, item);
      seen.add(k);
      const json = JSON.stringify(item);
      if (before.get(k) !== json) upserts.push({ collection: c, id: k, data: item });
    }
    for (const k of before.keys()) if (!seen.has(k)) deletes.push({ collection: c, id: k });
  }
  return { upserts, deletes };
}

function assemble(rows: RecordRow[]): Database {
  const db = emptyDatabase();
  for (const r of rows) if (COLLECTIONS.includes(r.collection)) (db[r.collection] as unknown[]).push(r.data);
  // Keep the newest-first order the domain expects for the activity feed and logs.
  db.activities.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  db.txRecords.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  db.receipts.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return db;
}

/**
 * Supabase store: one row per entity in `public.bp_records` (JSONB), committed atomically
 * through the `bp_apply` RPC with optimistic concurrency on `bp_meta.version`. Safe with
 * several API instances: a conflicting commit re-runs the command on fresh state.
 * Server-side only (service-role key). Schema: docs/DATA_MODEL.md.
 */
export class SupabaseStore implements Store {
  kind = "supabase";
  private cache: { db: Database; version: number; at: number } | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  constructor(
    private backend: RecordBackend,
    private seedDemo: boolean,
    private readTtlMs = 2000,
  ) {}

  static fromEnv(url: string, serviceKey: string, seedDemo: boolean) {
    return new SupabaseStore(supabaseBackend(url, serviceKey), seedDemo);
  }

  private async refresh(): Promise<{ db: Database; version: number }> {
    let meta = await this.backend.getMeta();
    if (!meta.seeded) {
      const seed = this.seedDemo ? createDemoDatabase() : emptyDatabase();
      const existing = assemble(await this.backend.listRecords());
      const { upserts, deletes } = diffDatabases(existing, existing.profiles.length || existing.projects.length ? existing : seed);
      try {
        await this.backend.apply(meta.version, upserts, deletes, true);
      } catch (e) {
        if (!(e instanceof VersionConflict)) throw e; // another instance seeded first
      }
      meta = await this.backend.getMeta();
    }
    const db = assemble(await this.backend.listRecords());
    this.cache = { db, version: meta.version, at: Date.now() };
    return this.cache;
  }

  async read() {
    if (this.cache && Date.now() - this.cache.at < this.readTtlMs) return this.cache.db;
    return (await this.refresh()).db;
  }

  mutate<T>(fn: (db: Database) => Promise<{ db: Database; result: T }> | { db: Database; result: T }): Promise<T> {
    const job = this.queue.then(async () => {
      for (let attempt = 0; attempt < 5; attempt++) {
        const base = this.cache && attempt === 0 ? this.cache : await this.refresh();
        const { db, result } = await fn(base.db);
        if (db === base.db) return result;
        const { upserts, deletes } = diffDatabases(base.db, db);
        if (!upserts.length && !deletes.length) return result;
        try {
          const version = await this.backend.apply(base.version, upserts, deletes, false);
          this.cache = { db, version, at: Date.now() };
          return result;
        } catch (e) {
          if (!(e instanceof VersionConflict)) throw e;
          this.cache = null; // someone else committed: re-run the command on fresh state
        }
      }
      throw new Error("Could not commit after repeated concurrent updates; try again.");
    });
    this.queue = job.catch(() => undefined);
    return job;
  }
}

export function supabaseBackend(url: string, serviceKey: string): RecordBackend {
  let client: any;
  const sb = async () => {
    if (!client) {
      const { createClient } = await import("@supabase/supabase-js");
      client = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    }
    return client;
  };
  return {
    async getMeta() {
      const { data, error } = await (await sb()).from("bp_meta").select("version, seeded").eq("id", 1).single();
      if (error) throw new Error(`Supabase: could not read bp_meta (${error.message}). Did you apply the migration in docs/DATA_MODEL.md?`);
      return { version: Number(data.version), seeded: !!data.seeded };
    },
    async listRecords() {
      const rows: RecordRow[] = [];
      const page = 1000;
      for (let from = 0; ; from += page) {
        const { data, error } = await (await sb()).from("bp_records").select("collection, id, data").order("collection").order("id").range(from, from + page - 1);
        if (error) throw new Error(`Supabase: could not read bp_records (${error.message})`);
        rows.push(...(data as RecordRow[]));
        if (!data || data.length < page) break;
      }
      return rows;
    },
    async apply(expected, upserts, deletes, markSeeded) {
      const { data, error } = await (await sb()).rpc("bp_apply", { expected_version: expected, upserts, deletes, mark_seeded: markSeeded });
      if (error) {
        if (error.code === "40001" || /bp_version_conflict/.test(error.message)) throw new VersionConflict();
        throw new Error(`Supabase: commit failed (${error.message})`);
      }
      return Number(data);
    },
  };
}
