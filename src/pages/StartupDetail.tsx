import { useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, CheckCircle2, CircleAlert, Download, ExternalLink, Loader2, XCircle } from "lucide-react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import type { CompanyPayment, FinancialReport, PublicState, Startup } from "@shared/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { EmptyState, PersonName } from "@/components/bp/primitives";
import { DocumentUploader } from "@/components/bp/project/Documents";
import { Change, TestMarketTag } from "@/pages/Market";
import { useData } from "@/lib/data/DataProvider";
import { fmtPrice, fmtUsd, useLiveMarket } from "@/lib/marketView";
import { fmtDate, profileById, timeAgo } from "@/lib/selectors";
import { explorerAddress, explorerTx } from "@/lib/config";
import { useAnchorCheck, useAnchorReport, usePaymentCheck, useTreasury, type TxCheck } from "@/lib/solana/proof";
import { BOT_IDS } from "@shared/market";
import { cn } from "@/lib/utils";
import { toast } from "@/hooks/use-toast";

export default function StartupDetail() {
  const { ticker } = useParams();
  const { state, loading, actorId } = useData();
  useLiveMarket(true, 5000);
  if (loading || !state) return <Skeleton className="h-96 w-full" />;
  const m = state.market;
  const s = m.startups.find((x) => x.ticker === ticker?.toUpperCase());
  if (!s)
    return (
      <EmptyState icon={XCircle} title="No startup with that ticker" action={<Button asChild><Link to="/market">Back to market</Link></Button>} />
    );
  const st = m.stats[s.id];
  const isFounder = actorId === s.ownerId;
  const holders = m.holders.filter((h) => h.startupId === s.id).sort((a, b) => b.shares - a.shares);

  return (
    <div className="space-y-6">
      <Link to={`/market?s=${s.ticker}`} className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> Market
      </Link>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <span className="font-mono">{s.ticker}</span>
            <span>{s.sector}</span>
            {s.isDemo && <span>Demo</span>}
            <TestMarketTag />
            {s.status === "halted" && <span className="text-down">Trading halted</span>}
          </div>
          <h1 className="mt-1 text-3xl font-medium">{s.name}</h1>
          <p className="mt-1 max-w-2xl text-muted-foreground">{s.tagline}</p>
        </div>
        <div className="text-right">
          <div className="font-mono text-3xl font-medium tabular-nums">{fmtPrice(st.lastCents)}</div>
          <div className="text-sm">
            <Change from={st.open24hCents} to={st.lastCents} /> <span className="text-muted-foreground">24h</span>
          </div>
          <Button asChild className="mt-3">
            <Link to={`/market?s=${s.ticker}`}>Trade {s.ticker}</Link>
          </Button>
        </div>
      </header>

      <dl className="panel grid grid-cols-2 gap-5 rounded-2xl p-5 sm:grid-cols-3 lg:grid-cols-6">
        <Fact label="Market cap" value={fmtUsd(st.lastCents * s.totalShares)} sub="last price × shares" />
        <Fact label="Shares" value={s.totalShares.toLocaleString("en-US")} sub={`listed at ${fmtPrice(s.listingPriceCents)}`} />
        <Fact label="Shareholders" value={holders.filter((h) => h.profileId !== s.ownerId && !BOT_IDS.includes(h.profileId)).length.toLocaleString("en-US")} sub="outside the founder" />
        <Fact label="Company account" value={fmtUsd(m.companyCash[s.id] ?? 0)} sub="test USDC raised" />
        <Fact label="Dividends paid" value={fmtUsd(m.dividends.filter((d) => d.startupId === s.id).reduce((a, d) => a + d.totalCents, 0))} sub="all time" />
        <Fact label="24h volume" value={st.volume24h.toLocaleString("en-US")} sub={`${st.trades24h} trades`} />
      </dl>

      {isFounder && <FounderTools startup={s} state={state} />}

      <Tabs defaultValue="overview">
        <TabsList className="max-w-full overflow-x-auto">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="financials">Financials</TabsTrigger>
          <TabsTrigger value="dividends">Dividends</TabsTrigger>
          <TabsTrigger value="payments">Payments</TabsTrigger>
          <TabsTrigger value="holders">Shareholders</TabsTrigger>
        </TabsList>
        <TabsContent value="overview" className="mt-4">
          <Overview startup={s} state={state} />
        </TabsContent>
        <TabsContent value="financials" className="mt-4">
          <Financials startup={s} state={state} isFounder={isFounder} />
        </TabsContent>
        <TabsContent value="dividends" className="mt-4">
          <Dividends startup={s} state={state} />
        </TabsContent>
        <TabsContent value="payments" className="mt-4">
          <Payments startup={s} state={state} />
        </TabsContent>
        <TabsContent value="holders" className="mt-4">
          <Holders startup={s} state={state} holders={holders} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function Fact({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 truncate font-mono text-lg tabular-nums">{value}</dd>
      {sub && <dd className="text-xs text-muted-foreground">{sub}</dd>}
    </div>
  );
}

function SourceTag({ kind }: { kind: "self" | "chain" | "demo" }) {
  const map = {
    self: ["Self-reported", "text-warn bg-warn/10", "Published by the company. BuildProof does not audit these figures"],
    chain: ["On-chain", "text-chain bg-chain/10", "Checked against Solana from your browser"],
    demo: ["Demo", "text-muted-foreground bg-foreground/[0.05]", "Demo content, invented for the test market"],
  } as const;
  const [label, cls, title] = map[kind];
  return (
    <span title={title} className={cn("inline-flex h-5 items-center rounded-md px-1.5 font-mono text-[11px]", cls)}>
      {label}
    </span>
  );
}

function ProofLine({ check, demo }: { check: TxCheck | null; demo?: boolean }) {
  if (demo) return <span className="text-xs text-muted-foreground">Demo record, no transaction</span>;
  if (!check) return null;
  const map: Record<TxCheck["status"], [typeof CheckCircle2, string, string]> = {
    loading: [Loader2, "text-muted-foreground", "Checking Solana…"],
    verified: [CheckCircle2, "text-ok", "detail" in check ? check.detail : "Verified"],
    mismatch: [CircleAlert, "text-warn", "detail" in check ? check.detail : "Doesn't match"],
    not_found: [XCircle, "text-destructive", "Transaction not found on devnet"],
    failed: [XCircle, "text-destructive", "detail" in check ? check.detail : "Failed"],
    error: [CircleAlert, "text-warn", "detail" in check ? `Couldn't check: ${check.detail}` : "Couldn't check"],
  };
  const [Icon, cls, text] = map[check.status];
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-xs", cls)}>
      <Icon className={cn("h-3.5 w-3.5", check.status === "loading" && "animate-spin")} aria-hidden />
      {text}
    </span>
  );
}

function Overview({ startup: s, state }: { startup: Startup; state: PublicState }) {
  const { actorId, me, run } = useData();
  const offering = state.market.offerings.find((o) => o.startupId === s.id && o.status === "open" && new Date(o.closesAt) > new Date());
  const [shares, setShares] = useState("");
  const treasury = useTreasury(s.treasuryWallet, !s.isDemo);
  const n = Math.floor(Number(shares) || 0);
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
      <section className="panel rounded-2xl p-5">
        <h2 className="text-base font-medium">About</h2>
        <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-muted-foreground">{s.description}</p>
        <dl className="mt-4 grid gap-2 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs text-muted-foreground">Founder</dt>
            <dd>
              <PersonName profile={profileById(state, s.ownerId)} fallbackId={s.ownerId} />
            </dd>
          </div>
          {s.website && (
            <div>
              <dt className="text-xs text-muted-foreground">Website</dt>
              <dd>
                <a href={s.website} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:underline">
                  {new URL(s.website).host} <ExternalLink className="h-3 w-3" />
                </a>
              </dd>
            </div>
          )}
          <div>
            <dt className="text-xs text-muted-foreground">Listed</dt>
            <dd>{fmtDate(s.createdAt)}</dd>
          </div>
        </dl>
      </section>

      <div className="space-y-4">
        <section className="panel rounded-2xl p-5" aria-labelledby="offer-title">
          <h2 id="offer-title" className="text-base font-medium">
            Offering
          </h2>
          {!offering ? (
            <p className="mt-2 text-sm text-muted-foreground">No open offering. Shares trade on the order book</p>
          ) : (
            <>
              <p className="mt-1 text-sm text-muted-foreground">
                New shares at a fixed price. The money goes to the company account. Closes {fmtDate(offering.closesAt)}
              </p>
              <div className="mt-3 flex items-baseline justify-between">
                <span className="font-mono text-2xl tabular-nums">{fmtPrice(offering.priceCents)}</span>
                <span className="text-xs text-muted-foreground">per share, min {offering.minShares}</span>
              </div>
              <div className="lane-track mt-3" role="progressbar" aria-label="Shares sold" aria-valuenow={Math.round((offering.sharesSold / offering.sharesOffered) * 100)}>
                <div className="h-full rounded-full bg-brand" style={{ width: `${Math.max(1, (offering.sharesSold / offering.sharesOffered) * 100)}%` }} />
              </div>
              <p className="mt-1.5 font-mono text-xs tabular-nums text-muted-foreground">
                {offering.sharesSold.toLocaleString("en-US")} of {offering.sharesOffered.toLocaleString("en-US")} sold
              </p>
              {actorId && me && actorId !== s.ownerId && (
                <div className="mt-4 space-y-2">
                  <Label htmlFor="offer-shares">Shares to buy</Label>
                  <div className="flex gap-2">
                    <Input id="offer-shares" inputMode="numeric" className="font-mono" value={shares} onChange={(e) => setShares(e.target.value.replace(/[^0-9]/g, ""))} placeholder={String(offering.minShares)} />
                    <Button disabled={n < Math.min(offering.minShares, offering.sharesOffered - offering.sharesSold)} onClick={() => run("buyOffering", { offeringId: offering.id, shares: n }, { success: `Bought ${n.toLocaleString("en-US")} ${s.ticker}` }).then((ok) => ok && setShares(""))}>
                      Buy
                    </Button>
                  </div>
                  {n > 0 && <p className="font-mono text-xs tabular-nums text-muted-foreground">Total {fmtUsd(n * offering.priceCents)}</p>}
                </div>
              )}
            </>
          )}
        </section>

        <section className="panel rounded-2xl p-5" aria-labelledby="treasury-title">
          <div className="flex items-center justify-between">
            <h2 id="treasury-title" className="text-base font-medium">
              Treasury on Solana
            </h2>
            {s.isDemo ? <SourceTag kind="demo" /> : s.treasuryWallet && <SourceTag kind="chain" />}
          </div>
          {s.isDemo ? (
            <p className="mt-2 text-sm text-muted-foreground">Demo companies use a placeholder address, so there's no live balance to read</p>
          ) : !s.treasuryWallet ? (
            <p className="mt-2 text-sm text-muted-foreground">The founder hasn't set a treasury wallet yet</p>
          ) : (
            <>
              <a href={explorerAddress(s.treasuryWallet)} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 font-mono text-xs text-muted-foreground hover:underline">
                {s.treasuryWallet.slice(0, 6)}…{s.treasuryWallet.slice(-6)} <ExternalLink className="h-3 w-3" />
              </a>
              <dl className="mt-3 grid grid-cols-2 gap-3">
                <div>
                  <dt className="text-xs text-muted-foreground">SOL</dt>
                  <dd className="font-mono text-lg tabular-nums">{treasury.status === "ok" ? treasury.data!.sol.toLocaleString("en-US", { maximumFractionDigits: 4 }) : treasury.status === "error" ? "–" : "…"}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">USDC (devnet)</dt>
                  <dd className="font-mono text-lg tabular-nums">{treasury.status === "ok" ? treasury.data!.usdc.toLocaleString("en-US", { maximumFractionDigits: 2 }) : treasury.status === "error" ? "–" : "…"}</dd>
                </div>
              </dl>
              {treasury.status === "error" && <p className="mt-2 text-xs text-warn">Couldn't read the balance: {treasury.error}</p>}
            </>
          )}
        </section>
      </div>
    </div>
  );
}

const finConfig = { revenue: { label: "Revenue", color: "hsl(var(--opt-1))" }, expenses: { label: "Expenses", color: "hsl(var(--opt-2))" } } satisfies ChartConfig;

function Financials({ startup: s, state, isFounder }: { startup: Startup; state: PublicState; isFounder: boolean }) {
  const reports = state.market.reports.filter((r) => r.startupId === s.id).sort((a, b) => a.periodEnd.localeCompare(b.periodEnd));
  const data = reports.map((r) => ({ period: r.period, revenue: r.revenueCents / 100, expenses: r.expensesCents / 100 }));
  if (!reports.length) return <EmptyState icon={CircleAlert} title="No financial reports yet">{isFounder ? "Publish your first report from the founder tools above" : "The company hasn't published a report"}</EmptyState>;
  return (
    <div className="space-y-4">
      <section className="panel rounded-2xl p-5">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-medium">Revenue and expenses</h2>
          <SourceTag kind={s.isDemo ? "demo" : "self"} />
        </div>
        <ChartContainer config={finConfig} className="mt-3 aspect-auto h-[220px] w-full">
          <BarChart data={data} margin={{ top: 8, right: 4, left: 4, bottom: 0 }} barGap={2}>
            <CartesianGrid vertical={false} stroke="hsl(var(--foreground) / 0.07)" />
            <XAxis dataKey="period" tickLine={false} axisLine={{ stroke: "hsl(var(--foreground) / 0.18)" }} fontSize={11} />
            <YAxis tickLine={false} axisLine={false} fontSize={10} width={56} tickFormatter={(v) => `$${(v / 1000).toFixed(0)}k`} />
            <ChartTooltip content={<ChartTooltipContent indicator="dot" />} />
            <ChartLegend content={<ChartLegendContent />} />
            <Bar dataKey="revenue" fill="var(--color-revenue)" radius={[4, 4, 0, 0]} maxBarSize={36} />
            <Bar dataKey="expenses" fill="var(--color-expenses)" radius={[4, 4, 0, 0]} maxBarSize={36} />
          </BarChart>
        </ChartContainer>
      </section>
      {[...reports].reverse().map((r) => (
        <ReportCard key={r.id} report={r} startup={s} state={state} isFounder={isFounder} />
      ))}
    </div>
  );
}

function ReportCard({ report: r, startup: s, state, isFounder }: { report: FinancialReport; startup: Startup; state: PublicState; isFounder: boolean }) {
  const { run, downloadDocument } = useData();
  const anchor = useAnchorReport();
  const check = useAnchorCheck(r.anchor?.signature, r.sha256, r.isDemo);
  const [busy, setBusy] = useState(false);
  const docs = state.documents.filter((d) => r.documentIds.includes(d.id));
  return (
    <article className="panel rounded-2xl p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">
          {r.period} <span className="text-sm font-normal text-muted-foreground">to {fmtDate(r.periodEnd)}</span>
        </h3>
        <SourceTag kind={r.isDemo ? "demo" : "self"} />
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Fact label="Revenue" value={fmtUsd(r.revenueCents)} />
        <Fact label="Expenses" value={fmtUsd(r.expensesCents)} />
        <Fact label={r.netProfitCents < 0 ? "Net loss" : "Net profit"} value={<span className={r.netProfitCents < 0 ? "text-down" : "text-up"}>{fmtUsd(r.netProfitCents)}</span>} />
        <Fact label="Cash at period end" value={fmtUsd(r.cashCents)} />
      </dl>
      {r.notes && <p className="mt-3 text-sm text-muted-foreground">{r.notes}</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        {docs.map((d) => (
          <Button key={d.id} variant="outline" size="sm" className="gap-1.5" onClick={() => downloadDocument(d)}>
            <Download className="h-3.5 w-3.5" /> {d.name}
          </Button>
        ))}
      </div>
      <div className="mt-4 space-y-1 border-t border-foreground/[0.06] pt-3 text-xs">
        <p className="text-muted-foreground">
          SHA-256 <span className="break-all font-mono">{r.sha256}</span>
        </p>
        {r.anchor ? (
          <div className="flex flex-wrap items-center gap-3">
            <ProofLine check={check} demo={r.isDemo} />
            {!r.isDemo && (
              <a href={explorerTx(r.anchor.signature)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-mono text-muted-foreground hover:underline">
                {r.anchor.signature.slice(0, 8)}… <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        ) : isFounder && !r.isDemo ? (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const signature = await anchor(r.sha256);
                await run("anchorReport", { reportId: r.id, signature }, { success: "Report anchored on Solana" });
              } catch (e: any) {
                toast({ title: "Couldn't anchor the report", description: e?.message ?? "The wallet rejected or failed the transaction", variant: "destructive" });
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? "Waiting for wallet…" : "Anchor this report on Solana"}
          </Button>
        ) : (
          <p className="text-muted-foreground">{r.isDemo ? "Demo report, not anchored" : "Not anchored on-chain yet"}</p>
        )}
      </div>
    </article>
  );
}

function Dividends({ startup: s, state }: { startup: Startup; state: PublicState }) {
  const list = state.market.dividends.filter((d) => d.startupId === s.id).sort((a, b) => b.paidAt.localeCompare(a.paidAt));
  if (!list.length) return <EmptyState icon={CircleAlert} title="No dividends paid yet" />;
  return (
    <div className="space-y-3">
      {list.map((d) => (
        <details key={d.id} className="panel group rounded-2xl p-5">
          <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-medium">
                {fmtUsd(d.perShareCents)} per share <span className="font-normal text-muted-foreground">· {fmtDate(d.paidAt)}</span>
              </p>
              <p className="text-sm text-muted-foreground">
                {fmtUsd(d.totalCents)} to {d.payouts.length} shareholder{d.payouts.length === 1 ? "" : "s"}
                {d.note && `, ${d.note}`}
                {d.reportId && `, from the ${state.market.reports.find((r) => r.id === d.reportId)?.period ?? ""} report`}
              </p>
            </div>
            <span className="text-xs text-muted-foreground group-open:hidden">Show payouts</span>
          </summary>
          <table className="mt-3 w-full text-xs">
            <thead>
              <tr className="text-muted-foreground">
                <th className="pb-1 text-left font-normal">Shareholder</th>
                <th className="pb-1 text-right font-normal">Shares</th>
                <th className="pb-1 text-right font-normal">Paid</th>
              </tr>
            </thead>
            <tbody>
              {d.payouts.map((p) => (
                <tr key={p.profileId} className="border-t border-foreground/[0.05]">
                  <td className="py-1.5">
                    <PersonName profile={profileById(state, p.profileId)} fallbackId={p.profileId} />
                  </td>
                  <td className="py-1.5 text-right font-mono tabular-nums">{p.shares.toLocaleString("en-US")}</td>
                  <td className="py-1.5 text-right font-mono tabular-nums">{fmtUsd(p.amountCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-muted-foreground">Paid in test USDC from the company account on the test market</p>
        </details>
      ))}
    </div>
  );
}

function Payments({ startup: s, state }: { startup: Startup; state: PublicState }) {
  const list = state.market.payments.filter((p) => p.startupId === s.id).sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));
  if (!list.length) return <EmptyState icon={CircleAlert} title="No payments recorded yet">Founders record treasury transactions by signature, and anyone can check them against Solana</EmptyState>;
  return (
    <section className="panel overflow-x-auto rounded-2xl p-5">
      <p className="mb-3 text-sm text-muted-foreground">Each record points to a Solana transaction. Your browser checks that it exists, succeeded, and moved money in or out of the treasury</p>
      <table className="w-full min-w-[720px] text-sm">
        <thead>
          <tr className="text-xs text-muted-foreground">
            <th className="pb-2 text-left font-normal">When</th>
            <th className="pb-2 text-left font-normal">What</th>
            <th className="pb-2 text-right font-normal">Amount</th>
            <th className="pb-2 text-left font-normal pl-4">Rail</th>
            <th className="pb-2 text-left font-normal">Check</th>
          </tr>
        </thead>
        <tbody>
          {list.map((p) => (
            <PaymentRow key={p.id} p={p} treasury={s.treasuryWallet} />
          ))}
        </tbody>
      </table>
    </section>
  );
}

function PaymentRow({ p, treasury }: { p: CompanyPayment; treasury?: string }) {
  const check = usePaymentCheck(p.signature, treasury, p.direction, p.isDemo);
  return (
    <tr className="border-t border-foreground/[0.05] align-top">
      <td className="py-2.5 text-xs text-muted-foreground">{timeAgo(p.recordedAt)}</td>
      <td className="py-2.5">
        <span className="capitalize">{p.category}</span>
        {p.memo && <span className="block text-xs text-muted-foreground">{p.memo}</span>}
      </td>
      <td className={cn("py-2.5 text-right font-mono tabular-nums", p.direction === "in" ? "text-up" : "")}>
        {p.direction === "in" ? "+" : "−"}
        {p.amount.toLocaleString("en-US")} {p.asset}
      </td>
      <td className="py-2.5 pl-4 text-xs">{p.rail === "x402" ? "x402" : "Solana transfer"}</td>
      <td className="py-2.5">
        <div className="flex flex-col gap-0.5">
          <ProofLine check={check} demo={p.isDemo} />
          {!p.isDemo && (
            <a href={explorerTx(p.signature)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-mono text-xs text-muted-foreground hover:underline">
              {p.signature.slice(0, 8)}… <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </div>
      </td>
    </tr>
  );
}

function Holders({ startup: s, state, holders }: { startup: Startup; state: PublicState; holders: { profileId: string; shares: number }[] }) {
  return (
    <section className="panel overflow-x-auto rounded-2xl p-5">
      <p className="mb-3 text-sm text-muted-foreground">The full shareholder register, public so every holder can see who owns the company</p>
      <table className="w-full min-w-[480px] text-sm">
        <thead>
          <tr className="text-xs text-muted-foreground">
            <th className="pb-2 text-left font-normal">Holder</th>
            <th className="pb-2 text-right font-normal">Shares</th>
            <th className="pb-2 text-right font-normal">Ownership</th>
          </tr>
        </thead>
        <tbody>
          {holders.map((h) => (
            <tr key={h.profileId} className="border-t border-foreground/[0.05]">
              <td className="py-2">
                <PersonName profile={profileById(state, h.profileId)} fallbackId={h.profileId} />
                {h.profileId === s.ownerId && <span className="ml-2 text-xs text-muted-foreground">Founder</span>}
                {BOT_IDS.includes(h.profileId) && <span className="ml-2 text-xs text-muted-foreground">Demo bot</span>}
              </td>
              <td className="py-2 text-right font-mono tabular-nums">{h.shares.toLocaleString("en-US")}</td>
              <td className="py-2 text-right font-mono tabular-nums">{((h.shares / s.totalShares) * 100).toFixed(2)}%</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

// ---------------------------------------------------------------- founder tools

function FounderTools({ startup: s, state }: { startup: Startup; state: PublicState }) {
  const [open, setOpen] = useState<null | "report" | "dividend" | "payment" | "offering" | "settings">(null);
  const hasOffering = state.market.offerings.some((o) => o.startupId === s.id && o.status === "open");
  return (
    <section className="panel flex flex-wrap items-center gap-2 rounded-2xl p-4" aria-label="Founder tools">
      <span className="mr-2 text-sm font-medium">Founder tools</span>
      <Button size="sm" onClick={() => setOpen("report")}>
        Publish report
      </Button>
      <Button size="sm" variant="outline" onClick={() => setOpen("dividend")}>
        Pay dividend
      </Button>
      <Button size="sm" variant="outline" onClick={() => setOpen("payment")}>
        Record payment
      </Button>
      {!hasOffering && (
        <Button size="sm" variant="outline" onClick={() => setOpen("offering")}>
          Open offering
        </Button>
      )}
      <Button size="sm" variant="ghost" onClick={() => setOpen("settings")}>
        Settings
      </Button>
      <ReportDialog open={open === "report"} onClose={() => setOpen(null)} startup={s} />
      <DividendDialog open={open === "dividend"} onClose={() => setOpen(null)} startup={s} state={state} />
      <PaymentDialog open={open === "payment"} onClose={() => setOpen(null)} startup={s} />
      <OfferingDialog open={open === "offering"} onClose={() => setOpen(null)} startup={s} state={state} />
      <SettingsDialog open={open === "settings"} onClose={() => setOpen(null)} startup={s} />
    </section>
  );
}

function FormDialog({ open, onClose, title, description, children, submit, disabled }: { open: boolean; onClose: () => void; title: string; description: string; children: ReactNode; submit: { label: string; onClick: () => Promise<unknown> }; disabled?: boolean }) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">{children}</div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={busy || disabled}
            onClick={async () => {
              setBusy(true);
              const ok = await submit.onClick();
              setBusy(false);
              if (ok) onClose();
            }}
          >
            {busy ? "Saving…" : submit.label}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const cents = (v: string) => Math.round(Number(v.replace(/[^0-9.]/g, "") || 0) * 100);

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function ReportDialog({ open, onClose, startup: s }: { open: boolean; onClose: () => void; startup: Startup }) {
  const { run } = useData();
  const [f, setF] = useState({ period: "", periodEnd: "", revenue: "", expenses: "", cash: "", notes: "" });
  const [docs, setDocs] = useState<any[]>([]);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title="Publish a financial report"
      description="Shareholders see these figures labeled as self-reported. Attach the bank statement for the period; you can then anchor the report's hash on Solana."
      disabled={!docs.length || !f.period || !f.periodEnd}
      submit={{
        label: "Publish report",
        onClick: () =>
          run("publishReport", { startupId: s.id, period: f.period, periodEnd: f.periodEnd, revenueCents: cents(f.revenue), expensesCents: cents(f.expenses), cashCents: cents(f.cash), notes: f.notes, documentIds: docs.map((d) => d.id) }, { success: "Report published" }),
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <Field id="r-period" label="Period" hint="For example 2026-Q4 or 2026-11">
          <Input id="r-period" value={f.period} onChange={set("period")} />
        </Field>
        <Field id="r-end" label="Period end">
          <Input id="r-end" type="date" value={f.periodEnd} onChange={set("periodEnd")} />
        </Field>
        <Field id="r-rev" label="Revenue (USD)">
          <Input id="r-rev" inputMode="decimal" className="font-mono" value={f.revenue} onChange={set("revenue")} />
        </Field>
        <Field id="r-exp" label="Expenses (USD)">
          <Input id="r-exp" inputMode="decimal" className="font-mono" value={f.expenses} onChange={set("expenses")} />
        </Field>
        <Field id="r-cash" label="Cash at period end (USD)">
          <Input id="r-cash" inputMode="decimal" className="font-mono" value={f.cash} onChange={set("cash")} />
        </Field>
        <div className="space-y-1.5">
          <Label>Net profit</Label>
          <p className="flex h-9 items-center font-mono text-sm tabular-nums">{fmtUsd(cents(f.revenue) - cents(f.expenses))}</p>
        </div>
      </div>
      <Field id="r-notes" label="Notes for shareholders">
        <Textarea id="r-notes" rows={3} value={f.notes} onChange={set("notes")} />
      </Field>
      <div className="space-y-1.5">
        <Label htmlFor="r-docs">Bank statement and evidence</Label>
        <DocumentUploader id="r-docs" value={docs} onChange={setDocs} max={6} />
      </div>
    </FormDialog>
  );
}

function DividendDialog({ open, onClose, startup: s, state }: { open: boolean; onClose: () => void; startup: Startup; state: PublicState }) {
  const { run } = useData();
  const [per, setPer] = useState("");
  const [note, setNote] = useState("");
  const [reportId, setReportId] = useState<string>("none");
  const outside = state.market.holders.filter((h) => h.startupId === s.id && h.profileId !== s.ownerId && !BOT_IDS.includes(h.profileId)).reduce((a, h) => a + h.shares, 0);
  const total = cents(per) * outside;
  const cash = state.market.companyCash[s.id] ?? 0;
  const reports = state.market.reports.filter((r) => r.startupId === s.id);
  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title="Pay a dividend"
      description="Paid now from the company's test-USDC account to every outside shareholder, pro rata."
      disabled={cents(per) <= 0 || total > cash}
      submit={{ label: `Pay ${fmtUsd(total)}`, onClick: () => run("declareDividend", { startupId: s.id, perShareCents: cents(per), note, ...(reportId !== "none" ? { reportId } : {}) }, { success: "Dividend paid" }) }}
    >
      <Field id="d-per" label="Per share (USD)" hint={`${outside.toLocaleString("en-US")} shares held outside the founder`}>
        <Input id="d-per" inputMode="decimal" className="font-mono" value={per} onChange={(e) => setPer(e.target.value)} placeholder="0.02" />
      </Field>
      <p className={cn("font-mono text-sm tabular-nums", total > cash ? "text-down" : "")}>
        Total {fmtUsd(total)} of {fmtUsd(cash)} in the company account
      </p>
      {reports.length > 0 && (
        <Field id="d-report" label="From report">
          <Select value={reportId} onValueChange={setReportId}>
            <SelectTrigger id="d-report">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">Not linked</SelectItem>
              {reports.map((r) => (
                <SelectItem key={r.id} value={r.id}>
                  {r.period}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      )}
      <Field id="d-note" label="Note">
        <Input id="d-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Q4 profit share" />
      </Field>
    </FormDialog>
  );
}

function PaymentDialog({ open, onClose, startup: s }: { open: boolean; onClose: () => void; startup: Startup }) {
  const { run } = useData();
  const [f, setF] = useState({ signature: "", direction: "out", category: "vendor", amount: "", asset: "USDC", rail: "solana", counterparty: "", memo: "" });
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  const sel = (k: keyof typeof f, opts: [string, string][]) => (
    <Select value={f[k]} onValueChange={set(k)}>
      <SelectTrigger id={`p-${k}`}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {opts.map(([v, l]) => (
          <SelectItem key={v} value={v}>
            {l}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title="Record a treasury payment"
      description="Paste the Solana transaction signature. Shareholders' browsers check it moved money in or out of your treasury wallet."
      disabled={!s.treasuryWallet || !f.signature || !Number(f.amount)}
      submit={{ label: "Record payment", onClick: () => run("recordPayment", { startupId: s.id, ...f, amount: Number(f.amount) }, { success: "Payment recorded" }) }}
    >
      {!s.treasuryWallet && <p className="text-sm text-warn">Set the treasury wallet in Settings first</p>}
      <Field id="p-signature" label="Transaction signature">
        <Input id="p-signature" className="font-mono text-xs" value={f.signature} onChange={(e) => set("signature")(e.target.value.trim())} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field id="p-direction" label="Direction">
          {sel("direction", [
            ["out", "Money out"],
            ["in", "Money in"],
          ])}
        </Field>
        <Field id="p-category" label="Category">
          {sel("category", [
            ["revenue", "Revenue"],
            ["payroll", "Payroll"],
            ["vendor", "Vendor"],
            ["dividend", "Dividend"],
            ["investment", "Investment"],
            ["tax", "Tax"],
            ["other", "Other"],
          ])}
        </Field>
        <Field id="p-amount" label="Amount">
          <Input id="p-amount" inputMode="decimal" className="font-mono" value={f.amount} onChange={(e) => set("amount")(e.target.value)} />
        </Field>
        <Field id="p-asset" label="Asset">
          {sel("asset", [
            ["USDC", "USDC"],
            ["SOL", "SOL"],
          ])}
        </Field>
        <Field id="p-rail" label="Paid via">
          {sel("rail", [
            ["solana", "Solana transfer"],
            ["x402", "x402 payment"],
          ])}
        </Field>
        <Field id="p-counterparty" label="Counterparty (optional)">
          <Input id="p-counterparty" className="font-mono text-xs" value={f.counterparty} onChange={(e) => set("counterparty")(e.target.value.trim())} />
        </Field>
      </div>
      <Field id="p-memo" label="Memo">
        <Input id="p-memo" value={f.memo} onChange={(e) => set("memo")(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

function OfferingDialog({ open, onClose, startup: s, state }: { open: boolean; onClose: () => void; startup: Startup; state: PublicState }) {
  const { run } = useData();
  const last = state.market.stats[s.id]?.lastCents ?? s.listingPriceCents;
  const [f, setF] = useState({ shares: "", price: fmtPrice(last), min: "10", closes: "" });
  const founder = state.market.holders.find((h) => h.startupId === s.id && h.profileId === s.ownerId)?.shares ?? 0;
  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title="Open an offering"
      description="Sell shares from the founder's holding at a fixed price. Proceeds go to the company account."
      disabled={!Number(f.shares) || !f.closes}
      submit={{ label: "Open offering", onClick: () => run("openOffering", { startupId: s.id, sharesOffered: Number(f.shares), priceCents: cents(f.price), minShares: Number(f.min), closesAt: new Date(f.closes).toISOString() }, { success: "Offering opened" }) }}
    >
      <Field id="o-shares" label="Shares to offer" hint={`Founder holds ${founder.toLocaleString("en-US")}`}>
        <Input id="o-shares" inputMode="numeric" className="font-mono" value={f.shares} onChange={(e) => setF({ ...f, shares: e.target.value.replace(/\D/g, "") })} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field id="o-price" label="Price per share (USD)">
          <Input id="o-price" inputMode="decimal" className="font-mono" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} />
        </Field>
        <Field id="o-min" label="Minimum purchase">
          <Input id="o-min" inputMode="numeric" className="font-mono" value={f.min} onChange={(e) => setF({ ...f, min: e.target.value.replace(/\D/g, "") })} />
        </Field>
      </div>
      <Field id="o-closes" label="Closes">
        <Input id="o-closes" type="date" value={f.closes} onChange={(e) => setF({ ...f, closes: e.target.value })} />
      </Field>
    </FormDialog>
  );
}

function SettingsDialog({ open, onClose, startup: s }: { open: boolean; onClose: () => void; startup: Startup }) {
  const { run } = useData();
  const [wallet, setWallet] = useState(s.treasuryWallet ?? "");
  const [halted, setHalted] = useState(s.status === "halted");
  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title="Company settings"
      description="The treasury wallet is where shareholders check balances and payments on Solana."
      submit={{ label: "Save", onClick: () => run("updateStartup", { startupId: s.id, treasuryWallet: wallet, status: halted ? "halted" : "listed" }, { success: "Settings saved" }) }}
    >
      <Field id="s-wallet" label="Treasury wallet (Solana address)">
        <Input id="s-wallet" className="font-mono text-xs" value={wallet} onChange={(e) => setWallet(e.target.value.trim())} />
      </Field>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={halted} onChange={(e) => setHalted(e.target.checked)} className="h-4 w-4 accent-[hsl(var(--brand))]" />
        Halt trading in {s.ticker}
      </label>
    </FormDialog>
  );
}

