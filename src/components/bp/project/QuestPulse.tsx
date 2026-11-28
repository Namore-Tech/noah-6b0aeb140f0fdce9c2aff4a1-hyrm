import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ShareBar, optColor } from "../charts";
import { leadingOption } from "@/lib/questpulse";
import { Check, CheckCircle2, Clock, Gavel, Lock, Megaphone, MoreHorizontal, Plus, Radio, Ban, LineChart as LineIcon, Wand2, ChevronDown } from "lucide-react";
import type { Forecast, Project, PublicState } from "@shared/types";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useData } from "@/lib/data/DataProvider";
import { EmptyState, InfoTip, PersonName } from "../primitives";
import { useConfirm } from "../ConfirmDialog";
import { daysLeft, fmtDateTime, forecastsOf, profileById, timeAgo } from "@/lib/selectors";
import { draftMilestones } from "@shared/agents";
import { cn } from "@/lib/utils";

// Option colors: validated categorical tokens (--opt-1…6), stepped separately for light and dark.
const OPTION_COLORS = [1, 2, 3, 4, 5, 6].map((i) => `hsl(var(--opt-${i}))`);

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
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-pulse/10 text-pulse">
            <Radio className="h-4 w-4" aria-hidden />
          </span>
          <h2 id="qp-title" className="text-lg font-semibold">
            QuestPulse
          </h2>
          <InfoTip>Community forecasts on this project. Free, off-chain votes with no wallet transaction. Results are opinion, not verified truth. A named resolver settles each forecast against its written criteria.</InfoTip>
        </div>
        <div className="flex items-center gap-2">
          <Button asChild variant="ghost" size="sm">
            <Link to={`/questpulse?project=${project.id}`}>All analytics</Link>
          </Button>
          {canModerate && project.status !== "cancelled" && (
            <Button onClick={() => setCreating(true)} size="sm" className="gap-1.5">
              <Plus className="h-4 w-4" /> New forecast
            </Button>
          )}
        </div>
      </div>

      {forecasts.length === 0 ? (
        <EmptyState icon={Radio} title="No forecasts yet" action={canModerate ? <Button onClick={() => setCreating(true)}>Create a forecast</Button> : undefined}>
          {canModerate ? "Ask whether a milestone will land on time." : "The owner or a moderator can open one."}
        </EmptyState>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {[...open, ...past].map((f) => (
            <ForecastTile key={f.id} f={f} state={state} hideProject />
          ))}
        </ul>
      )}
      <CreateForecastDialog open={creating} onOpenChange={setCreating} project={project} state={state} />
    </section>
  );
}

export function StatusChip({ f }: { f: Forecast }) {
  const left = daysLeft(f.closesAt);
  const map = {
    open: { icon: Clock, text: left <= 0 ? "Closes today" : `Open · ${left}d left`, cls: "bg-pulse/10 text-pulse" },
    closed: { icon: Lock, text: "Awaiting resolution", cls: "bg-foreground/[0.06] text-muted-foreground" },
    resolved: { icon: CheckCircle2, text: "Resolved", cls: "bg-ok/10 text-ok" },
    cancelled: { icon: Ban, text: "Cancelled", cls: "bg-destructive/10 text-destructive" },
  } as const;
  const s = map[f.status];
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium", s.cls)} title={f.status === "open" ? `Closes ${fmtDateTime(f.closesAt)}` : undefined}>
      <s.icon className="h-3 w-3" aria-hidden /> {s.text}
    </span>
  );
}

export function ForecastCard({ forecast: f, project, state, compact, onPage }: { forecast: Forecast; project: Project; state: PublicState; compact?: boolean; /** dedicated forecast page: details open, chart lives on the page */ onPage?: boolean }) {
  const { actorId, me, run } = useData();
  const { prompt } = useConfirm();
  const [showTrend, setShowTrend] = useState(false);
  const [showDetails, setShowDetails] = useState(!!onPage);
  const [busy, setBusy] = useState<string | null>(null);
  const [resolving, setResolving] = useState(false);
  const [updateText, setUpdateText] = useState("");
  const tally = state.tallies[f.id];
  const myVote = state.myVotes[f.id];
  const canModerate = !!actorId && (project.ownerId === actorId || project.moderatorIds.includes(actorId));
  const canResolve = !!actorId && (actorId === f.resolverId || project.ownerId === actorId);
  const milestone = project.milestones.find((m) => m.id === f.milestoneId);
  const isOpen = f.status === "open";
  const binary = f.options.length === 2;
  const total = tally?.total ?? 0;
  const leading = f.options.slice().sort((a, b) => (tally?.counts[b.id] ?? 0) - (tally?.counts[a.id] ?? 0))[0];
  const canVote = isOpen && !!me;

  async function vote(optionId: string) {
    if (myVote?.optionId === optionId || (myVote && !f.allowVoteChange)) return;
    setBusy(optionId);
    // Off-chain: goes to the BuildProof data adapter only. No Solana program call, no wallet transaction.
    await run("castVote", { forecastId: f.id, optionId }, { success: myVote ? "Vote changed" : "Vote recorded" });
    setBusy(null);
  }

  const hint = !isOpen ? null : !actorId ? "Connect a wallet to vote" : !me ? "Create a profile to vote" : myVote ? (f.allowVoteChange ? "You can change your vote until close" : "Your vote is final") : "Votes are free and off-chain";

  return (
    <article className={cn("glass rounded-2xl", compact ? "p-4" : "p-5")}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <StatusChip f={f} />
            {milestone && <span className="chip text-muted-foreground">{milestone.title}</span>}
          </div>
          <h3 className={cn("mt-2 font-semibold leading-snug", compact ? "text-sm" : "text-base")}>{f.question}</h3>
        </div>
        {!compact && (canModerate || canResolve) && (f.status === "open" || f.status === "closed") && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-label="Forecast actions">
                <MoreHorizontal className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {canModerate && f.status === "open" && (
                <DropdownMenuItem onClick={() => run("closeForecast", { forecastId: f.id }, { success: "Voting closed" })}>
                  <Lock /> Close voting now
                </DropdownMenuItem>
              )}
              {canResolve && f.status === "closed" && (
                <DropdownMenuItem onClick={() => setResolving(true)}>
                  <Gavel /> Resolve
                </DropdownMenuItem>
              )}
              {canModerate && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className="text-destructive focus:text-destructive"
                    onClick={async () => {
                      const reason = await prompt({ title: "Cancel this forecast?", description: "Voters will see your reason.", confirmLabel: "Cancel forecast", destructive: true, input: { label: "Reason", placeholder: "Why is it cancelled?", minLength: 5 } });
                      if (reason) run("cancelForecast", { forecastId: f.id, reason }, { success: "Forecast cancelled" });
                    }}
                  >
                    <Ban /> Cancel forecast
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      {f.status === "resolved" && f.result && (
        <div className="mt-4 flex gap-3 rounded-xl bg-ok/10 p-3.5">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-ok" aria-hidden />
          <div className="min-w-0 text-sm">
            <p className="font-semibold">{f.options.find((o) => o.id === f.result!.optionId)?.label}</p>
            <p className="mt-0.5 text-muted-foreground">{f.result.note}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {profileById(state, f.result.resolvedBy)?.displayName ?? "Resolver"} · {fmtDateTime(f.result.resolvedAt)}
              {total ? ` · community leaned ${leading?.label} ${tally!.percentages[leading?.id ?? ""]}%` : ""}
            </p>
          </div>
        </div>
      )}

      {binary ? (
        <div className="mt-4">
          <div className="grid grid-cols-2 gap-2.5">
            {f.options.map((o, i) => {
              const pct = tally?.percentages[o.id] ?? 0;
              const mine = myVote?.optionId === o.id;
              const won = f.result?.optionId === o.id;
              const locked = !canVote || (!!myVote && !f.allowVoteChange) || mine;
              // Solid = the outcome (resolved) or your pick (unresolved). Your losing pick gets a ring.
              const solid = f.result ? won : mine;
              return (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => vote(o.id)}
                  disabled={locked || !!busy}
                  aria-pressed={mine}
                  className={cn(
                    "group/v relative overflow-hidden rounded-xl border px-4 py-3 text-left transition-[border-color,background-color,transform] duration-base ease-smooth",
                    "disabled:cursor-default",
                    solid ? "border-brand/60 bg-brand-soft text-foreground" : "border-foreground/10 bg-card/60 enabled:hover:border-foreground/25 enabled:active:scale-[0.98]",
                    !solid && mine && "ring-2 ring-inset ring-foreground/25",
                  )}
                >
                  <span className="absolute inset-y-0 left-0 transition-[width] duration-500 ease-smooth" style={{ width: `${pct}%`, background: solid ? "hsl(var(--brand) / 0.16)" : `hsl(var(--opt-${i + 1}) / 0.13)` }} aria-hidden />
                  <span className="relative flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 font-medium">
                      {solid && <Check className="h-4 w-4 text-brand" aria-hidden />}
                      {o.label}
                    </span>
                    <span className="text-xl font-semibold tabular-nums">{busy === o.id ? "…" : `${Math.round(pct)}%`}</span>
                  </span>
                  <span className={cn("relative mt-0.5 block text-xs", "text-muted-foreground")}>
                    {tally?.counts[o.id] ?? 0} vote{(tally?.counts[o.id] ?? 0) === 1 ? "" : "s"}
                    {mine ? " · yours" : ""}
                    {won ? " · result" : ""}
                  </span>
                </button>
              );
            })}
          </div>
          {total > 0 && (
            <div className="mt-3 flex h-1.5 gap-[2px] overflow-hidden rounded-full bg-foreground/[0.06]" aria-hidden>
              {f.options.map((o, i) => (tally!.percentages[o.id] ? <span key={o.id} className="h-full transition-[width] duration-500 ease-smooth" style={{ width: `${tally!.percentages[o.id]}%`, background: OPTION_COLORS[i] }} /> : null))}
            </div>
          )}
        </div>
      ) : (
        <div className="mt-4 space-y-2" role="list" aria-label="Options">
          {f.options.map((o, i) => {
            const pct = tally?.percentages[o.id] ?? 0;
            const mine = myVote?.optionId === o.id;
            const locked = !canVote || (!!myVote && !f.allowVoteChange) || mine;
            return (
              <button
                key={o.id}
                role="listitem"
                type="button"
                onClick={() => vote(o.id)}
                disabled={locked || !!busy}
                aria-pressed={mine}
                className={cn("relative w-full overflow-hidden rounded-xl border px-3.5 py-2.5 text-left text-sm transition-colors duration-base", mine ? "border-foreground/40" : "border-foreground/10 enabled:hover:border-foreground/25")}
              >
                <span className="absolute inset-y-0 left-0 opacity-15 transition-[width] duration-500 ease-smooth" style={{ width: `${pct}%`, background: OPTION_COLORS[i % OPTION_COLORS.length] }} aria-hidden />
                <span className="relative flex justify-between gap-2">
                  <span className="flex items-center gap-1.5 font-medium">
                    {mine && <Check className="h-4 w-4" aria-hidden />}
                    {o.label}
                  </span>
                  <span className="tabular-nums text-muted-foreground">
                    <span className="font-semibold text-foreground">{Math.round(pct)}%</span> · {tally?.counts[o.id] ?? 0}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span className="font-medium text-foreground">
          {total} vote{total === 1 ? "" : "s"}
        </span>
        {hint && <span>{hint}</span>}
        {!compact && (
          <span className="ml-auto flex items-center gap-1">
            {total > 0 && !onPage && (
              <button className="inline-flex items-center gap-1 rounded-full px-2 py-1 hover:bg-foreground/[0.05] hover:text-foreground" onClick={() => setShowTrend((s) => !s)} aria-expanded={showTrend}>
                <LineIcon className="h-3.5 w-3.5" /> Trend
              </button>
            )}
            <button className="inline-flex items-center gap-1 rounded-full px-2 py-1 hover:bg-foreground/[0.05] hover:text-foreground" onClick={() => setShowDetails((s) => !s)} aria-expanded={showDetails}>
              Details <ChevronDown className={cn("h-3.5 w-3.5 transition-transform duration-base", showDetails && "rotate-180")} />
            </button>
          </span>
        )}
      </div>

      {showTrend && !compact && tally && <TrendChart forecast={f} timeline={tally.timeline} />}

      {showDetails && !compact && (
        <div className="mt-3 space-y-3 rounded-xl bg-foreground/[0.03] p-3.5 text-sm">
          {f.description && <p className="text-muted-foreground">{f.description}</p>}
          <div>
            <p className="label mb-0.5">Resolution criteria</p>
            <p>{f.resolutionCriteria}</p>
          </div>
          <p className="text-xs text-muted-foreground">
            Resolver <PersonName profile={profileById(state, f.resolverId)} fallbackId={f.resolverId} /> · closes {fmtDateTime(f.closesAt)} · created {timeAgo(f.createdAt)}
          </p>
          {f.updates.length > 0 && (
            <ul className="space-y-1.5 border-t border-foreground/[0.06] pt-3">
              {f.updates.map((u, i) => (
                <li key={i} className="flex gap-2">
                  <Megaphone className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  <span>
                    {u.text} <span className="text-xs text-muted-foreground">· {profileById(state, u.authorId)?.displayName} · {timeAgo(u.at)}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {canModerate && (f.status === "open" || f.status === "closed") && (
            <form
              className="flex gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                if (await run("postForecastUpdate", { forecastId: f.id, text: updateText }, { success: "Update posted" })) setUpdateText("");
              }}
            >
              <Input value={updateText} onChange={(e) => setUpdateText(e.target.value)} placeholder="Post an update" aria-label="Forecast update" className="h-9" />
              <Button type="submit" size="sm" variant="secondary" disabled={updateText.trim().length < 3}>
                Post
              </Button>
            </form>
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
            <DialogTitle>Resolve forecast</DialogTitle>
            <DialogDescription>Pick the outcome that the criteria support, regardless of how the community voted.</DialogDescription>
          </DialogHeader>
          <div className="rounded-xl bg-foreground/[0.04] p-3 text-sm">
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
  const resolvers = [project.ownerId, ...project.moderatorIds];
  // Default resolver: you if you're the owner/a moderator, otherwise the owner. Recomputed on open,
  // because the acting identity can change while the page stays mounted (wallet or persona switch).
  const defaultResolver = actorId && resolvers.includes(actorId) ? actorId : project.ownerId;
  const [form, setForm] = useState({ question: "", description: "", options: "", closesAt: defaultClose, allowVoteChange: true, resolutionCriteria: "", resolverId: defaultResolver, milestoneId: "none" });
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (open) setForm((f) => ({ ...f, resolverId: defaultResolver, closesAt: f.question || f.resolutionCriteria ? f.closesAt : defaultClose }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, defaultResolver]);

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
            <DialogTitle>New QuestPulse forecast</DialogTitle>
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

/** Compact forecast tile linking to its dedicated page (hub list and project tab). */
export function ForecastTile({ f, state, hideProject }: { f: Forecast; state: PublicState; hideProject?: boolean }) {
  const t = state.tallies[f.id];
  const project = state.projects.find((p) => p.id === f.projectId);
  const mine = state.myVotes[f.id];
  const lead = leadingOption(f, t);
  const result = f.result ? f.options.find((o) => o.id === f.result!.optionId) : null;
  return (
    <li>
      <Link to={`/questpulse/${f.id}`} className="glass lift group flex h-full flex-col rounded-2xl p-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusChip f={f} />
          {mine && <span className="chip bg-brand/15 text-brand">Voted</span>}
        </div>
        <h3 className="mt-2 line-clamp-2 font-semibold leading-snug">{f.question}</h3>
        {!hideProject && <p className="mt-0.5 truncate text-xs text-muted-foreground">{project?.title}</p>}
        <div className="mt-auto pt-4">
          <ShareBar options={f.options} counts={t?.counts ?? {}} total={t?.total ?? 0} />
          <div className="mt-2 flex items-center justify-between gap-2 text-xs">
            <span className="flex min-w-0 flex-wrap gap-x-3 gap-y-0.5">
              {f.options.slice(0, 3).map((o, i) => (
                <span key={o.id} className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full" style={{ background: optColor(i) }} aria-hidden />
                  {o.label} <span className="tabular-nums text-muted-foreground">{t?.percentages[o.id] ?? 0}%</span>
                </span>
              ))}
            </span>
            <span className="shrink-0 tabular-nums text-muted-foreground">{t?.total ?? 0} votes</span>
          </div>
          {result && (
            <div className="mt-2 flex items-center gap-1.5 text-xs">
              <CheckCircle2 className="h-3.5 w-3.5 text-ok" aria-hidden />
              Result: <span className="font-medium">{result.label}</span>
              {lead && !lead.tie && <span className="text-muted-foreground">· community {lead.option.id === result.id ? "called it" : `leaned ${lead.option.label}`}</span>}
            </div>
          )}
        </div>
      </Link>
    </li>
  );
}
