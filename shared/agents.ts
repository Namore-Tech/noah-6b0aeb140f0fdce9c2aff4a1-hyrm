/**
 * Agentic helpers. These are deterministic, rule-based/heuristic algorithms — not LLMs —
 * and the UI labels them that way. The paid research endpoints can optionally add an LLM
 * narrative on the server when ANTHROPIC_API_KEY is configured (see server/paid.ts).
 */
import type { Database, Forecast, ID, Milestone, Profile, Project, PublicState, Submission } from "./types";
import { effectiveForecastStatus } from "./domain";

const DAY = 86_400_000;
const norm = (s: string) => s.trim().toLowerCase();

// ------------------------------------------------------------ Project Scout

export interface ScoutMatch {
  project: Project;
  score: number; // 0..100
  matchedSkills: string[];
  missingSkills: string[];
  reasons: string[];
  requirementSummary: string;
}

type ScoutState = Pick<PublicState, "projects" | "memberships">;

export function scoutProjects(state: ScoutState, skills: string[], opts: { now: Date; excludeProfileId?: ID; limit?: number }): ScoutMatch[] {
  const mySkills = new Set(skills.map(norm));
  const out: ScoutMatch[] = [];
  for (const p of state.projects) {
    if (p.status !== "open" && p.status !== "in_progress") continue;
    const daysLeft = (new Date(p.deadline).getTime() - opts.now.getTime()) / DAY;
    if (daysLeft <= 0) continue;
    if (opts.excludeProfileId) {
      if (p.ownerId === opts.excludeProfileId) continue;
      const mine = state.memberships.find((m) => m.projectId === p.id && m.profileId === opts.excludeProfileId && ["active", "pending", "invited"].includes(m.status));
      if (mine) continue;
    }
    const matched = p.skills.filter((s) => mySkills.has(norm(s)));
    const missing = p.skills.filter((s) => !mySkills.has(norm(s)));
    const active = state.memberships.filter((m) => m.projectId === p.id && m.status === "active" && m.role !== "owner").length;
    const slots = Math.max(0, p.maxParticipants - active);

    const skillScore = p.skills.length ? matched.length / p.skills.length : 0; // 0..1
    const timeScore = daysLeft >= 14 ? 1 : daysLeft >= 7 ? 0.7 : daysLeft >= 3 ? 0.4 : 0.15;
    const slotScore = slots === 0 ? 0 : slots >= 3 ? 1 : 0.6;
    const score = Math.round(100 * (0.65 * skillScore + 0.2 * timeScore + 0.15 * slotScore));

    const reasons: string[] = [];
    if (matched.length) reasons.push(`You cover ${matched.length}/${p.skills.length} required skills (${matched.join(", ")}).`);
    else reasons.push("No direct skill overlap — a stretch opportunity.");
    if (missing.length) reasons.push(`Gaps: ${missing.join(", ")}.`);
    reasons.push(`${Math.ceil(daysLeft)} days to deadline.`);
    reasons.push(slots ? `${slots} open participant slot${slots > 1 ? "s" : ""}${p.participation === "restricted" ? " (owner approval required)" : ""}.` : "Currently full.");
    if (p.plannedRewardSol > 0) reasons.push(`Owner plans a ${p.plannedRewardSol} SOL reward (check on-chain funding status).`);

    const required = p.deliverables.filter((d) => d.required).map((d) => d.title);
    const requirementSummary = `${p.summary} Required deliverables: ${required.join("; ") || "none listed"}.`;
    out.push({ project: p, score, matchedSkills: matched, missingSkills: missing, reasons, requirementSummary });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, opts.limit ?? 10);
}

// ------------------------------------------------------------ Submission Review Assistant

export type CoverageStatus = "evidenced" | "claimed" | "missing";

export interface ReviewRubric {
  submissionId: ID;
  items: { deliverableId: ID; title: string; required: boolean; status: CoverageStatus; notes: string[] }[];
  missingRequired: string[];
  linkChecks: { url: string; kind: string }[];
  coverageScore: number; // 0..100 of required deliverables claimed with evidence
  summary: string;
  disclaimer: string;
}

const STOP = new Set(["the", "and", "for", "with", "that", "this", "from", "into", "each", "your", "will", "have", "are", "can", "all", "any", "per", "via", "least"]);
function keywords(s: string): string[] {
  return Array.from(new Set(norm(s).split(/[^a-z0-9]+/).filter((w) => w.length > 3 && !STOP.has(w))));
}

function classifyLink(url: string): string {
  try {
    const h = new URL(url).hostname;
    if (h.includes("github.com") || h.includes("gitlab.com")) return "source code";
    if (h.includes("youtube") || h.includes("loom") || h.includes("vimeo")) return "video demo";
    if (h.includes("vercel.app") || h.includes("netlify.app") || h.includes("pages.dev")) return "deployed app";
    if (h.includes("explorer.solana.com") || h.includes("solscan")) return "on-chain reference";
    return "web link";
  } catch {
    return "invalid";
  }
}

export function reviewSubmission(project: Project, submission: Submission): ReviewRubric {
  const text = `${submission.title} ${submission.description}`;
  const words = new Set(keywords(text));
  const linkChecks = submission.links.map((url) => ({ url, kind: classifyLink(url) }));
  const hasCode = linkChecks.some((l) => l.kind === "source code");

  const items = project.deliverables.map((d) => {
    const claimed = submission.deliverableIds.includes(d.id);
    const kw = keywords(`${d.title} ${d.description}`);
    const hits = kw.filter((k) => words.has(k));
    const notes: string[] = [];
    let status: CoverageStatus = "missing";
    if (claimed) {
      const mentioned = hits.length >= Math.min(2, kw.length);
      status = mentioned && linkChecks.length > 0 ? "evidenced" : "claimed";
      notes.push(mentioned ? `Description mentions: ${hits.slice(0, 5).join(", ")}.` : "Claimed, but the description doesn't discuss it.");
      if (/code|cli|service|endpoint|indexer|program|tool/i.test(d.title) && !hasCode) notes.push("No source-code link found for a code deliverable.");
    } else {
      notes.push(d.required ? "Required deliverable not claimed by this submission." : "Optional deliverable not included.");
    }
    return { deliverableId: d.id, title: d.title, required: d.required, status, notes };
  });

  const required = items.filter((i) => i.required);
  const missingRequired = required.filter((i) => i.status === "missing").map((i) => i.title);
  const evidenced = required.filter((i) => i.status === "evidenced").length;
  const coverageScore = required.length ? Math.round((evidenced / required.length) * 100) : 100;
  const summary =
    missingRequired.length === 0
      ? `All ${required.length} required deliverables are claimed; ${evidenced} have supporting description and links.`
      : `${missingRequired.length} required deliverable(s) missing: ${missingRequired.join(", ")}.`;
  return {
    submissionId: submission.id,
    items,
    missingRequired,
    linkChecks,
    coverageScore,
    summary,
    disclaimer: "Heuristic check of claims, wording and links only. It does not run or inspect the linked work. The project owner makes the final decision.",
  };
}

// ------------------------------------------------------------ Milestone Assistant

export interface MilestoneDraft {
  title: string;
  description: string;
  dueDate: string;
  forecast: { question: string; resolutionCriteria: string; closesAt: string };
}

export function draftMilestones(project: Pick<Project, "title" | "deliverables" | "deadline">, opts: { now: Date; count?: number }): MilestoneDraft[] {
  const start = opts.now.getTime();
  const end = new Date(project.deadline).getTime();
  if (end <= start) return [];
  const deliverables = project.deliverables.length ? project.deliverables : [{ title: "MVP", description: "", required: true, id: "x" }];
  const n = Math.max(1, Math.min(opts.count ?? deliverables.length, 8));
  const span = end - start;
  const drafts: MilestoneDraft[] = [];
  for (let i = 0; i < n; i++) {
    const d = deliverables[i % deliverables.length];
    const due = new Date(start + (span * (i + 1)) / n);
    if (i === n - 1) due.setTime(end);
    const dueStr = due.toISOString();
    const closes = new Date(Math.max(start + 3_600_000, due.getTime() - Math.min(2 * DAY, (span / n) * 0.3))).toISOString();
    const title = i === n - 1 ? `Final delivery: ${d.title}` : `${d.title} — working version`;
    drafts.push({
      title,
      description: `Measurable: “${d.title}” is publicly demonstrable (link to repo/demo) and meets: ${d.description || "the acceptance notes in the deliverable"}.`,
      dueDate: dueStr,
      forecast: {
        question: `Will the team complete “${title}” by ${due.toLocaleDateString("en-US", { month: "short", day: "numeric" })}?`,
        resolutionCriteria: `Resolves YES if, by ${dueStr.slice(0, 10)} (UTC), the owner marks this milestone done and a public link demonstrating “${d.title}” is attached to a submission or the project links. Otherwise NO.`,
        closesAt: closes,
      },
    });
  }
  return drafts;
}

// ------------------------------------------------------------ Paid analysis (server-side, x402)

export interface ProjectAnalysis {
  projectId: ID;
  generatedAt: string;
  method: string;
  health: { score: number; label: string };
  participation: { active: number; pending: number; teams: number; capacityUsed: number };
  milestones: { total: number; done: number; overdue: number; nextDue?: { title: string; dueDate: string } };
  deadlineRisk: { daysLeft: number; expectedProgress: number; actualProgress: number; risk: "low" | "medium" | "high" };
  submissions: { total: number; awaitingReview: number; coverageOfRequired: number };
  sentiment: { forecastId: ID; question: string; leadingOption: string; leadingPct: number; votes: number; status: string }[];
  divergence: string[];
  recommendations: string[];
  narrative?: string;
}

export function analyzeProject(db: Database, projectId: ID, now: Date): ProjectAnalysis | null {
  const p = db.projects.find((x) => x.id === projectId);
  if (!p) return null;
  const ms = db.memberships.filter((m) => m.projectId === p.id);
  const active = ms.filter((m) => m.status === "active" && m.role !== "owner").length;
  const pending = ms.filter((m) => m.status === "pending").length;
  const teams = db.teams.filter((t) => t.projectId === p.id).length;
  const done = p.milestones.filter((m) => m.status === "done").length;
  const overdueList = p.milestones.filter((m) => m.status !== "done" && new Date(m.dueDate) < now);
  const next = p.milestones.filter((m) => m.status !== "done").sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0] as Milestone | undefined;

  const created = new Date(p.createdAt).getTime();
  const deadline = new Date(p.deadline).getTime();
  const elapsed = Math.min(1, Math.max(0, (now.getTime() - created) / Math.max(1, deadline - created)));
  const actual = p.milestones.length ? done / p.milestones.length : 0;
  const gap = elapsed - actual;
  const risk = gap > 0.35 || overdueList.length > 1 ? "high" : gap > 0.15 || overdueList.length === 1 ? "medium" : "low";

  const subs = db.submissions.filter((s) => s.projectId === p.id);
  const requiredIds = p.deliverables.filter((d) => d.required).map((d) => d.id);
  const covered = new Set(subs.filter((s) => s.status !== "rejected").flatMap((s) => s.deliverableIds));
  const coverage = requiredIds.length ? Math.round((requiredIds.filter((id) => covered.has(id)).length / requiredIds.length) * 100) : 100;

  const sentiment = db.forecasts
    .filter((f: Forecast) => f.projectId === p.id)
    .map((f) => {
      const votes = db.votes.filter((v) => v.forecastId === f.id);
      const counts = f.options.map((o) => ({ o, n: votes.filter((v) => v.optionId === o.id).length }));
      const lead = counts.sort((a, b) => b.n - a.n)[0];
      return {
        forecastId: f.id,
        question: f.question,
        leadingOption: lead?.o.label ?? "—",
        leadingPct: votes.length ? Math.round((lead.n / votes.length) * 100) : 0,
        votes: votes.length,
        status: effectiveForecastStatus(f, now),
      };
    });

  const divergence: string[] = [];
  for (const s of sentiment) {
    if (s.status === "open" && /^yes$/i.test(s.leadingOption) && s.leadingPct >= 60 && risk === "high") {
      divergence.push(`Community is optimistic (${s.leadingPct}% Yes) on “${s.question}” while schedule risk is high.`);
    }
    if (s.status === "open" && /^no$/i.test(s.leadingOption) && s.leadingPct >= 60 && risk === "low") {
      divergence.push(`Community is skeptical (${s.leadingPct}% No) on “${s.question}” although the schedule looks on track.`);
    }
  }

  const recs: string[] = [];
  if (overdueList.length) recs.push(`Re-plan overdue milestone(s): ${overdueList.map((m) => m.title).join(", ")}.`);
  if (pending) recs.push(`Respond to ${pending} pending participation request(s).`);
  if (active < Math.ceil(p.maxParticipants / 3)) recs.push("Recruit more builders — participation is below a third of capacity.");
  if (coverage < 100 && deadline - now.getTime() < 7 * DAY) recs.push("Required deliverables are not yet covered by submissions and the deadline is within a week.");
  if (!p.onchain && p.plannedRewardSol > 0) recs.push("The planned reward is not linked to an on-chain escrow account yet.");
  if (!recs.length) recs.push("No blocking issues detected. Keep milestones and forecasts updated.");

  const health = Math.max(0, Math.min(100, Math.round(100 - gap * 120 - overdueList.length * 12 - (pending ? 5 : 0) + (active ? 5 : -10))));
  return {
    projectId: p.id,
    generatedAt: now.toISOString(),
    method: "Heuristic analysis of BuildProof off-chain data (participation, milestones, submissions, QuestPulse sentiment).",
    health: { score: health, label: health >= 75 ? "Healthy" : health >= 50 ? "Watch" : "At risk" },
    participation: { active, pending, teams, capacityUsed: Math.round((active / p.maxParticipants) * 100) },
    milestones: { total: p.milestones.length, done, overdue: overdueList.length, nextDue: next ? { title: next.title, dueDate: next.dueDate } : undefined },
    deadlineRisk: { daysLeft: Math.ceil((deadline - now.getTime()) / DAY), expectedProgress: Math.round(elapsed * 100), actualProgress: Math.round(actual * 100), risk },
    submissions: { total: subs.length, awaitingReview: subs.filter((s) => s.status === "submitted" || s.status === "under_review").length, coverageOfRequired: coverage },
    sentiment,
    divergence,
    recommendations: recs,
  };
}

export interface MarketResearch {
  category: string | null;
  generatedAt: string;
  method: string;
  openProjects: number;
  completionRate: number;
  avgPlannedRewardSol: number;
  skillDemand: { skill: string; projects: number; buildersWithSkill: number; gap: number }[];
  topOpportunities: { projectId: ID; title: string; plannedRewardSol: number; daysLeft: number; openSlots: number }[];
}

export function marketResearch(db: Database, category: string | null, now: Date): MarketResearch {
  const projects = db.projects.filter((p) => !category || norm(p.category) === norm(category));
  const open = projects.filter((p) => p.status === "open" || p.status === "in_progress");
  const finished = projects.filter((p) => p.status === "completed" || p.status === "cancelled");
  const completed = finished.filter((p) => p.status === "completed").length;
  const demand = new Map<string, number>();
  open.forEach((p) => p.skills.forEach((s) => demand.set(s, (demand.get(s) ?? 0) + 1)));
  const supply = (skill: string) => db.profiles.filter((pr: Profile) => pr.skills.some((s) => norm(s) === norm(skill))).length;
  const skillDemand = Array.from(demand.entries())
    .map(([skill, n]) => ({ skill, projects: n, buildersWithSkill: supply(skill), gap: n - supply(skill) }))
    .sort((a, b) => b.gap - a.gap || b.projects - a.projects)
    .slice(0, 12);
  const topOpportunities = open
    .map((p) => ({
      projectId: p.id,
      title: p.title,
      plannedRewardSol: p.plannedRewardSol,
      daysLeft: Math.ceil((new Date(p.deadline).getTime() - now.getTime()) / DAY),
      openSlots: Math.max(0, p.maxParticipants - db.memberships.filter((m) => m.projectId === p.id && m.status === "active" && m.role !== "owner").length),
    }))
    .filter((o) => o.daysLeft > 0 && o.openSlots > 0)
    .sort((a, b) => b.plannedRewardSol - a.plannedRewardSol)
    .slice(0, 5);
  return {
    category,
    generatedAt: now.toISOString(),
    method: "Aggregate statistics over BuildProof off-chain marketplace data. Planned rewards are owner-stated, not verified escrow.",
    openProjects: open.length,
    completionRate: finished.length ? Math.round((completed / finished.length) * 100) : 0,
    avgPlannedRewardSol: open.length ? Math.round((open.reduce((s, p) => s + p.plannedRewardSol, 0) / open.length) * 100) / 100 : 0,
    skillDemand,
    topOpportunities,
  };
}
