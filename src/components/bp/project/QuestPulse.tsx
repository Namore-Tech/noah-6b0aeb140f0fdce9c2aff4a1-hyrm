import { useState } from "react";
import { CheckCircle2, Clock, Gavel, Lock, Megaphone, Plus, Radio, Ban, LineChart as LineIcon, Wand2 } from "lucide-react";
import type { Forecast, Project, PublicState } from "@shared/types";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useData } from "@/lib/data/DataProvider";
import { EmptyState, PersonName, ProvenanceBadge } from "../primitives";
import { fmtDateTime, forecastsOf, profileById, timeAgo } from "@/lib/selectors";
import { draftMilestones } from "@shared/agents";
import { cn } from "@/lib/utils";

const OPTION_COLORS = ["hsl(var(--pulse))", "hsl(var(--x402))", "hsl(var(--chain))", "hsl(var(--destructive))", "hsl(var(--ok))", "hsl(var(--muted-foreground))"];

function toLocalInput(d: Date) {
  const off = d.getTimezoneOffset();
  return new Date(d.getTime() - off * 60_000).toISOString().slice(0, 16);
}

export function QuestPulseSection({ project, state }: { project: Project; state: PublicState }) {
  const { actorId } = useData();
  const [creating, setCreating] = useState(false);
  const forecasts = forecastsOf(state, project.id);
  const canModerate = !!actorId && (project.ownerId === actorId || project.moderatorIds.includes(actorId));
  const open = forecasts.filter((f) => f.status === "open");
  const past = forecasts.filter((f) => f.status !== "open");

  return (
    <section aria-labelledby="qp-title" className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="max-w-2xl">
          <h2 id="qp-title" className="flex items-center gap-2 text-xl font-bold">
            <Radio className="h-5 w-5 text-pulse" aria-hidden /> QuestPulse
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Community forecasts on this project's progress. Voting is free and off-chain, with no wallet transaction. Results show community opinion, not verified truth. Each forecast is resolved by a named resolver against its written criteria.
          </p>
        </div>
        {canModerate && project.status !== "cancelled" && (
          <Button onClick={() => setCreating(true)} className="gap-1.5">
            <Plus className="h-4 w-4" /> New forecast
          </Button>
        )}
      </div>

      {forecasts.length === 0 ? (
        <EmptyState icon={Radio} title="No forecasts yet" action={canModerate ? <Button onClick={() => setCreating(true)}>Create the first forecast</Button> : undefined}>
          {canModerate ? "Ask the community whether a milestone or the MVP will land on time." : "The project owner or a moderator can open forecasts about this project's milestones."}
        </EmptyState>
      ) : (
        <div className="space-y-4">
          {open.map((f) => (
            <ForecastCard key={f.id} forecast={f} project={project} state={state} />
          ))}
          {past.length > 0 && (
            <>
              <h3 className="pt-2 text-base font-medium text-muted-foreground">Closed and resolved</h3>
              {past.map((f) => (
                <ForecastCard key={f.id} forecast={f} project={project} state={state} />
              ))}
            </>
          )}
        </div>
      )}
      <CreateForecastDialog open={creating} onOpenChange={setCreating} project={project} state={state} />
    </section>
  );
}

function StatusChip({ f }: { f: Forecast }) {
  const map = {
    open: { icon: Clock, text: `Closes ${fmtDateTime(f.closesAt)}`, cls: "text-pulse" },
    closed: { icon: Lock, text: `Voting closed ${fmtDateTime(f.closedAt ?? f.closesAt)}, awaiting resolution`, cls: "text-muted-foreground" },
    resolved: { icon: CheckCircle2, text: "Resolved", cls: "text-ok" },
    cancelled: { icon: Ban, text: "Cancelled", cls: "text-destructive" },
  } as const;
  const s = map[f.status];
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-xs", s.cls)}>
      <s.icon className="h-3.5 w-3.5" aria-hidden /> {s.text}
    </span>
  );
}

export function ForecastCard({ forecast: f, project, state, compact }: { forecast: Forecast; project: Project; state: PublicState; compact?: boolean }) {
  const { actorId, me, run } = useData();
  const [showTrend, setShowTrend] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [resolving, setResolving] = useState(false);
  const [updateText, setUpdateText] = useState("");
  const tally = state.tallies[f.id];
  const myVote = state.myVotes[f.id];
  const canModerate = !!actorId && (project.ownerId === actorId || project.moderatorIds.includes(actorId));
  const canResolve = !!actorId && (actorId === f.resolverId || project.ownerId === actorId);
  const milestone = project.milestones.find((m) => m.id === f.milestoneId);
  const isOpen = f.status === "open";
  const leading = f.options.slice().sort((a, b) => (tally?.counts[b.id] ?? 0) - (tally?.counts[a.id] ?? 0))[0];

  async function vote(optionId: string) {
    setBusy(optionId);
    // Off-chain: goes to the BuildProof data adapter only. No Solana program call, no wallet transaction.
    await run("castVote", { forecastId: f.id, optionId }, { success: myVote ? "Vote changed" : "Vote recorded" });
    setBusy(null);
  }

  return (
    <article className={cn("rounded-xl border bg-card", isOpen ? "border-pulse/30" : "", compact ? "p-4" : "p-5")}>
      <div className="flex flex-wrap items-center gap-2">
        <ProvenanceBadge kind="pulse" />
        <StatusChip f={f} />
        {milestone && <span className="text-xs text-muted-foreground">· Milestone: {milestone.title}</span>}
      </div>
      <h3 className="mt-2 font-display text-lg font-bold leading-snug">{f.question}</h3>
      {f.description && !compact && <p className="mt-1 text-sm text-muted-foreground">{f.description}</p>}

      {f.status === "resolved" && f.result && (
        <div className="mt-4 rounded-lg border border-ok/30 bg-ok/10 p-3 text-sm">
          <p className="font-medium text-ok">Final result: {f.options.find((o) => o.id === f.result!.optionId)?.label}</p>
          <p className="mt-1">{f.result.note}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Resolved by <PersonName profile={profileById(state, f.result.resolvedBy)} fallbackId={f.result.resolvedBy} /> · {fmtDateTime(f.result.resolvedAt)}
            {tally?.total ? ` · Community leaned ${leading?.label} (${tally.percentages[leading?.id ?? ""]}%)` : ""}
          </p>
        </div>
      )}

      <div className="mt-4 space-y-2.5" role="list" aria-label="Community sentiment">
        {f.options.map((o, i) => {
          const pct = tally?.percentages[o.id] ?? 0;
          const count = tally?.counts[o.id] ?? 0;
          const mine = myVote?.optionId === o.id;
          const winner = f.result?.optionId === o.id;
          return (
            <div key={o.id} role="listitem" className="flex items-center gap-3">
              <div className="min-w-0 flex-1">
                <div className="mb-1 flex items-baseline justify-between gap-2 text-sm">
                  <span className={cn("font-medium", winner && "text-ok")}>
                    {o.label}
                    {mine && <span className="ml-2 rounded bg-pulse/15 px-1.5 py-0.5 text-[11px] font-medium text-pulse">Your vote</span>}
                  </span>
                  <span className="tabular-nums text-muted-foreground">
                    <span className="font-display text-base font-bold text-foreground">{pct}%</span> · {count}
                  </span>
                </div>
                <div className="lane-track h-2.5">
                  <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${Math.max(pct ? 2 : 0, pct)}%`, background: OPTION_COLORS[i % OPTION_COLORS.length] }} />
                </div>
              </div>
              {isOpen && me && (!myVote || (f.allowVoteChange && !mine)) && (
                <Button size="sm" variant={mine ? "secondary" : "outline"} disabled={!!busy} onClick={() => vote(o.id)} className="w-24 shrink-0">
                  {busy === o.id ? "Saving…" : myVote ? "Switch" : "Vote"}
                </Button>
              )}
              {isOpen && me && mine && <span className="w-24 shrink-0 text-center text-xs text-muted-foreground">{f.allowVoteChange ? "Selected" : "Locked in"}</span>}
            </div>
          );
        })}
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>
          {tally?.total ?? 0} vote{tally?.total === 1 ? "" : "s"} · {f.allowVoteChange ? "votes can change until close" : "votes are final"}
          {isOpen && !actorId && " · connect a wallet to vote"}
          {isOpen && actorId && !me && " · create a profile to vote"}
        </span>
        {!compact && (tally?.total ?? 0) > 0 && (
          <button className="inline-flex items-center gap-1 hover:text-foreground" onClick={() => setShowTrend((s) => !s)} aria-expanded={showTrend}>
            <LineIcon className="h-3.5 w-3.5" /> {showTrend ? "Hide trend" : "Show trend"}
          </button>
        )}
      </div>

      {showTrend && !compact && tally && <TrendChart forecast={f} timeline={tally.timeline} />}

      {!compact && (
        <details className="mt-4 rounded-lg bg-secondary/60 p-3 text-sm">
          <summary className="cursor-pointer font-medium">Resolution criteria and updates</summary>
          <p className="mt-2">{f.resolutionCriteria}</p>
          <p className="mt-2 text-xs text-muted-foreground">
            Resolver: <PersonName profile={profileById(state, f.resolverId)} fallbackId={f.resolverId} /> · Created by <PersonName profile={profileById(state, f.creatorId)} fallbackId={f.creatorId} /> {timeAgo(f.createdAt)}
          </p>
          {f.updates.length > 0 && (
            <ul className="mt-3 space-y-2 border-t pt-3">
              {f.updates.map((u, i) => (
                <li key={i} className="text-sm">
                  <Megaphone className="mr-1.5 inline h-3.5 w-3.5 text-muted-foreground" aria-hidden />
                  {u.text} <span className="text-xs text-muted-foreground">· {profileById(state, u.authorId)?.displayName} · {timeAgo(u.at)}</span>
                </li>
              ))}
            </ul>
          )}
          {canModerate && (f.status === "open" || f.status === "closed") && (
            <form
              className="mt-3 flex gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                if (await run("postForecastUpdate", { forecastId: f.id, text: updateText }, { success: "Update posted" })) setUpdateText("");
              }}
            >
              <Input value={updateText} onChange={(e) => setUpdateText(e.target.value)} placeholder="Post an update for forecasters" aria-label="Forecast update" />
              <Button type="submit" variant="secondary" disabled={updateText.trim().length < 3}>
                Post
              </Button>
            </form>
          )}
        </details>
      )}

      {!compact && (canModerate || canResolve) && (f.status === "open" || f.status === "closed") && (
        <div className="mt-4 flex flex-wrap gap-2 border-t pt-4">
          {canModerate && f.status === "open" && (
            <Button size="sm" variant="outline" onClick={() => run("closeForecast", { forecastId: f.id }, { success: "Voting closed" })} className="gap-1.5">
              <Lock className="h-4 w-4" /> Close voting now
            </Button>
          )}
          {canResolve && f.status === "closed" && (
            <Button size="sm" onClick={() => setResolving(true)} className="gap-1.5">
              <Gavel className="h-4 w-4" /> Resolve
            </Button>
          )}
          {canModerate && (
            <Button
              size="sm"
              variant="ghost"
              className="text-destructive hover:text-destructive"
              onClick={() => {
                const reason = window.prompt("Why are you cancelling this forecast?");
                if (reason) run("cancelForecast", { forecastId: f.id, reason }, { success: "Forecast cancelled" });
              }}
            >
              Cancel forecast
            </Button>
          )}
        </div>
      )}
      <ResolveDialog open={resolving} onOpenChange={setResolving} forecast={f} />
    </article>
  );
}

function ResolveDialog({ open, onOpenChange, forecast: f }: { open: boolean; onOpenChange: (o: boolean) => void; forecast: Forecast }) {
  const { run } = useData();
  const [optionId, setOptionId] = useState("");
  const [note, setNote] = useState("");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run("resolveForecast", { forecastId: f.id, optionId, note }, { success: "Forecast resolved" })) onOpenChange(false);
          }}
        >
          <DialogHeader>
            <DialogTitle className="font-display">Resolve forecast</DialogTitle>
            <DialogDescription>Pick the outcome that the criteria support, regardless of how the community voted.</DialogDescription>
          </DialogHeader>
          <div className="rounded-lg bg-secondary p-3 text-sm">
            <p className="font-medium">Criteria</p>
            <p className="mt-1 text-muted-foreground">{f.resolutionCriteria}</p>
          </div>
          <RadioGroup value={optionId} onValueChange={setOptionId} className="space-y-1">
            {f.options.map((o) => (
              <div key={o.id} className="flex items-center gap-2">
                <RadioGroupItem value={o.id} id={`res-${o.id}`} />
                <Label htmlFor={`res-${o.id}`}>{o.label}</Label>
              </div>
            ))}
          </RadioGroup>
          <div className="space-y-1.5">
            <Label htmlFor="res-note">Evidence</Label>
            <Textarea id="res-note" value={note} onChange={(e) => setNote(e.target.value)} rows={3} placeholder="Link or describe the evidence that meets the criteria (min. 10 characters)" />
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!optionId || note.trim().length < 10}>
              Resolve forecast
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function CreateForecastDialog({ open, onOpenChange, project, state }: { open: boolean; onOpenChange: (o: boolean) => void; project: Project; state: PublicState }) {
  const { run, actorId } = useData();
  const defaultClose = toLocalInput(new Date(Math.min(Date.now() + 3 * 86_400_000, new Date(project.deadline).getTime())));
  const [form, setForm] = useState({ question: "", description: "", options: "", closesAt: defaultClose, allowVoteChange: true, resolutionCriteria: "", resolverId: actorId ?? project.ownerId, milestoneId: "none" });
  const [saving, setSaving] = useState(false);
  const resolvers = [project.ownerId, ...project.moderatorIds];

  function draftFromMilestone(milestoneId: string) {
    const m = project.milestones.find((x) => x.id === milestoneId);
    if (!m) return;
    const [draft] = draftMilestones({ title: project.title, deadline: m.dueDate, deliverables: [{ id: m.id, title: m.title, description: m.description, required: true }] }, { now: new Date(), count: 1 });
    if (!draft) return;
    setForm((f) => ({
      ...f,
      question: `Will the team complete “${m.title}” by ${new Date(m.dueDate).toLocaleDateString(undefined, { month: "short", day: "numeric" })}?`,
      resolutionCriteria: draft.forecast.resolutionCriteria.replace(`Final delivery: ${m.title}`, m.title),
      closesAt: toLocalInput(new Date(draft.forecast.closesAt)),
    }));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    const options = form.options.trim() ? form.options.split(",").map((s) => s.trim()).filter(Boolean) : undefined;
    const ok = await run(
      "createForecast",
      {
        projectId: project.id,
        question: form.question,
        description: form.description,
        options,
        closesAt: new Date(form.closesAt).toISOString(),
        allowVoteChange: form.allowVoteChange,
        resolutionCriteria: form.resolutionCriteria,
        resolverId: form.resolverId,
        milestoneId: form.milestoneId === "none" ? undefined : form.milestoneId,
      },
      { success: "Forecast published" },
    );
    setSaving(false);
    if (ok) {
      onOpenChange(false);
      setForm((f) => ({ ...f, question: "", description: "", options: "", resolutionCriteria: "" }));
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle className="font-display">New QuestPulse forecast</DialogTitle>
            <DialogDescription>Ask a measurable question about this project. Votes are free, off-chain opinions.</DialogDescription>
          </DialogHeader>
          {project.milestones.length > 0 && (
            <div className="space-y-1.5">
              <Label>Linked milestone</Label>
              <div className="flex gap-2">
                <Select value={form.milestoneId} onValueChange={(v) => setForm((f) => ({ ...f, milestoneId: v }))}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No milestone</SelectItem>
                    {project.milestones.map((m) => (
                      <SelectItem key={m.id} value={m.id}>
                        {m.title}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button type="button" variant="outline" disabled={form.milestoneId === "none"} onClick={() => draftFromMilestone(form.milestoneId)} className="shrink-0 gap-1.5" title="Milestone Assistant: draft a question and criteria">
                  <Wand2 className="h-4 w-4" /> Draft
                </Button>
              </div>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="fc-q">Question</Label>
            <Input id="fc-q" value={form.question} onChange={(e) => setForm((f) => ({ ...f, question: e.target.value }))} placeholder="Will this project deliver its MVP before the deadline?" required minLength={10} maxLength={200} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="fc-d">Context (optional)</Label>
            <Textarea id="fc-d" rows={2} value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} maxLength={1000} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="fc-o">Options</Label>
            <Input id="fc-o" value={form.options} onChange={(e) => setForm((f) => ({ ...f, options: e.target.value }))} placeholder="Yes, No" />
            <p className="text-xs text-muted-foreground">Leave empty for Yes/No, or list 2–6 comma-separated options.</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="fc-c">Resolution criteria</Label>
            <Textarea id="fc-c" rows={3} value={form.resolutionCriteria} onChange={(e) => setForm((f) => ({ ...f, resolutionCriteria: e.target.value }))} placeholder="Resolves YES if… Otherwise NO." required minLength={20} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="fc-close">Voting closes</Label>
              <Input id="fc-close" type="datetime-local" value={form.closesAt} onChange={(e) => setForm((f) => ({ ...f, closesAt: e.target.value }))} required />
            </div>
            <div className="space-y-1.5">
              <Label>Resolver</Label>
              <Select value={form.resolverId} onValueChange={(v) => setForm((f) => ({ ...f, resolverId: v }))}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {resolvers.map((id) => (
                    <SelectItem key={id} value={id}>
                      {profileById(state, id)?.displayName ?? id.slice(0, 6)}
                      {id === project.ownerId ? " (owner)" : " (moderator)"}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Switch id="fc-change" checked={form.allowVoteChange} onCheckedChange={(v) => setForm((f) => ({ ...f, allowVoteChange: v }))} />
            <Label htmlFor="fc-change">Let voters change their vote before close</Label>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Publishing…" : "Publish forecast"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Stacked cumulative votes over time (plain SVG, no chart dependency). */
function TrendChart({ forecast: f, timeline }: { forecast: Forecast; timeline: { date: string; counts: Record<string, number> }[] }) {
  const W = 600;
  const H = 150;
  const pad = { l: 28, r: 8, t: 8, b: 20 };
  const pts = timeline.length === 1 ? [timeline[0], timeline[0]] : timeline;
  const max = Math.max(1, ...pts.map((p) => f.options.reduce((s, o) => s + (p.counts[o.id] ?? 0), 0)));
  const x = (i: number) => pad.l + (i / (pts.length - 1)) * (W - pad.l - pad.r);
  const y = (v: number) => H - pad.b - (v / max) * (H - pad.t - pad.b);
  const layers = f.options.map((o, oi) => {
    const lower = pts.map((p) => f.options.slice(0, oi).reduce((s, q) => s + (p.counts[q.id] ?? 0), 0));
    const upper = pts.map((p, i) => lower[i] + (p.counts[o.id] ?? 0));
    const top = upper.map((v, i) => `${x(i)},${y(v)}`).join(" L ");
    const bottom = lower.map((v, i) => `${x(i)},${y(v)}`).reverse().join(" L ");
    return { o, d: `M ${top} L ${bottom} Z`, line: `M ${top}`, color: OPTION_COLORS[oi % OPTION_COLORS.length] };
  });
  return (
    <figure className="mt-3">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-40 w-full" role="img" aria-label="Cumulative votes per option over time">
        {[0, 0.5, 1].map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(max * t)} y2={y(max * t)} stroke="hsl(var(--border))" strokeDasharray="3 3" />
            <text x={pad.l - 6} y={y(max * t) + 4} textAnchor="end" fontSize="10" fill="hsl(var(--muted-foreground))">
              {Math.round(max * t)}
            </text>
          </g>
        ))}
        {layers.map((l) => (
          <g key={l.o.id}>
            <path d={l.d} fill={l.color} fillOpacity={0.22} />
            <path d={l.line} fill="none" stroke={l.color} strokeWidth={1.5} />
          </g>
        ))}
        <text x={pad.l} y={H - 4} fontSize="10" fill="hsl(var(--muted-foreground))">
          {timeline[0]?.date.slice(5)}
        </text>
        <text x={W - pad.r} y={H - 4} fontSize="10" textAnchor="end" fill="hsl(var(--muted-foreground))">
          {timeline[timeline.length - 1]?.date.slice(5)}
        </text>
      </svg>
      <figcaption className="mt-1 flex flex-wrap gap-3 text-xs text-muted-foreground">
        {layers.map((l) => (
          <span key={l.o.id} className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full" style={{ background: l.color }} /> {l.o.label}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}
