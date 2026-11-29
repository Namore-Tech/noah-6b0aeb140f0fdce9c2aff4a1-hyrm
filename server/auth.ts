import crypto from "node:crypto";
import nacl from "tweetnacl";
import bs58 from "bs58";

/**
 * Sign-in with a Solana wallet: the wallet signs a one-time message (NOT a transaction,
 * no fee, no on-chain effect). The server verifies the ed25519 signature and issues a
 * session token.
 *
 * Nonces and sessions live in a SessionBackend: in memory for local dev and tests, or in
 * Supabase (tables bp_auth_nonces / bp_sessions) so sign-ins survive restarts and Render's
 * free-plan sleep. Only a SHA-256 hash of each session token is stored, so a database
 * leak does not hand out working sessions.
 */
const NONCE_TTL_MS = 5 * 60_000;
const SESSION_TTL_MS = 7 * 86_400_000;
const RESOLVE_CACHE_MS = 30_000;
const ADDR_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function signInMessage(wallet: string, nonce: string, domain: string): string {
  return [
    `${domain} wants you to sign in to BuildProof with your Solana account:`,
    wallet,
    "",
    "This signature proves wallet ownership. It is not a transaction and costs nothing.",
    "",
    `Nonce: ${nonce}`,
  ].join("\n");
}

export interface SessionBackend {
  kind: string;
  putNonce(nonce: string, wallet: string, expiresAt: number): Promise<void>;
  /** Deletes the nonce and returns it if it existed (one-time use, atomic). */
  takeNonce(nonce: string): Promise<{ wallet: string; expiresAt: number } | null>;
  putSession(tokenHash: string, wallet: string, expiresAt: number): Promise<void>;
  getSession(tokenHash: string): Promise<{ wallet: string; expiresAt: number } | null>;
  deleteSession(tokenHash: string): Promise<void>;
}

export class MemorySessionBackend implements SessionBackend {
  kind = "memory";
  private nonces = new Map<string, { wallet: string; expiresAt: number }>();
  private sessions = new Map<string, { wallet: string; expiresAt: number }>();
  async putNonce(nonce: string, wallet: string, expiresAt: number) {
    this.nonces.set(nonce, { wallet, expiresAt });
  }
  async takeNonce(nonce: string) {
    const n = this.nonces.get(nonce) ?? null;
    this.nonces.delete(nonce);
    return n;
  }
  async putSession(h: string, wallet: string, expiresAt: number) {
    this.sessions.set(h, { wallet, expiresAt });
  }
  async getSession(h: string) {
    return this.sessions.get(h) ?? null;
  }
  async deleteSession(h: string) {
    this.sessions.delete(h);
  }
}

/** Supabase-backed sessions (service-role key, server only). Schema: supabase/migrations. */
export function supabaseSessionBackend(url: string, serviceKey: string): SessionBackend {
  let client: any;
  const sb = async () => {
    if (!client) {
      const { createClient } = await import("@supabase/supabase-js");
      client = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    }
    return client;
  };
  const fail = (what: string, error: { message: string }) => new Error(`Supabase: could not ${what} (${error.message})`);
  return {
    kind: "supabase",
    async putNonce(nonce, wallet, expiresAt) {
      const c = await sb();
      // Opportunistic cleanup keeps the tables small without a cron job.
      await c.from("bp_auth_nonces").delete().lt("expires_at", new Date().toISOString());
      const { error } = await c.from("bp_auth_nonces").insert({ nonce, wallet, expires_at: new Date(expiresAt).toISOString() });
      if (error) throw fail("store sign-in nonce", error);
    },
    async takeNonce(nonce) {
      const { data, error } = await (await sb()).from("bp_auth_nonces").delete().eq("nonce", nonce).select("wallet, expires_at");
      if (error) throw fail("read sign-in nonce", error);
      const row = data?.[0];
      return row ? { wallet: row.wallet, expiresAt: Date.parse(row.expires_at) } : null;
    },
    async putSession(h, wallet, expiresAt) {
      const c = await sb();
      await c.from("bp_sessions").delete().lt("expires_at", new Date().toISOString());
      const { error } = await c.from("bp_sessions").insert({ token_hash: h, wallet, expires_at: new Date(expiresAt).toISOString() });
      if (error) throw fail("store session", error);
    },
    async getSession(h) {
      const { data, error } = await (await sb()).from("bp_sessions").select("wallet, expires_at").eq("token_hash", h).maybeSingle();
      if (error) throw fail("read session", error);
      return data ? { wallet: data.wallet, expiresAt: Date.parse(data.expires_at) } : null;
    },
    async deleteSession(h) {
      const { error } = await (await sb()).from("bp_sessions").delete().eq("token_hash", h);
      if (error) throw fail("delete session", error);
    },
  };
}

const hashToken = (t: string) => crypto.createHash("sha256").update(t).digest("hex");
const bearer = (h: string | undefined) => (h?.startsWith("Bearer ") ? h.slice(7).trim() || null : null);

export class AuthService {
  /** Short-lived cache so every request doesn't hit the database. Revocation clears it. */
  private cache = new Map<string, { wallet: string; until: number }>();
  constructor(
    private backend: SessionBackend = new MemorySessionBackend(),
    private domain = "BuildProof",
  ) {}

  get kind() {
    return this.backend.kind;
  }

  async issueNonce(wallet: string) {
    if (!ADDR_RE.test(wallet)) throw new Error("Invalid wallet address");
    const nonce = crypto.randomBytes(16).toString("hex");
    await this.backend.putNonce(nonce, wallet, Date.now() + NONCE_TTL_MS);
    return { nonce, message: signInMessage(wallet, nonce, this.domain) };
  }

  async verify(wallet: string, nonce: string, signatureB58: string): Promise<string> {
    if (!/^[0-9a-f]{32}$/.test(nonce)) throw new Error("Sign-in request expired; try again");
    const entry = await this.backend.takeNonce(nonce); // one-time use
    if (!entry || entry.wallet !== wallet || entry.expiresAt < Date.now()) throw new Error("Sign-in request expired; try again");
    let pub: Uint8Array, sig: Uint8Array;
    try {
      pub = bs58.decode(wallet);
      sig = bs58.decode(signatureB58);
    } catch {
      throw new Error("Malformed signature");
    }
    const msg = new TextEncoder().encode(signInMessage(wallet, nonce, this.domain));
    if (pub.length !== 32 || sig.length !== 64 || !nacl.sign.detached.verify(msg, sig, pub)) throw new Error("Signature verification failed");
    const token = crypto.randomBytes(32).toString("base64url");
    await this.backend.putSession(hashToken(token), wallet, Date.now() + SESSION_TTL_MS);
    return token;
  }

  async resolve(authHeader: string | undefined): Promise<string | null> {
    const token = bearer(authHeader);
    if (!token || token.length > 100) return null;
    const h = hashToken(token);
    const hit = this.cache.get(h);
    if (hit && hit.until > Date.now()) return hit.wallet;
    let s: { wallet: string; expiresAt: number } | null;
    try {
      s = await this.backend.getSession(h);
    } catch (e) {
      console.error(e);
      return null; // fail closed: treat as signed out
    }
    if (!s || s.expiresAt < Date.now()) {
      this.cache.delete(h);
      if (s) await this.backend.deleteSession(h).catch(() => undefined);
      return null;
    }
    this.cache.set(h, { wallet: s.wallet, until: Math.min(s.expiresAt, Date.now() + RESOLVE_CACHE_MS) });
    if (this.cache.size > 5000) this.cache.clear();
    return s.wallet;
  }

  async revoke(authHeader: string | undefined) {
    const token = bearer(authHeader);
    if (!token) return;
    const h = hashToken(token);
    this.cache.delete(h);
    await this.backend.deleteSession(h);
  }
}
