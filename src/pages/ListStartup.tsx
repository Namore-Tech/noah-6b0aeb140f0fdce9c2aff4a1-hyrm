import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { TestMarketTag } from "@/pages/Market";
import { useData } from "@/lib/data/DataProvider";
import { fmtUsd } from "@/lib/marketView";

export default function ListStartup() {
  const { actorId, me, run } = useData();
  const nav = useNavigate();
  const [f, setF] = useState({ name: "", ticker: "", sector: "", tagline: "", description: "", website: "", treasuryWallet: "", totalShares: "1000000", price: "1.00", offerPct: "15", offerDays: "21" });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const priceCents = Math.round(Number(f.price || 0) * 100);
  const total = Math.floor(Number(f.totalShares) || 0);
  const offered = Math.floor((total * (Number(f.offerPct) || 0)) / 100);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const listed = await run<{ id: string; ticker: string }>(
      "listStartup",
      { name: f.name, ticker: f.ticker, sector: f.sector, tagline: f.tagline, description: f.description, website: f.website, treasuryWallet: f.treasuryWallet, totalShares: total, listingPriceCents: priceCents },
      { success: `${f.ticker.toUpperCase()} listed on the test market` },
    );
    if (listed && offered > 0) {
      await run("openOffering", { startupId: listed.id, sharesOffered: offered, priceCents, minShares: 10, closesAt: new Date(Date.now() + Number(f.offerDays) * 86_400_000).toISOString() }, { success: "Offering opened" });
    }
    setBusy(false);
    if (listed) nav(`/market/${listed.ticker}`);
  }

  return (
    <form onSubmit={submit} className="mx-auto max-w-2xl space-y-8">
      <div>
        <Link to="/market" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" /> Market
        </Link>
        <div className="mt-3 flex items-center gap-2">
          <h1 className="text-2xl font-medium">List your startup</h1>
          <TestMarketTag />
        </div>
        <p className="mt-1 text-muted-foreground">You start with every share. Open an offering to sell some to investors; after that, shares trade on the order book</p>
      </div>

      <fieldset className="panel space-y-4 rounded-2xl p-5">
        <legend className="sr-only">Company</legend>
        <div className="grid gap-4 sm:grid-cols-[1fr_140px]">
          <Row id="ls-name" label="Company name">
            <Input id="ls-name" required minLength={2} maxLength={60} value={f.name} onChange={set("name")} />
          </Row>
          <Row id="ls-ticker" label="Ticker" hint="2–6 letters">
            <Input id="ls-ticker" required className="font-mono uppercase" maxLength={6} value={f.ticker} onChange={(e) => setF({ ...f, ticker: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") })} />
          </Row>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Row id="ls-sector" label="Sector">
            <Input id="ls-sector" required value={f.sector} onChange={set("sector")} placeholder="Payments" />
          </Row>
          <Row id="ls-web" label="Website (optional)">
            <Input id="ls-web" type="url" value={f.website} onChange={set("website")} placeholder="https://" />
          </Row>
        </div>
        <Row id="ls-tagline" label="One-line pitch" hint="10–140 characters">
          <Input id="ls-tagline" required minLength={10} maxLength={140} value={f.tagline} onChange={set("tagline")} />
        </Row>
        <Row id="ls-desc" label="What the company does" hint="Business model, traction, how investors earn: at least 40 characters">
          <Textarea id="ls-desc" required minLength={40} rows={5} value={f.description} onChange={set("description")} />
        </Row>
        <Row id="ls-treasury" label="Treasury wallet (optional)" hint="Solana address whose balance and payments shareholders can check. You can add it later">
          <Input id="ls-treasury" className="font-mono text-xs" value={f.treasuryWallet} onChange={(e) => setF({ ...f, treasuryWallet: e.target.value.trim() })} />
        </Row>
      </fieldset>

      <fieldset className="panel space-y-4 rounded-2xl p-5">
        <legend className="sr-only">Shares and offering</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <Row id="ls-shares" label="Total shares">
            <Input id="ls-shares" required inputMode="numeric" className="font-mono" value={f.totalShares} onChange={(e) => setF({ ...f, totalShares: e.target.value.replace(/\D/g, "") })} />
          </Row>
          <Row id="ls-price" label="Listing price per share (USD)">
            <Input id="ls-price" required inputMode="decimal" className="font-mono" value={f.price} onChange={set("price")} />
          </Row>
          <Row id="ls-offer" label="Offer to investors now (%)" hint="0 to skip">
            <Input id="ls-offer" inputMode="numeric" className="font-mono" value={f.offerPct} onChange={(e) => setF({ ...f, offerPct: e.target.value.replace(/\D/g, "") })} />
          </Row>
          <Row id="ls-days" label="Offering open for (days)">
            <Input id="ls-days" inputMode="numeric" className="font-mono" value={f.offerDays} onChange={(e) => setF({ ...f, offerDays: e.target.value.replace(/\D/g, "") })} />
          </Row>
        </div>
        <p className="font-mono text-sm tabular-nums text-muted-foreground">
          Valuation {fmtUsd(total * priceCents)} · offering {offered.toLocaleString("en-US")} shares for up to {fmtUsd(offered * priceCents)}
        </p>
      </fieldset>

      <div className="flex justify-end">
        {!actorId ? (
          <p className="text-sm text-muted-foreground">Connect your wallet to list a startup</p>
        ) : !me ? (
          <p className="text-sm text-muted-foreground">Create a profile first</p>
        ) : (
          <Button size="lg" type="submit" disabled={busy}>
            {busy ? "Listing…" : "List on the test market"}
          </Button>
        )}
      </div>
    </form>
  );
}

function Row({ id, label, hint, children }: { id: string; label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
