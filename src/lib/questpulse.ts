/**
 * QuestPulse analytics, computed from the public state only: aggregate tallies and each
 * forecast's cumulative daily timeline. Individual votes are never exposed to clients, so
 * nothing here can identify who voted for what.
 */
import type { Forecast, ForecastTally, Project, PublicState } from "@shared/types";

export const DAY = 86_400_000;

export interface QuestPulseStats {
  total: number;
  open: number;
  closed: number;
  resolved: number;
  cancelled: number;
  votes: number;
  /** Resolved forecasts where the community's leading option matched the result. */
  accuracy: { correct: number; scored: number; pct: number | null };
  avgVotesPerForecast: number;
}

export function leadingOption(f: Forecast, t?: ForecastTally) {
  if (!t || t.total === 0) return null;
  const sorted = f.options.slice().sort((a, b) => (t.counts[b.id] ?? 0) - (t.counts[a.id] ?? 0));
  const top = sorted[0];
  const tie = sorted.length > 1 && (t.counts[sorted[1].id] ?? 0) === (t.counts[top.id] ?? 0);
  return { option: top, pct: t.percentages[top.id] ?? 0, tie };
}

export function questPulseStats(forecasts: Forecast[], tallies: PublicState["tallies"]): QuestPulseStats {
  let correct = 0;
  let scored = 0;
  let votes = 0;
  for (const f of forecasts) {
    const t = tallies[f.id];
    votes += t?.total ?? 0;
    if (f.status === "resolved" && f.result) {
      const lead = leadingOption(f, t);
      if (lead && !lead.tie) {
        scored += 1;
        if (lead.option.id === f.result.optionId) correct += 1;
      }
    }
  }
  const count = (s: Forecast["status"]) => forecasts.filter((f) => f.status === s).length;
  return {
    total: forecasts.length,
    open: count("open"),
    closed: count("closed"),
    resolved: count("resolved"),
    cancelled: count("cancelled"),
    votes,
    accuracy: { correct, scored, pct: scored ? Math.round((correct / scored) * 100) : null },
    avgVotesPerForecast: forecasts.length ? Math.round((votes / forecasts.length) * 10) / 10 : 0,
  };
}

/**
 * Votes cast per day across the given forecasts, from cumulative tally timelines.
 * A vote that switches options is counted once, on the day it was last set.
 */
export function votesPerDay(forecasts: Forecast[], tallies: PublicState["tallies"], days = 14, now = new Date()): { date: string; votes: number }[] {
  const end = new Date(now.toISOString().slice(0, 10) + "T00:00:00Z").getTime();
  const buckets = new Map<string, number>();
  for (let i = days - 1; i >= 0; i--) buckets.set(new Date(end - i * DAY).toISOString().slice(0, 10), 0);
  for (const f of forecasts) {
    const tl = tallies[f.id]?.timeline ?? [];
    let prev = 0;
    for (const pt of tl) {
      const total = Object.values(pt.counts).reduce((s, n) => s + n, 0);
      const added = Math.max(0, total - prev);
      prev = total;
      if (added && buckets.has(pt.date)) buckets.set(pt.date, buckets.get(pt.date)! + added);
    }
  }
  return Array.from(buckets, ([date, votes]) => ({ date, votes }));
}

/** Cumulative votes per option for one forecast, ready for a multi-series line chart. */
export function optionSeries(f: Forecast, t?: ForecastTally) {
  const tl = t?.timeline ?? [];
  return {
    dates: tl.map((p) => p.date),
    series: f.options.map((o) => ({ id: o.id, label: o.label, values: tl.map((p) => p.counts[o.id] ?? 0) })),
  };
}

export interface ProjectPulse {
  project: Project;
  forecasts: number;
  open: number;
  votes: number;
  /** Mean share of "Yes" across this project's open binary Yes/No forecasts (null if none have votes). */
  yesShare: number | null;
}

export function pulseByProject(state: Pick<PublicState, "projects" | "forecasts" | "tallies">): ProjectPulse[] {
  return state.projects
    .map((project) => {
      const fs = state.forecasts.filter((f) => f.projectId === project.id);
      const shares: number[] = [];
      for (const f of fs) {
        const t = state.tallies[f.id];
        const yes = f.options.find((o) => /^yes$/i.test(o.label));
        if (f.status === "open" && yes && f.options.length === 2 && t?.total) shares.push(t.percentages[yes.id] ?? 0);
      }
      return {
        project,
        forecasts: fs.length,
        open: fs.filter((f) => f.status === "open").length,
        votes: fs.reduce((s, f) => s + (state.tallies[f.id]?.total ?? 0), 0),
        yesShare: shares.length ? Math.round(shares.reduce((a, b) => a + b, 0) / shares.length) : null,
      };
    })
    .filter((p) => p.forecasts > 0)
    .sort((a, b) => b.votes - a.votes);
}

export function timeLeft(iso: string, now = Date.now()): string {
  const ms = new Date(iso).getTime() - now;
  if (ms <= 0) return "closed";
  const d = Math.floor(ms / DAY);
  if (d >= 1) return `${d}d left`;
  const h = Math.floor(ms / 3_600_000);
  if (h >= 1) return `${h}h left`;
  return `${Math.max(1, Math.floor(ms / 60_000))}m left`;
}
