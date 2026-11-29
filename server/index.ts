import "dotenv/config";
import path from "node:path";
import crypto from "node:crypto";
import { runCommand } from "../shared/domain";
import { createApp } from "./app";
import { FileStore, SupabaseStore, type Store } from "./store";
import { AuthService, MemorySessionBackend, supabaseSessionBackend } from "./auth";
import { LocalBlobStore, supabaseBlobStore, type BlobStore } from "./blobs";
import { x402ConfigFromEnv } from "./x402";

const env = process.env;
const seedDemo = (env.SEED_DEMO_DATA ?? "true") !== "false";

let store: Store;
let auth: AuthService;
let blobs: BlobStore;
if (env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY) {
  store = SupabaseStore.fromEnv(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, seedDemo);
  auth = new AuthService(supabaseSessionBackend(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY));
  blobs = supabaseBlobStore(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
} else {
  store = new FileStore(path.resolve(env.DATA_FILE ?? "data/buildproof-db.json"), seedDemo);
  auth = new AuthService(new MemorySessionBackend());
  blobs = new LocalBlobStore(path.resolve(env.UPLOAD_DIR ?? "data/uploads"));
}

const x402 = x402ConfigFromEnv(env);
const app = createApp({
  store,
  auth,
  blobs,
  x402,
  corsOrigins: env.CORS_ORIGINS?.split(",").map((s) => s.trim()).filter(Boolean),
  llm: env.ANTHROPIC_API_KEY ? { apiKey: env.ANTHROPIC_API_KEY, model: env.ANTHROPIC_MODEL ?? "claude-sonnet-5-5" } : null,
});

const port = Number(env.PORT ?? 8787);
app.listen(port, () => {
  console.log(`BuildProof API on http://localhost:${port}  (store: ${store.kind}, sessions: ${auth.kind}, documents: ${blobs.kind}, demo seed: ${seedDemo})`);
  console.log(x402.payTo ? `x402 enabled on ${x402.network}, payTo ${x402.payTo}` : "x402 disabled: set X402_PAY_TO to enable paid resources");
});

// Market maintenance + labeled demo bots (demo startups only). Folds old trades into bars.
// MARKET_BOT_INTERVAL_MS=0 turns it off.
const botEvery = Number(env.MARKET_BOT_INTERVAL_MS ?? 10_000);
if (botEvery > 0) {
  let running = false;
  setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await store.mutate((db) => runCommand("marketBotTick", { db, actorId: null, now: new Date(), newId: () => crypto.randomUUID() }, {}));
    } catch (e) {
      console.error("market tick failed:", (e as Error).message);
    } finally {
      running = false;
    }
  }, botEvery).unref();
  console.log(`market tick every ${botEvery} ms`);
}
