import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Radio, Clock, Trophy, Vote, Lock, Unlock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useData } from "@/lib/data/DataProvider";
import { EmptyState } from "@/components/bp/primitives";
import { LinesChart, optColor } from "@/components/bp/charts";
import { ForecastCard, ForecastTile } from "@/components/bp/project/QuestPulse";
import { leadingOption, optionSeries, timeLeft } from "@/lib/questpulse";
import { fmtDateTime } from "@/lib/selectors";

export default function ForecastDetail() {
  const { id } = useParams();
  const { state, loading } = useData();

  if (loading || !state)
    return (
      <div className="space-y-4">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-64 w-full rounded-2xl" />
        <Skeleton className="h-72 w-full rounded-2xl" />
      </div>
    );

  const f = state.forecasts.find((x) => x.id === id);
  const project = f ? state.projects.find((p) => p.id === f.projectId) : undefined;
  if (!f || !project)
    return (
      <EmptyState icon={Radio} title="Forecast not found" action={<Button asChild><Link to="/questpulse">All forecasts</Link></Button>}>
        It may have been removed, or the link is wrong.
      </EmptyState>
    );

  const t = state.tallies[f.id];
  const total = t?.total ?? 0;
  const lead = leadingOption(f, t);
  const sorted = f.options.map((o, i) => ({ o, i, n: t?.counts[o.id] ?? 0, pct: t?.percentages[o.id] ?? 0 })).sort((a, b) => b.n - a.n);
  const margin = sorted.length > 1 && total ? Math.round((sorted[0].pct - sorted[1].pct) * 10) / 10 : null;
  const { dates, series } = optionSeries(f, t);
  const related = state.forecasts.filter((x) => x.projectId === project.id && x.id !== f.id).slice(0, 4);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <Link to="/questpulse" className="inline-flex items-center gap-1.5 text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" /> QuestPulse
        </Link>
        <span className="text-muted-foreground">/</span>
        <Link to={`/projects/${project.id}`} className="truncate font-medium hover:underline underline-offset-4">
          {project.title}
        </Link>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
        <ForecastCard forecast={f} project={project} state={state} onPage />

        <aside className="grid grid-cols-2 gap-3 self-start lg:grid-cols-1" aria-label="Forecast stats">
          <Fact icon={Vote} label="Votes" value={total} />
          <Fact
            icon={Trophy}
            label={f.status === "resolved" ? "Community leaned" : "Leading"}
            value={lead ? (lead.tie ? "Tied" : `${lead.option.label} · ${lead.pct}%`) : "No votes yet"}
            sub={margin !== null && lead && !lead.tie ? `${margin} pt margin` : undefined}
          />
          <Fact icon={Clock} label={f.status === "open" ? "Closes" : "Closed"} value={f.status === "open" ? timeLeft(f.closesAt) : fmtDateTime(f.closedAt ?? f.closesAt)} sub={f.status === "open" ? fmtDateTime(f.closesAt) : undefined} />
          <Fact icon={f.allowVoteChange ? Unlock : Lock} label="Vote changes" value={f.allowVoteChange ? "Allowed until close" : "Final once cast"} />
        </aside>
      </div>

      <section className="glass rounded-2xl p-5" aria-labelledby="trend-title">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="trend-title" className="text-base font-semibold">
            Vote trend
          </h2>
          <span className="text-xs text-muted-foreground">Cumulative votes per option, by day</span>
        </div>
        {total === 0 ? (
          <p className="py-10 text-center text-sm text-muted-foreground">The trend appears after the first vote.</p>
        ) : (
          <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_220px]">
            <LinesChart dates={dates} series={series} label={`Cumulative votes per option for: ${f.question}`} />
            <ul className="space-y-3 self-center" aria-label="Current split">
              {sorted.map(({ o, i, n, pct }) => (
                <li key={o.id}>
                  <div className="mb-1 flex items-baseline justify-between text-sm">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full" style={{ background: optColor(i) }} aria-hidden />
                      {o.label}
                    </span>
                    <span className="tabular-nums">
                      <span className="font-semibold">{pct}%</span> <span className="text-muted-foreground">· {n}</span>
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-foreground/[0.07]">
                    <div className="h-full rounded-full transition-[width] duration-500 ease-smooth" style={{ width: `${Math.max(pct ? 2 : 0, pct)}%`, background: optColor(i) }} />
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {related.length > 0 && (
        <section aria-labelledby="rel-title" className="space-y-3">
          <h2 id="rel-title" className="text-base font-semibold">
            More on {project.title}
          </h2>
          <ul className="grid gap-3 md:grid-cols-2">
            {related.map((x) => (
              <ForecastTile key={x.id} f={x} state={state} hideProject />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Fact({ icon: Icon, label, value, sub }: { icon: typeof Vote; label: string; value: React.ReactNode; sub?: string }) {
  return (
    <div className="glass rounded-2xl p-4">
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Icon className="h-3.5 w-3.5" aria-hidden /> {label}
      </div>
      <div className="mt-1 text-lg font-semibold tabular-nums leading-snug">{value}</div>
      {sub && <div className="text-xs text-muted-foreground">{sub}</div>}
    </div>
  );
}
