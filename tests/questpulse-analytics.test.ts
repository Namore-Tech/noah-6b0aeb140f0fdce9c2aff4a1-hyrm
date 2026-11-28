import { describe, expect, it } from "vitest";
import { createDemoDatabase } from "../shared/seed";
import { buildPublicState } from "../shared/view";
import { runCommand } from "../shared/domain";
import { leadingOption, optionSeries, pulseByProject, questPulseStats, votesPerDay } from "../src/lib/questpulse";

const NOW = new Date(Date.UTC(2026, 10, 20, 12));
let n = 0;
const newId = () => `t${++n}`;

describe("QuestPulse analytics", () => {
  const db = createDemoDatabase(NOW, newId);
  const state = buildPublicState(db, null, NOW);

  it("counts statuses and votes from public tallies", () => {
    const s = questPulseStats(state.forecasts, state.tallies);
    expect(s.total).toBe(state.forecasts.length);
    expect(s.open + s.closed + s.resolved + s.cancelled).toBe(s.total);
    expect(s.votes).toBe(db.votes.length);
    expect(s.avgVotesPerForecast).toBeCloseTo(db.votes.length / s.total, 1);
  });

  it("scores community accuracy only on resolved, untied forecasts", () => {
    const s = questPulseStats(state.forecasts, state.tallies);
    // seed: one resolved forecast where the community leaned Yes (2–1) and the result was Yes
    expect(s.accuracy).toEqual({ correct: 1, scored: 1, pct: 100 });

    // flip the result: accuracy drops to 0
    const flipped = state.forecasts.map((f) => (f.status === "resolved" && f.result ? { ...f, result: { ...f.result, optionId: f.options[1].id } } : f));
    expect(questPulseStats(flipped, state.tallies).accuracy.pct).toBe(0);
  });

  it("votes per day sums to the votes cast inside the window", () => {
    const days = votesPerDay(state.forecasts, state.tallies, 30, NOW);
    expect(days).toHaveLength(30);
    expect(days.reduce((a, d) => a + d.votes, 0)).toBe(db.votes.length);
    expect(days.every((d) => d.votes >= 0)).toBe(true);
  });

  it("a changed vote is counted once (on the day it was last set)", () => {
    const f = db.forecasts.find((x) => x.status === "open" && x.allowVoteChange)!;
    const voter = db.votes.find((v) => v.forecastId === f.id)!;
    const other = f.options.find((o) => o.id !== voter.optionId)!;
    const changed = runCommand("castVote", { db, actorId: voter.voterId, now: NOW, newId }, { forecastId: f.id, optionId: other.id }).db;
    const s2 = buildPublicState(changed, null, NOW);
    const total = votesPerDay(s2.forecasts, s2.tallies, 30, NOW).reduce((a, d) => a + d.votes, 0);
    expect(total).toBe(changed.votes.length);
  });

  it("option series and leaders agree with tallies", () => {
    const f = state.forecasts.find((x) => state.tallies[x.id]?.total)!;
    const t = state.tallies[f.id];
    const { series, dates } = optionSeries(f, t);
    expect(series).toHaveLength(f.options.length);
    expect(series.every((s) => s.values.length === dates.length)).toBe(true);
    const last = Object.fromEntries(series.map((s) => [s.id, s.values[s.values.length - 1]]));
    for (const o of f.options) expect(last[o.id]).toBe(t.counts[o.id]);
    const lead = leadingOption(f, t)!;
    expect(t.counts[lead.option.id]).toBe(Math.max(...Object.values(t.counts)));
  });

  it("sentiment by project only averages open Yes/No forecasts that have votes", () => {
    const rows = pulseByProject(state);
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      if (r.yesShare !== null) {
        expect(r.yesShare).toBeGreaterThanOrEqual(0);
        expect(r.yesShare).toBeLessThanOrEqual(100);
      }
    }
    const noVotes = rows.find((r) => r.votes === 0);
    if (noVotes) expect(noVotes.yesShare).toBeNull();
  });
});
