import { Link } from "react-router-dom";
import type { ReactNode } from "react";
import {
  Link2,
  Database,
  FlaskConical,
  Radio,
  Receipt,
  ExternalLink,
  BarChart3,
  Wrench,
  Palette,
  Coins,
  Server,
  GraduationCap,
  Users,
  Gamepad2,
  Sparkles,
  Boxes,
  type LucideIcon,
} from "lucide-react";
import type { Profile, ProjectStatus } from "@shared/types";
import { cn } from "@/lib/utils";
import { initials } from "@/lib/selectors";
import { explorerAddress, explorerTx } from "@/lib/config";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export type Provenance = "onchain" | "offchain" | "x402" | "pulse" | "demo";

const PROV: Record<Provenance, { label: string; cls: string; icon: LucideIcon; title: string }> = {
  onchain: { label: "On-chain", cls: "text-chain bg-chain/10", icon: Link2, title: "Read live from the Solana program (devnet)" },
  offchain: { label: "Off-chain", cls: "text-muted-foreground bg-foreground/[0.05]", icon: Database, title: "Stored in BuildProof's app database" },
  x402: { label: "x402", cls: "text-x402 bg-x402/10", icon: Receipt, title: "HTTP payment record. Not escrow." },
  pulse: { label: "Opinion", cls: "text-pulse bg-pulse/10", icon: Radio, title: "QuestPulse votes are community opinion, not verified truth" },
  demo: { label: "Demo", cls: "text-pulse bg-pulse/[0.08] ring-1 ring-inset ring-pulse/25", icon: FlaskConical, title: "Demo content. Not real people or projects." },
};

export function ProvenanceBadge({ kind, className, children, iconOnly }: { kind: Provenance; className?: string; children?: ReactNode; iconOnly?: boolean }) {
  const p = PROV[kind];
  const Icon = p.icon;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className={cn("inline-flex shrink-0 cursor-default items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium leading-4", iconOnly && "px-1.5", p.cls, className)}>
          <Icon className="h-3 w-3" aria-hidden />
          {iconOnly ? <span className="sr-only">{p.label}</span> : children ?? p.label}
        </span>
      </TooltipTrigger>
      <TooltipContent>{p.title}</TooltipContent>
    </Tooltip>
  );
}

const STATUS: Record<ProjectStatus, { label: string; dot: string }> = {
  open: { label: "Open", dot: "bg-ok" },
  in_progress: { label: "In progress", dot: "bg-x402" },
  review: { label: "In review", dot: "bg-pulse" },
  completed: { label: "Completed", dot: "bg-foreground" },
  cancelled: { label: "Cancelled", dot: "bg-destructive" },
};

export function StatusPill({ status }: { status: ProjectStatus }) {
  const s = STATUS[status];
  return (
    <span className="chip">
      <span className={cn("h-1.5 w-1.5 rounded-full", s.dot)} aria-hidden />
      {s.label}
    </span>
  );
}

const CATEGORY_ICON: Record<string, LucideIcon> = {
  Analytics: BarChart3,
  "Developer Tools": Wrench,
  Design: Palette,
  DeFi: Coins,
  Infrastructure: Server,
  Education: GraduationCap,
  Community: Users,
  Gaming: Gamepad2,
  AI: Sparkles,
};

function hueOf(text: string) {
  return [...text].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 11);
}

/** Category glyph tile used as a project's icon. */
export function ProjectGlyph({ category, title, size = 44 }: { category: string; title: string; size?: number }) {
  const Icon = CATEGORY_ICON[category] ?? Boxes;
  const h = hueOf(title);
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center rounded-xl ring-1 ring-inset ring-foreground/[0.06]"
      style={{
        width: size,
        height: size,
        background: `linear-gradient(140deg, hsl(${h} 70% 92% / 0.9), hsl(${(h + 40) % 360} 60% 84% / 0.75))`,
        color: `hsl(${h} 45% 30%)`,
      }}
    >
      <Icon style={{ width: size * 0.45, height: size * 0.45 }} strokeWidth={1.75} />
    </span>
  );
}

export function PersonAvatar({ profile, size = 36, link = true, className }: { profile?: Profile | null; size?: number; link?: boolean; className?: string }) {
  const h = profile ? hueOf(profile.id) : 220;
  const body = profile?.avatarUrl ? (
    <img src={profile.avatarUrl} alt="" className="h-full w-full object-cover" />
  ) : (
    <span className="font-semibold" style={{ fontSize: Math.max(9, size * 0.38) }}>
      {initials(profile)}
    </span>
  );
  const el = (
    <span
      className={cn("inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full ring-2 ring-card", className)}
      style={{ width: size, height: size, background: `linear-gradient(145deg, hsl(${h} 75% 88%), hsl(${(h + 30) % 360} 65% 78%))`, color: `hsl(${h} 50% 22%)` }}
      aria-hidden={!!link}
    >
      {body}
    </span>
  );
  if (!link || !profile) return el;
  return (
    <Link to={`/profiles/${encodeURIComponent(profile.id)}`} aria-label={profile.displayName} className="rounded-full transition-transform duration-fast ease-smooth hover:-translate-y-0.5">
      {el}
    </Link>
  );
}

export function AvatarStack({ profiles, size = 26, max = 4 }: { profiles: (Profile | undefined)[]; size?: number; max?: number }) {
  const shown = profiles.filter(Boolean).slice(0, max) as Profile[];
  const extra = profiles.length - shown.length;
  return (
    <div className="flex -space-x-2">
      {shown.map((p) => (
        <Tooltip key={p.id}>
          <TooltipTrigger asChild>
            <span>
              <PersonAvatar profile={p} size={size} link={false} />
            </span>
          </TooltipTrigger>
          <TooltipContent>{p.displayName}</TooltipContent>
        </Tooltip>
      ))}
      {extra > 0 && (
        <span className="inline-flex items-center justify-center rounded-full bg-secondary text-[10px] font-medium ring-2 ring-card" style={{ width: size, height: size }}>
          +{extra}
        </span>
      )}
    </div>
  );
}

export function PersonName({ profile, fallbackId }: { profile?: Profile | null; fallbackId?: string }) {
  if (!profile) return <span className="text-muted-foreground">{fallbackId ? `${fallbackId.slice(0, 4)}…` : "Unknown"}</span>;
  return (
    <Link to={`/profiles/${encodeURIComponent(profile.id)}`} className="font-medium underline-offset-4 hover:underline">
      {profile.displayName}
    </Link>
  );
}

export function EmptyState({ icon: Icon, title, children, action }: { icon: LucideIcon; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center rounded-2xl border border-dashed border-foreground/10 px-6 py-12 text-center">
      <span className="mb-3 inline-flex h-11 w-11 items-center justify-center rounded-full bg-foreground/[0.05]">
        <Icon className="h-5 w-5 text-muted-foreground" aria-hidden />
      </span>
      <p className="font-medium">{title}</p>
      {children && <div className="mt-1 max-w-sm text-sm text-muted-foreground">{children}</div>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function Lane({ label, value, tone, detail, provenance }: { label: string; value: number | null; tone: "built" | "chain" | "pulse"; detail: ReactNode; provenance: Provenance }) {
  const bar = tone === "chain" ? "bg-chain" : tone === "pulse" ? "bg-pulse" : "bg-foreground";
  return (
    <div className="min-w-0">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-sm font-medium">{label}</span>
        <span className="flex items-center gap-1.5">
          {value !== null && <span className="text-sm font-semibold tabular-nums">{Math.round(value)}%</span>}
          <ProvenanceBadge kind={provenance} iconOnly />
        </span>
      </div>
      <div className="lane-track" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value ?? undefined}>
        {value === null ? (
          <div className="absolute inset-0 bg-[repeating-linear-gradient(135deg,transparent_0_5px,hsl(var(--foreground)/0.08)_5px_7px)]" />
        ) : (
          <div className={cn("h-full rounded-full transition-[width] duration-700 ease-smooth", bar)} style={{ width: `${Math.max(2, Math.min(100, value))}%` }} />
        )}
      </div>
      <div className="mt-2 truncate text-xs text-muted-foreground">{detail}</div>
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

export function Stat({ label, value, sub, icon: Icon }: { label: string; value: ReactNode; sub?: ReactNode; icon?: LucideIcon }) {
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        {Icon && <Icon className="h-3.5 w-3.5" aria-hidden />}
        {label}
      </div>
      <div className="mt-1 text-2xl font-semibold tabular-nums tracking-tight">{value}</div>
      {sub && <div className="mt-0.5 text-xs text-muted-foreground">{sub}</div>}
    </div>
  );
}

export function SectionHeading({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h2 className="text-lg font-semibold">{title}</h2>
        {children && <p className="mt-0.5 text-sm text-muted-foreground">{children}</p>}
      </div>
      {action}
    </div>
  );
}

/** Small (i) affordance that holds secondary explanations in a tooltip. */
export function InfoTip({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" className={cn("inline-flex h-5 w-5 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground", className)} aria-label="More info">
          <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" aria-hidden>
            <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.3" />
            <path d="M8 7.2v3.6M8 5.1v.1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-[280px]">{children}</TooltipContent>
    </Tooltip>
  );
}
