import express, { type Request, type Response } from "express";
import cors from "cors";
import crypto from "node:crypto";
import type { Store } from "./store";
import { AuthService } from "./auth";
import { MemoryBlobStore, contentMatchesType, type BlobStore } from "./blobs";
import { createX402, newReceipt, paidCatalog, type X402Config } from "./x402";
import { DOCUMENT_RULES, DomainError, documentMimeFor, isPublicCommandName, runCommand } from "../shared/domain";
import { TIMEFRAMES, buildCandles, type Timeframe } from "../shared/market";
import { buildPublicState } from "../shared/view";
import { analyzeProject, marketResearch } from "../shared/agents";

export interface AppOptions {
  store: Store;
  x402: X402Config;
  auth?: AuthService;
  blobs?: BlobStore;
  corsOrigins?: string[];
  now?: () => Date;
  llm?: { apiKey: string; model: string } | null;
}

export function createApp(opts: AppOptions) {
  const { store } = opts;
  const auth = opts.auth ?? new AuthService();
  const blobs = opts.blobs ?? new MemoryBlobStore();
  const now = opts.now ?? (() => new Date());
  const app = express();
  app.disable("x-powered-by");
  app.use(
    cors({
      origin: opts.corsOrigins?.length ? opts.corsOrigins : true,
      exposedHeaders: ["PAYMENT-REQUIRED", "PAYMENT-RESPONSE", "X-PAYMENT-RESPONSE"],
      allowedHeaders: ["Content-Type", "Authorization", "PAYMENT-SIGNATURE", "X-PAYMENT"],
    }),
  );
  app.use(express.json({ limit: "200kb" }));

  const actorOf = (req: Request) => auth.resolve(req.header("authorization"));
  const fail = (res: Response, e: unknown) => {
    if (e instanceof DomainError) {
      res.status(e.status).json({ error: e.code, message: e.message });
      return;
    }
    console.error(e);
    res.status(500).json({ error: "INTERNAL", message: "Unexpected server error" });
  };
  const x402 = createX402(opts.x402, store);

  // ------------------------------------------------------------- meta
  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      store: store.kind,
      sessions: auth.kind,
      documents: blobs.kind,
      x402: { enabled: x402.enabled, network: opts.x402.network, missing: x402.missing },
      llm: !!opts.llm,
      time: now().toISOString(),
    });
  });

  app.get("/api/x402/catalog", (_req, res) => {
    res.json({
      enabled: x402.enabled,
      missing: x402.missing,
      network: opts.x402.network,
      payTo: opts.x402.payTo ?? null,
      facilitator: opts.x402.facilitatorUrl,
      resources: paidCatalog(opts.x402),
    });
  });

  // ------------------------------------------------------------- auth (wallet message signature)
  app.post("/api/auth/nonce", async (req, res) => {
    try {
      res.json(await auth.issueNonce(String(req.body?.wallet ?? "")));
    } catch (e: any) {
      if (/^Supabase/.test(e?.message)) return fail(res, e);
      res.status(400).json({ error: "INVALID_INPUT", message: e.message });
    }
  });
  app.post("/api/auth/verify", async (req, res) => {
    try {
      const token = await auth.verify(String(req.body?.wallet ?? ""), String(req.body?.nonce ?? ""), String(req.body?.signature ?? ""));
      res.json({ token, wallet: req.body.wallet });
    } catch (e: any) {
      if (/^Supabase/.test(e?.message)) return fail(res, e);
      res.status(401).json({ error: "UNAUTHENTICATED", message: e.message });
    }
  });
  app.post("/api/auth/logout", async (req, res) => {
    await auth.revoke(req.header("authorization")).catch((e) => console.error(e));
    res.json({ ok: true });
  });
  app.get("/api/auth/me", async (req, res) => res.json({ wallet: await actorOf(req) }));

  // ------------------------------------------------------------- off-chain app data
  app.get("/api/state", async (req, res, next) => {
    try {
      const db = await store.read();
      res.json(buildPublicState(db, await actorOf(req), now()));
    } catch (e) {
      next(e);
    }
  });

  app.post("/api/commands/:name", async (req: Request<{ name: string }>, res: Response) => {
    const name = req.params.name;
    if (!isPublicCommandName(name)) {
      res.status(404).json({ error: "UNKNOWN_COMMAND", message: `Unknown command ${name}` });
      return;
    }
    const actorId = await actorOf(req);
    try {
      const result = await store.mutate((db) => runCommand(name, { db, actorId, now: now(), newId: () => crypto.randomUUID() }, req.body ?? {}));
      res.json({ ok: true, result });
    } catch (e) {
      fail(res, e);
    }
  });

  // ------------------------------------------------------------- market data
  // Candles are built from executed trades (raw + compacted 5-minute bars). Public.
  app.get("/api/market/:startupId/candles", async (req: Request<{ startupId: string }>, res: Response) => {
    const tf = String(req.query.tf ?? "M15") as Timeframe;
    if (!(tf in TIMEFRAMES)) {
      res.status(400).json({ error: "INVALID_INPUT", message: `tf must be one of ${Object.keys(TIMEFRAMES).join(", ")}` });
      return;
    }
    try {
      const db = await store.read();
      if (!db.startups?.some((s) => s.id === req.params.startupId)) {
        res.status(404).json({ error: "NOT_FOUND", message: "Startup not found" });
        return;
      }
      res.setHeader("Cache-Control", "no-store");
      res.json({ tf, candles: buildCandles(db, req.params.startupId, tf, 300) });
    } catch (e) {
      fail(res, e);
    }
  });

  // ------------------------------------------------------------- project documents
  // Upload: raw request body, file name in the X-File-Name header (URI-encoded). The file is
  // stored first, then registered; it stays private to the uploader until attached to a project.
  app.post("/api/documents", express.raw({ type: () => true, limit: DOCUMENT_RULES.maxBytes }), async (req, res) => {
    const actorId = await actorOf(req);
    if (!actorId) {
      res.status(401).json({ error: "UNAUTHENTICATED", message: "Sign in to upload documents" });
      return;
    }
    let name = "";
    try {
      name = decodeURIComponent(String(req.header("x-file-name") ?? ""));
    } catch {
      /* falls through to validation */
    }
    const mime = documentMimeFor(name);
    const bytes = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!mime) {
      res.status(400).json({ error: "INVALID_INPUT", message: "Upload a PDF, DOCX, Markdown, text or image file" });
      return;
    }
    if (!bytes.length) {
      res.status(400).json({ error: "INVALID_INPUT", message: "The file is empty" });
      return;
    }
    if (!contentMatchesType(bytes, mime)) {
      res.status(400).json({ error: "INVALID_INPUT", message: `${name} doesn't look like a valid ${name.split(".").pop()?.toUpperCase()} file` });
      return;
    }
    const id = crypto.randomUUID();
    const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
    try {
      // Validate (auth, profile, quota) before spending storage, then store, then commit.
      runCommand("registerDocument", { db: await store.read(), actorId, now: now(), newId: () => id }, { id, name, size: bytes.length, sha256 });
      await blobs.put(id, bytes, mime);
      const doc = await store.mutate((db) => runCommand("registerDocument", { db, actorId, now: now(), newId: () => id }, { id, name, size: bytes.length, sha256 }));
      res.status(201).json({ ok: true, result: doc });
    } catch (e) {
      fail(res, e);
    }
  });

  app.get("/api/documents/:id", async (req: Request<{ id: string }>, res: Response) => {
    try {
      const db = await store.read();
      const doc = db.documents?.find((d) => d.id === req.params.id);
      // Attached documents are part of a public brief; unattached uploads are private to the uploader.
      if (!doc || (doc.projectId === null && !doc.reportId && doc.uploadedBy !== (await actorOf(req)))) {
        res.status(404).json({ error: "NOT_FOUND", message: "Document not found" });
        return;
      }
      const bytes = doc.inline !== undefined ? Buffer.from(doc.inline, "utf8") : await blobs.get(doc.id);
      if (!bytes) {
        res.status(404).json({ error: "NOT_FOUND", message: "The file for this document is missing" });
        return;
      }
      res.setHeader("Content-Type", doc.mime.startsWith("text/") ? `${doc.mime}; charset=utf-8` : doc.mime);
      res.setHeader("Content-Disposition", `${req.query.inline === "1" && doc.mime.startsWith("image/") ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(doc.name)}`);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Security-Policy", "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
      res.setHeader("Cache-Control", doc.projectId || doc.reportId ? "public, max-age=300" : "private, no-store");
      res.send(bytes);
    } catch (e) {
      fail(res, e);
    }
  });

  // ------------------------------------------------------------- x402 paid resources
  app.get("/api/x402/receipts", async (req, res) => {
    const actor = await actorOf(req);
    if (!actor) {
      res.status(401).json({ error: "UNAUTHENTICATED", message: "Sign in to view receipts" });
      return;
    }
    const db = await store.read();
    res.json(db.receipts.filter((r) => r.userId === actor || r.payer === actor));
  });

  // The x402 middleware matches full paths ("GET /api/paid/..."), so it is mounted at app level.
  app.use("/api/paid", x402.guard);
  if (x402.payment) app.use(x402.payment);
  const paid = express.Router();

  /** Records the receipt and guarantees at-most-once fulfillment for a payment payload. */
  async function fulfill(req: Request, res: Response, resource: string, description: string, produce: () => Promise<unknown> | unknown) {
    const hash = res.locals.x402PayloadHash;
    if (!hash) {
      // Only reachable if the payment middleware let the request through without a verified payment
      // (e.g. the facilitator was unreachable so no payment requirements could be built). Fail closed.
      res.status(503).json({ error: "x402_unavailable", message: "Payments are temporarily unavailable (facilitator unreachable). The resource was not served and nothing was charged." });
      return;
    }
    const userId = (await actorOf(req)) ?? undefined;
    const accepted = res.locals.x402Accepted;
    const claimed = await store.mutate((db) => {
      const prior = db.receipts.find((r) => r.payloadHash === hash);
      if (prior && prior.status !== "failed") return { db, result: false };
      const next = structuredClone(db);
      next.receipts = next.receipts.filter((r) => r.payloadHash !== hash);
      next.receipts.unshift(newReceipt(hash, accepted, "pending", { userId, resource, description, fulfilled: true }));
      next.activities.unshift({ id: crypto.randomUUID(), actorId: userId ?? "anonymous", type: "x402_payment", message: `Paid x402 resource: ${description}`, createdAt: now().toISOString() });
      return { db: next, result: true };
    });
    if (!claimed) {
      res.status(409).json({ error: "duplicate_payment", message: "This payment was already used." });
      return;
    }
    try {
      res.json(await produce());
    } catch (e: any) {
      // Throwing a 5xx makes the x402 middleware cancel settlement, so the user is not charged.
      res.status(500).json({ error: "fulfillment_failed", message: e?.message ?? "failed" });
    }
  }

  paid.get("/project-analysis", async (req, res) => {
    const projectId = String(req.query.projectId ?? "");
    const db = await store.read();
    if (!db.projects.some((p) => p.id === projectId)) {
      // 4xx before fulfillment: middleware won't settle, user isn't charged.
      res.status(404).json({ error: "NOT_FOUND", message: "Project not found" });
      return;
    }
    await fulfill(req, res, `${req.path}?projectId=${projectId}`, "Project analysis report", async () => {
      const report = analyzeProject(db, projectId, now())!;
      if (opts.llm) report.narrative = await llmNarrative(opts.llm, report).catch(() => undefined);
      return report;
    });
  });

  paid.get("/market-research", async (req, res) => {
    const category = req.query.category ? String(req.query.category) : null;
    const db = await store.read();
    await fulfill(req, res, `${req.path}${category ? `?category=${category}` : ""}`, "Marketplace research report", () => marketResearch(db, category, now()));
  });

  app.use("/api/paid", paid);

  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- Express needs the 4-arg signature to treat this as an error handler
  app.use((err: unknown, _req: Request, res: Response, _next: express.NextFunction) => {
    console.error(err);
    res.status(500).json({ error: "INTERNAL", message: "Unexpected server error" });
  });

  return app;
}

async function llmNarrative(llm: { apiKey: string; model: string }, report: unknown): Promise<string | undefined> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 20_000);
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      signal: ctrl.signal,
      headers: { "content-type": "application/json", "x-api-key": llm.apiKey, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({
        model: llm.model,
        max_tokens: 400,
        messages: [
          {
            role: "user",
            content: `Write a concise 4-sentence briefing for a project owner based only on this JSON health report. Do not invent facts.\n\n${JSON.stringify(report)}`,
          },
        ],
      }),
    });
    if (!r.ok) return undefined;
    const j: any = await r.json();
    return j?.content?.find?.((c: any) => c.type === "text")?.text;
  } finally {
    clearTimeout(t);
  }
}
