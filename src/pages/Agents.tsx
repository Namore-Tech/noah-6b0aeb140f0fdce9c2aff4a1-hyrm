import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { Compass, Wand2, Receipt, ClipboardCheck, ClipboardList, Loader2, CheckCircle2, XCircle, MinusCircle, ShieldAlert, Check, CalendarClock, Users, Coins } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useData } from "@/lib/data/DataProvider";
import { EmptyState, ProvenanceBadge, TxLink } from "@/components/bp/primitives";
import { ProjectReviewAgent } from "@/components/bp/ProjectReview";
import { scoutProjects, draftMilestones, type ProjectAnalysis, type MarketResearch } from "@shared/agents";
import { daysLeft, fmtDate, participantCount } from "@/lib/selectors";
import { API_URL } from "@/lib/config";
import { amountToUnits, fetchCatalog, formatAmount, pay, probe, walletKitSigner, X402Error, type Catalog } from "@/lib/x402/client";
import type { PaymentRequired, PaymentRequirements } from "@x402/core/types";

const AGENT_TABS = ["scout", "project-review", "milestones", "research", "review"];

export default function Agents() {
  const [params, setParams] = useSearchParams();
  const tab = AGENT_TABS.includes(params.get("agent") ?? "") ? params.get("agent")! : "scout";
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Agents</h1>
        <p className="mt-1 max-w-2xl text-muted-foreground">Find work, plan milestones, buy research. Rule-based helpers run free; research is paid over x402.</p>
      </div>
      <Tabs
        value={tab}
        onValueChange={(v) => {
          const next = new URLSearchParams(params);
          next.set("agent", v);
          if (v !== "project-review") next.delete("project");
          setParams(next, { replace: true });
        }}
      >
        <TabsList className="h-auto flex-wrap">
          <TabsTrigger value="scout" className="gap-1.5">
            <Compass className="h-4 w-4" /> Project Scout
          </TabsTrigger>
          <TabsTrigger value="project-review" className="gap-1.5">
            <ClipboardList className="h-4 w-4" /> Project Review
          </TabsTrigger>
          <TabsTrigger value="milestones" className="gap-1.5">
            <Wand2 className="h-4 w-4" /> Milestone Assistant
          </TabsTrigger>
          <TabsTrigger value="research" className="gap-1.5">
            <Receipt className="h-4 w-4" /> Paid Research
          </TabsTrigger>
          <TabsTrigger value="review" className="gap-1.5">
            <ClipboardCheck className="h-4 w-4" /> Submission Review
          </TabsTrigger>
        </TabsList>
        <div className="mt-6">
          <TabsContent value="scout">
            <Scout />
          </TabsContent>
          <TabsContent value="project-review">
            <ProjectReviewAgent initialProjectId={params.get("project")} />
          </TabsContent>
          <TabsContent value="milestones">
            <MilestoneAssistant />
          </TabsContent>
          <TabsContent value="research">
            <ResearchAgent />
          </TabsContent>
          <TabsContent value="review">
            <div className="max-w-2xl space-y-3 glass rounded-2xl p-5 text-sm">
              <p>
                The Submission Review Assistant runs on each submission for the project owner: open a project you own, go to <span className="font-medium">Submissions</span>, and choose <span className="font-medium">Run review assistant</span>.
              </p>
              <p className="text-muted-foreground">
                It compares the deliverables a submission claims against the project's required deliverables, checks the wording and link types, and prepares a rubric. It doesn't open or run the linked work. The owner always makes the decision.
              </p>
            </div>
          </TabsContent>
        </div>
      </Tabs>
    </div>
  );
}

function Scout() {
  const { state, me } = useData();
  const [skills, setSkills] = useState("");
  useEffect(() => {
    if (me?.skills.length && !skills) setSkills(me.skills.join(", "));
  }, [me]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = skills.split(",").map((s) => s.trim()).filter(Boolean);
  const matches = useMemo(() => (state && list.length ? scoutProjects(state, list, { now: new Date(), excludeProfileId: me?.id }) : []), [state, skills, me]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="space-y-5">
      <div className="max-w-xl space-y-1.5">
        <Label htmlFor="scout-skills">Your skills</Label>
        <Input id="scout-skills" value={skills} onChange={(e) => setSkills(e.target.value)} placeholder="Rust, Anchor, React" />
        <p className="text-xs text-muted-foreground">Ranked by skills, time left and open slots. Excludes projects you're already in.</p>
      </div>
      {!list.length ? (
        <EmptyState icon={Compass} title="Add a few skills to get matches" />
      ) : matches.length === 0 ? (
        <EmptyState icon={Compass} title="No open projects match right now" />
      ) : (
        <ol className="space-y-3">
          {matches.map((m) => {
            const days = daysLeft(m.project.deadline);
            const slots = Math.max(0, m.project.maxParticipants - participantCount(state!, m.project.id));
            return (
              <li key={m.project.id} className="glass lift rounded-2xl p-5">
                <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4">
                  <div className="min-w-0">
                    <Link to={`/projects/${m.project.id}`} className="font-semibold hover:underline underline-offset-4">
                      {m.project.title}
                    </Link>
                    <p className="mt-0.5 line-clamp-1 text-sm text-muted-foreground">{m.project.summary}</p>
                  </div>
                  <ScoreRing value={m.score} />
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {m.matchedSkills.map((sk) => (
                    <span key={sk} className="chip bg-ok/10 text-ok">
                      <Check className="h-3 w-3" aria-hidden /> {sk}
                    </span>
                  ))}
                  {m.missingSkills.map((sk) => (
                    <span key={sk} className="chip text-muted-foreground" title="Skill gap">
                      {sk}
                    </span>
                  ))}
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <CalendarClock className="h-3.5 w-3.5" aria-hidden /> {days}d left
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Users className="h-3.5 w-3.5" aria-hidden /> {slots ? `${slots} open slot${slots > 1 ? "s" : ""}` : "Full"}
                    {m.project.participation === "restricted" && slots ? " · approval" : ""}
                  </span>
                  {m.project.plannedRewardSol > 0 && (
                    <span className="inline-flex items-center gap-1.5" title="Owner-stated; check on-chain funding on the project">
                      <Coins className="h-3.5 w-3.5 text-brand" aria-hidden /> {m.project.plannedRewardSol} SOL planned
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

function MilestoneAssistant() {
  const { state, actorId, run } = useData();
  const owned = state?.projects.filter((p) => p.ownerId === actorId && p.status !== "completed" && p.status !== "cancelled") ?? [];
  const [pid, setPid] = useState("");
  const project = owned.find((p) => p.id === pid) ?? owned[0];
  const drafts = useMemo(() => (project ? draftMilestones(project, { now: new Date() }) : []), [project]);

  if (!actorId) return <EmptyState icon={Wand2} title="Connect your wallet to plan milestones for your projects" />;
  if (!owned.length) return <EmptyState icon={Wand2} title="You don't own an active project" action={<Button asChild><Link to="/projects/new">Publish a project</Link></Button>}>The Milestone Assistant drafts milestones and forecast questions for projects you own.</EmptyState>;

  return (
    <div className="space-y-5">
      <div className="max-w-md space-y-1.5">
        <Label>Project</Label>
        <Select value={project?.id} onValueChange={setPid}>
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {owned.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.title}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">Template-based: one measurable milestone per deliverable, spaced evenly up to the deadline, each with a draft forecast question and resolution criteria.</p>
      </div>
      <ol className="space-y-3">
        {drafts.map((d, i) => (
          <li key={i} className="glass rounded-2xl p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="font-semibold">{d.title}</h3>
                <p className="text-xs text-muted-foreground">Due {fmtDate(d.dueDate)}</p>
                <p className="mt-1 text-sm">{d.description}</p>
              </div>
              <Button size="sm" variant="outline" onClick={() => run("addMilestone", { projectId: project!.id, title: d.title.slice(0, 120), description: d.description.slice(0, 600), dueDate: d.dueDate }, { success: "Milestone added" })}>
                Add milestone
              </Button>
            </div>
            <div className="mt-3 rounded-lg border border-pulse/25 bg-pulse/5 p-3 text-sm">
              <p className="font-medium">{d.forecast.question}</p>
              <p className="mt-1 text-muted-foreground">{d.forecast.resolutionCriteria}</p>
              <p className="mt-1 text-xs text-muted-foreground">Add the milestone first, then create this forecast from the project's QuestPulse tab using “Draft”.</p>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

// ------------------------------------------------------------------ Paid research (x402)

type StepStatus = "queued" | "probing" | "awaiting_approval" | "paying" | "done" | "skipped" | "failed";
interface Step {
  id: string;
  label: string;
  url: string;
  status: StepStatus;
  price?: string;
  priceUnits?: number | null;
  tx?: string;
  note?: string;
  data?: unknown;
}

function ResearchAgent() {
  const { state, authToken } = useData();
  const { publicKey, signTransaction } = useWallet();
  const { setVisible } = useWalletModal();
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [catalogErr, setCatalogErr] = useState<string | null>(null);
  const [perCall, setPerCall] = useState("0.25");
  const [budget, setBudget] = useState("1.00");
  const [spent, setSpent] = useState(0);
  const [pickAnalysis, setPickAnalysis] = useState(true);
  const [pickMarket, setPickMarket] = useState(false);
  const [projectId, setProjectId] = useState("");
  const [category, setCategory] = useState("all");
  const [steps, setSteps] = useState<Step[]>([]);
  const [running, setRunning] = useState(false);
  const [approval, setApproval] = useState<{ step: Step; req: PaymentRequirements; pr: PaymentRequired; resolve: (ok: boolean) => void } | null>(null);
  const spentRef = useRef(0);

  useEffect(() => {
    fetchCatalog().then(setCatalog, (e) => setCatalogErr(e.message));
  }, []);

  const projects = state?.projects ?? [];
  const categories = Array.from(new Set(projects.map((p) => p.category)));
  const pid = projectId || projects[0]?.id || "";

  function update(id: string, patch: Partial<Step>) {
    setSteps((s) => s.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  }

  async function runAgent() {
    if (!publicKey || !signTransaction) return;
    const plan: Step[] = [];
    if (pickAnalysis && pid) plan.push({ id: "pa", label: `Project analysis: ${projects.find((p) => p.id === pid)?.title}`, url: `${API_URL}/api/paid/project-analysis?projectId=${encodeURIComponent(pid)}`, status: "queued" });
    if (pickMarket) plan.push({ id: "mr", label: `Market research: ${category === "all" ? "all categories" : category}`, url: `${API_URL}/api/paid/market-research${category === "all" ? "" : `?category=${encodeURIComponent(category)}`}`, status: "queued" });
    setSteps(plan);
    setRunning(true);
    const signer = walletKitSigner(publicKey, signTransaction as any);
    const maxPer = Number(perCall);
    const maxTotal = Number(budget);

    for (const step of plan) {
      try {
        update(step.id, { status: "probing" });
        const res = await probe(step.url, authToken);
        if (res.kind === "free") {
          update(step.id, { status: "done", data: res.data, note: "No payment was required." });
          continue;
        }
        const price = formatAmount(res.requirement.amount, res.requirement.asset);
        const units = amountToUnits(res.requirement.amount, res.requirement.asset);
        update(step.id, { price, priceUnits: units });
        if (units === null) {
          update(step.id, { status: "skipped", note: "Unknown payment asset; can't check it against your limits." });
          continue;
        }
        if (units > maxPer) {
          update(step.id, { status: "skipped", note: `Price ${price} is above your per-request limit.` });
          continue;
        }
        if (spentRef.current + units > maxTotal) {
          update(step.id, { status: "skipped", note: `Paying ${price} would exceed your session budget.` });
          continue;
        }
        update(step.id, { status: "awaiting_approval" });
        const ok = await new Promise<boolean>((resolve) => setApproval({ step: { ...step, price }, req: res.requirement, pr: res.paymentRequired, resolve }));
        setApproval(null);
        if (!ok) {
          update(step.id, { status: "skipped", note: "You declined this payment." });
          continue;
        }
        update(step.id, { status: "paying" });
        const paid = await pay(step.url, res.paymentRequired, signer, authToken);
        if (paid.settlement?.success) {
          spentRef.current += units;
          setSpent(spentRef.current);
        }
        update(step.id, { status: "done", data: paid.data, tx: paid.settlement?.transaction || undefined, note: paid.settlement?.success ? `Paid ${price}, settled on-chain.` : "Delivered, but no settlement confirmation header was returned." });
      } catch (e: any) {
        const err = e instanceof X402Error ? e : null;
        update(step.id, { status: err?.code === "rejected" ? "skipped" : "failed", note: e?.message ?? "Failed" });
        if (err?.code === "not_configured" || err?.code === "no_api") break;
      }
    }
    setRunning(false);
  }

  if (!API_URL)
    return (
      <EmptyState icon={Receipt} title="Paid research needs the BuildProof API">
        x402 payments are verified and settled by the API server. Start it with <code className="font-mono text-xs">npm run dev:api</code> and set <code className="font-mono text-xs">VITE_API_URL</code>. Demo mode never simulates payments.
      </EmptyState>
    );

  return (
    <div className="grid gap-8 lg:grid-cols-[360px_1fr]">
      <div className="space-y-5">
        <div className="glass rounded-2xl p-4 text-sm">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-medium">x402 configuration</span>
            <ProvenanceBadge kind="x402" />
          </div>
          {catalogErr ? (
            <p className="text-destructive">{catalogErr}</p>
          ) : !catalog ? (
            <p className="text-muted-foreground">Loading…</p>
          ) : catalog.enabled ? (
            <dl className="grid grid-cols-[90px_1fr] gap-y-1 text-xs">
              <dt className="text-muted-foreground">Network</dt>
              <dd className="font-mono">{catalog.network === "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1" ? "Solana devnet" : catalog.network}</dd>
              <dt className="text-muted-foreground">Pay to</dt>
              <dd className="truncate font-mono">{catalog.payTo}</dd>
              <dt className="text-muted-foreground">Facilitator</dt>
              <dd className="truncate">{catalog.facilitator}</dd>
            </dl>
          ) : (
            <p className="flex gap-2 text-pulse">
              <ShieldAlert className="h-4 w-4 shrink-0" /> Paid resources are disabled on this server. Missing: {catalog.missing.join(", ")}.
            </p>
          )}
        </div>

        <fieldset className="space-y-3">
          <legend className="mb-1 font-semibold">Resources</legend>
          {catalog?.resources.map((r) => (
            <div key={r.id} className="rounded-xl border border-foreground/10 p-3 text-sm">
              <label className="flex items-start gap-2">
                <Checkbox checked={r.id === "project-analysis" ? pickAnalysis : pickMarket} onCheckedChange={(v) => (r.id === "project-analysis" ? setPickAnalysis(!!v) : setPickMarket(!!v))} className="mt-0.5" />
                <span>
                  <span className="font-medium">{r.id === "project-analysis" ? "Project analysis" : "Market research"}</span> <span className="text-x402">{r.price}</span>
                  <span className="block text-xs text-muted-foreground">{r.description}</span>
                </span>
              </label>
              {r.id === "project-analysis" && pickAnalysis && (
                <Select value={pid} onValueChange={setProjectId}>
                  <SelectTrigger className="mt-2" aria-label="Project to analyze">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {projects.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.title}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              {r.id === "market-research" && pickMarket && (
                <Select value={category} onValueChange={setCategory}>
                  <SelectTrigger className="mt-2" aria-label="Category">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All categories</SelectItem>
                    {categories.map((c) => (
                      <SelectItem key={c} value={c}>
                        {c}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
          ))}
        </fieldset>

        <fieldset className="grid grid-cols-2 gap-3">
          <legend className="col-span-2 mb-1 font-semibold">Spending limits (USDC)</legend>
          <div className="space-y-1.5">
            <Label htmlFor="lim-call">Per request</Label>
            <Input id="lim-call" type="number" min="0" step="0.01" value={perCall} onChange={(e) => setPerCall(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="lim-total">Session budget</Label>
            <Input id="lim-total" type="number" min="0" step="0.01" value={budget} onChange={(e) => setBudget(e.target.value)} />
          </div>
          <p className="col-span-2 text-xs text-muted-foreground">
            Spent this session: {spent.toFixed(2)} USDC. Requests above a limit are skipped without asking. Every payment still needs your approval and a wallet signature.
          </p>
        </fieldset>

        {!publicKey ? (
          <Button onClick={() => setVisible(true)} className="w-full">
            Connect wallet to pay
          </Button>
        ) : (
          <Button onClick={runAgent} disabled={running || !catalog?.enabled || (!pickAnalysis && !pickMarket)} className="w-full">
            {running ? "Running…" : "Run research agent"}
          </Button>
        )}
        <p className="text-xs text-muted-foreground">x402 payments buy reports from this API. They never fund project escrow or change on-chain marketplace state.</p>
      </div>

      <div className="space-y-4">
        <h2 className="text-lg font-semibold">Report</h2>
        {steps.length === 0 ? (
          <EmptyState icon={Receipt} title="No resources used yet">
            Choose resources and limits, then run the agent. Each resource used appears here with its cost and settlement transaction.
          </EmptyState>
        ) : (
          steps.map((s) => <StepCard key={s.id} step={s} />)
        )}
        {steps.some((s) => s.tx) && (
          <p className="text-sm text-muted-foreground">
            Receipts are stored by the server. See them in the <Link to="/ledger" className="underline underline-offset-4">Ledger</Link>.
          </p>
        )}
      </div>

      <Dialog open={!!approval} onOpenChange={(o) => !o && approval?.resolve(false)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Approve x402 payment</DialogTitle>
            <DialogDescription>Your wallet will ask you to sign a token transfer. Nothing is charged unless the server delivers the resource and settles the payment.</DialogDescription>
          </DialogHeader>
          {approval && (
            <dl className="grid grid-cols-[110px_1fr] gap-y-2 text-sm">
              <dt className="text-muted-foreground">Resource</dt>
              <dd>{approval.pr.resource?.description || approval.step.label}</dd>
              <dt className="text-muted-foreground">URL</dt>
              <dd className="break-all font-mono text-xs">{approval.pr.resource?.url ?? approval.step.url}</dd>
              <dt className="text-muted-foreground">Price</dt>
              <dd className="text-base font-semibold text-x402">{formatAmount(approval.req.amount, approval.req.asset)}</dd>
              <dt className="text-muted-foreground">Network</dt>
              <dd>{approval.req.network}</dd>
              <dt className="text-muted-foreground">Recipient</dt>
              <dd className="break-all font-mono text-xs">{approval.req.payTo}</dd>
              <dt className="text-muted-foreground">Scheme</dt>
              <dd>{approval.req.scheme}</dd>
            </dl>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => approval?.resolve(false)}>
              Decline
            </Button>
            <Button onClick={() => approval?.resolve(true)}>Approve and sign</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function StepCard({ step: s }: { step: Step }) {
  const icon =
    s.status === "done" ? <CheckCircle2 className="h-5 w-5 text-ok" /> : s.status === "failed" ? <XCircle className="h-5 w-5 text-destructive" /> : s.status === "skipped" ? <MinusCircle className="h-5 w-5 text-muted-foreground" /> : <Loader2 className="h-5 w-5 animate-spin" />;
  const label: Record<StepStatus, string> = { queued: "Queued", probing: "Checking price…", awaiting_approval: "Waiting for your approval", paying: "Paying and fetching…", done: "Done", skipped: "Skipped", failed: "Failed" };
  return (
    <article className="glass rounded-2xl p-5">
      <div className="flex flex-wrap items-center gap-3">
        {icon}
        <h3 className="min-w-0 flex-1 font-medium">{s.label}</h3>
        {s.price && <span className="text-sm text-x402">{s.price}</span>}
        <span className="text-sm text-muted-foreground">{label[s.status]}</span>
      </div>
      {s.note && <p className="mt-2 text-sm text-muted-foreground">{s.note}</p>}
      {s.tx && (
        <p className="mt-1 text-sm">
          Settlement: <TxLink sig={s.tx} />
        </p>
      )}
      {s.status === "done" && s.data != null && <ReportView data={s.data} />}
    </article>
  );
}

function ReportView({ data }: { data: unknown }) {
  const d = data as Partial<ProjectAnalysis & MarketResearch>;
  if ("health" in d && d.health) {
    const a = d as ProjectAnalysis;
    return (
      <div className="mt-4 space-y-3 border-t pt-4 text-sm">
        <div className="flex flex-wrap gap-6">
          <div>
            <div className="text-muted-foreground">Health</div>
            <div className="text-2xl font-semibold tracking-tight">
              {a.health.score} <span className="text-base font-medium text-muted-foreground">{a.health.label}</span>
            </div>
          </div>
          <div>
            <div className="text-muted-foreground">Schedule risk</div>
            <div className="text-2xl font-semibold tracking-tight capitalize">{a.deadlineRisk.risk}</div>
            <div className="text-xs text-muted-foreground">
              {a.deadlineRisk.actualProgress}% done vs {a.deadlineRisk.expectedProgress}% expected
            </div>
          </div>
          <div>
            <div className="text-muted-foreground">Required deliverables submitted</div>
            <div className="text-2xl font-semibold tracking-tight">{a.submissions.coverageOfRequired}%</div>
          </div>
        </div>
        {a.narrative && <p className="rounded-xl bg-foreground/[0.04] p-3">{a.narrative}</p>}
        {a.divergence.length > 0 && (
          <ul className="list-disc pl-5 text-pulse">
            {a.divergence.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        )}
        <div>
          <p className="font-medium">Recommendations</p>
          <ul className="list-disc pl-5">
            {a.recommendations.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>
        <p className="text-xs text-muted-foreground">{a.method}</p>
      </div>
    );
  }
  if ("skillDemand" in d && d.skillDemand) {
    const m = d as MarketResearch;
    return (
      <div className="mt-4 space-y-3 border-t pt-4 text-sm">
        <p>
          {m.openProjects} open projects · {m.completionRate}% completion rate · {m.avgPlannedRewardSol} SOL average planned reward
        </p>
        <table className="w-full text-left text-sm">
          <thead className="text-muted-foreground">
            <tr>
              <th className="py-1 font-normal">Skill</th>
              <th className="py-1 font-normal">Projects needing it</th>
              <th className="py-1 font-normal">Builders with it</th>
            </tr>
          </thead>
          <tbody>
            {m.skillDemand.map((s) => (
              <tr key={s.skill} className="border-t">
                <td className="py-1.5">{s.skill}</td>
                <td>{s.projects}</td>
                <td>{s.buildersWithSkill}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="text-xs text-muted-foreground">{m.method}</p>
      </div>
    );
  }
  return <pre className="mt-4 overflow-auto rounded-xl bg-foreground/[0.04] p-3 text-xs">{JSON.stringify(data, null, 2)}</pre>;
}

/** Compact match-score ring (0–100). */
function ScoreRing({ value }: { value: number }) {
  const r = 18;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative h-12 w-12 shrink-0" role="img" aria-label={`Match score ${value} of 100`} title="Match score: 65% skills, 20% time left, 15% open slots">
      <svg viewBox="0 0 44 44" className="h-12 w-12 -rotate-90">
        <circle cx="22" cy="22" r={r} fill="none" stroke="hsl(var(--foreground) / 0.08)" strokeWidth="4" />
        <circle cx="22" cy="22" r={r} fill="none" stroke="hsl(var(--brand))" strokeWidth="4" strokeLinecap="round" strokeDasharray={`${(value / 100) * c} ${c}`} className="transition-[stroke-dasharray] duration-slow ease-smooth" />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-sm font-semibold tabular-nums">{value}</span>
    </div>
  );
}
