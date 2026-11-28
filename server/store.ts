import { promises as fs } from "node:fs";
import path from "node:path";
import type { Database } from "../shared/types";
import { emptyDatabase } from "../shared/domain";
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
      this.cache = JSON.parse(await fs.readFile(this.file, "utf8")) as Database;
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

/**
 * Supabase store (optional): keeps the whole document in one row of `buildproof_state`
 * (see docs/DATA_MODEL.md for the SQL). Uses the service-role key, server-side only.
 * Suitable for hackathon scale; move to normalized tables for production.
 */
export class SupabaseStore extends SerializedStore {
  kind = "supabase";
  private client: any;
  constructor(
    private url: string,
    private serviceKey: string,
    private seedDemo: boolean,
  ) {
    super();
  }
  private async sb() {
    if (!this.client) {
      const { createClient } = await import("@supabase/supabase-js");
      this.client = createClient(this.url, this.serviceKey, { auth: { persistSession: false } });
    }
    return this.client;
  }
  protected async load() {
    const sb = await this.sb();
    const { data, error } = await sb.from("buildproof_state").select("data").eq("id", "main").maybeSingle();
    if (error) throw new Error(`Supabase read failed: ${error.message}`);
    if (data?.data) return data.data as Database;
    const db = this.seedDemo ? createDemoDatabase() : emptyDatabase();
    await this.persist(db);
    return db;
  }
  protected async persist(db: Database) {
    const sb = await this.sb();
    const { error } = await sb.from("buildproof_state").upsert({ id: "main", data: db, updated_at: new Date().toISOString() });
    if (error) throw new Error(`Supabase write failed: ${error.message}`);
  }
}
