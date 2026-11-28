import { Link } from "react-router-dom";
import { useMemo } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { CalendarClock, Compass, Inbox, Trophy, FolderKanban, UsersRound, Coins, Radio, Plus, ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useData } from "@/lib/data/DataProvider";
import { EmptyState, PersonAvatar, ProvenanceBadge, SectionHeading, Stat } from "@/components/bp/primitives";
import { ProjectCard } from "@/components/bp/ProjectCard";
import { daysLeft, fmtDate, profileById, projectById, timeAgo } from "@/lib/selectors";
import { scoutProjects } from "@shared/agents";
import { cn } from "@/lib/utils";

export default function Index() {
  const { state, loading, actorId, me, run } = useData();
  const { connected } = useWallet();
  const { setVisible } = useWalletModal();

  const mine = useMemo(() => {
    if (!state || !actorId) return null;
    const memberships = state.memberships.filter((m) => m.profileId === actorId);
    const owned = state.projects.filter((p) => p.ownerId === actorId);
    const joinedIds = new Set(memberships.filter((m) => m.status === "active" && m.role !== "owner").map((m) => m.projectId));
    const joined = state.projects.filter((p) => joinedIds.has(p.id));
    const involved = [...owned, ...joined];
    const invites = memberships.filter((m) => m.status === "invited");
    const pending = memberships.filter((m) => m.status === "pending");
    const ownedIds = new Set(owned.map((p) => p.id));
    const requests = state.memberships.filter((m) => m.status === "pending" && ownedIds.has(m.projectId));
    const wins = state.submissions.filter((s) => s.submitterId === actorId && s.status === "winner");
    const fundTxs = state.txRecords.filter((t) => t.wallet === actorId && t.kind === "fund_request");
    const claimTxs = state.txRecords.filter((t) => t.wallet === actorId && t.kind === "claim_reward");
    const votes = Object.keys(state.myVotes).length;
    const upcoming = involved
      .flatMap((p) => [
        { projectId: p.id, title: p.title, label: "Deadline", due: p.deadline },
        ...p.milestones.filter((m) => m.status !== "done").map((m) => ({ projectId: p.id, title: p.title, label: m.title, due: m.dueDate })),
      ])
      .filter((x) => daysLeft(x.due) >= -1 && daysLeft(x.due) <= 14)
      .sort((a, b) => a.due.localeCompare(b.due))
      .slice(0, 5);
    return { owned, joined, involved, invites, pending, requests, wins, fundTxs, claimTxs, votes, upcoming };
  }, [state, actorId]);

  const recs = useMemo(() => (state && me?.skills.length ? scoutProjects(state, me.skills, { now: new Date(), excludeProfileId: me.id, limit: 4 }) : []), [state, me]);

  if (loading || !state)
    return (
      <div className="space-y-6">
        <Skeleton className="h-36 w-full" />
        <div className="grid gap-4 md:grid-cols-3">
          <Skeleton className="h-52" />
          <Skeleton className="h-52" />
          <Skeleton className="h-52" />
        </div>
      </div>
    );

  const active = state.projects.filter((p) => p.status === "open" || p.status === "in_progress" || p.status === "review");
  const featured = recs.length ? recs.map((r) => r.project) : active.slice(0, 4);
  const firstName = me?.displayName.replace(/\s*\(demo\)/i, "").split(" ")[0];

  return (
    <div className="space-y-10">
      <section className="flex flex-wrap items-end justify-between gap-6">
        <div className="max-w-2xl">
          <h1 className="text-3xl font-semibold leading-tight tracking-tight sm:text-[40px]">{me ? `Welcome back, ${firstName}` : "Bring an idea. Find a builder."}</h1>
          <p className="mt-2 text-muted-foreground">{me ? "Here's what's moving across your projects." : "Prove what you can create, with rewards escrowed on Solana."}</p>
          <div className="mt-4 flex flex-wrap gap-1.5">
            <ProvenanceBadge kind="onchain">Escrow on-chain</ProvenanceBadge>
            <ProvenanceBadge kind="offchain">Projects off-chain</ProvenanceBadge>
            <ProvenanceBadge kind="pulse">QuestPulse opinion</ProvenanceBadge>
            <ProvenanceBadge kind="x402">x402 research</ProvenanceBadge>
          </div>
        </div>
        <div className="flex gap-2">
          {!connected && !actorId ? (
            <Button onClick={() => setVisible(true)}>Connect wallet</Button>
          ) : (
            <Button asChild className="gap-1.5">
              <Link to="/projects/new">
                <Plus className="h-4 w-4" /> New project
              </Link>
            </Button>
          )}
          <Button variant="outline" asChild>
            <Link to="/projects">Discover</Link>
          </Button>
        </div>
      </section>

      {mine && (
        <section aria-label="Your stats" className="glass grid grid-cols-2 gap-6 rounded-2xl p-5 sm:grid-cols-3 lg:grid-cols-5">
          <Stat icon={FolderKanban} label="Owned" value={mine.owned.length} sub={`${mine.owned.filter((p) => p.status !== "completed" && p.status !== "cancelled").length} active`} />
          <Stat icon={UsersRound} label="Joined" value={mine.joined.length} sub={mine.pending.length ? `${mine.pending.length} pending` : "active"} />
          <Stat icon={Coins} label="Funding txs" value={mine.fundTxs.length} sub={<span className="text-chain">on-chain</span>} />
          <Stat icon={Trophy} label="Wins" value={mine.wins.length} sub={`${mine.claimTxs.length} claimed`} />
          <Stat icon={Radio} label="Votes" value={mine.votes} sub={<span className="text-pulse">QuestPulse</span>} />
        </section>
      )}

      {mine && (mine.invites.length > 0 || mine.requests.length > 0) && (
        <section className="space-y-2">
          <SectionHeading title="Needs you" />
          {mine.invites.map((m) => {
            const p = projectById(state, m.projectId);
            return (
              <div key={m.id} className="glass flex flex-wrap items-center gap-3 rounded-2xl p-3.5 pl-4">
                <Inbox className="h-4 w-4 text-muted-foreground" aria-hidden />
                <p className="min-w-0 flex-1 text-sm">
                  Invited to <Link className="font-medium underline-offset-4 hover:underline" to={`/projects/${m.projectId}`}>{p?.title}</Link> <span className="text-muted-foreground">as {m.role}</span>
                </p>
                <Button size="sm" onClick={() => run("respondInvite", { membershipId: m.id, accept: true }, { success: "Invitation accepted" })}>
                  Accept
                </Button>
                <Button size="sm" variant="ghost" onClick={() => run("respondInvite", { membershipId: m.id, accept: false }, { success: "Invitation declined" })}>
                  Decline
                </Button>
              </div>
            );
          })}
          {mine.requests.map((m) => {
            const p = projectById(state, m.projectId);
            const who = profileById(state, m.profileId);
            return (
              <div key={m.id} className="glass flex flex-wrap items-center gap-3 rounded-2xl p-3.5 pl-4">
                <PersonAvatar profile={who} size={28} />
                <p className="min-w-0 flex-1 text-sm">
                  <span className="font-medium">{who?.displayName}</span> <span className="text-muted-foreground">wants to join</span> <Link className="underline-offset-4 hover:underline" to={`/projects/${m.projectId}`}>{p?.title}</Link>
                </p>
                <Button size="sm" onClick={() => run("decideRequest", { membershipId: m.id, approve: true }, { success: "Request approved" })}>
                  Approve
                </Button>
                <Button size="sm" variant="ghost" onClick={() => run("decideRequest", { membershipId: m.id, approve: false }, { success: "Request declined" })}>
                  Decline
                </Button>
              </div>
            );
          })}
        </section>
      )}

      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="space-y-10">
          {mine && mine.involved.length > 0 && (
            <section>
              <SectionHeading title="Your projects" />
              <div className="grid gap-4 sm:grid-cols-2">
                {mine.involved.slice(0, 4).map((p) => (
                  <ProjectCard key={p.id} project={p} state={state} />
                ))}
              </div>
            </section>
          )}

          <section>
            <SectionHeading
              title={recs.length ? "Matched to your skills" : "Active projects"}
              action={
                <Button variant="ghost" size="sm" asChild className="gap-1">
                  <Link to="/projects">
                    All <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </Button>
              }
            />
            {featured.length === 0 ? (
              <EmptyState icon={Compass} title="No active projects" action={<Button asChild><Link to="/projects/new">Publish one</Link></Button>} />
            ) : (
              <div className="grid gap-4 sm:grid-cols-2">
                {featured.map((p) => (
                  <ProjectCard key={p.id} project={p} state={state} />
                ))}
              </div>
            )}
          </section>
        </div>

        <aside className="space-y-6">
          <section className="glass rounded-2xl p-5">
            <h2 className="mb-3 text-sm font-semibold">Coming up</h2>
            {!mine ? (
              <p className="text-sm text-muted-foreground">Connect a wallet to see your deadlines.</p>
            ) : mine.upcoming.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nothing due in two weeks.</p>
            ) : (
              <ol className="space-y-3">
                {mine.upcoming.map((u, i) => {
                  const d = daysLeft(u.due);
                  return (
                    <li key={i} className="flex gap-3">
                      <span className={cn("mt-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg", d <= 2 ? "bg-destructive/10 text-destructive" : "bg-foreground/[0.05] text-muted-foreground")}>
                        <CalendarClock className="h-3.5 w-3.5" aria-hidden />
                      </span>
                      <div className="min-w-0 text-sm">
                        <Link to={`/projects/${u.projectId}`} className="line-clamp-1 font-medium underline-offset-4 hover:underline">
                          {u.label}
                        </Link>
                        <div className="truncate text-xs text-muted-foreground">
                          {fmtDate(u.due)} · {d < 0 ? "overdue" : d === 0 ? "today" : `${d}d`}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>

          {mine && mine.wins.length > 0 && (
            <section className="glass rounded-2xl p-5 text-sm">
              <Trophy className="mb-2 h-5 w-5 text-brand" aria-hidden />
              {mine.wins.length} win{mine.wins.length > 1 ? "s" : ""}. Claim from each project's Funding tab.
            </section>
          )}

          <section className="glass rounded-2xl p-5">
            <h2 className="mb-3 text-sm font-semibold">Activity</h2>
            {state.activities.length === 0 ? (
              <p className="text-sm text-muted-foreground">No activity yet.</p>
            ) : (
              <ul className="space-y-3">
                {state.activities.slice(0, 7).map((a) => {
                  const who = profileById(state, a.actorId);
                  return (
                    <li key={a.id} className="flex gap-2.5 text-sm">
                      <PersonAvatar profile={who} size={24} />
                      <div className="min-w-0">
                        <p className="line-clamp-2 leading-snug">{a.message}</p>
                        <p className="text-xs text-muted-foreground">{timeAgo(a.createdAt)}</p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
