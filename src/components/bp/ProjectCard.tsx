import { Link } from "react-router-dom";
import { CalendarClock, Coins, Radio } from "lucide-react";
import type { Project, PublicState } from "@shared/types";
import { AvatarStack, StatusPill } from "./primitives";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { activeMembersOf, daysLeft, forecastSummary, profileById, progressOf } from "@/lib/selectors";
import { cn } from "@/lib/utils";

export function ProjectCard({ project: p, state }: { project: Project; state: PublicState }) {
  const members = activeMembersOf(state, p.id);
  const progress = progressOf(p);
  const fs = forecastSummary(state, p.id);
  const d = daysLeft(p.deadline);
  const ended = d < 0 || p.status === "completed" || p.status === "cancelled";

  const done = p.milestones.filter((m) => m.status === "done").length;

  return (
    <article className="panel lift group relative flex h-full flex-col gap-0 rounded-2xl p-3.5">
      <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
        <span className="truncate">
          {p.category}
          {p.isDemo && <span title="Demo content. Not real people or projects."> · Demo</span>}
        </span>
        <StatusPill status={p.status} />
      </div>
      <h3 className="mt-2 line-clamp-1 text-[15px] font-medium leading-snug">
        <Link to={`/projects/${p.id}`} className="after:absolute after:inset-0 after:rounded-2xl focus-visible:outline-none">
          {p.title}
        </Link>
      </h3>
      <p className="mt-0.5 line-clamp-2 text-[13px] leading-snug text-muted-foreground">{p.summary}</p>

      {p.milestones.length > 0 && (
        <div className="mt-3">
          <div className="mb-1 flex items-center justify-between text-xs text-muted-foreground">
            <span>Milestones</span>
            <span className="font-mono tabular-nums">
              {done}/{p.milestones.length}
            </span>
          </div>
          <div className="lane-track" role="progressbar" aria-label="Milestones done" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
            {progress > 0 && <div className="h-full rounded-full bg-foreground/80" style={{ width: `${progress}%` }} />}
          </div>
        </div>
      )}

      <div className="h-3" aria-hidden />
      <div className="mt-auto flex items-center gap-3 whitespace-nowrap border-t border-border pt-2.5 text-xs text-muted-foreground" style={{ marginTop: "auto" }}>
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="relative z-10 inline-flex items-center gap-1.5">
              <Coins className="h-3.5 w-3.5" aria-hidden />
              <span className="font-mono tabular-nums text-foreground">{p.plannedRewardSol} SOL</span>
              {p.onchain ? "escrow" : "planned"}
            </span>
          </TooltipTrigger>
          <TooltipContent>{p.onchain ? "Reward linked to an on-chain escrow account" : "Planned reward, not escrowed yet"}</TooltipContent>
        </Tooltip>
        <span className={cn("inline-flex items-center gap-1.5", d <= 3 && !ended && "text-destructive")}>
          <CalendarClock className="h-3.5 w-3.5" aria-hidden />
          {ended ? "Ended" : d === 0 ? "Due today" : `${d}d left`}
        </span>
        {fs.headline && fs.headline.votes > 0 && (
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="relative z-10 inline-flex items-center gap-1.5">
                <Radio className="h-3.5 w-3.5" aria-hidden />
                <span className="tabular-nums">{fs.headline.pct}%</span>
              </span>
            </TooltipTrigger>
            <TooltipContent className="max-w-[240px]">
              QuestPulse: {fs.headline.pct}% {fs.headline.leading} on “{fs.headline.question}”
            </TooltipContent>
          </Tooltip>
        )}
        <span className="relative z-10 ml-auto">
          <AvatarStack profiles={members.map((m) => profileById(state, m.profileId))} size={24} max={3} />
        </span>
      </div>
    </article>
  );
}
