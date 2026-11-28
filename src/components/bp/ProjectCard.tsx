import { Link } from "react-router-dom";
import { CalendarClock, Users, FileCheck2, Radio, Coins } from "lucide-react";
import type { Project, PublicState } from "@shared/types";
import { StatusPill, PersonAvatar, ProvenanceBadge } from "./primitives";
import { activeMembersOf, deadlineLabel, forecastSummary, participantCount, profileById, progressOf, submissionsOf, teamsOf } from "@/lib/selectors";

export function ProjectCard({ project: p, state }: { project: Project; state: PublicState }) {
  const owner = profileById(state, p.ownerId);
  const members = activeMembersOf(state, p.id).filter((m) => m.role !== "owner");
  const progress = progressOf(p);
  const fs = forecastSummary(state, p.id);
  const teams = teamsOf(state, p.id);
  const subs = submissionsOf(state, p.id).length;

  return (
    <article className="group relative flex flex-col rounded-xl border bg-card p-5 transition-colors hover:border-foreground/30">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <StatusPill status={p.status} />
        <span className="text-xs text-muted-foreground">{p.category}</span>
        {p.participation === "restricted" && <span className="text-xs text-muted-foreground">· Approval required</span>}
        {p.isDemo && <ProvenanceBadge kind="demo" className="ml-auto" />}
      </div>
      <h3 className="font-display text-lg font-bold leading-snug">
        <Link to={`/projects/${p.id}`} className="after:absolute after:inset-0 focus-visible:outline-none">
          {p.title}
        </Link>
      </h3>
      <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{p.summary}</p>

      <div className="mt-4 flex flex-wrap gap-1.5">
        {p.skills.slice(0, 4).map((s) => (
          <span key={s} className="rounded-md bg-secondary px-2 py-0.5 text-xs">
            {s}
          </span>
        ))}
      </div>

      <div className="mt-4">
        <div className="mb-1 flex justify-between text-xs text-muted-foreground">
          <span>Milestones</span>
          <span>{progress}%</span>
        </div>
        <div className="lane-track">
          <div className="h-full rounded-full bg-primary" style={{ width: `${Math.max(2, progress)}%` }} />
        </div>
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-xs text-muted-foreground">
        <div className="flex items-center gap-1.5">
          <CalendarClock className="h-3.5 w-3.5" aria-hidden />
          <dt className="sr-only">Deadline</dt>
          <dd>{deadlineLabel(p.deadline)}</dd>
        </div>
        <div className="flex items-center gap-1.5">
          <Coins className="h-3.5 w-3.5" aria-hidden />
          <dt className="sr-only">Reward</dt>
          <dd>
            {p.plannedRewardSol} SOL planned{p.onchain ? <span className="text-chain"> · escrow linked</span> : ""}
          </dd>
        </div>
        <div className="flex items-center gap-1.5">
          <Users className="h-3.5 w-3.5" aria-hidden />
          <dt className="sr-only">Participants</dt>
          <dd>
            {participantCount(state, p.id)}/{p.maxParticipants} builders{teams.length ? `, ${teams.length} team${teams.length > 1 ? "s" : ""}` : ""}
          </dd>
        </div>
        <div className="flex items-center gap-1.5">
          <FileCheck2 className="h-3.5 w-3.5" aria-hidden />
          <dt className="sr-only">Submissions</dt>
          <dd>
            {subs} submission{subs === 1 ? "" : "s"}
          </dd>
        </div>
      </dl>

      {fs.headline && (
        <div className="mt-4 flex items-start gap-2 rounded-lg border border-pulse/25 bg-pulse/5 p-2.5 text-xs">
          <Radio className="mt-0.5 h-3.5 w-3.5 shrink-0 text-pulse" aria-hidden />
          <span className="min-w-0">
            <span className="line-clamp-1">{fs.headline.question}</span>
            <span className="text-pulse">
              {fs.headline.votes ? `${fs.headline.pct}% ${fs.headline.leading}` : "No votes yet"} · {fs.headline.votes} vote{fs.headline.votes === 1 ? "" : "s"}
            </span>
          </span>
        </div>
      )}

      <div className="mt-auto flex items-center justify-between pt-4">
        <div className="flex items-center gap-2 text-xs">
          <PersonAvatar profile={owner} size={24} link={false} className="ring-0" />
          <span className="text-muted-foreground">{owner?.displayName ?? "Unknown owner"}</span>
        </div>
        <div className="flex -space-x-2">
          {members.slice(0, 4).map((m) => (
            <PersonAvatar key={m.id} profile={profileById(state, m.profileId)} size={24} link={false} />
          ))}
          {members.length > 4 && <span className="flex h-6 w-6 items-center justify-center rounded-full bg-secondary text-[10px] ring-2 ring-background">+{members.length - 4}</span>}
        </div>
      </div>
    </article>
  );
}
