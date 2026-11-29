import { buildMarketView } from "./market";
import { normalizeDatabase } from "./domain";
import type { Database, Forecast, ForecastTally, ID, PublicState, Vote } from "./types";
import { effectiveForecastStatus } from "./domain";

const DAY = 86_400_000;

export function tallyForecast(f: Forecast, votes: Vote[], now: Date): ForecastTally {
  const mine = votes.filter((v) => v.forecastId === f.id);
  const counts: Record<ID, number> = {};
  f.options.forEach((o) => (counts[o.id] = 0));
  mine.forEach((v) => {
    if (v.optionId in counts) counts[v.optionId] += 1;
  });
  const total = mine.length;
  const percentages: Record<ID, number> = {};
  f.options.forEach((o) => (percentages[o.id] = total ? Math.round((counts[o.id] / total) * 1000) / 10 : 0));

  // Cumulative timeline by day, using each voter's current choice at the time it was last set.
  const start = new Date(f.createdAt).getTime();
  const endRef = effectiveForecastStatus(f, now) === "open" ? now.getTime() : new Date(f.closedAt ?? f.closesAt).getTime();
  const end = Math.max(start, Math.min(endRef, now.getTime()));
  const days = Math.min(60, Math.max(1, Math.ceil((end - start) / DAY) + 1));
  const step = Math.max(DAY, Math.ceil((end - start + 1) / days));
  const timeline: ForecastTally["timeline"] = [];
  for (let i = 0; i < days; i++) {
    const cutoff = start + step * (i + 1);
    const c: Record<ID, number> = {};
    f.options.forEach((o) => (c[o.id] = 0));
    mine.forEach((v) => {
      if (new Date(v.updatedAt).getTime() <= cutoff && v.optionId in c) c[v.optionId] += 1;
    });
    timeline.push({ date: new Date(Math.min(cutoff, end)).toISOString().slice(0, 10), counts: c });
  }
  return { forecastId: f.id, total, counts, percentages, timeline };
}

/**
 * What a client may see. Individual votes are private: clients get aggregate tallies plus
 * their own vote. x402 receipts are only returned to their owner.
 */
export function buildPublicState(db: Database, actorId: ID | null, now: Date): PublicState {
  const tallies: PublicState["tallies"] = {};
  const myVotes: PublicState["myVotes"] = {};
  const forecasts = db.forecasts.map((f) => ({ ...f, status: effectiveForecastStatus(f, now) }));
  for (const f of forecasts) {
    tallies[f.id] = tallyForecast(f, db.votes, now);
    if (actorId) {
      const v = db.votes.find((x) => x.forecastId === f.id && x.voterId === actorId);
      if (v) myVotes[f.id] = v;
    }
  }
  return {
    profiles: db.profiles,
    projects: db.projects,
    teams: db.teams,
    memberships: db.memberships,
    submissions: db.submissions,
    activities: db.activities.slice(0, 300),
    forecasts,
    tallies,
    myVotes,
    myReceipts: actorId ? db.receipts.filter((r) => r.userId === actorId || r.payer === actorId) : [],
    txRecords: db.txRecords,
    follows: db.follows,
    documents: (db.documents ?? []).filter((d) => d.projectId !== null || !!d.reportId || d.uploadedBy === actorId).map(({ inline: _inline, ...d }) => d),
    market: buildMarketView(normalizeDatabase(db), actorId, now),
    serverTime: now.toISOString(),
  };
}
