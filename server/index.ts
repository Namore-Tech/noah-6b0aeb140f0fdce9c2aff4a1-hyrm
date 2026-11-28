import "dotenv/config";
import path from "node:path";
import { createApp } from "./app";
import { FileStore, SupabaseStore, type Store } from "./store";
import { x402ConfigFromEnv } from "./x402";

const env = process.env;
const seedDemo = (env.SEED_DEMO_DATA ?? "true") !== "false";

let store: Store;
if (env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY) {
  store = SupabaseStore.fromEnv(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, seedDemo);
} else {
  store = new FileStore(path.resolve(env.DATA_FILE ?? "data/buildproof-db.json"), seedDemo);
}

const x402 = x402ConfigFromEnv(env);
const app = createApp({
  store,
  x402,
  corsOrigins: env.CORS_ORIGINS?.split(",").map((s) => s.trim()).filter(Boolean),
  llm: env.ANTHROPIC_API_KEY ? { apiKey: env.ANTHROPIC_API_KEY, model: env.ANTHROPIC_MODEL ?? "claude-sonnet-5-5" } : null,
});

const port = Number(env.PORT ?? 8787);
app.listen(port, () => {
  console.log(`BuildProof API on http://localhost:${port}  (store: ${store.kind}, demo seed: ${seedDemo})`);
  console.log(x402.payTo ? `x402 enabled on ${x402.network}, payTo ${x402.payTo}` : "x402 disabled: set X402_PAY_TO to enable paid resources");
});
