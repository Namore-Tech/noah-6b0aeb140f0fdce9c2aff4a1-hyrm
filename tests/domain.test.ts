import { describe, expect, it, beforeEach } from "vitest";
import { DomainError, emptyDatabase, runCommand, type CommandName } from "../shared/domain";
import { buildPublicState } from "../shared/view";
import { createDemoDatabase } from "../shared/seed";
import { reviewSubmission, scoutProjects, draftMilestones, analyzeProject } from "../shared/agents";
import type { Database } from "../shared/types";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
let db: Database;
let clock: number;
let n = 0;
const newId = () => `id${++n}`;

function run(actor: string | null, name: CommandName, input: unknown): any {
  const out = runCommand(name, { db, actorId: actor, now: new Date(clock), newId }, input);
  db = out.db;
  return out.result;
}
function expectCode(fn: () => unknown, code: string) {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(DomainError);
    expect((e as DomainError).code).toBe(code);
    return;
  }
  throw new Error(`expected ${code}`);
}

function baseProject(extra: Record<string, unknown> = {}) {
  return {
    title: "Test project",
    summary: "A summary that is long enough",
    description: "A description that is definitely longer than twenty chars.",
    problem: "Some real problem here",
    goals: ["Goal one"],
    deliverables: [
      { title: "Indexer service", description: "fetch transfers and store them", required: true },
      { title: "Docs", description: "setup guide", required: true },
      { title: "Extras", description: "", required: false },
    ],
    skills: ["React", "Rust"],
    category: "Tools",
    deadline: new Date(clock + 10 * DAY).toISOString(),
    participation: "open",
    maxParticipants: 2,
    plannedRewardSol: 1,
    milestones: [{ title: "MVP", description: "first", dueDate: new Date(clock + 5 * DAY).toISOString() }],
    ...extra,
  };
}

beforeEach(() => {
  db = emptyDatabase();
  clock = Date.UTC(2026, 10, 1, 12);
  for (const u of ["owner", "alice", "bob", "carol", "dave"]) run(u, "upsertProfile", { username: u, displayName: u.toUpperCase() });
});

describe("profiles", () => {
  it("requires auth and unique usernames", () => {
    expectCode(() => run(null, "upsertProfile", { username: "zed", displayName: "Zed" }), "UNAUTHENTICATED");
    expectCode(() => run("eve", "upsertProfile", { username: "alice", displayName: "Eve" }), "USERNAME_TAKEN");
    expectCode(() => run("eve", "upsertProfile", { username: "Bad Name!", displayName: "Eve" }), "INVALID_INPUT");
  });
  it("requires a profile before creating projects", () => {
    expectCode(() => run("nobody", "createProject", baseProject()), "PROFILE_REQUIRED");
  });
});

describe("participation", () => {
  it("joins open projects, prevents duplicates and enforces capacity", () => {
    const { id } = run("owner", "createProject", baseProject());
    expect(run("alice", "joinProject", { projectId: id }).status).toBe("active");
    expectCode(() => run("alice", "joinProject", { projectId: id }), "DUPLICATE_PARTICIPATION");
    expectCode(() => run("owner", "joinProject", { projectId: id }), "ALREADY_OWNER");
    run("bob", "joinProject", { projectId: id });
    expectCode(() => run("carol", "joinProject", { projectId: id }), "PROJECT_FULL");
  });

  it("restricted projects create pending requests decided only by owner/mods", () => {
    const { id } = run("owner", "createProject", baseProject({ participation: "restricted" }));
    const req = run("alice", "joinProject", { projectId: id, message: "hi" });
    expect(req.status).toBe("pending");
    expectCode(() => run("alice", "joinProject", { projectId: id }), "DUPLICATE_PARTICIPATION");
    expectCode(() => run("bob", "decideRequest", { membershipId: req.id, approve: true }), "FORBIDDEN");
    run("owner", "decideRequest", { membershipId: req.id, approve: false });
    expectCode(() => run("alice", "joinProject", { projectId: id }), "REQUEST_REJECTED");
  });

  it("teams, invites and leaving", () => {
    const { id } = run("owner", "createProject", baseProject({ maxParticipants: 5 }));
    run("alice", "joinProject", { projectId: id });
    expectCode(() => run("bob", "createTeam", { projectId: id, name: "X" }), "FORBIDDEN");
    const team = run("alice", "createTeam", { projectId: id, name: "Alpha" });
    expectCode(() => run("alice", "createTeam", { projectId: id, name: "Beta" }), "ALREADY_LEAD");
    expectCode(() => run("bob", "inviteCollaborator", { projectId: id, teamId: team.id, username: "carol" }), "FORBIDDEN");
    const inv = run("alice", "inviteCollaborator", { projectId: id, teamId: team.id, username: "carol" });
    expectCode(() => run("alice", "inviteCollaborator", { projectId: id, teamId: team.id, username: "carol" }), "DUPLICATE_PARTICIPATION");
    expectCode(() => run("bob", "respondInvite", { membershipId: inv.id, accept: true }), "FORBIDDEN");
    run("carol", "respondInvite", { membershipId: inv.id, accept: true });
    expect(db.memberships.find((m) => m.id === inv.id)!.teamId).toBe(team.id);
    expectCode(() => run("alice", "leaveProject", { projectId: id }), "LEAD_HAS_TEAM");
    run("carol", "leaveProject", { projectId: id });
    expectCode(() => run("owner", "leaveProject", { projectId: id }), "OWNER_CANNOT_LEAVE");
  });
});

describe("submissions", () => {
  it("validates participants, deliverables, links, duplicates and deadline", () => {
    const { id } = run("owner", "createProject", baseProject());
    const p = db.projects[0];
    const input = { projectId: id, title: "My work", description: "This covers the indexer service which fetch transfers.", deliverableIds: [p.deliverables[0].id], links: ["https://github.com/x/y"] };
    expectCode(() => run("alice", "createSubmission", input), "FORBIDDEN");
    run("alice", "joinProject", { projectId: id });
    expectCode(() => run("alice", "createSubmission", { ...input, links: ["javascript:alert(1)"] }), "INVALID_INPUT");
    expectCode(() => run("alice", "createSubmission", { ...input, deliverableIds: ["nope"] }), "INVALID_INPUT");
    const s = run("alice", "createSubmission", input);
    expectCode(() => run("alice", "createSubmission", input), "DUPLICATE_SUBMISSION");
    expectCode(() => run("alice", "reviewSubmission", { submissionId: s.id, status: "winner" }), "FORBIDDEN");
    run("owner", "reviewSubmission", { submissionId: s.id, status: "winner" });
    clock += 11 * DAY;
    expectCode(() => run("alice", "createSubmission", input), "DEADLINE_PASSED");
  });
});

describe("QuestPulse forecasts", () => {
  let projectId: string;
  beforeEach(() => {
    projectId = run("owner", "createProject", baseProject({ maxParticipants: 5 })).id;
    run("alice", "joinProject", { projectId });
  });
  const fc = (extra: Record<string, unknown> = {}) => ({
    projectId,
    question: "Will the MVP ship before the deadline?",
    closesAt: new Date(clock + 2 * DAY).toISOString(),
    resolutionCriteria: "YES if MVP milestone is marked done with a demo link.",
    ...extra,
  });

  it("only owner/moderators create forecasts; criteria and close time validated", () => {
    expectCode(() => run("alice", "createForecast", fc()), "FORBIDDEN");
    expectCode(() => run("owner", "createForecast", fc({ resolutionCriteria: "short" })), "INVALID_INPUT");
    expectCode(() => run("owner", "createForecast", fc({ closesAt: new Date(clock - 1000).toISOString() })), "INVALID_INPUT");
    run("owner", "updateProject", { projectId, patch: { moderatorIds: ["alice"] } });
    const f = run("alice", "createForecast", fc());
    expect(db.forecasts.find((x) => x.id === f.id)!.options.map((o) => o.label)).toEqual(["Yes", "No"]);
  });

  it("votes: duplicate prevention, change rules, closing time, privacy", () => {
    const f = run("owner", "createForecast", fc({ allowVoteChange: true }));
    const [yes, no] = db.forecasts[0].options;
    expectCode(() => run(null, "castVote", { forecastId: f.id, optionId: yes.id }), "UNAUTHENTICATED");
    run("bob", "castVote", { forecastId: f.id, optionId: yes.id });
    expectCode(() => run("bob", "castVote", { forecastId: f.id, optionId: yes.id }), "DUPLICATE_VOTE");
    expect(run("bob", "castVote", { forecastId: f.id, optionId: no.id }).changed).toBe(true);
    expect(db.votes.filter((v) => v.voterId === "bob")).toHaveLength(1);
    run("carol", "castVote", { forecastId: f.id, optionId: yes.id });

    const view = buildPublicState(db, "bob", new Date(clock));
    expect(view.tallies[f.id].total).toBe(2);
    expect(view.tallies[f.id].percentages[yes.id]).toBe(50);
    expect(view.myVotes[f.id].optionId).toBe(no.id);
    expect((view as any).votes).toBeUndefined(); // individual votes are not exposed

    clock += 3 * DAY; // past closesAt
    expectCode(() => run("dave", "castVote", { forecastId: f.id, optionId: yes.id }), "FORECAST_CLOSED");
    expect(buildPublicState(db, null, new Date(clock)).forecasts[0].status).toBe("closed");
  });

  it("locked votes cannot change", () => {
    const f = run("owner", "createForecast", fc({ allowVoteChange: false }));
    const [yes, no] = db.forecasts[0].options;
    run("bob", "castVote", { forecastId: f.id, optionId: yes.id });
    expectCode(() => run("bob", "castVote", { forecastId: f.id, optionId: no.id }), "VOTE_LOCKED");
  });

  it("close and resolve need authorization, closed state and a note", () => {
    const f = run("owner", "createForecast", fc());
    const [yes] = db.forecasts[0].options;
    expectCode(() => run("owner", "resolveForecast", { forecastId: f.id, optionId: yes.id, note: "Milestone done with demo" }), "STILL_OPEN");
    expectCode(() => run("alice", "closeForecast", { forecastId: f.id }), "FORBIDDEN");
    run("owner", "closeForecast", { forecastId: f.id });
    expectCode(() => run("bob", "castVote", { forecastId: f.id, optionId: yes.id }), "FORECAST_CLOSED");
    expectCode(() => run("alice", "resolveForecast", { forecastId: f.id, optionId: yes.id, note: "Milestone done with demo" }), "FORBIDDEN");
    expectCode(() => run("owner", "resolveForecast", { forecastId: f.id, optionId: yes.id, note: "short" }), "INVALID_INPUT");
    run("owner", "resolveForecast", { forecastId: f.id, optionId: yes.id, note: "Milestone done with demo link" });
    expect(db.forecasts[0].result?.optionId).toBe(yes.id);
    expectCode(() => run("owner", "resolveForecast", { forecastId: f.id, optionId: yes.id, note: "again, again" }), "INVALID_STATE");
  });

  it("failed commands leave the database untouched", () => {
    const before = JSON.stringify(db);
    expectCode(() => run("alice", "createForecast", fc()), "FORBIDDEN");
    expect(JSON.stringify(db)).toBe(before);
  });
});

describe("demo seed + agents", () => {
  it("seed obeys all domain rules and is fully labeled demo", () => {
    const seeded = createDemoDatabase(new Date(clock), newId);
    expect(seeded.projects.length).toBeGreaterThanOrEqual(3);
    expect(seeded.profiles.every((p) => p.isDemo && p.id.startsWith("demo:"))).toBe(true);
    expect(seeded.projects.every((p) => p.isDemo)).toBe(true);
  });

  it("scout ranks by skills; review flags missing deliverables; milestone drafts stay before deadline", () => {
    const seeded = createDemoDatabase(new Date(clock), newId);
    const matches = scoutProjects(seeded, ["Rust", "Anchor", "Security"], { now: new Date(clock) });
    expect(matches[0].project.title).toMatch(/Anchor/);
    const p = seeded.projects.find((x) => x.title.includes("Anchor"))!;
    const s = seeded.submissions.find((x) => x.projectId === p.id)!;
    const rubric = reviewSubmission(p, s);
    expect(rubric.missingRequired).toContain("CLI tool");
    const drafts = draftMilestones(p, { now: new Date(clock) });
    expect(drafts.every((d) => d.dueDate <= p.deadline)).toBe(true);
    expect(analyzeProject(seeded, p.id, new Date(clock))?.health.score).toBeTypeOf("number");
  });
});
