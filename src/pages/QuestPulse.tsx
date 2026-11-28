import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Radio, Search, Plus, Target, Users, Vote, CheckCircle2, BarChart3 } from "lucide-react";
import type { ForecastStatus } from "@shared/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useData } from "@/lib/data/DataProvider";
import { EmptyState } from "@/components/bp/primitives";
import { DailyBars, optColor } from "@/components/bp/charts";
import { CreateForecastDialog, ForecastTile } from "@/components/bp/project/QuestPulse";
import { pulseByProject, questPulseStats, votesPerDay } from "@/lib/questpulse";
import { cn } from "@/lib/utils";

const FILTERS: { id: "all" | ForecastStatus; label: string }[] = [
  { id: "open", label: "Open" },
  { id: "closed", label: "Awaiting result" },
  { id: "resolved", label: "Resolved" },
  { id: "all", label: "All" },
];

export default function QuestPulsePage() {
  const { state, loading, actorId } = useData();
  const [params, setParams] = useSearchParams();
  const status = (params.get("status") as "all" | ForecastStatus) || "open";
  const [q, setQ] = useState("");
  const [projectId, setProjectId] = useState(params.get("project") ?? "all");
  const [pickProject, setPickProject] = useState(false);
  const [createFor, setCreateFor] = useState<string | null>(null);

  const stats = useMemo(() => (state ? questPulseStats(state.forecasts, state.tallies) : null), [state]);
  const daily = useMemo(() => (state ? votesPerDay(state.forecasts, state.tallies, 14) : []), [state]);
  const byProject = useMemo(() => (state ? pulseByProject(state) : []), [state]);
  const moderated = useMemo(() => state?.projects.filter((p) => actorId && (p.ownerId === actorId || p.moderatorIds.includes(actorId)) && p.status !== "cancelled") ?? [], [state, actorId]);

  const list = useMemo(() => {
    if (!state) return [];
    const needle = q.trim().toLowerCase();
    return state.forecasts
      .filter((f) => status === "all" || f.status === status)
      .filter((f) => projectId === "all" || f.projectId === projectId)
      .filter((f) => !needle || f.question.toLowerCase().includes(needle))
      .sort((a, b) => (status === "open" ? a.closesAt.localeCompare(b.closesAt) : b.createdAt.localeCompare(a.createdAt)));
  }, [state, status, projectId, q]);

  if (loading || !state || !stats)
    return (
      <div className="space-y-6">
        <Skeleton className="h-10 w-64" />
        <div className="grid gap-4 sm:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-24 rounded-2xl" />
          ))}
        </div>
        <Skeleton className="h-72 rounded-2xl" />
      </div>
    );

  const createProject = state.projects.find((p) => p.id === createFor);
  const weekVotes = daily.slice(-7).reduce((s, d) => s + d.votes, 0);
  const prevWeek = daily.slice(-14, -7).reduce((s, d) => s + d.votes, 0);

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2.5 text-3xl font-semibold tracking-tight">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-pulse/15 text-pulse">
              <Radio className="h-5 w-5" aria-hidden />
            </span>
            QuestPulse
          </h1>
          <p className="mt-1.5 text-muted-foreground">Community forecasts on BuildProof projects. Free, off-chain votes: opinion, not proof.</p>
        </div>
        {moderated.length > 0 && (
          <Button onClick={() => (moderated.length === 1 ? setCreateFor(moderated[0].id) : setPickProject(true))} className="gap-1.5">
            <Plus className="h-4 w-4" /> New forecast
          </Button>
        )}
      </header>

      <section aria-label="Overview" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi icon={Target} label="Open forecasts" value={stats.open} sub={`${stats.total} total`} />
        <Kpi icon={Vote} label="Votes, last 7 days" value={weekVotes} sub={prevWeek || weekVotes ? `${weekVotes >= prevWeek ? "+" : "−"}${Math.abs(weekVotes - prevWeek)} vs previous week` : "No votes yet"} />
        <Kpi icon={Users} label="Votes per forecast" value={stats.avgVotesPerForecast} sub={`${stats.votes} votes in all`} />
        <Kpi
          icon={CheckCircle2}
          label="Community accuracy"
          value={stats.accuracy.pct === null ? "—" : `${stats.accuracy.pct}%`}
          sub={stats.accuracy.scored ? `${stats.accuracy.correct} of ${stats.accuracy.scored} resolved called right` : "Shows after the first resolution"}
        />
      </section>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <section className="glass rounded-2xl p-5" aria-labelledby="daily-title">
          <div className="mb-3 flex items-baseline justify-between gap-2">
            <h2 id="daily-title" className="text-base font-semibold">
              Votes per day
            </h2>
            <span className="text-xs text-muted-foreground">Last 14 days, all projects</span>
          </div>
          <DailyBars data={daily} label="Votes per day" />
        </section>

        <section className="glass rounded-2xl p-5" aria-labelledby="proj-title">
          <div className="mb-3 flex items-baseline justify-between gap-2">
            <h2 id="proj-title" className="text-base font-semibold">
              Sentiment by project
            </h2>
            <span className="text-xs text-muted-foreground">Avg. “Yes” on open forecasts</span>
          </div>
          {byProject.length === 0 ? (
            <p className="text-sm text-muted-foreground">No forecasts yet.</p>
          ) : (
            <ul className="space-y-3.5">
              {byProject.slice(0, 6).map((p) => (
                <li key={p.project.id}>
                  <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
                    <Link to={`/projects/${p.project.id}?tab=questpulse`} className="min-w-0 truncate font-medium hover:underline underline-offset-4">
                      {p.project.title}
                    </Link>
                    <span className="shrink-0 tabular-nums">{p.yesShare === null ? <span className="text-muted-foreground">no votes</span> : `${p.yesShare}%`}</span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-foreground/[0.07]" role="img" aria-label={p.yesShare === null ? "No votes" : `${p.yesShare}% yes`}>
                    {p.yesShare !== null && <div className="h-full rounded-full transition-[width] duration-500 ease-smooth" style={{ width: `${Math.max(2, p.yesShare)}%`, background: optColor(0) }} />}
                  </div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    {p.open} open · {p.votes} votes
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section aria-labelledby="list-title" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="list-title" className="text-lg font-semibold">
            Forecasts
          </h2>
          <div role="tablist" aria-label="Filter by status" className="glass flex max-w-full overflow-x-auto whitespace-nowrap rounded-full p-1">
            {FILTERS.map((f) => {
              const n = f.id === "all" ? stats.total : stats[f.id as "open" | "closed" | "resolved"];
              return (
                <button
                  key={f.id}
                  role="tab"
                  aria-selected={status === f.id}
                  onClick={() => setParams((p) => { const n = new URLSearchParams(p); if (f.id === "open") n.delete("status"); else n.set("status", f.id); return n; }, { replace: true })}
                  className={cn("shrink-0 rounded-full px-3 py-1.5 text-sm transition-colors duration-base", status === f.id ? "bg-card font-medium text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}
                >
                  {f.label} <span className="tabular-nums text-muted-foreground">{n}</span>
                </button>
              );
            })}
          </div>
        </div>
        <div className="flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search questions" className="pl-9" aria-label="Search forecasts" />
          </div>
          <Select value={projectId} onValueChange={setProjectId}>
            <SelectTrigger className="sm:w-64" aria-label="Project">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All projects</SelectItem>
              {state.projects
                .filter((p) => state.forecasts.some((f) => f.projectId === p.id))
                .map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.title}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        </div>

        {list.length === 0 ? (
          <EmptyState icon={BarChart3} title={status === "open" ? "No open forecasts" : "Nothing here yet"}>
            {moderated.length ? "Ask the community whether a milestone will land on time." : "Project owners and moderators open forecasts from their projects."}
          </EmptyState>
        ) : (
          <ul className="grid gap-3 md:grid-cols-2">
            {list.map((f) => (
              <ForecastTile key={f.id} f={f} state={state} />
            ))}
          </ul>
        )}
      </section>

      <Dialog open={pickProject} onOpenChange={setPickProject}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Which project?</DialogTitle>
            <DialogDescription>Forecasts belong to a project you own or moderate.</DialogDescription>
          </DialogHeader>
          <ul className="space-y-1.5">
            {moderated.map((p) => (
              <li key={p.id}>
                <button
                  className="w-full rounded-xl border px-3 py-2.5 text-left text-sm transition-colors duration-base hover:border-foreground/25 hover:bg-foreground/[0.03]"
                  onClick={() => {
                    setPickProject(false);
                    setCreateFor(p.id);
                  }}
                >
                  {p.title}
                </button>
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
      {createProject && <CreateForecastDialog open={!!createFor} onOpenChange={(o) => !o && setCreateFor(null)} project={createProject} state={state} />}
    </div>
  );
}

function Kpi({ icon: Icon, label, value, sub }: { icon: typeof Target; label: string; value: React.ReactNode; sub: string }) {
  return (
    <div className="glass rounded-2xl p-4">
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Icon className="h-3.5 w-3.5" aria-hidden /> {label}
      </div>
      <div className="mt-1.5 text-2xl font-semibold tabular-nums tracking-tight">{value}</div>
      <div className="mt-0.5 truncate text-xs text-muted-foreground">{sub}</div>
    </div>
  );
}
