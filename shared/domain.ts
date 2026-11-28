/**
 * BuildProof domain rules.
 *
 * Every mutation of off-chain app data goes through a command in this file. The same code
 * runs on the Express backend (authoritative) and in the browser demo adapter, so the
 * rules (authorization, duplicate prevention, forecast closing times...) are identical.
 *
 * IMPORTANT: nothing in this file talks to Solana. QuestPulse votes are off-chain only.
 */
import type {
  Activity,
  ActivityType,
  Database,
  Deliverable,
  Forecast,
  ForecastStatus,
  ID,
  Membership,
  MemberRole,
  Milestone,
  MilestoneStatus,
  OnchainTxKind,
  ParticipationMode,
  Profile,
  Project,
  ProjectDocument,
  ProjectLinks,
  ProjectStatus,
  Submission,
  SubmissionStatus,
  Team,
  Vote,
} from "./types";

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

export const DB_VERSION = 1;

export function emptyDatabase(): Database {
  return {
    version: DB_VERSION,
    profiles: [],
    projects: [],
    teams: [],
    memberships: [],
    submissions: [],
    activities: [],
    forecasts: [],
    votes: [],
    receipts: [],
    txRecords: [],
    follows: [],
    documents: [],
  };
}

/** Fills collections added after a database was first written (older JSON files, demo storage). */
export function normalizeDatabase(db: Database): Database {
  const empty = emptyDatabase();
  for (const k of Object.keys(empty) as (keyof Database)[]) if ((db as any)[k] === undefined) (db as any)[k] = empty[k];
  return db;
}

// ---------------------------------------------------------------- documents

export const DOCUMENT_RULES = {
  maxBytes: 10 * 1024 * 1024,
  maxPerProject: 8,
  /** extension -> mime. The server also checks the file's leading bytes. */
  types: {
    pdf: "application/pdf",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    md: "text/markdown",
    txt: "text/plain",
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    webp: "image/webp",
  } as Record<string, string>,
};

export function documentMimeFor(name: string): string | null {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  return DOCUMENT_RULES.types[ext] ?? null;
}

/** Commands only the server (or the demo adapter) may run, never via POST /api/commands. */
export const INTERNAL_COMMANDS = new Set<string>(["registerDocument"]);

function registerDocument(ctx: Ctx, raw: unknown) {
  const owner = requireProfile(ctx);
  const input = asObject(raw);
  const name = str(input, "name", { min: 1, max: 160 }).replace(/[\\/\u0000-\u001f]/g, "_");
  const mime = documentMimeFor(name);
  if (!mime) throw new DomainError("INVALID_INPUT", "Upload a PDF, DOCX, Markdown, text or image file");
  const size = num(input, "size", { min: 1, max: DOCUMENT_RULES.maxBytes, int: true });
  const sha256 = str(input, "sha256", { min: 64, max: 64 });
  if (ctx.db.documents.filter((d) => d.uploadedBy === owner.id && d.projectId === null).length >= 20) {
    throw new DomainError("RATE_LIMITED", "You have 20 uploads not attached to a project yet. Use or discard them first", 429);
  }
  const doc: ProjectDocument = {
    id: typeof input.id === "string" && input.id ? input.id : ctx.newId(),
    projectId: null,
    name,
    mime,
    size,
    sha256,
    uploadedBy: owner.id,
    uploadedAt: ctx.now.toISOString(),
    isDemo: owner.isDemo,
  };
  ctx.db.documents.push(doc);
  return doc;
}

function attachDocuments(ctx: Ctx, project: Project, actor: ID, raw: unknown, opts: { min: number }) {
  const ids = Array.isArray(raw) ? Array.from(new Set(raw.filter((x): x is string => typeof x === "string"))) : [];
  if (ids.length < opts.min) throw new DomainError("DOCUMENTS_REQUIRED", "Attach at least one document to the project brief");
  const attached = ctx.db.documents.filter((d) => d.projectId === project.id).length;
  if (attached + ids.length > DOCUMENT_RULES.maxPerProject) throw new DomainError("INVALID_INPUT", `A project can have at most ${DOCUMENT_RULES.maxPerProject} documents`);
  const docs = ids.map((id) => {
    const d = ctx.db.documents.find((x) => x.id === id);
    if (!d || d.uploadedBy !== actor) throw new DomainError("NOT_FOUND", "Document not found; upload it again", 404);
    if (d.projectId) throw new DomainError("INVALID_STATE", `${d.name} is already attached to a project`, 409);
    return d;
  });
  for (const d of docs) d.projectId = project.id;
  return docs;
}

function addProjectDocuments(ctx: Ctx, raw: unknown) {
  const actor = requireActor(ctx);
  const input = asObject(raw);
  const project = getProject(ctx, input.projectId);
  if (!isModerator(project, actor)) throw new DomainError("FORBIDDEN", "Only the owner or moderators can add documents", 403);
  const docs = attachDocuments(ctx, project, actor, input.documentIds, { min: 1 });
  log(ctx, "document_added", `Added ${docs.map((d) => d.name).join(", ")} to “${project.title}”`, project.id);
  return { ids: docs.map((d) => d.id) };
}

function removeProjectDocument(ctx: Ctx, raw: unknown) {
  const actor = requireActor(ctx);
  const input = asObject(raw);
  const project = getProject(ctx, input.projectId);
  if (!isModerator(project, actor)) throw new DomainError("FORBIDDEN", "Only the owner or moderators can remove documents", 403);
  const doc = ctx.db.documents.find((d) => d.id === input.documentId && d.projectId === project.id);
  if (!doc) throw new DomainError("NOT_FOUND", "Document not found", 404);
  if (ctx.db.documents.filter((d) => d.projectId === project.id).length <= 1) {
    throw new DomainError("DOCUMENTS_REQUIRED", "A project needs at least one document. Add the replacement first, then remove this one");
  }
  ctx.db.documents = ctx.db.documents.filter((d) => d.id !== doc.id);
  log(ctx, "document_removed", `Removed ${doc.name} from “${project.title}”`, project.id);
  return { id: doc.id };
}

// ---------------------------------------------------------------- validation helpers

type Input = Record<string, unknown>;

function asObject(v: unknown): Input {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new DomainError("INVALID_INPUT", "Expected an object");
  return v as Input;
}

function str(input: Input, field: string, opts: { min?: number; max?: number; optional?: boolean } = {}): string {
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

function strList(input: Input, field: string, opts: { min?: number; max?: number; itemMax?: number } = {}): string[] {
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

function optUrl(input: Input, field: string): string | undefined {
  const v = str(input, field, { optional: true, max: 500 });
  if (!v) return undefined;
  if (!isHttpUrl(v)) throw new DomainError("INVALID_INPUT", `${field} must be an http(s) URL`);
  return v;
}

function date(input: Input, field: string, opts: { optional?: boolean } = {}): string | undefined {
  const raw = input[field];
  if (raw === undefined || raw === null || raw === "") {
    if (opts.optional) return undefined;
    throw new DomainError("INVALID_INPUT", `${field} is required`);
  }
  const d = new Date(String(raw));
  if (Number.isNaN(d.getTime())) throw new DomainError("INVALID_INPUT", `${field} must be a valid date`);
  return d.toISOString();
}

function bool(input: Input, field: string, fallback: boolean): boolean {
  const v = input[field];
  return typeof v === "boolean" ? v : fallback;
}

function num(input: Input, field: string, opts: { min: number; max: number; int?: boolean }): number {
  const v = Number(input[field]);
  if (!Number.isFinite(v)) throw new DomainError("INVALID_INPUT", `${field} must be a number`);
  if (opts.int && !Number.isInteger(v)) throw new DomainError("INVALID_INPUT", `${field} must be a whole number`);
  if (v < opts.min || v > opts.max) throw new DomainError("INVALID_INPUT", `${field} must be between ${opts.min} and ${opts.max}`);
  return v;
}

function oneOf<T extends string>(input: Input, field: string, allowed: readonly T[], fallback?: T): T {
  const v = input[field] ?? fallback;
  if (typeof v !== "string" || !allowed.includes(v as T)) throw new DomainError("INVALID_INPUT", `${field} must be one of: ${allowed.join(", ")}`);
  return v as T;
}

const USERNAME_RE = /^[a-z0-9_.-]{3,24}$/;
const BASE58_SIG_RE = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;
const BASE58_ADDR_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

// ---------------------------------------------------------------- lookup helpers

function requireActor(ctx: Ctx): ID {
  if (!ctx.actorId) throw new DomainError("UNAUTHENTICATED", "Connect your wallet and sign in first", 401);
  return ctx.actorId;
}

function requireProfile(ctx: Ctx): Profile {
  const id = requireActor(ctx);
  const p = ctx.db.profiles.find((x) => x.id === id);
  if (!p) throw new DomainError("PROFILE_REQUIRED", "Create your builder profile first", 403);
  return p;
}

function getProject(ctx: Ctx, id: unknown): Project {
  const p = ctx.db.projects.find((x) => x.id === id);
  if (!p) throw new DomainError("NOT_FOUND", "Project not found", 404);
  return p;
}

function getForecast(ctx: Ctx, id: unknown): Forecast {
  const f = ctx.db.forecasts.find((x) => x.id === id);
  if (!f) throw new DomainError("NOT_FOUND", "Forecast not found", 404);
  return f;
}

export function isOwner(project: Project, actorId: ID | null): boolean {
  return !!actorId && project.ownerId === actorId;
}

export function isModerator(project: Project, actorId: ID | null): boolean {
  return !!actorId && (project.ownerId === actorId || project.moderatorIds.includes(actorId));
}

export function membershipOf(db: Database, projectId: ID, profileId: ID | null): Membership | undefined {
  if (!profileId) return undefined;
  // most recent membership wins
  return db.memberships
    .filter((m) => m.projectId === projectId && m.profileId === profileId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
}

export function activeMembers(db: Database, projectId: ID): Membership[] {
  return db.memberships.filter((m) => m.projectId === projectId && m.status === "active");
}

function participantCount(db: Database, projectId: ID): number {
  return activeMembers(db, projectId).filter((m) => m.role !== "owner").length;
}

function isTeamLead(db: Database, teamId: ID | undefined, actorId: ID | null): boolean {
  if (!teamId || !actorId) return false;
  return db.teams.some((t) => t.id === teamId && t.leadId === actorId);
}

function assertProjectAcceptingWork(ctx: Ctx, project: Project) {
  if (project.status === "completed" || project.status === "cancelled") {
    throw new DomainError("PROJECT_CLOSED", `Project is ${project.status}`, 409);
  }
}

function log(ctx: Ctx, type: ActivityType, message: string, projectId?: ID) {
  const a: Activity = {
    id: ctx.newId(),
    projectId,
    actorId: ctx.actorId ?? "system",
    type,
    message,
    createdAt: ctx.now.toISOString(),
  };
  ctx.db.activities.unshift(a);
  if (ctx.db.activities.length > 2000) ctx.db.activities.length = 2000;
}

function displayName(db: Database, id: ID): string {
  const p = db.profiles.find((x) => x.id === id);
  return p ? p.displayName : id.slice(0, 6) + "…";
}

export function effectiveForecastStatus(f: Forecast, now: Date): ForecastStatus {
  if (f.status === "open" && now.getTime() >= new Date(f.closesAt).getTime()) return "closed";
  return f.status;
}

// ---------------------------------------------------------------- commands: profiles

function upsertProfile(ctx: Ctx, raw: unknown) {
  const id = requireActor(ctx);
  const input = asObject(raw);
  const username = str(input, "username", { min: 3, max: 24 }).toLowerCase();
  if (!USERNAME_RE.test(username)) throw new DomainError("INVALID_INPUT", "Username may use a-z, 0-9, dot, dash and underscore (3–24 chars)");
  const taken = ctx.db.profiles.find((p) => p.username === username && p.id !== id);
  if (taken) throw new DomainError("USERNAME_TAKEN", "That username is already taken", 409);

  const fields = {
    username,
    displayName: str(input, "displayName", { min: 2, max: 60 }),
    bio: str(input, "bio", { optional: true, max: 600 }),
    skills: strList(input, "skills", { max: 20, itemMax: 40 }),
    githubUrl: optUrl(input, "githubUrl"),
    portfolioUrl: optUrl(input, "portfolioUrl"),
    avatarUrl: optUrl(input, "avatarUrl"),
  };
  const existing = ctx.db.profiles.find((p) => p.id === id);
  if (existing) {
    Object.assign(existing, fields);
    return { id };
  }
  const profile: Profile = {
    id,
    wallet: id.startsWith("demo:") ? undefined : id,
    ...fields,
    createdAt: ctx.now.toISOString(),
    isDemo: id.startsWith("demo:"),
  };
  ctx.db.profiles.push(profile);
  return { id };
}

// ---------------------------------------------------------------- commands: projects

const STATUSES: readonly ProjectStatus[] = ["open", "in_progress", "review", "completed", "cancelled"];
const ALLOWED_TRANSITIONS: Record<ProjectStatus, ProjectStatus[]> = {
  open: ["in_progress", "cancelled"],
  in_progress: ["review", "open", "cancelled"],
  review: ["completed", "in_progress", "cancelled"],
  completed: [],
  cancelled: [],
};

function parseDeliverables(ctx: Ctx, raw: unknown, existing: Deliverable[] = []): Deliverable[] {
  if (!Array.isArray(raw)) throw new DomainError("INVALID_INPUT", "deliverables must be a list");
  const list = raw.map((d) => {
    const o = asObject(d);
    const prev = typeof o.id === "string" ? existing.find((e) => e.id === o.id) : undefined;
    return {
      id: prev?.id ?? ctx.newId(),
      title: str(o, "title", { min: 3, max: 120 }),
      description: str(o, "description", { optional: true, max: 600 }),
      required: bool(o, "required", true),
    };
  });
  if (list.length < 1) throw new DomainError("INVALID_INPUT", "Add at least one deliverable");
  if (list.length > 15) throw new DomainError("INVALID_INPUT", "At most 15 deliverables");
  return list;
}

function parseMilestones(ctx: Ctx, raw: unknown, deadline: string): Milestone[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new DomainError("INVALID_INPUT", "milestones must be a list");
  if (raw.length > 12) throw new DomainError("INVALID_INPUT", "At most 12 milestones");
  return raw.map((m) => {
    const o = asObject(m);
    const dueDate = date(o, "dueDate")!;
    if (dueDate > deadline) throw new DomainError("INVALID_INPUT", "Milestones must be due on or before the project deadline");
    return {
      id: ctx.newId(),
      title: str(o, "title", { min: 3, max: 120 }),
      description: str(o, "description", { optional: true, max: 600 }),
      dueDate,
      status: "pending" as MilestoneStatus,
      contributorIds: [],
    };
  });
}

function parseLinks(raw: unknown): ProjectLinks {
  if (raw === undefined) return {};
  const o = asObject(raw);
  return { github: optUrl(o, "github"), site: optUrl(o, "site"), demo: optUrl(o, "demo"), docs: optUrl(o, "docs") };
}

function createProject(ctx: Ctx, raw: unknown) {
  const owner = requireProfile(ctx);
  const input = asObject(raw);
  const deadline = date(input, "deadline")!;
  if (new Date(deadline).getTime() <= ctx.now.getTime()) throw new DomainError("INVALID_INPUT", "Deadline must be in the future");

  const project: Project = {
    id: ctx.newId(),
    title: str(input, "title", { min: 4, max: 100 }),
    summary: str(input, "summary", { min: 10, max: 240 }),
    description: str(input, "description", { min: 20, max: 5000 }),
    problem: str(input, "problem", { min: 10, max: 2000 }),
    goals: strList(input, "goals", { min: 1, max: 10, itemMax: 240 }),
    deliverables: parseDeliverables(ctx, input.deliverables),
    skills: strList(input, "skills", { min: 1, max: 15, itemMax: 40 }),
    category: str(input, "category", { min: 2, max: 40 }),
    ownerId: owner.id,
    moderatorIds: [],
    createdAt: ctx.now.toISOString(),
    deadline,
    status: "open",
    participation: oneOf<ParticipationMode>(input, "participation", ["open", "restricted"], "open"),
    maxParticipants: num(input, "maxParticipants", { min: 1, max: 100, int: true }),
    plannedRewardSol: num(input, "plannedRewardSol", { min: 0, max: 100000 }),
    links: parseLinks(input.links),
    milestones: parseMilestones(ctx, input.milestones, deadline),
    isDemo: owner.isDemo,
  };
  attachDocuments(ctx, project, owner.id, input.documentIds, { min: 1 });
  ctx.db.projects.push(project);
  const now = ctx.now.toISOString();
  ctx.db.memberships.push({
    id: ctx.newId(),
    projectId: project.id,
    profileId: owner.id,
    role: "owner",
    status: "active",
    contribution: "Project owner: defines scope, reviews submissions and selects winners.",
    joinedAt: now,
    updatedAt: now,
  });
  log(ctx, "project_created", `${owner.displayName} published “${project.title}”`, project.id);
  return { id: project.id };
}

function updateProject(ctx: Ctx, raw: unknown) {
  const input = asObject(raw);
  const project = getProject(ctx, input.projectId);
  if (!isOwner(project, requireActor(ctx))) throw new DomainError("FORBIDDEN", "Only the project owner can edit the project", 403);
  assertProjectAcceptingWork(ctx, project);
  const patch = asObject(input.patch ?? {});
  if ("title" in patch) project.title = str(patch, "title", { min: 4, max: 100 });
  if ("summary" in patch) project.summary = str(patch, "summary", { min: 10, max: 240 });
  if ("description" in patch) project.description = str(patch, "description", { min: 20, max: 5000 });
  if ("problem" in patch) project.problem = str(patch, "problem", { min: 10, max: 2000 });
  if ("goals" in patch) project.goals = strList(patch, "goals", { min: 1, max: 10, itemMax: 240 });
  if ("skills" in patch) project.skills = strList(patch, "skills", { min: 1, max: 15, itemMax: 40 });
  if ("category" in patch) project.category = str(patch, "category", { min: 2, max: 40 });
  if ("links" in patch) project.links = parseLinks(patch.links);
  if ("participation" in patch) project.participation = oneOf<ParticipationMode>(patch, "participation", ["open", "restricted"]);
  if ("maxParticipants" in patch) {
    const n = num(patch, "maxParticipants", { min: 1, max: 100, int: true });
    if (n < participantCount(ctx.db, project.id)) throw new DomainError("INVALID_INPUT", "Cannot go below the current number of participants");
    project.maxParticipants = n;
  }
  if ("plannedRewardSol" in patch) project.plannedRewardSol = num(patch, "plannedRewardSol", { min: 0, max: 100000 });
  if ("deliverables" in patch) project.deliverables = parseDeliverables(ctx, patch.deliverables, project.deliverables);
  if ("deadline" in patch) {
    const d = date(patch, "deadline")!;
    if (new Date(d).getTime() <= ctx.now.getTime()) throw new DomainError("INVALID_INPUT", "Deadline must be in the future");
    project.deadline = d;
  }
  if ("moderatorIds" in patch) {
    const ids = strList(patch, "moderatorIds", { max: 10 });
    for (const id of ids) {
      const m = membershipOf(ctx.db, project.id, id);
      if (!m || m.status !== "active") throw new DomainError("INVALID_INPUT", "Moderators must be active participants");
    }
    project.moderatorIds = ids.filter((id) => id !== project.ownerId);
  }
  log(ctx, "project_updated", `Project details updated`, project.id);
  return { id: project.id };
}

function setProjectStatus(ctx: Ctx, raw: unknown) {
  const input = asObject(raw);
  const project = getProject(ctx, input.projectId);
  if (!isOwner(project, requireActor(ctx))) throw new DomainError("FORBIDDEN", "Only the project owner can change status", 403);
  const next = oneOf(input, "status", STATUSES);
  if (!ALLOWED_TRANSITIONS[project.status].includes(next)) {
    throw new DomainError("INVALID_TRANSITION", `Cannot move from ${project.status} to ${next}`, 409);
  }
  project.status = next;
  log(ctx, "project_updated", `Status changed to ${next.replace("_", " ")}`, project.id);
  return { id: project.id };
}

function attachOnchain(ctx: Ctx, raw: unknown) {
  const input = asObject(raw);
  const project = getProject(ctx, input.projectId);
  if (!isOwner(project, requireActor(ctx))) throw new DomainError("FORBIDDEN", "Only the owner can link an on-chain account", 403);
  const programId = str(input, "programId");
  const projectPda = str(input, "projectPda");
  if (!BASE58_ADDR_RE.test(programId) || !BASE58_ADDR_RE.test(projectPda)) throw new DomainError("INVALID_INPUT", "Invalid Solana address");
  const requestId = str(input, "requestId");
  if (!/^\d{1,20}$/.test(requestId)) throw new DomainError("INVALID_INPUT", "requestId must be a u64 decimal string");
  const initTx = str(input, "initTx", { optional: true });
  if (initTx && !BASE58_SIG_RE.test(initTx)) throw new DomainError("INVALID_INPUT", "Invalid transaction signature");
  project.onchain = { programId, projectPda, requestId, initTx: initTx || undefined };
  return { id: project.id };
}

// ---------------------------------------------------------------- commands: participation & teams

function joinProject(ctx: Ctx, raw: unknown) {
  const me = requireProfile(ctx);
  const input = asObject(raw);
  const project = getProject(ctx, input.projectId);
  if (project.ownerId === me.id) throw new DomainError("ALREADY_OWNER", "You own this project", 409);
  if (project.status !== "open" && project.status !== "in_progress") {
    throw new DomainError("NOT_ACCEPTING", "This project is not accepting new participants", 409);
  }
  if (new Date(project.deadline).getTime() <= ctx.now.getTime()) throw new DomainError("DEADLINE_PASSED", "The deadline has passed", 409);

  const existing = membershipOf(ctx.db, project.id, me.id);
  if (existing) {
    if (existing.status === "active") throw new DomainError("DUPLICATE_PARTICIPATION", "You are already participating", 409);
    if (existing.status === "pending") throw new DomainError("DUPLICATE_PARTICIPATION", "Your request is already pending", 409);
    if (existing.status === "invited") throw new DomainError("INVITE_PENDING", "You have an invitation — accept it instead", 409);
    if (existing.status === "rejected") throw new DomainError("REQUEST_REJECTED", "The owner declined your earlier request", 403);
  }

  let teamId: string | undefined;
  if (input.teamId) {
    const team = ctx.db.teams.find((t) => t.id === input.teamId && t.projectId === project.id);
    if (!team) throw new DomainError("NOT_FOUND", "Team not found in this project", 404);
    teamId = team.id;
  }

  const message = str(input, "message", { optional: true, max: 500 });
  // Joining a specific team always needs the team lead's approval.
  const needsApproval = project.participation === "restricted" || !!teamId;
  if (!needsApproval && participantCount(ctx.db, project.id) >= project.maxParticipants) {
    throw new DomainError("PROJECT_FULL", "This project has reached its participant limit", 409);
  }
  const now = ctx.now.toISOString();
  const m: Membership = {
    id: ctx.newId(),
    projectId: project.id,
    profileId: me.id,
    teamId,
    role: "builder",
    status: needsApproval ? "pending" : "active",
    contribution: str(input, "contribution", { optional: true, max: 500 }),
    message: message || undefined,
    joinedAt: now,
    updatedAt: now,
  };
  ctx.db.memberships.push(m);
  if (needsApproval) log(ctx, "member_requested", `${me.displayName} requested to join`, project.id);
  else log(ctx, "member_joined", `${me.displayName} joined as a builder`, project.id);
  return { id: m.id, status: m.status };
}

function decideRequest(ctx: Ctx, raw: unknown) {
  const actor = requireActor(ctx);
  const input = asObject(raw);
  const m = ctx.db.memberships.find((x) => x.id === input.membershipId);
  if (!m) throw new DomainError("NOT_FOUND", "Request not found", 404);
  const project = getProject(ctx, m.projectId);
  const allowed = isModerator(project, actor) || isTeamLead(ctx.db, m.teamId, actor);
  if (!allowed) throw new DomainError("FORBIDDEN", "Only the owner, a moderator or the team lead can decide", 403);
  if (m.status !== "pending") throw new DomainError("INVALID_STATE", "This request is no longer pending", 409);
  const approve = input.approve === true;
  if (approve && participantCount(ctx.db, project.id) >= project.maxParticipants) {
    throw new DomainError("PROJECT_FULL", "This project has reached its participant limit", 409);
  }
  m.status = approve ? "active" : "rejected";
  m.updatedAt = ctx.now.toISOString();
  log(ctx, approve ? "member_approved" : "member_rejected", `${displayName(ctx.db, m.profileId)} was ${approve ? "approved" : "declined"}`, project.id);
  return { id: m.id, status: m.status };
}

function createTeam(ctx: Ctx, raw: unknown) {
  const me = requireProfile(ctx);
  const input = asObject(raw);
  const project = getProject(ctx, input.projectId);
  assertProjectAcceptingWork(ctx, project);
  const mine = membershipOf(ctx.db, project.id, me.id);
  if (!mine || mine.status !== "active") throw new DomainError("FORBIDDEN", "Join the project before creating a team", 403);
  if (ctx.db.teams.some((t) => t.projectId === project.id && t.leadId === me.id)) {
    throw new DomainError("ALREADY_LEAD", "You already lead a team in this project", 409);
  }
  const name = str(input, "name", { min: 2, max: 50 });
  if (ctx.db.teams.some((t) => t.projectId === project.id && t.name.toLowerCase() === name.toLowerCase())) {
    throw new DomainError("TEAM_NAME_TAKEN", "A team with that name already exists in this project", 409);
  }
  const team: Team = {
    id: ctx.newId(),
    projectId: project.id,
    name,
    description: str(input, "description", { optional: true, max: 400 }),
    leadId: me.id,
    createdAt: ctx.now.toISOString(),
  };
  ctx.db.teams.push(team);
  mine.teamId = team.id;
  if (mine.role !== "owner") mine.role = "lead";
  mine.updatedAt = ctx.now.toISOString();
  log(ctx, "team_created", `${me.displayName} formed team “${team.name}”`, project.id);
  return { id: team.id };
}

function inviteCollaborator(ctx: Ctx, raw: unknown) {
  const actor = requireActor(ctx);
  const input = asObject(raw);
  const project = getProject(ctx, input.projectId);
  assertProjectAcceptingWork(ctx, project);
  const teamId = input.teamId ? String(input.teamId) : undefined;
  if (teamId && !ctx.db.teams.some((t) => t.id === teamId && t.projectId === project.id)) throw new DomainError("NOT_FOUND", "Team not found", 404);
  const allowed = isModerator(project, actor) || isTeamLead(ctx.db, teamId, actor);
  if (!allowed) throw new DomainError("FORBIDDEN", "Only the owner, a moderator or the team lead can invite", 403);
  const username = str(input, "username").toLowerCase().replace(/^@/, "");
  const invitee = ctx.db.profiles.find((p) => p.username === username);
  if (!invitee) throw new DomainError("NOT_FOUND", `No profile with username @${username}`, 404);
  if (invitee.id === project.ownerId) throw new DomainError("ALREADY_OWNER", "That user owns this project", 409);
  const existing = membershipOf(ctx.db, project.id, invitee.id);
  if (existing && ["active", "pending", "invited"].includes(existing.status)) {
    throw new DomainError("DUPLICATE_PARTICIPATION", `@${username} is already ${existing.status} in this project`, 409);
  }
  const role = oneOf<MemberRole>(input, "role", ["builder", "collaborator"], "collaborator");
  const now = ctx.now.toISOString();
  const m: Membership = {
    id: ctx.newId(),
    projectId: project.id,
    profileId: invitee.id,
    teamId,
    role,
    status: "invited",
    contribution: str(input, "contribution", { optional: true, max: 500 }),
    invitedBy: actor,
    joinedAt: now,
    updatedAt: now,
  };
  ctx.db.memberships.push(m);
  log(ctx, "member_invited", `${displayName(ctx.db, actor)} invited @${username}`, project.id);
  return { id: m.id };
}

function respondInvite(ctx: Ctx, raw: unknown) {
  const actor = requireActor(ctx);
  const input = asObject(raw);
  const m = ctx.db.memberships.find((x) => x.id === input.membershipId);
  if (!m) throw new DomainError("NOT_FOUND", "Invitation not found", 404);
  if (m.profileId !== actor) throw new DomainError("FORBIDDEN", "This invitation is for someone else", 403);
  if (m.status !== "invited") throw new DomainError("INVALID_STATE", "This invitation is no longer open", 409);
  const project = getProject(ctx, m.projectId);
  const accept = input.accept === true;
  if (accept) {
    assertProjectAcceptingWork(ctx, project);
    if (participantCount(ctx.db, project.id) >= project.maxParticipants) throw new DomainError("PROJECT_FULL", "Project is full", 409);
  }
  m.status = accept ? "active" : "rejected";
  m.updatedAt = ctx.now.toISOString();
  log(ctx, accept ? "member_joined" : "member_rejected", `${displayName(ctx.db, actor)} ${accept ? "accepted" : "declined"} an invitation`, project.id);
  return { id: m.id, status: m.status };
}

function leaveProject(ctx: Ctx, raw: unknown) {
  const actor = requireActor(ctx);
  const input = asObject(raw);
  const project = getProject(ctx, input.projectId);
  const m = membershipOf(ctx.db, project.id, actor);
  if (!m || !["active", "pending", "invited"].includes(m.status)) throw new DomainError("NOT_MEMBER", "You are not part of this project", 409);
  if (m.role === "owner") throw new DomainError("OWNER_CANNOT_LEAVE", "Owners cannot leave their own project", 409);
  if (ctx.db.submissions.some((s) => s.projectId === project.id && s.submitterId === actor && s.status === "winner")) {
    throw new DomainError("WINNER_CANNOT_LEAVE", "Winners cannot leave the project", 409);
  }
  const ledTeam = ctx.db.teams.find((t) => t.projectId === project.id && t.leadId === actor);
  if (ledTeam) {
    const others = ctx.db.memberships.filter((x) => x.teamId === ledTeam.id && x.status === "active" && x.profileId !== actor);
    if (others.length > 0) throw new DomainError("LEAD_HAS_TEAM", "Hand over team lead before leaving", 409);
    ctx.db.teams = ctx.db.teams.filter((t) => t.id !== ledTeam.id);
  }
  m.status = "left";
  m.teamId = undefined;
  m.updatedAt = ctx.now.toISOString();
  ctx.db.projects.forEach((p) => (p.moderatorIds = p.moderatorIds.filter((id) => id !== actor)));
  log(ctx, "member_left", `${displayName(ctx.db, actor)} left the project`, project.id);
  return { id: m.id };
}

function updateContribution(ctx: Ctx, raw: unknown) {
  const actor = requireActor(ctx);
  const input = asObject(raw);
  const m = ctx.db.memberships.find((x) => x.id === input.membershipId);
  if (!m) throw new DomainError("NOT_FOUND", "Membership not found", 404);
  const project = getProject(ctx, m.projectId);
  if (m.profileId !== actor && !isOwner(project, actor)) throw new DomainError("FORBIDDEN", "Not allowed", 403);
  m.contribution = str(input, "contribution", { optional: true, max: 500 });
  m.updatedAt = ctx.now.toISOString();
  return { id: m.id };
}

// ---------------------------------------------------------------- commands: milestones

function addMilestone(ctx: Ctx, raw: unknown) {
  const input = asObject(raw);
  const project = getProject(ctx, input.projectId);
  if (!isModerator(project, requireActor(ctx))) throw new DomainError("FORBIDDEN", "Only the owner or moderators can add milestones", 403);
  assertProjectAcceptingWork(ctx, project);
  if (project.milestones.length >= 12) throw new DomainError("INVALID_INPUT", "At most 12 milestones");
  const [m] = parseMilestones(ctx, [input], project.deadline);
  project.milestones.push(m);
  log(ctx, "milestone_updated", `Milestone added: ${m.title}`, project.id);
  return { id: m.id };
}

function updateMilestone(ctx: Ctx, raw: unknown) {
  const actor = requireActor(ctx);
  const input = asObject(raw);
  const project = getProject(ctx, input.projectId);
  const ms = project.milestones.find((x) => x.id === input.milestoneId);
  if (!ms) throw new DomainError("NOT_FOUND", "Milestone not found", 404);
  const mine = membershipOf(ctx.db, project.id, actor);
  const isLead = mine?.status === "active" && mine.role === "lead";
  if (!isModerator(project, actor) && !isLead) throw new DomainError("FORBIDDEN", "Only the owner, moderators or team leads can update milestones", 403);
  if (input.status !== undefined) {
    ms.status = oneOf<MilestoneStatus>(input, "status", ["pending", "in_progress", "done"]);
    ms.completedAt = ms.status === "done" ? ctx.now.toISOString() : undefined;
  }
  if (input.contributorIds !== undefined) {
    const ids = strList(input, "contributorIds", { max: 50 });
    for (const id of ids) {
      const m = membershipOf(ctx.db, project.id, id);
      if (!m || m.status !== "active") throw new DomainError("INVALID_INPUT", "Contributors must be active participants");
    }
    ms.contributorIds = ids;
  }
  log(ctx, "milestone_updated", `Milestone “${ms.title}” → ${ms.status.replace("_", " ")}`, project.id);
  return { id: ms.id };
}

// ---------------------------------------------------------------- commands: submissions

function createSubmission(ctx: Ctx, raw: unknown) {
  const me = requireProfile(ctx);
  const input = asObject(raw);
  const project = getProject(ctx, input.projectId);
  assertProjectAcceptingWork(ctx, project);
  if (new Date(project.deadline).getTime() <= ctx.now.getTime()) throw new DomainError("DEADLINE_PASSED", "The submission deadline has passed", 409);
  const mine = membershipOf(ctx.db, project.id, me.id);
  if (!mine || mine.status !== "active" || mine.role === "owner") throw new DomainError("FORBIDDEN", "Only active participants can submit work", 403);

  const deliverableIds = strList(input, "deliverableIds", { min: 1, max: 15 });
  for (const id of deliverableIds) {
    if (!project.deliverables.some((d) => d.id === id)) throw new DomainError("INVALID_INPUT", "Unknown deliverable selected");
  }
  const links = strList(input, "links", { min: 1, max: 10, itemMax: 500 });
  for (const l of links) if (!isHttpUrl(l)) throw new DomainError("INVALID_INPUT", `Not a valid link: ${l}`);

  const teamId = mine.teamId;
  const open = ctx.db.submissions.find(
    (s) =>
      s.projectId === project.id &&
      (teamId ? s.teamId === teamId : s.submitterId === me.id && !s.teamId) &&
      (s.status === "submitted" || s.status === "under_review"),
  );
  if (open) throw new DomainError("DUPLICATE_SUBMISSION", "There is already a submission awaiting review for you/your team", 409);

  const onchainTx = str(input, "onchainTx", { optional: true });
  if (onchainTx && !BASE58_SIG_RE.test(onchainTx)) throw new DomainError("INVALID_INPUT", "Invalid transaction signature");

  const s: Submission = {
    id: ctx.newId(),
    projectId: project.id,
    submitterId: me.id,
    teamId,
    title: str(input, "title", { min: 4, max: 120 }),
    description: str(input, "description", { min: 20, max: 4000 }),
    deliverableIds,
    links,
    status: "submitted",
    createdAt: ctx.now.toISOString(),
    onchainTx: onchainTx || undefined,
  };
  ctx.db.submissions.push(s);
  log(ctx, "submission_created", `${me.displayName} submitted “${s.title}”`, project.id);
  return { id: s.id };
}

function reviewSubmission(ctx: Ctx, raw: unknown) {
  const actor = requireActor(ctx);
  const input = asObject(raw);
  const s = ctx.db.submissions.find((x) => x.id === input.submissionId);
  if (!s) throw new DomainError("NOT_FOUND", "Submission not found", 404);
  const project = getProject(ctx, s.projectId);
  if (!isOwner(project, actor)) throw new DomainError("FORBIDDEN", "Only the project owner reviews submissions", 403);
  const status = oneOf<SubmissionStatus>(input, "status", ["under_review", "accepted", "rejected", "winner"]);
  if (status === "winner") {
    const other = ctx.db.submissions.find((x) => x.projectId === project.id && x.status === "winner" && x.id !== s.id);
    if (other) throw new DomainError("WINNER_EXISTS", "A winner is already selected for this project", 409);
  }
  s.status = status;
  s.reviewNote = str(input, "note", { optional: true, max: 1000 }) || undefined;
  s.reviewedAt = ctx.now.toISOString();
  log(ctx, "submission_reviewed", `“${s.title}” marked ${status.replace("_", " ")}`, project.id);
  return { id: s.id };
}

// ---------------------------------------------------------------- commands: on-chain tx log

const TX_KINDS: readonly OnchainTxKind[] = ["create_request", "fund_request", "submit_work", "select_winner", "claim_reward", "cancel_request"];

function recordOnchainTx(ctx: Ctx, raw: unknown) {
  const actor = requireActor(ctx);
  const input = asObject(raw);
  const project = getProject(ctx, input.projectId);
  const signature = str(input, "signature");
  if (!BASE58_SIG_RE.test(signature)) throw new DomainError("INVALID_INPUT", "Invalid transaction signature");
  if (ctx.db.txRecords.some((t) => t.signature === signature)) return { duplicate: true };
  const kind = oneOf(input, "kind", TX_KINDS);
  ctx.db.txRecords.unshift({
    id: ctx.newId(),
    projectId: project.id,
    kind,
    signature,
    wallet: actor,
    cluster: str(input, "cluster", { optional: true, max: 20 }) || "devnet",
    createdAt: ctx.now.toISOString(),
  });
  log(ctx, "onchain_tx", `On-chain ${kind.replace(/_/g, " ")} transaction sent`, project.id);
  return { ok: true };
}

// ---------------------------------------------------------------- commands: follow

function follow(ctx: Ctx, raw: unknown) {
  const me = requireProfile(ctx);
  const input = asObject(raw);
  const project = getProject(ctx, input.projectId);
  const exists = ctx.db.follows.some((f) => f.projectId === project.id && f.profileId === me.id);
  if (input.follow === false) {
    ctx.db.follows = ctx.db.follows.filter((f) => !(f.projectId === project.id && f.profileId === me.id));
  } else if (!exists) {
    ctx.db.follows.push({ projectId: project.id, profileId: me.id, createdAt: ctx.now.toISOString() });
  }
  return { following: input.follow !== false };
}

// ---------------------------------------------------------------- commands: QuestPulse

function createForecast(ctx: Ctx, raw: unknown) {
  const me = requireProfile(ctx);
  const input = asObject(raw);
  const project = getProject(ctx, input.projectId);
  if (!isModerator(project, me.id)) throw new DomainError("FORBIDDEN", "Only the project owner or moderators can create forecasts", 403);
  if (project.status === "cancelled") throw new DomainError("PROJECT_CLOSED", "Project is cancelled", 409);

  const closesAt = date(input, "closesAt")!;
  const closeMs = new Date(closesAt).getTime();
  if (closeMs <= ctx.now.getTime() + 5 * 60_000) throw new DomainError("INVALID_INPUT", "Closing time must be at least 5 minutes in the future");
  if (closeMs > ctx.now.getTime() + 366 * 86_400_000) throw new DomainError("INVALID_INPUT", "Closing time must be within a year");

  const labels = input.options === undefined ? ["Yes", "No"] : strList(input, "options", { min: 2, max: 6, itemMax: 60 });
  if (labels.length < 2) throw new DomainError("INVALID_INPUT", "A forecast needs at least two distinct options");

  const resolverId = input.resolverId ? String(input.resolverId) : me.id;
  if (!isModerator(project, resolverId)) throw new DomainError("INVALID_INPUT", "Resolver must be the owner or a moderator");

  let milestoneId: string | undefined;
  if (input.milestoneId) {
    if (!project.milestones.some((m) => m.id === input.milestoneId)) throw new DomainError("INVALID_INPUT", "Unknown milestone");
    milestoneId = String(input.milestoneId);
  }

  const f: Forecast = {
    id: ctx.newId(),
    projectId: project.id,
    milestoneId,
    question: str(input, "question", { min: 10, max: 200 }),
    description: str(input, "description", { optional: true, max: 1000 }),
    creatorId: me.id,
    createdAt: ctx.now.toISOString(),
    closesAt,
    options: labels.map((label) => ({ id: ctx.newId(), label })),
    allowVoteChange: bool(input, "allowVoteChange", true),
    resolutionCriteria: str(input, "resolutionCriteria", { min: 20, max: 1000 }),
    resolverId,
    status: "open",
    updates: [],
  };
  ctx.db.forecasts.push(f);
  log(ctx, "forecast_created", `New QuestPulse forecast: “${f.question}”`, project.id);
  return { id: f.id };
}

function castVote(ctx: Ctx, raw: unknown) {
  const me = requireProfile(ctx);
  const input = asObject(raw);
  const f = getForecast(ctx, input.forecastId);
  const status = effectiveForecastStatus(f, ctx.now);
  if (status !== "open") throw new DomainError("FORECAST_CLOSED", `Voting is ${status === "closed" ? "closed" : status}`, 409);
  const optionId = String(input.optionId ?? "");
  if (!f.options.some((o) => o.id === optionId)) throw new DomainError("INVALID_INPUT", "Unknown option");

  const existing = ctx.db.votes.find((v) => v.forecastId === f.id && v.voterId === me.id);
  const now = ctx.now.toISOString();
  if (existing) {
    if (existing.optionId === optionId) throw new DomainError("DUPLICATE_VOTE", "You already voted for this option", 409);
    if (!f.allowVoteChange) throw new DomainError("VOTE_LOCKED", "This forecast does not allow changing your vote", 409);
    existing.optionId = optionId;
    existing.updatedAt = now;
    return { id: existing.id, changed: true };
  }
  const v: Vote = { id: ctx.newId(), forecastId: f.id, voterId: me.id, optionId, createdAt: now, updatedAt: now };
  ctx.db.votes.push(v);
  return { id: v.id, changed: false };
}

function closeForecast(ctx: Ctx, raw: unknown) {
  const actor = requireActor(ctx);
  const input = asObject(raw);
  const f = getForecast(ctx, input.forecastId);
  const project = getProject(ctx, f.projectId);
  if (!isModerator(project, actor)) throw new DomainError("FORBIDDEN", "Only the owner or moderators can close forecasts", 403);
  if (f.status !== "open") throw new DomainError("INVALID_STATE", `Forecast is already ${f.status}`, 409);
  f.status = "closed";
  f.closedAt = ctx.now.toISOString();
  if (new Date(f.closesAt).getTime() > ctx.now.getTime()) f.closesAt = f.closedAt;
  log(ctx, "forecast_closed", `Voting closed on “${f.question}”`, project.id);
  return { id: f.id };
}

function resolveForecast(ctx: Ctx, raw: unknown) {
  const actor = requireActor(ctx);
  const input = asObject(raw);
  const f = getForecast(ctx, input.forecastId);
  const project = getProject(ctx, f.projectId);
  if (actor !== f.resolverId && !isOwner(project, actor)) throw new DomainError("FORBIDDEN", "Only the designated resolver or project owner can resolve", 403);
  const status = effectiveForecastStatus(f, ctx.now);
  if (status === "open") throw new DomainError("STILL_OPEN", "Close voting before resolving", 409);
  if (status === "resolved" || status === "cancelled") throw new DomainError("INVALID_STATE", `Forecast is already ${status}`, 409);
  const optionId = String(input.optionId ?? "");
  const option = f.options.find((o) => o.id === optionId);
  if (!option) throw new DomainError("INVALID_INPUT", "Unknown option");
  const note = str(input, "note", { min: 10, max: 1000 });
  f.status = "resolved";
  f.closedAt = f.closedAt ?? f.closesAt;
  f.result = { optionId, resolvedBy: actor, resolvedAt: ctx.now.toISOString(), note };
  log(ctx, "forecast_resolved", `“${f.question}” resolved: ${option.label}`, project.id);
  return { id: f.id };
}

function cancelForecast(ctx: Ctx, raw: unknown) {
  const actor = requireActor(ctx);
  const input = asObject(raw);
  const f = getForecast(ctx, input.forecastId);
  const project = getProject(ctx, f.projectId);
  if (!isModerator(project, actor)) throw new DomainError("FORBIDDEN", "Only the owner or moderators can cancel forecasts", 403);
  if (f.status === "resolved" || f.status === "cancelled") throw new DomainError("INVALID_STATE", `Forecast is already ${f.status}`, 409);
  f.status = "cancelled";
  f.updates.push({ at: ctx.now.toISOString(), authorId: actor, text: `Cancelled: ${str(input, "reason", { min: 5, max: 500 })}` });
  return { id: f.id };
}

function postForecastUpdate(ctx: Ctx, raw: unknown) {
  const actor = requireActor(ctx);
  const input = asObject(raw);
  const f = getForecast(ctx, input.forecastId);
  const project = getProject(ctx, f.projectId);
  if (!isModerator(project, actor) && actor !== f.resolverId) throw new DomainError("FORBIDDEN", "Only moderators can post updates", 403);
  f.updates.push({ at: ctx.now.toISOString(), authorId: actor, text: str(input, "text", { min: 3, max: 600 }) });
  return { id: f.id };
}

// ---------------------------------------------------------------- registry

export const COMMANDS = {
  upsertProfile,
  registerDocument,
  createProject,
  addProjectDocuments,
  removeProjectDocument,
  updateProject,
  setProjectStatus,
  attachOnchain,
  joinProject,
  decideRequest,
  createTeam,
  inviteCollaborator,
  respondInvite,
  leaveProject,
  updateContribution,
  addMilestone,
  updateMilestone,
  createSubmission,
  reviewSubmission,
  recordOnchainTx,
  follow,
  createForecast,
  castVote,
  closeForecast,
  resolveForecast,
  cancelForecast,
  postForecastUpdate,
} as const;

export type CommandName = keyof typeof COMMANDS;

export function isCommandName(name: string): name is CommandName {
  return Object.prototype.hasOwnProperty.call(COMMANDS, name);
}

/** Commands a client may call through POST /api/commands/:name. */
export function isPublicCommandName(name: string): name is CommandName {
  return isCommandName(name) && !INTERNAL_COMMANDS.has(name);
}

/** Runs a command against a working copy and returns the new DB only if it succeeds. */
export function runCommand(name: CommandName, ctx: Ctx, input: unknown): { db: Database; result: unknown } {
  const working: Database = normalizeDatabase(structuredClone(ctx.db));
  const result = COMMANDS[name]({ ...ctx, db: working }, input);
  return { db: working, result };
}
