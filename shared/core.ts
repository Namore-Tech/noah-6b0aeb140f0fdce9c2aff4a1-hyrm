/** Shared building blocks for command modules: errors, context, input validation. */
import type { Database, ID, Profile } from "./types";

export class DomainError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 400,
  ) {
    super(message);
    this.name = "DomainError";
  }
}

export interface Ctx {
  db: Database;
  actorId: ID | null;
  now: Date;
  newId: () => string;
}

// ---------------------------------------------------------------- validation helpers

export type Input = Record<string, unknown>;

export function asObject(v: unknown): Input {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new DomainError("INVALID_INPUT", "Expected an object");
  return v as Input;
}

export function str(input: Input, field: string, opts: { min?: number; max?: number; optional?: boolean } = {}): string {
  const raw = input[field];
  if (raw === undefined || raw === null || raw === "") {
    if (opts.optional) return "";
    throw new DomainError("INVALID_INPUT", `${field} is required`);
  }
  if (typeof raw !== "string") throw new DomainError("INVALID_INPUT", `${field} must be text`);
  const v = raw.trim();
  const min = opts.min ?? (opts.optional ? 0 : 1);
  if (v.length < min) throw new DomainError("INVALID_INPUT", `${field} must be at least ${min} characters`);
  if (opts.max && v.length > opts.max) throw new DomainError("INVALID_INPUT", `${field} must be at most ${opts.max} characters`);
  return v;
}

export function strList(input: Input, field: string, opts: { min?: number; max?: number; itemMax?: number } = {}): string[] {
  const raw = input[field] ?? [];
  if (!Array.isArray(raw)) throw new DomainError("INVALID_INPUT", `${field} must be a list`);
  const items = raw
    .map((x) => (typeof x === "string" ? x.trim() : ""))
    .filter(Boolean)
    .map((x) => x.slice(0, opts.itemMax ?? 200));
  const unique = Array.from(new Set(items));
  if (opts.min !== undefined && unique.length < opts.min) throw new DomainError("INVALID_INPUT", `${field} needs at least ${opts.min} item(s)`);
  if (opts.max !== undefined && unique.length > opts.max) throw new DomainError("INVALID_INPUT", `${field} allows at most ${opts.max} items`);
  return unique;
}

export function isHttpUrl(v: string): boolean {
  try {
    const u = new URL(v);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

export function optUrl(input: Input, field: string): string | undefined {
  const v = str(input, field, { optional: true, max: 500 });
  if (!v) return undefined;
  if (!isHttpUrl(v)) throw new DomainError("INVALID_INPUT", `${field} must be an http(s) URL`);
  return v;
}

export function date(input: Input, field: string, opts: { optional?: boolean } = {}): string | undefined {
  const raw = input[field];
  if (raw === undefined || raw === null || raw === "") {
    if (opts.optional) return undefined;
    throw new DomainError("INVALID_INPUT", `${field} is required`);
  }
  const d = new Date(String(raw));
  if (Number.isNaN(d.getTime())) throw new DomainError("INVALID_INPUT", `${field} must be a valid date`);
  return d.toISOString();
}

export function bool(input: Input, field: string, fallback: boolean): boolean {
  const v = input[field];
  return typeof v === "boolean" ? v : fallback;
}

export function num(input: Input, field: string, opts: { min: number; max: number; int?: boolean }): number {
  const v = Number(input[field]);
  if (!Number.isFinite(v)) throw new DomainError("INVALID_INPUT", `${field} must be a number`);
  if (opts.int && !Number.isInteger(v)) throw new DomainError("INVALID_INPUT", `${field} must be a whole number`);
  if (v < opts.min || v > opts.max) throw new DomainError("INVALID_INPUT", `${field} must be between ${opts.min} and ${opts.max}`);
  return v;
}

export function oneOf<T extends string>(input: Input, field: string, allowed: readonly T[], fallback?: T): T {
  const v = input[field] ?? fallback;
  if (typeof v !== "string" || !allowed.includes(v as T)) throw new DomainError("INVALID_INPUT", `${field} must be one of: ${allowed.join(", ")}`);
  return v as T;
}

export const USERNAME_RE = /^[a-z0-9_.-]{3,24}$/;
export const BASE58_SIG_RE = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;
export const BASE58_ADDR_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

// ---------------------------------------------------------------- lookup helpers

export function requireActor(ctx: Ctx): ID {
  if (!ctx.actorId) throw new DomainError("UNAUTHENTICATED", "Connect your wallet and sign in first", 401);
  return ctx.actorId;
}

export function requireProfile(ctx: Ctx): Profile {
  const id = requireActor(ctx);
  const p = ctx.db.profiles.find((x) => x.id === id);
  if (!p) throw new DomainError("PROFILE_REQUIRED", "Create your builder profile first", 403);
  return p;
}

