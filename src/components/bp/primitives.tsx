import { Link } from "react-router-dom";
import type { ReactNode } from "react";
import { Link2, Database, FlaskConical, Radio, Receipt, ExternalLink } from "lucide-react";
import type { Profile, ProjectStatus } from "@shared/types";
import { cn } from "@/lib/utils";
import { initials } from "@/lib/selectors";
import { explorerAddress, explorerTx } from "@/lib/config";

export type Provenance = "onchain" | "offchain" | "x402" | "pulse" | "demo";

const PROV: Record<Provenance, { label: string; cls: string; icon: typeof Link2; title: string }> = {
  onchain: { label: "On-chain", cls: "text-chain border-chain/40 bg-chain/10", icon: Link2, title: "Read live from the Solana program on devnet" },
  offchain: { label: "Off-chain", cls: "text-muted-foreground border-border bg-secondary", icon: Database, title: "Stored by BuildProof's app database" },
  x402: { label: "x402", cls: "text-x402 border-x402/40 bg-x402/10", icon: Receipt, title: "HTTP payment record (not escrow)" },
  pulse: { label: "Community opinion", cls: "text-pulse border-pulse/40 bg-pulse/10", icon: Radio, title: "QuestPulse votes express opinion, not verified truth" },
  demo: { label: "Demo", cls: "text-pulse border-pulse/50 bg-pulse/5 border-dashed", icon: FlaskConical, title: "Demo content — not real people or projects" },
};

export function ProvenanceBadge({ kind, className, children }: { kind: Provenance; className?: string; children?: ReactNode }) {
  const p = PROV[kind];
  const Icon = p.icon;
  return (
    <span title={p.title} className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-4", p.cls, className)}>
      <Icon className="h-3 w-3" aria-hidden />
      {children ?? p.label}
    </span>
  );
}

const STATUS: Record<ProjectStatus, { label: string; cls: string }> = {
  open: { label: "Open", cls: "bg-ok/15 text-ok" },
  in_progress: { label: "In progress", cls: "bg-x402/15 text-x402" },
  review: { label: "In review", cls: "bg-pulse/15 text-pulse" },
  completed: { label: "Completed", cls: "bg-primary/15 text-primary" },
  cancelled: { label: "Cancelled", cls: "bg-destructive/15 text-destructive" },
};

export function StatusPill({ status }: { status: ProjectStatus }) {
  const s = STATUS[status];
  return <span className={cn("inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium", s.cls)}>{s.label}</span>;
}

export function PersonAvatar({ profile, size = 36, link = true, className }: { profile?: Profile | null; size?: number; link?: boolean; className?: string }) {
  const hue = profile ? [...profile.id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7) : 220;
  const body = profile?.avatarUrl ? (
    <img src={profile.avatarUrl} alt="" className="h-full w-full object-cover" />
  ) : (
    <span className="font-display font-bold" style={{ fontSize: size * 0.38 }}>
      {initials(profile)}
    </span>
  );
  const el = (
    <span
      className={cn("inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full text-background ring-2 ring-background", className)}
      style={{ width: size, height: size, background: `hsl(${hue} 70% 72%)` }}
      aria-hidden={!!link}
    >
      {body}
    </span>
  );
  if (!link || !profile) return el;
  return (
    <Link to={`/profiles/${encodeURIComponent(profile.id)}`} aria-label={profile.displayName} className="rounded-full">
      {el}
    </Link>
  );
}

export function PersonName({ profile, fallbackId }: { profile?: Profile | null; fallbackId?: string }) {
  if (!profile) return <span className="text-muted-foreground">{fallbackId ? `${fallbackId.slice(0, 4)}…` : "Unknown"}</span>;
  return (
    <Link to={`/profiles/${encodeURIComponent(profile.id)}`} className="font-medium hover:underline underline-offset-4">
      {profile.displayName}
    </Link>
  );
}

export function EmptyState({ icon: Icon, title, children, action }: { icon: typeof Link2; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center rounded-xl border border-dashed px-6 py-10 text-center">
      <Icon className="mb-3 h-7 w-7 text-muted-foreground" aria-hidden />
      <p className="font-display text-lg font-medium">{title}</p>
      {children && <div className="mt-1 max-w-md text-sm text-muted-foreground">{children}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Lane({ label, value, tone, detail, provenance }: { label: string; value: number | null; tone: "built" | "chain" | "pulse"; detail: ReactNode; provenance: Provenance }) {
  const bar = tone === "chain" ? "bg-chain" : tone === "pulse" ? "bg-pulse" : "bg-primary";
  return (
    <div className="min-w-0">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="font-display text-sm font-medium">{label}</span>
        <ProvenanceBadge kind={provenance} />
      </div>
      <div className="lane-track" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value ?? undefined}>
        {value === null ? (
          <div className="absolute inset-0 bg-[repeating-linear-gradient(135deg,transparent_0_6px,hsl(var(--border))_6px_8px)]" />
        ) : (
          <div className={cn("h-full rounded-full transition-[width] duration-700", bar)} style={{ width: `${Math.max(2, Math.min(100, value))}%` }} />
        )}
      </div>
      <div className="mt-1.5 truncate text-xs text-muted-foreground">{detail}</div>
    </div>
  );
}

export function TxLink({ sig, children }: { sig: string; children?: ReactNode }) {
  return (
    <a href={explorerTx(sig)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-mono text-xs text-chain hover:underline">
      {children ?? `${sig.slice(0, 6)}…${sig.slice(-6)}`}
      <ExternalLink className="h-3 w-3" aria-hidden />
    </a>
  );
}

export function AddressLink({ address }: { address: string }) {
  return (
    <a href={explorerAddress(address)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-mono text-xs hover:underline">
      {address.slice(0, 4)}…{address.slice(-4)}
      <ExternalLink className="h-3 w-3" aria-hidden />
    </a>
  );
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-sm text-muted-foreground">{label}</div>
      <div className="font-display text-2xl font-bold leading-tight">{value}</div>
      {sub && <div className="text-xs text-muted-foreground">{sub}</div>}
    </div>
  );
}

export function SectionHeading({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className="text-xl font-bold">{title}</h2>
        {children && <p className="mt-0.5 text-sm text-muted-foreground">{children}</p>}
      </div>
      {action}
    </div>
  );
}
