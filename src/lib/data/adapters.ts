import type { PublicState } from "@shared/types";
import type { CommandName } from "@shared/domain";
import { DomainError, runCommand } from "@shared/domain";
import { buildPublicState } from "@shared/view";
import { createDemoDatabase } from "@shared/seed";
import type { Database } from "@shared/types";
import { API_URL } from "@/lib/config";

export class AdapterError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

export interface DataAdapter {
  mode: "api" | "demo";
  getState(actorId: string | null): Promise<PublicState>;
  command<T = any>(name: CommandName, input: unknown, actorId: string | null): Promise<T>;
  authToken(wallet: string | null): string | null;
}

// ------------------------------------------------------------ API adapter (persistent backend)

const TOKEN_KEY = (wallet: string) => `buildproof.session.${wallet}`;

export class ApiAdapter implements DataAdapter {
  mode = "api" as const;

  authToken(wallet: string | null) {
    if (!wallet) return null;
    try {
      return localStorage.getItem(TOKEN_KEY(wallet));
    } catch {
      return null;
    }
  }

  private headers(actorId: string | null): Record<string, string> {
    const t = this.authToken(actorId);
    return { "Content-Type": "application/json", ...(t ? { Authorization: `Bearer ${t}` } : {}) };
  }

  async getState(actorId: string | null) {
    const r = await fetch(`${API_URL}/api/state`, { headers: this.headers(actorId) });
    if (!r.ok) throw new AdapterError("NETWORK", `Could not load data (${r.status})`, r.status);
    return r.json();
  }

  async command<T>(name: CommandName, input: unknown, actorId: string | null): Promise<T> {
    let r: Response;
    try {
      r = await fetch(`${API_URL}/api/commands/${name}`, { method: "POST", headers: this.headers(actorId), body: JSON.stringify(input ?? {}) });
    } catch {
      throw new AdapterError("NETWORK", "Cannot reach the BuildProof API");
    }
    const body = await r.json().catch(() => ({}));
    if (!r.ok) {
      if (r.status === 401 && actorId) this.clearSession(actorId);
      throw new AdapterError(body.error ?? "ERROR", body.message ?? `Request failed (${r.status})`, r.status);
    }
    return body.result as T;
  }

  async signIn(wallet: string, signMessage: (m: Uint8Array) => Promise<Uint8Array>, encodeB58: (b: Uint8Array) => string) {
    const n = await fetch(`${API_URL}/api/auth/nonce`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ wallet }) });
    if (!n.ok) throw new AdapterError("AUTH", "Could not start sign-in");
    const { nonce, message } = await n.json();
    const sig = await signMessage(new TextEncoder().encode(message));
    const v = await fetch(`${API_URL}/api/auth/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ wallet, nonce, signature: encodeB58(sig) }),
    });
    const body = await v.json().catch(() => ({}));
    if (!v.ok) throw new AdapterError("AUTH", body.message ?? "Sign-in failed", 401);
    localStorage.setItem(TOKEN_KEY(wallet), body.token);
  }

  async verifySession(wallet: string): Promise<boolean> {
    const t = this.authToken(wallet);
    if (!t) return false;
    const r = await fetch(`${API_URL}/api/auth/me`, { headers: { Authorization: `Bearer ${t}` } }).catch(() => null);
    const ok = !!r && r.ok && (await r.json()).wallet === wallet;
    if (!ok) this.clearSession(wallet);
    return ok;
  }

  clearSession(wallet: string) {
    try {
      localStorage.removeItem(TOKEN_KEY(wallet));
    } catch {
      /* ignore */
    }
  }
}

// ------------------------------------------------------------ Demo adapter (browser-only, labeled)

const DEMO_KEY = "buildproof.demo.db.v1";

/**
 * DEMO MODE: data lives in this browser's localStorage so it survives refresh, and every
 * rule runs through the same domain code the server uses. Nothing here is shared with
 * other users or verified by a server; the UI labels this mode clearly.
 */
export class DemoAdapter implements DataAdapter {
  mode = "demo" as const;
  private memory: Database | null = null;

  authToken() {
    return null;
  }

  private load(): Database {
    if (this.memory) return this.memory;
    try {
      const raw = localStorage.getItem(DEMO_KEY);
      if (raw) return (this.memory = JSON.parse(raw));
    } catch {
      /* storage unavailable */
    }
    this.memory = createDemoDatabase();
    this.save(this.memory);
    return this.memory;
  }

  private save(db: Database) {
    this.memory = db;
    try {
      localStorage.setItem(DEMO_KEY, JSON.stringify(db));
    } catch {
      /* storage unavailable: keep in memory */
    }
  }

  async getState(actorId: string | null) {
    return buildPublicState(this.load(), actorId, new Date());
  }

  async command<T>(name: CommandName, input: unknown, actorId: string | null): Promise<T> {
    try {
      const { db, result } = runCommand(name, { db: this.load(), actorId, now: new Date(), newId: () => crypto.randomUUID() }, input);
      this.save(db);
      return result as T;
    } catch (e) {
      if (e instanceof DomainError) throw new AdapterError(e.code, e.message, e.status);
      throw e;
    }
  }

  reset() {
    this.memory = createDemoDatabase();
    this.save(this.memory);
  }
}
