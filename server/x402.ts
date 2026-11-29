import crypto from "node:crypto";
import type { NextFunction, Request, Response, RequestHandler } from "express";
import { paymentMiddleware, x402ResourceServer } from "@x402/express";
import { HTTPFacilitatorClient } from "@x402/core/server";
import { decodePaymentSignatureHeader } from "@x402/core/http";
import { ExactSvmScheme } from "@x402/svm/exact/server";
import type { Store } from "./store";
import type { X402Receipt } from "../shared/types";

export const SOLANA_DEVNET = "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1";
export const SOLANA_MAINNET = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";

export interface X402Config {
  payTo?: string;
  network: string;
  facilitatorUrl: string;
  prices: { projectAnalysis: string; marketResearch: string };
}

export interface PaidResource {
  id: string;
  method: "GET";
  path: string;
  price: string;
  description: string;
  params: string[];
}

export function x402ConfigFromEnv(env = process.env): X402Config {
  return {
    payTo: env.X402_PAY_TO?.trim() || undefined,
    network: env.X402_NETWORK?.trim() || SOLANA_DEVNET,
    facilitatorUrl: env.X402_FACILITATOR_URL?.trim() || "https://x402.org/facilitator",
    prices: {
      projectAnalysis: env.X402_PRICE_PROJECT_ANALYSIS?.trim() || "$0.05",
      marketResearch: env.X402_PRICE_MARKET_RESEARCH?.trim() || "$0.10",
    },
  };
}

export function paidCatalog(cfg: X402Config): PaidResource[] {
  return [
    {
      id: "project-analysis",
      method: "GET",
      path: "/api/paid/project-analysis",
      price: cfg.prices.projectAnalysis,
      description: "Project health report: schedule risk, participation, deliverable coverage, QuestPulse sentiment vs progress.",
      params: ["projectId"],
    },
    {
      id: "market-research",
      method: "GET",
      path: "/api/paid/market-research",
      price: cfg.prices.marketResearch,
      description: "Marketplace research: skill demand vs builder supply, completion rates, top open opportunities.",
      params: ["category (optional)"],
    },
  ];
}

export function missingX402Config(cfg: X402Config): string[] {
  const missing: string[] = [];
  if (!cfg.payTo) missing.push("X402_PAY_TO");
  else if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(cfg.payTo)) missing.push("X402_PAY_TO (not a valid Solana address)");
  if (!cfg.network.startsWith("solana:")) missing.push("X402_NETWORK (must be a solana CAIP-2 id)");
  return missing;
}

export function payloadHashOf(payload: unknown): string {
  return crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

declare module "express-serve-static-core" {
  interface Locals {
    x402PayloadHash?: string;
    x402Accepted?: { amount: string; asset: string; network: string; payTo: string };
  }
}

/**
 * Builds the middleware chain for paid routes:
 *   1. configuration guard (503 if x402 isn't configured — never pretend)
 *   2. duplicate-payment guard (a payment payload is fulfilled at most once)
 *   3. official @x402/express paymentMiddleware (402 → verify → handler → settle)
 * Settlement results are written to receipts through resource-server hooks.
 */
export function createX402(cfg: X402Config, store: Store): { guard: RequestHandler; payment: RequestHandler | null; enabled: boolean; missing: string[] } {
  const missing = missingX402Config(cfg);
  const enabled = missing.length === 0;

  const guard: RequestHandler = async (req: Request, res: Response, next: NextFunction) => {
    if (!enabled) {
      res.status(503).json({ error: "x402_not_configured", message: "Paid resources are disabled until the server operator sets the x402 environment variables.", missing });
      return;
    }
    const header = req.header("PAYMENT-SIGNATURE") ?? req.header("X-PAYMENT");
    if (header) {
      try {
        const decoded = decodePaymentSignatureHeader(header);
        const hash = payloadHashOf(decoded.payload);
        const db = await store.read();
        const prior = db.receipts.find((r) => r.payloadHash === hash);
        if (prior && prior.status !== "failed") {
          res.status(409).json({ error: "duplicate_payment", message: "This payment was already used. Each payment unlocks one response.", receiptId: prior.id, status: prior.status });
          return;
        }
        res.locals.x402PayloadHash = hash;
        const a = decoded.accepted;
        if (a) res.locals.x402Accepted = { amount: String(a.amount), asset: String(a.asset), network: String(a.network), payTo: String(a.payTo) };
      } catch {
        res.status(400).json({ error: "invalid_payment_header", message: "Could not decode the payment header." });
        return;
      }
    }
    next();
  };

  if (!enabled) return { guard, payment: null, enabled, missing };

  const facilitator = new HTTPFacilitatorClient({ url: cfg.facilitatorUrl });
  const resourceServer = new x402ResourceServer(facilitator).register(cfg.network as `${string}:${string}`, new ExactSvmScheme());

  resourceServer.onAfterSettle(async (ctx) => {
    const hash = payloadHashOf(ctx.paymentPayload.payload);
    await store.mutate((db) => {
      const next = structuredClone(db);
      let r = next.receipts.find((x) => x.payloadHash === hash);
      if (!r) {
        r = newReceipt(hash, ctx.requirements as any, "settled");
        next.receipts.unshift(r);
      }
      r.status = ctx.result.success ? "settled" : "failed";
      r.txSignature = ctx.result.transaction || undefined;
      r.payer = ctx.result.payer ?? r.payer;
      r.settledAt = new Date().toISOString();
      if (!ctx.result.success) {
        r.error = ctx.result.errorReason ?? "settlement_failed";
        r.fulfilled = false;
      }
      return { db: next, result: undefined };
    });
  });

  const markFailed = async (payload: unknown, error: string) => {
    const hash = payloadHashOf(payload);
    await store.mutate((db) => {
      const next = structuredClone(db);
      const r = next.receipts.find((x) => x.payloadHash === hash);
      if (r && r.status !== "settled") {
        r.status = "failed";
        r.error = error;
        r.fulfilled = false; // response is withheld by the middleware when settlement fails
      }
      return { db: next, result: undefined };
    });
  };
  resourceServer.onSettleFailure(async (ctx) => markFailed(ctx.paymentPayload.payload, ctx.error.message || "settlement_failed"));
  resourceServer.onVerifiedPaymentCanceled(async (ctx) => markFailed(ctx.paymentPayload.payload, `canceled: ${ctx.reason}`));

  const catalog = paidCatalog(cfg);
  const routes = Object.fromEntries(
    catalog.map((r) => [
      `${r.method} ${r.path}`,
      {
        accepts: [{ scheme: "exact", price: r.price, network: cfg.network as `${string}:${string}`, payTo: cfg.payTo!, maxTimeoutSeconds: 120 }],
        description: r.description,
        mimeType: "application/json",
      },
    ]),
  );
  // Facilitator sync happens on the first paid request; facilitator errors are returned as HTTP errors, not crashes.
  const payment = paymentMiddleware(routes as any, resourceServer);
  return { guard, payment, enabled, missing };
}

export function newReceipt(
  payloadHash: string,
  accepted: { amount?: string; asset?: string; network?: string; payTo?: string } | undefined,
  status: X402Receipt["status"],
  extra: Partial<X402Receipt> = {},
): X402Receipt {
  return {
    id: crypto.randomUUID(),
    payloadHash,
    resource: extra.resource ?? "",
    description: extra.description ?? "",
    amount: String(accepted?.amount ?? ""),
    asset: String(accepted?.asset ?? ""),
    network: String(accepted?.network ?? ""),
    payTo: String(accepted?.payTo ?? ""),
    status,
    createdAt: new Date().toISOString(),
    fulfilled: false,
    ...extra,
  };
}
