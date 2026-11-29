import type { Candle, ProjectDocument, PublicState } from "@shared/types";
import { buildCandles, type Timeframe } from "@shared/market";
import type { CommandName } from "@shared/domain";
import { DOCUMENT_RULES, DomainError, documentMimeFor, normalizeDatabase, runCommand } from "@shared/domain";
import { contentMatchesType } from "@shared/fileTypes";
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
  uploadDocument(file: File, actorId: string | null): Promise<ProjectDocument>;
  /** Fetches a document's bytes (with the session, so private uploads work too). */
  fetchDocument(doc: Pick<ProjectDocument, "id" | "name" | "mime">, actorId: string | null): Promise<Blob>;
  marketCandles(startupId: string, tf: Timeframe): Promise<Candle[]>;
  /** Demo mode only: advance the labeled demo bots one tick (the server runs its own loop). */
  tickMarket?(): void;
}

/** Same checks the server runs, so obviously wrong files fail before they're uploaded. */
export async function checkDocumentFile(file: File): Promise<{ mime: string; bytes: Uint8Array }> {
  const mime = documentMimeFor(file.name);
  if (!mime) throw new AdapterError("INVALID_INPUT", `${file.name}: upload a PDF, DOCX, Markdown, text or image file`);
  if (file.size === 0) throw new AdapterError("INVALID_INPUT", `${file.name} is empty`);
  if (file.size > DOCUMENT_RULES.maxBytes) throw new AdapterError("INVALID_INPUT", `${file.name} is larger than 10 MB`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!contentMatchesType(bytes, mime)) throw new AdapterError("INVALID_INPUT", `${file.name} doesn't look like a valid ${file.name.split(".").pop()?.toUpperCase()} file`);
  return { mime, bytes };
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

  async uploadDocument(file: File, actorId: string | null): Promise<ProjectDocument> {
    const { mime, bytes } = await checkDocumentFile(file);
    const t = this.authToken(actorId);
    let r: Response;
    try {
      r = await fetch(`${API_URL}/api/documents`, {
        method: "POST",
        headers: { "Content-Type": mime, "X-File-Name": encodeURIComponent(file.name), ...(t ? { Authorization: `Bearer ${t}` } : {}) },
        body: bytes,
      });
    } catch {
      throw new AdapterError("NETWORK", "Cannot reach the BuildProof API");
    }
    const body = await r.json().catch(() => ({}));
    if (!r.ok) {
      if (r.status === 401 && actorId) this.clearSession(actorId);
      throw new AdapterError(body.error ?? "ERROR", body.message ?? (r.status === 413 ? `${file.name} is larger than 10 MB` : `Upload failed (${r.status})`), r.status);
    }
    return body.result as ProjectDocument;
  }

  async fetchDocument(doc: Pick<ProjectDocument, "id" | "name">, actorId: string | null): Promise<Blob> {
    const t = this.authToken(actorId);
    const r = await fetch(`${API_URL}/api/documents/${encodeURIComponent(doc.id)}`, { headers: t ? { Authorization: `Bearer ${t}` } : {} }).catch(() => null);
    if (!r) throw new AdapterError("NETWORK", "Cannot reach the BuildProof API");
    if (!r.ok) throw new AdapterError("NOT_FOUND", (await r.json().catch(() => ({}))).message ?? `Could not open ${doc.name}`, r.status);
    return r.blob();
  }

  async marketCandles(startupId: string, tf: Timeframe): Promise<Candle[]> {
    const r = await fetch(`${API_URL}/api/market/${encodeURIComponent(startupId)}/candles?tf=${tf}`).catch(() => null);
    if (!r) throw new AdapterError("NETWORK", "Cannot reach the BuildProof API");
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw new AdapterError(body.error ?? "ERROR", body.message ?? `Request failed (${r.status})`, r.status);
    return body.candles as Candle[];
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

// v2: projects carry documents and the startup market exists. Older demo data is replaced.
const DEMO_KEY = "buildproof.demo.db.v2";
try {
  localStorage.removeItem("buildproof.demo.db.v1");
} catch {
  /* storage unavailable */
}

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
      if (raw) return (this.memory = normalizeDatabase(JSON.parse(raw)));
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

  async uploadDocument(file: File, actorId: string | null): Promise<ProjectDocument> {
    const { bytes } = await checkDocumentFile(file);
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const sha256 = Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
    const id = crypto.randomUUID();
    // Validate first (signed in, profile, quota), then keep the bytes in this browser, then commit.
    try {
      runCommand("registerDocument", { db: this.load(), actorId, now: new Date(), newId: () => id }, { id, name: file.name, size: bytes.length, sha256 });
    } catch (e) {
      if (e instanceof DomainError) throw new AdapterError(e.code, e.message, e.status);
      throw e;
    }
    await demoBlobs.put(id, bytes);
    return this.command<ProjectDocument>("registerDocument", { id, name: file.name, size: bytes.length, sha256 }, actorId);
  }

  async fetchDocument(doc: Pick<ProjectDocument, "id" | "name" | "mime">): Promise<Blob> {
    const stored = this.load().documents.find((d) => d.id === doc.id);
    if (stored?.inline !== undefined) return new Blob([stored.inline], { type: `${doc.mime}; charset=utf-8` });
    const bytes = await demoBlobs.get(doc.id);
    if (!bytes) throw new AdapterError("NOT_FOUND", `${doc.name} isn't stored in this browser. Demo files stay on the device that uploaded them`, 404);
    return new Blob([bytes as BlobPart], { type: doc.mime });
  }

  async marketCandles(startupId: string, tf: Timeframe): Promise<Candle[]> {
    return buildCandles(this.load(), startupId, tf, 300);
  }

  tickMarket() {
    void this.command("marketBotTick", {}, null).catch(() => undefined);
  }

  reset() {
    this.memory = createDemoDatabase();
    this.save(this.memory);
  }
}

// Demo uploads: file bytes in IndexedDB (localStorage is too small); falls back to memory.
const demoBlobs = (() => {
  const memory = new Map<string, Uint8Array>();
  let dbp: Promise<IDBDatabase | null> | null = null;
  const open = () =>
    (dbp ??= new Promise((resolve) => {
      try {
        const req = indexedDB.open("buildproof-demo-files", 1);
        req.onupgradeneeded = () => req.result.createObjectStore("files");
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    }));
  const tx = async <T,>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> => {
    const db = await open();
    if (!db) return undefined;
    return new Promise((resolve, reject) => {
      const req = fn(db.transaction("files", mode).objectStore("files"));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  };
  return {
    async put(id: string, bytes: Uint8Array) {
      memory.set(id, bytes);
      await tx("readwrite", (s) => s.put(bytes, id)).catch(() => undefined);
    },
    async get(id: string): Promise<Uint8Array | null> {
      if (memory.has(id)) return memory.get(id)!;
      const v = await tx<Uint8Array>("readonly", (s) => s.get(id)).catch(() => undefined);
      return v ?? null;
    },
  };
})();
