import { useEffect, useState } from "react";
import type { Candle, MarketView, PublicState, Startup } from "@shared/types";
import { fmtUsd, type Timeframe } from "@shared/market";
import { useData } from "@/lib/data/DataProvider";

export { fmtUsd };

/** Share prices: always two decimals, no thousands noise below $1,000. */
export const fmtPrice = (cents: number) => (cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function pctChange(from: number, to: number) {
  if (!from) return 0;
  return ((to - from) / from) * 100;
}

export const fmtPct = (p: number) => `${p > 0 ? "+" : ""}${p.toFixed(2)}%`;

export function startupByTicker(m: MarketView, ticker?: string | null): Startup | undefined {
  if (!ticker) return undefined;
  return m.startups.find((s) => s.ticker === ticker.toUpperCase());
}

export function bestQuotes(m: MarketView, startupId: string) {
  const b = m.books[startupId];
  return { bid: b?.bids[0]?.priceCents ?? null, ask: b?.asks[0]?.priceCents ?? null };
}

/** Holdings marked to the last trade price. */
export function portfolio(m: MarketView) {
  const rows = m.my.positions
    .filter((p) => p.shares > 0)
    .map((p) => {
      const s = m.startups.find((x) => x.id === p.startupId);
      const last = m.stats[p.startupId]?.lastCents ?? s?.listingPriceCents ?? 0;
      const value = p.shares * last;
      // Founder shares have no purchase cost, so profit/loss isn't meaningful for them.
      const founder = s?.ownerId === p.profileId && p.costCents === 0;
      return { position: p, startup: s, last, value, founder, pnl: founder ? 0 : value - p.costCents, avgCents: p.shares ? Math.round(p.costCents / p.shares) : 0 };
    });
  const holdings = rows.reduce((a, r) => a + r.value, 0);
  const cash = m.my.cash?.balanceCents ?? 0;
  const reserved = m.my.cash?.reservedCents ?? 0;
  return { rows, holdings, cash, reserved, free: cash - reserved, equity: cash + holdings, pnl: rows.reduce((a, r) => a + r.pnl, 0) };
}

/** Keeps market pages live: state every 3 s; in demo mode it also advances the demo bots. */
export function useLiveMarket(enabled = true, everyMs = 3000) {
  const { pulseMarket } = useData();
  useEffect(() => {
    if (!enabled) return;
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void pulseMarket();
    }, everyMs);
    return () => clearInterval(t);
  }, [enabled, everyMs, pulseMarket]);
}

/** Candles for one startup, refreshed whenever new trades show up in state. */
export function useCandles(startupId: string | undefined, tf: Timeframe, state: PublicState | null) {
  const { marketCandles } = useData();
  const [candles, setCandles] = useState<Candle[] | null>(null);
  const tick = state && startupId ? `${state.market.stats[startupId]?.lastCents}:${state.market.stats[startupId]?.trades24h}:${state.serverTime.slice(0, 18)}` : "";
  useEffect(() => {
    if (!startupId) return;
    let alive = true;
    marketCandles(startupId, tf)
      .then((c) => alive && setCandles(c))
      .catch(() => alive && setCandles((c) => c ?? []));
    return () => {
      alive = false;
    };
  }, [startupId, tf, tick, marketCandles]);
  useEffect(() => setCandles(null), [startupId, tf]);
  return candles;
}
