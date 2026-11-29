import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowDownRight, ArrowUpRight, Building2, FlaskConical, Plus } from "lucide-react";
import type { MarketView, PublicState, Startup } from "@shared/types";
import { TIMEFRAMES, type Timeframe } from "@shared/market";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { EmptyState } from "@/components/bp/primitives";
import { CandleChart } from "@/components/bp/market/CandleChart";
import { useData } from "@/lib/data/DataProvider";
import { bestQuotes, fmtPct, fmtPrice, fmtUsd, pctChange, portfolio, startupByTicker, useCandles, useLiveMarket } from "@/lib/marketView";
import { timeAgo } from "@/lib/selectors";
import { cn } from "@/lib/utils";

export function TestMarketTag() {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex h-6 cursor-default items-center gap-1.5 rounded-md bg-foreground/[0.05] px-2 text-xs text-muted-foreground">
          <FlaskConical className="h-3.5 w-3.5" aria-hidden /> Test market
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-[300px]">
        Devnet test market. Balances are test USDC with no value and shares are not securities. Prices come only from orders matched here; demo startups also trade with labeled bots.
      </TooltipContent>
    </Tooltip>
  );
}

export function Change({ from, to, className }: { from: number; to: number; className?: string }) {
  const p = pctChange(from, to);
  const Icon = p >= 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={cn("inline-flex items-center gap-0.5 font-mono tabular-nums", p > 0 ? "text-up" : p < 0 ? "text-down" : "text-muted-foreground", className)}>
      {p !== 0 && <Icon className="h-3.5 w-3.5" aria-hidden />}
      {fmtPct(p)}
    </span>
  );
}

export default function Market() {
  const { state, loading } = useData();
  const [params, setParams] = useSearchParams();
  const [tf, setTf] = useState<Timeframe>("M15");
  useLiveMarket(true);

  const m = state?.market;
  const symbol = (m && (startupByTicker(m, params.get("s")) ?? m.startups[0])) || undefined;
  const candles = useCandles(symbol?.id, tf, state);

  if (loading || !state || !m)
    return (
      <div className="space-y-4">
        <Skeleton className="h-12 w-72" />
        <Skeleton className="h-[480px] w-full" />
      </div>
    );

  if (!m.startups.length)
    return (
      <EmptyState
        icon={Building2}
        title="No startups listed yet"
        action={
          <Button asChild>
            <Link to="/market/list">List your startup</Link>
          </Button>
        }
      >
        Founders list a company, open an offering, and investors trade its shares here
      </EmptyState>
    );

  const st = symbol ? m.stats[symbol.id] : undefined;
  const select = (t: string) => {
    const next = new URLSearchParams(params);
    next.set("s", t);
    setParams(next, { replace: true });
  };

  return (
    <div className="space-y-2">
      <header className="flex flex-wrap items-center justify-between gap-3 pb-1">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-medium">Market</h1>
            <TestMarketTag />
          </div>
          <p className="text-xs text-muted-foreground">Buy into startups at their offering price, then trade shares with other investors</p>
        </div>
        <Button asChild variant="outline" size="sm" className="gap-1.5">
          <Link to="/market/list">
            <Plus className="h-4 w-4" /> List your startup
          </Link>
        </Button>
      </header>

      <div className="grid items-start gap-2 xl:grid-cols-[250px_minmax(0,1fr)_300px]">
        <MarketWatch m={m} selected={symbol?.id} onSelect={select} />

        {symbol && st && (
          <div className="min-w-0 space-y-2">
          <section className="panel min-w-0 rounded-2xl p-3" aria-label={`${symbol.ticker} chart`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-baseline gap-2">
                  <span className="font-mono text-sm text-muted-foreground">{symbol.ticker}</span>
                  <Link to={`/market/${symbol.ticker}`} className="truncate text-base font-medium hover:underline">
                    {symbol.name}
                  </Link>
                  {symbol.isDemo && <span className="text-xs text-muted-foreground">Demo</span>}
                  {symbol.status === "halted" && <span className="text-xs text-down">Halted</span>}
                </div>
                <div className="mt-1 flex items-baseline gap-3">
                  <span className={cn("font-mono text-2xl font-medium tabular-nums", st.lastCents >= st.open24hCents ? "text-up" : "text-down")}>{fmtPrice(st.lastCents)}</span>
                  <Change from={st.open24hCents} to={st.lastCents} className="text-sm" />
                  <span className="text-xs text-muted-foreground">test USDC</span>
                </div>
              </div>
              <dl className="grid grid-cols-3 gap-x-5 gap-y-1 text-xs">
                <dt className="text-muted-foreground">24h high</dt>
                <dt className="text-muted-foreground">24h low</dt>
                <dt className="text-muted-foreground">24h volume</dt>
                <dd className="font-mono tabular-nums">{fmtPrice(st.high24hCents)}</dd>
                <dd className="font-mono tabular-nums">{fmtPrice(st.low24hCents)}</dd>
                <dd className="font-mono tabular-nums">{st.volume24h.toLocaleString("en-US")}</dd>
              </dl>
            </div>
            <div className="mt-3 flex items-center justify-between gap-2">
              <div role="tablist" aria-label="Timeframe" className="flex h-8 rounded-lg bg-foreground/[0.05] p-0.5">
                {(Object.keys(TIMEFRAMES) as Timeframe[]).map((t) => (
                  <button
                    key={t}
                    role="tab"
                    aria-selected={tf === t}
                    onClick={() => setTf(t)}
                    className={cn("rounded-md px-2.5 font-mono text-xs transition-colors duration-fast", tf === t ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}
                  >
                    {t}
                  </button>
                ))}
              </div>
              <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                <span className="h-1.5 w-1.5 rounded-full bg-up" aria-hidden /> Live
              </span>
            </div>
            <div className="mt-2">{candles === null ? <Skeleton className="h-[440px] w-full" /> : <CandleChart candles={candles} tf={tf} height={440} />}</div>
            {tf === "M1" && <p className="mt-2 text-xs text-muted-foreground">M1 covers the last two hours. Older trades are kept as 5-minute bars</p>}
          </section>
          <Toolbox state={state} />
          </div>
        )}

        {symbol && (
          <div className="space-y-2">
            <OrderTicket startup={symbol} state={state} />
            <Depth m={m} startup={symbol} />
            <TimeAndSales m={m} startup={symbol} />
          </div>
        )}
      </div>
    </div>
  );
}

function MarketWatch({ m, selected, onSelect }: { m: MarketView; selected?: string; onSelect: (ticker: string) => void }) {
  return (
    <section className="panel overflow-hidden rounded-2xl" aria-labelledby="watch-title">
      <h2 id="watch-title" className="px-3 pb-1.5 pt-3 text-sm font-medium">
        Market watch
      </h2>
      <table className="w-full text-xs">
        <thead>
          <tr className="text-muted-foreground">
            <th className="px-3 py-1.5 text-left font-normal">Symbol</th>
            <th className="py-1.5 text-right font-normal">Bid</th>
            <th className="py-1.5 text-right font-normal">Ask</th>
            <th className="px-3 py-1.5 text-right font-normal">24h</th>
          </tr>
        </thead>
        <tbody>
          {m.startups.map((s) => {
            const q = bestQuotes(m, s.id);
            const st = m.stats[s.id];
            return (
              <tr
                key={s.id}
                onClick={() => onSelect(s.ticker)}
                className={cn("cursor-pointer border-t border-foreground/[0.05] transition-colors duration-fast hover:bg-foreground/[0.03]", selected === s.id && "bg-foreground/[0.05]")}
              >
                <td className="px-3 py-2">
                  <button className="font-mono font-medium focus-visible:underline focus-visible:outline-none" onClick={() => onSelect(s.ticker)} aria-current={selected === s.id}>
                    {s.ticker}
                  </button>
                </td>
                <td className="py-1.5 text-right font-mono tabular-nums">{q.bid !== null ? fmtPrice(q.bid) : "–"}</td>
                <td className="py-1.5 text-right font-mono tabular-nums">{q.ask !== null ? fmtPrice(q.ask) : "–"}</td>
                <td className="px-3 py-2 text-right">{st && <Change from={st.open24hCents} to={st.lastCents} />}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

function OrderTicket({ startup, state }: { startup: Startup; state: PublicState }) {
  const { actorId, me, run } = useData();
  const m = state.market;
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [type, setType] = useState<"market" | "limit">("limit");
  const [qty, setQty] = useState("100");
  const [price, setPrice] = useState("");
  const [busy, setBusy] = useState(false);
  const q = bestQuotes(m, startup.id);
  const last = m.stats[startup.id]?.lastCents ?? startup.listingPriceCents;
  const pf = portfolio(m);
  const pos = m.my.positions.find((p) => p.startupId === startup.id);
  const freeShares = pos ? pos.shares - pos.reservedShares : 0;
  const priceCents = type === "limit" ? Math.round(Number(price || fmtPrice(side === "buy" ? q.ask ?? last : q.bid ?? last).replace(/,/g, "")) * 100) : null;
  const n = Math.max(0, Math.floor(Number(qty) || 0));
  const est = n * (priceCents ?? (side === "buy" ? q.ask ?? last : q.bid ?? last));
  const tooMuch = side === "buy" ? est > pf.free : n > freeShares;

  async function submit() {
    setBusy(true);
    await run(
      "placeOrder",
      { startupId: startup.id, side, type, quantity: n, ...(type === "limit" ? { priceCents } : {}) },
      { success: `${side === "buy" ? "Buy" : "Sell"} order for ${n.toLocaleString("en-US")} ${startup.ticker} sent` },
    );
    setBusy(false);
  }

  return (
    <section className="panel rounded-2xl p-3" aria-labelledby="ticket-title">
      <h2 id="ticket-title" className="sr-only">
        Order ticket
      </h2>
      <div className="grid grid-cols-2 gap-1 rounded-lg bg-foreground/[0.05] p-0.5" role="tablist" aria-label="Side">
        {(["buy", "sell"] as const).map((s) => (
          <button
            key={s}
            role="tab"
            aria-selected={side === s}
            onClick={() => setSide(s)}
            className={cn("h-8 rounded-md text-sm transition-colors duration-fast", side === s ? (s === "buy" ? "bg-up text-card" : "bg-down text-card") : "text-muted-foreground hover:text-foreground")}
          >
            {s === "buy" ? "Buy" : "Sell"}
          </button>
        ))}
      </div>
      <div className="mt-3 flex gap-1 text-xs">
        {(["limit", "market"] as const).map((t) => (
          <button key={t} onClick={() => setType(t)} aria-pressed={type === t} className={cn("h-7 rounded-md px-2.5 transition-colors duration-fast", type === t ? "bg-foreground/[0.07] text-foreground" : "text-muted-foreground hover:text-foreground")}>
            {t === "limit" ? "Limit" : "Market"}
          </button>
        ))}
      </div>
      <div className="mt-3 space-y-3">
        {type === "limit" && (
          <div className="space-y-1.5">
            <Label htmlFor="ticket-price">Price per share</Label>
            <Input id="ticket-price" inputMode="decimal" className="font-mono" placeholder={fmtPrice(side === "buy" ? q.ask ?? last : q.bid ?? last)} value={price} onChange={(e) => setPrice(e.target.value.replace(/[^0-9.]/g, ""))} />
          </div>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="ticket-qty">Shares</Label>
          <Input id="ticket-qty" inputMode="numeric" className="font-mono" value={qty} onChange={(e) => setQty(e.target.value.replace(/[^0-9]/g, ""))} />
          <div className="flex gap-1">
            {[0.25, 0.5, 1].map((f) => (
              <button
                key={f}
                type="button"
                className="h-6 flex-1 rounded-md bg-foreground/[0.04] text-[11px] text-muted-foreground hover:text-foreground"
                onClick={() => {
                  const unit = priceCents ?? (side === "buy" ? q.ask ?? last : q.bid ?? last);
                  setQty(String(Math.floor(side === "buy" ? (pf.free * f) / Math.max(1, unit) : freeShares * f)));
                }}
              >
                {f * 100}%
              </button>
            ))}
          </div>
        </div>
        <dl className="space-y-1 text-xs">
          <div className="flex justify-between">
            <dt className="text-muted-foreground">{side === "buy" ? "Estimated cost" : "Estimated proceeds"}</dt>
            <dd className="font-mono tabular-nums">{fmtUsd(est)}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-muted-foreground">{side === "buy" ? "Available" : "Shares available"}</dt>
            <dd className="font-mono tabular-nums">{side === "buy" ? fmtUsd(pf.free) : freeShares.toLocaleString("en-US")}</dd>
          </div>
        </dl>
        {!actorId ? (
          <p className="text-sm text-muted-foreground">Connect your wallet to trade</p>
        ) : !me ? (
          <p className="text-sm text-muted-foreground">Create a profile to trade</p>
        ) : !m.my.cash || m.my.cash.balanceCents === 0 ? (
          <Button className="w-full" onClick={() => run("claimTestFunds", {}, { success: "10,000 test USDC added" })}>
            Get 10,000 test USDC
          </Button>
        ) : (
          <Button className={cn("w-full text-card", side === "buy" ? "bg-up hover:bg-up/90" : "bg-down hover:bg-down/90")} disabled={busy || n <= 0 || tooMuch || (type === "limit" && !priceCents)} onClick={submit}>
            {busy ? "Sending…" : `${side === "buy" ? "Buy" : "Sell"} ${n.toLocaleString("en-US")} ${startup.ticker}`}
          </Button>
        )}
        {tooMuch && actorId && me && (m.my.cash?.balanceCents ?? 0) > 0 && <p className="text-xs text-down">{side === "buy" ? "Not enough test USDC for this order" : "You don't have that many shares available"}</p>}
      </div>
    </section>
  );
}

function Depth({ m, startup }: { m: MarketView; startup: Startup }) {
  const book = m.books[startup.id] ?? { bids: [], asks: [] };
  const asks = book.asks.slice(0, 8);
  const bids = book.bids.slice(0, 8);
  const max = Math.max(1, ...asks.map((l) => l.quantity), ...bids.map((l) => l.quantity));
  const spread = asks[0] && bids[0] ? asks[0].priceCents - bids[0].priceCents : null;
  const Row = ({ p, qn, side }: { p: number; qn: number; side: "bid" | "ask" }) => (
    <div className="relative grid grid-cols-2 px-3 py-[3px] font-mono text-xs tabular-nums">
      <span className={cn("absolute inset-y-0 right-0", side === "bid" ? "bg-up/10" : "bg-down/10")} style={{ width: `${(qn / max) * 100}%` }} aria-hidden />
      <span className={cn("relative", side === "bid" ? "text-up" : "text-down")}>{fmtPrice(p)}</span>
      <span className="relative text-right">{qn.toLocaleString("en-US")}</span>
    </div>
  );
  return (
    <section className="panel rounded-2xl py-2.5" aria-labelledby="depth-title">
      <div className="flex items-center justify-between px-3 pb-2">
        <h2 id="depth-title" className="text-sm font-medium">
          Order book
        </h2>
        <span className="text-[11px] text-muted-foreground">Price · Shares</span>
      </div>
      {[...asks].reverse().map((l) => (
        <Row key={`a${l.priceCents}`} p={l.priceCents} qn={l.quantity} side="ask" />
      ))}
      <div className="my-1 border-y border-foreground/[0.06] px-3 py-1 text-[11px] text-muted-foreground">{spread !== null ? `Spread ${fmtPrice(spread)}` : "No two-sided quotes"}</div>
      {bids.map((l) => (
        <Row key={`b${l.priceCents}`} p={l.priceCents} qn={l.quantity} side="bid" />
      ))}
    </section>
  );
}

function TimeAndSales({ m, startup }: { m: MarketView; startup: Startup }) {
  const trades = m.trades.filter((t) => t.startupId === startup.id).slice(0, 12);
  return (
    <section className="panel rounded-2xl py-2.5" aria-labelledby="tape-title">
      <h2 id="tape-title" className="px-3 pb-2 text-sm font-medium">
        Recent trades
      </h2>
      {trades.length === 0 ? (
        <p className="px-4 text-sm text-muted-foreground">No trades yet</p>
      ) : (
        <ul>
          {trades.map((t) => (
            <li key={t.id} className="grid grid-cols-[1fr_1fr_auto] gap-2 px-3 py-[3px] font-mono text-xs tabular-nums">
              <span className={t.takerSide === "buy" ? "text-up" : "text-down"}>{fmtPrice(t.priceCents)}</span>
              <span className="text-right">{t.quantity.toLocaleString("en-US")}</span>
              <span className="w-16 text-right text-muted-foreground">{t.mySide ? "you" : t.bot ? "bot" : new Date(t.createdAt).toLocaleTimeString(undefined, { hour12: false })}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Toolbox({ state }: { state: PublicState }) {
  const { actorId, run } = useData();
  const m = state.market;
  const pf = useMemo(() => portfolio(m), [m]);
  const open = m.my.orders.filter((o) => o.status === "open");
  const history = m.my.orders.filter((o) => o.status !== "open" && o.filled > 0);
  const tick = (id: string) => m.startups.find((s) => s.id === id)?.ticker ?? "?";
  if (!actorId)
    return (
      <section className="panel rounded-2xl p-3 text-sm text-muted-foreground" aria-label="Account">
        Connect your wallet to see positions, orders and your test account
      </section>
    );
  return (
    <section className="panel min-w-0 rounded-2xl p-3" aria-label="Account">
      <Tabs defaultValue="positions">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabsList>
            <TabsTrigger value="positions">Positions</TabsTrigger>
            <TabsTrigger value="orders">Open orders{open.length ? ` (${open.length})` : ""}</TabsTrigger>
            <TabsTrigger value="history">History</TabsTrigger>
          </TabsList>
          <dl className="flex flex-wrap gap-x-5 gap-y-1 text-xs">
            {[
              ["Balance", fmtUsd(pf.cash)],
              ["Equity", fmtUsd(pf.equity)],
              ["Free", fmtUsd(pf.free)],
              ["Unrealized P/L", fmtUsd(pf.pnl)],
            ].map(([k, v]) => (
              <div key={k} className="flex gap-1.5">
                <dt className="text-muted-foreground">{k}</dt>
                <dd className={cn("font-mono tabular-nums", k === "Unrealized P/L" && (pf.pnl > 0 ? "text-up" : pf.pnl < 0 ? "text-down" : ""))}>{v}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div className="mt-3 overflow-x-auto">
          <TabsContent value="positions" className="mt-0">
            <Table head={["Symbol", "Shares", "Avg cost", "Last", "Value", "P/L"]} empty="No positions. Buy shares from an offering or the order book">
              {pf.rows.map((r) => (
                <tr key={r.position.id} className="border-t border-foreground/[0.05]">
                  <td className="py-2 font-mono font-medium">{r.startup?.ticker}</td>
                  <Num>{r.position.shares.toLocaleString("en-US")}</Num>
                  <Num>{r.founder ? "Founder" : fmtPrice(r.avgCents)}</Num>
                  <Num>{fmtPrice(r.last)}</Num>
                  <Num>{fmtUsd(r.value)}</Num>
                  <Num className={r.pnl > 0 ? "text-up" : r.pnl < 0 ? "text-down" : ""}>{r.founder ? "–" : fmtUsd(r.pnl)}</Num>
                </tr>
              ))}
            </Table>
          </TabsContent>
          <TabsContent value="orders" className="mt-0">
            <Table head={["Symbol", "Side", "Price", "Shares", "Filled", "Placed", ""]} empty="No open orders">
              {open.map((o) => (
                <tr key={o.id} className="border-t border-foreground/[0.05]">
                  <td className="py-2 font-mono font-medium">{tick(o.startupId)}</td>
                  <td className={o.side === "buy" ? "text-up" : "text-down"}>{o.side === "buy" ? "Buy" : "Sell"}</td>
                  <Num>{o.priceCents ? fmtPrice(o.priceCents) : "Market"}</Num>
                  <Num>{o.quantity.toLocaleString("en-US")}</Num>
                  <Num>{o.filled.toLocaleString("en-US")}</Num>
                  <td className="text-right text-muted-foreground">{timeAgo(o.createdAt)}</td>
                  <td className="text-right">
                    <Button size="sm" variant="ghost" onClick={() => run("cancelOrder", { orderId: o.id }, { success: "Order cancelled" })}>
                      Cancel
                    </Button>
                  </td>
                </tr>
              ))}
            </Table>
          </TabsContent>
          <TabsContent value="history" className="mt-0">
            <Table head={["Symbol", "Side", "Type", "Shares filled", "Avg price", "Status", "When"]} empty="No filled orders yet">
              {history.map((o) => (
                <tr key={o.id} className="border-t border-foreground/[0.05]">
                  <td className="py-2 font-mono font-medium">{tick(o.startupId)}</td>
                  <td className={o.side === "buy" ? "text-up" : "text-down"}>{o.side === "buy" ? "Buy" : "Sell"}</td>
                  <td className="text-muted-foreground">{o.type === "limit" ? "Limit" : "Market"}</td>
                  <Num>{o.filled.toLocaleString("en-US")}</Num>
                  <Num>{o.filled ? fmtPrice(Math.round(o.filledCents / o.filled)) : "–"}</Num>
                  <td className="text-right text-muted-foreground">{o.status === "filled" ? "Filled" : "Partly filled, rest cancelled"}</td>
                  <td className="text-right text-muted-foreground">{timeAgo(o.updatedAt)}</td>
                </tr>
              ))}
            </Table>
          </TabsContent>
        </div>
      </Tabs>
    </section>
  );
}

function Num({ children, className }: { children: React.ReactNode; className?: string }) {
  return <td className={cn("py-2 text-right font-mono tabular-nums", className)}>{children}</td>;
}

function Table({ head, empty, children }: { head: string[]; empty: string; children: React.ReactNode[] }) {
  if (!children.length) return <p className="py-6 text-center text-sm text-muted-foreground">{empty}</p>;
  return (
    <table className="w-full min-w-[560px] text-xs">
      <thead>
        <tr className="text-muted-foreground">
          {head.map((h, i) => (
            <th key={h + i} className={cn("pb-1.5 font-normal", i === 0 || (i === 1 && head[1] === "Side") ? "text-left" : "text-right")}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  );
}

