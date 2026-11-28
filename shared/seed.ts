/**
 * DEMO CONTENT. Every profile here is a demo persona (id prefix "demo:", isDemo=true) and every
 * project is flagged isDemo. The UI shows a "Demo" badge on all of it. None of these people or
 * projects are real. Seeding goes through the normal domain commands so it obeys every rule.
 */
import type { Database } from "./types";
import { emptyDatabase, runCommand, type CommandName, type Ctx } from "./domain";
import { sha256Hex } from "./sha256";

const DAY = 86_400_000;

export function createDemoDatabase(now = new Date(), newId: () => string = () => crypto.randomUUID()): Database {
  let db = emptyDatabase();
  // Seed in the "past" so activity and vote timelines have some history.
  const t0 = now.getTime() - 9 * DAY;
  let clock = t0;
  const run = (actor: string, name: CommandName, input: unknown, advanceHours = 3): any => {
    clock += advanceHours * 3_600_000;
    const ctx: Ctx = { db, actorId: actor, now: new Date(Math.min(clock, now.getTime())), newId };
    const out = runCommand(name, ctx, input);
    db = out.db;
    return out.result;
  };
  // Every project needs a brief document; demo projects get a generated Markdown brief stored inline.
  const withBrief = (actor: string, input: any) => {
    const text = [
      `# ${input.title}`,
      "",
      input.summary,
      "",
      "## Problem",
      input.problem,
      "",
      "## Scope",
      input.description,
      "",
      "## Goals",
      ...input.goals.map((g: string) => `- ${g}`),
      "",
      "## Deliverables",
      ...input.deliverables.map((d: any) => `- ${d.title}${d.required ? " (required)" : ""}: ${d.description}`),
      "",
      "_Demo content: this brief was generated for a demo project._",
      "",
    ].join("\n");
    const name = `${input.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}-brief.md`;
    const doc = run(actor, "registerDocument", { name, size: new TextEncoder().encode(text).length, sha256: sha256Hex(text) }, 0);
    db.documents.find((d) => d.id === doc.id)!.inline = text;
    return { ...input, documentIds: [doc.id] };
  };
  const at = (days: number) => new Date(now.getTime() + days * DAY).toISOString();

  const personas = [
    { id: "demo:amara", username: "demo.amara", displayName: "Amara (demo)", bio: "Demo persona — product owner who funds small tooling projects for DAO treasuries.", skills: ["Product", "Tokenomics", "Research"], githubUrl: "https://github.com/" },
    { id: "demo:kenji", username: "demo.kenji", displayName: "Kenji (demo)", bio: "Demo persona — Rust and Anchor developer focused on program security.", skills: ["Rust", "Anchor", "Security", "Solana"], githubUrl: "https://github.com/" },
    { id: "demo:lucia", username: "demo.lucia", displayName: "Lucía (demo)", bio: "Demo persona — frontend engineer, React and design systems.", skills: ["React", "TypeScript", "UI Design", "Tailwind"], portfolioUrl: "https://example.com/" },
    { id: "demo:tunde", username: "demo.tunde", displayName: "Tunde (demo)", bio: "Demo persona — data engineer building indexers and dashboards.", skills: ["Indexing", "SQL", "Python", "Solana"], githubUrl: "https://github.com/" },
    { id: "demo:mei", username: "demo.mei", displayName: "Mei (demo)", bio: "Demo persona — technical writer and DevRel.", skills: ["Docs", "DevRel", "TypeScript"] },
    { id: "demo:omar", username: "demo.omar", displayName: "Omar (demo)", bio: "Demo persona — community member who follows and forecasts projects.", skills: ["Community", "QA"] },
  ];
  for (const p of personas) run(p.id, "upsertProfile", p, 0);

  // ---- Project 1: open, active team, forecasts
  const p1 = run("demo:amara", "createProject", withBrief("demo:amara", {
    title: "Treasury Pulse — DAO spend dashboard",
    summary: "An open-source dashboard that shows where a Solana DAO's treasury goes, week by week.",
    description:
      "Build a lightweight web dashboard that ingests a DAO treasury's transaction history on Solana devnet/mainnet and turns it into clear weekly spend reports, category breakdowns and runway estimates. It should be embeddable in a DAO's forum.",
    problem: "DAO members cannot easily see how treasury funds are spent; existing explorers show raw transactions, not budgets.",
    goals: ["Index treasury transfers for any wallet", "Categorize spend with editable rules", "Publish an embeddable weekly report"],
    deliverables: [
      { title: "Indexer service", description: "Fetch and store transfers for a treasury address, with backfill.", required: true },
      { title: "Dashboard UI", description: "Responsive React UI with weekly charts and category breakdown.", required: true },
      { title: "Embed widget", description: "Iframe/script embed for forums.", required: false },
      { title: "Documentation", description: "Setup guide and architecture notes.", required: true },
    ],
    skills: ["React", "TypeScript", "Indexing", "Solana"],
    category: "Analytics",
    deadline: at(18),
    participation: "open",
    maxParticipants: 6,
    plannedRewardSol: 4,
    links: { github: "https://github.com/", docs: "https://docs.solana.com/" },
    milestones: [
      { title: "Indexer MVP", description: "Backfill and live-sync transfers for one treasury", dueDate: at(-2) },
      { title: "Dashboard MVP", description: "Weekly spend chart and category table", dueDate: at(6) },
      { title: "Embed + docs", description: "Embeddable widget and setup docs", dueDate: at(15) },
    ],
  })).id as string;

  run("demo:kenji", "joinProject", { projectId: p1, contribution: "Indexer service and data model" });
  run("demo:tunde", "joinProject", { projectId: p1, contribution: "Transfer categorization rules" });
  const team1 = run("demo:kenji", "createTeam", { projectId: p1, name: "Ledger Lions", description: "Indexer + data layer" }).id as string;
  run("demo:kenji", "inviteCollaborator", { projectId: p1, teamId: team1, username: "demo.lucia", role: "builder", contribution: "Dashboard UI" });
  const inv = (db.memberships.find((m) => m.profileId === "demo:lucia" && m.projectId === p1)!).id;
  run("demo:lucia", "respondInvite", { membershipId: inv, accept: true });
  const tundeM = db.memberships.find((m) => m.profileId === "demo:tunde" && m.projectId === p1)!;
  run("demo:tunde", "updateContribution", { membershipId: tundeM.id, contribution: "Categorization rules engine and SQL views for weekly reports" });

  const proj1 = db.projects.find((p) => p.id === p1)!;
  run("demo:amara", "updateMilestone", { projectId: p1, milestoneId: proj1.milestones[0].id, status: "done", contributorIds: ["demo:kenji", "demo:tunde"] });
  run("demo:kenji", "updateMilestone", { projectId: p1, milestoneId: proj1.milestones[1].id, status: "in_progress", contributorIds: ["demo:lucia"] });
  run("demo:amara", "setProjectStatus", { projectId: p1, status: "in_progress" });

  const f1 = run("demo:amara", "createForecast", {
    projectId: p1,
    question: "Will Treasury Pulse deliver its Dashboard MVP before the milestone due date?",
    description: "Community sentiment on the Dashboard MVP milestone.",
    closesAt: at(5),
    allowVoteChange: true,
    milestoneId: proj1.milestones[1].id,
    resolutionCriteria: "Resolves YES if the owner marks the “Dashboard MVP” milestone done, with a public demo link, on or before its due date. Otherwise NO.",
  }).id as string;
  const f1o = db.forecasts.find((f) => f.id === f1)!.options;
  run("demo:omar", "castVote", { forecastId: f1, optionId: f1o[0].id }, 10);
  run("demo:mei", "castVote", { forecastId: f1, optionId: f1o[0].id }, 14);
  run("demo:tunde", "castVote", { forecastId: f1, optionId: f1o[1].id }, 20);
  run("demo:kenji", "castVote", { forecastId: f1, optionId: f1o[0].id }, 8);

  // Resolved forecast (history)
  const f0 = run("demo:amara", "createForecast", {
    projectId: p1,
    question: "Will the indexer backfill a full treasury history this week?",
    closesAt: new Date(Math.min(clock + 2 * DAY, now.getTime() - DAY)).toISOString(),
    allowVoteChange: false,
    milestoneId: proj1.milestones[0].id,
    resolutionCriteria: "YES if a public run shows complete backfill of the demo treasury address by the closing time.",
  }, -100).id as string;
  const f0o = db.forecasts.find((f) => f.id === f0)!.options;
  run("demo:omar", "castVote", { forecastId: f0, optionId: f0o[1].id }, 1);
  run("demo:lucia", "castVote", { forecastId: f0, optionId: f0o[0].id }, 1);
  run("demo:mei", "castVote", { forecastId: f0, optionId: f0o[0].id }, 1);
  clock = Math.max(clock, new Date(db.forecasts.find((f) => f.id === f0)!.closesAt).getTime() + 3_600_000);
  run("demo:amara", "resolveForecast", { forecastId: f0, optionId: f0o[0].id, note: "Backfill run completed and was posted in the project README (demo)." }, 1);

  // ---- Project 2: restricted, pending request, submission
  const p2 = run("demo:kenji", "createProject", withBrief("demo:kenji", {
    title: "Anchor Audit Checklist CLI",
    summary: "A CLI that runs a security checklist against Anchor programs and outputs a review report.",
    description:
      "Create a command-line tool that statically checks Anchor programs for common pitfalls (missing signer checks, unchecked accounts, unsafe arithmetic, PDA seed collisions) and produces a Markdown report a human reviewer can work through.",
    problem: "Small teams ship Anchor programs without a structured review; known pitfalls slip through.",
    goals: ["Detect 10+ common Anchor pitfalls", "Generate a reviewer-friendly report", "Run in CI"],
    deliverables: [
      { title: "CLI tool", description: "Installable CLI that scans a program workspace.", required: true },
      { title: "Rule set", description: "At least 10 documented rules with tests.", required: true },
      { title: "CI example", description: "GitHub Action example.", required: false },
    ],
    skills: ["Rust", "Anchor", "Security"],
    category: "Developer Tools",
    deadline: at(25),
    participation: "restricted",
    maxParticipants: 3,
    plannedRewardSol: 6,
    links: { github: "https://github.com/" },
    milestones: [
      { title: "Rule engine", description: "Parser + first 5 rules", dueDate: at(10) },
      { title: "Report + CI", description: "Markdown report and CI example", dueDate: at(22) },
    ],
  })).id as string;
  run("demo:mei", "joinProject", { projectId: p2, message: "I can write rule docs and the report template.", contribution: "Docs and report template" });
  const meiReq = db.memberships.find((m) => m.profileId === "demo:mei" && m.projectId === p2)!;
  run("demo:kenji", "decideRequest", { membershipId: meiReq.id, approve: true });
  run("demo:tunde", "joinProject", { projectId: p2, message: "Happy to help with CI.", contribution: "CI integration" });
  const p2proj = db.projects.find((p) => p.id === p2)!;
  run("demo:mei", "createSubmission", {
    projectId: p2,
    title: "Rule documentation draft",
    description: "Draft documentation for the first 6 rules with examples of vulnerable and fixed code, plus the report template.",
    deliverableIds: [p2proj.deliverables[1].id],
    links: ["https://example.com/demo-submission"],
  });
  run("demo:kenji", "createForecast", {
    projectId: p2,
    question: "Will the rule engine ship with at least 5 rules by its milestone date?",
    closesAt: at(9),
    allowVoteChange: true,
    milestoneId: p2proj.milestones[0].id,
    resolutionCriteria: "YES if the repository contains a tagged release with 5 or more passing rule tests on or before the Rule engine due date.",
  });

  // ---- Project 3: open, early, no team yet
  const p3 = run("demo:lucia", "createProject", withBrief("demo:lucia", {
    title: "Proof-of-Build badges",
    summary: "Shareable badges that prove a builder shipped a project, linked to verifiable submissions.",
    description:
      "Design and build an embeddable badge that a builder can add to their GitHub README or portfolio. The badge links back to the BuildProof submission and shows status (submitted, accepted, winner).",
    problem: "Builders have no portable, verifiable way to show the work they've shipped on community projects.",
    goals: ["Badge design system", "Badge rendering endpoint", "README embed docs"],
    deliverables: [
      { title: "Badge designs", description: "SVG badges for each status, light and dark.", required: true },
      { title: "Render endpoint", description: "Endpoint that renders a badge for a submission ID.", required: true },
    ],
    skills: ["UI Design", "TypeScript", "SVG"],
    category: "Design",
    deadline: at(30),
    participation: "open",
    maxParticipants: 4,
    plannedRewardSol: 1.5,
    links: {},
    milestones: [{ title: "Badge designs", description: "All statuses designed", dueDate: at(12) }],
  })).id as string;
  run("demo:omar", "follow", { projectId: p3 });
  run("demo:omar", "follow", { projectId: p1 });

  db.activities.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return db;
}
