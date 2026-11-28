import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Github, Globe, UserRound, Trophy, Radio } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useData } from "@/lib/data/DataProvider";
import { AddressLink, EmptyState, PersonAvatar, ProvenanceBadge, StatusPill } from "@/components/bp/primitives";
import { ProfileDialog } from "@/components/bp/ProfileDialog";
import { fmtDate, projectById, teamsOf } from "@/lib/selectors";

const ROLE: Record<string, string> = { owner: "Owner", lead: "Team lead", builder: "Builder", collaborator: "Collaborator" };

export default function ProfilePage() {
  const { id } = useParams();
  const { state, loading, actorId } = useData();
  const [editing, setEditing] = useState(false);
  if (loading || !state) return <Skeleton className="h-64 w-full rounded-xl" />;
  const profile = state.profiles.find((p) => p.id === decodeURIComponent(id ?? ""));
  if (!profile)
    return (
      <EmptyState icon={UserRound} title="Profile not found" action={<Button asChild><Link to="/projects">Browse projects</Link></Button>}>
        This person hasn't created a BuildProof profile.
      </EmptyState>
    );

  const memberships = state.memberships.filter((m) => m.profileId === profile.id && m.status === "active");
  const submissions = state.submissions.filter((s) => s.submitterId === profile.id);
  const wins = submissions.filter((s) => s.status === "winner");
  const milestoneCredits = state.projects.flatMap((p) => p.milestones.filter((m) => m.contributorIds.includes(profile.id)).map((m) => ({ p, m })));
  const isMe = actorId === profile.id;

  return (
    <div className="space-y-10">
      <header className="flex flex-wrap items-start gap-6">
        <PersonAvatar profile={profile} size={88} link={false} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{profile.displayName}</h1>
            {profile.isDemo && <ProvenanceBadge kind="demo">Demo persona</ProvenanceBadge>}
          </div>
          <p className="text-muted-foreground">
            @{profile.username} · joined {fmtDate(profile.createdAt)}
            {profile.wallet && (
              <>
                {" · "}
                <AddressLink address={profile.wallet} />
              </>
            )}
          </p>
          {profile.bio && <p className="mt-3 max-w-prose">{profile.bio}</p>}
          <div className="mt-3 flex flex-wrap gap-1.5">
            {profile.skills.map((s) => (
              <span key={s} className="chip">
                {s}
              </span>
            ))}
          </div>
          <div className="mt-3 flex gap-4 text-sm">
            {profile.githubUrl && (
              <a href={profile.githubUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 hover:underline">
                <Github className="h-4 w-4" /> GitHub
              </a>
            )}
            {profile.portfolioUrl && (
              <a href={profile.portfolioUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 hover:underline">
                <Globe className="h-4 w-4" /> Portfolio
              </a>
            )}
          </div>
        </div>
        {isMe && (
          <Button variant="outline" onClick={() => setEditing(true)}>
            Edit profile
          </Button>
        )}
      </header>

      <div className="grid gap-10 lg:grid-cols-[1fr_320px]">
        <section>
          <h2 className="mb-3 text-lg font-semibold">Projects</h2>
          {memberships.length === 0 ? (
            <p className="text-sm text-muted-foreground">Not participating in any project yet.</p>
          ) : (
            <ul className="glass divide-y divide-foreground/[0.06] rounded-2xl">
              {memberships.map((m) => {
                const p = projectById(state, m.projectId);
                if (!p) return null;
                const team = teamsOf(state, p.id).find((t) => t.id === m.teamId);
                return (
                  <li key={m.id} className="p-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link to={`/projects/${p.id}`} className="font-semibold hover:underline underline-offset-4">
                        {p.title}
                      </Link>
                      <StatusPill status={p.status} />
                    </div>
                    <p className="text-sm text-muted-foreground">
                      {ROLE[m.role]}
                      {team ? ` · ${team.name}` : ""} · since {fmtDate(m.joinedAt)}
                    </p>
                    {m.contribution && <p className="mt-1 text-sm">{m.contribution}</p>}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
        <aside className="space-y-8">
          <section>
            <h2 className="mb-3 text-sm font-semibold">Submissions</h2>
            {submissions.length === 0 ? (
              <p className="text-sm text-muted-foreground">No submissions yet.</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {submissions.map((s) => (
                  <li key={s.id}>
                    {s.status === "winner" && <Trophy className="mr-1 inline h-3.5 w-3.5 text-chain" />}
                    <Link to={`/projects/${s.projectId}?tab=submissions`} className="hover:underline">
                      {s.title}
                    </Link>{" "}
                    <span className="text-muted-foreground">· {s.status.replace("_", " ")}</span>
                  </li>
                ))}
              </ul>
            )}
            {wins.length > 0 && <p className="mt-2 text-xs text-muted-foreground">Winner selections are recorded in the app. On-chain payouts are shown on each project's Funding tab.</p>}
          </section>
          <section>
            <h2 className="mb-3 text-sm font-semibold">Milestone credits</h2>
            {milestoneCredits.length === 0 ? (
              <p className="text-sm text-muted-foreground">None yet.</p>
            ) : (
              <ul className="space-y-1.5 text-sm">
                {milestoneCredits.map(({ p, m }) => (
                  <li key={m.id}>
                    {m.title} <span className="text-muted-foreground">· {p.title} ({m.status.replace("_", " ")})</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {isMe && (
            <section className="rounded-xl border border-pulse/25 bg-pulse/5 p-4 text-sm">
              <Radio className="mb-1 h-4 w-4 text-pulse" /> You've voted on {Object.keys(state.myVotes).length} QuestPulse forecast(s). Votes are private; others only see totals.
            </section>
          )}
        </aside>
      </div>
      <ProfileDialog open={editing} onOpenChange={setEditing} />
    </div>
  );
}
