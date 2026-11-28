import { Link } from "react-router-dom";
import { ArrowUpRight, CalendarClock, Coins, Radio } from "lucide-react";
import type { Project, PublicState } from "@shared/types";
import { AvatarStack, ProjectGlyph, ProvenanceBadge, StatusPill } from "./primitives";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { activeMembersOf, daysLeft, forecastSummary, profileById, progressOf } from "@/lib/selectors";
import { cn } from "@/lib/utils";

export function ProjectCard({ project: p, state }: { project: Project; state: PublicState }) {
  const members = activeMembersOf(state, p.id);
  const progress = progressOf(p);
  const fs = forecastSummary(state, p.id);
  const d = daysLeft(p.deadline);
  const ended = d < 0 || p.status === "completed" || p.status === "cancelled";

  return (
    <article className="glass lift group relative flex h-full flex-col rounded-2xl p-5">
      <div className="flex items-start justify-between gap-3">
        <ProjectGlyph category={p.category} title={p.title} />
        <div className="flex items-center gap-1.5">
          {p.isDemo && <ProvenanceBadge kind="demo" iconOnly />}
          <StatusPill status={p.status} />
        </div>
      </div>
      <span className="mt-4 text-xs text-muted-foreground">{p.category}</span>
      <h3 className="mt-0.5 line-clamp-1 text-[15px] font-semibold leading-snug">
        <Link to={`/projects/${p.id}`} className="after:absolute after:inset-0 after:rounded-2xl focus-visible:outline-none">
          {p.title}
        </Link>
      </h3>
      <p className="mt-1 line-clamp-1 text-sm text-muted-foreground">{p.summary}</p>

      <div className="mt-5">
        <div className="mb-1.5 flex items-center justify-between text-xs">
          <span className="text-muted-foreground">Progress</span>
          <span className="font-medium tabular-nums">{progress}%</span>
        </div>
        <div className="lane-track">
          <div className="h-full rounded-full bg-foreground transition-[width] duration-700 ease-smooth" style={{ width: `${Math.max(2, progress)}%` }} />
        </div>
      </div>

      <div className="mt-auto flex items-center gap-3 whitespace-nowrap pt-5 text-xs">
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="relative z-10 inline-flex items-center gap-1.5 font-medium">
              <Coins className="h-3.5 w-3.5 text-brand" aria-hidden />
              {p.plannedRewardSol} SOL
            </span>
          </TooltipTrigger>
          <TooltipContent>{p.onchain ? "Planned reward · escrow account linked" : "Planned reward · not yet escrowed"}</TooltipContent>
        </Tooltip>
        <span className={cn("inline-flex items-center gap-1.5", d <= 3 && !ended ? "text-destructive" : "text-muted-foreground")}>
          <CalendarClock className="h-3.5 w-3.5" aria-hidden />
          {ended ? "Ended" : d === 0 ? "Today" : `${d}d left`}
        </span>
        {fs.headline && fs.headline.votes > 0 && (
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="relative z-10 inline-flex items-center gap-1 text-pulse">
                <Radio className="h-3.5 w-3.5" aria-hidden />
                {fs.headline.pct}%
              </span>
            </TooltipTrigger>
            <TooltipContent className="max-w-[240px]">
              QuestPulse: {fs.headline.pct}% {fs.headline.leading} · {fs.headline.question}
            </TooltipContent>
          </Tooltip>
        )}
        <span className="ml-auto flex items-center gap-2">
          <span className="relative z-10"><AvatarStack profiles={members.map((m) => profileById(state, m.profileId))} size={24} max={3} /></span>
          <span className="pointer-events-none inline-flex h-7 w-7 items-center justify-center rounded-full bg-foreground/[0.06] text-foreground transition-colors duration-fast group-hover:bg-foreground group-hover:text-background" aria-hidden>
            <ArrowUpRight className="h-3.5 w-3.5" />
          </span>
        </span>
      </div>
    </article>
  );
}
