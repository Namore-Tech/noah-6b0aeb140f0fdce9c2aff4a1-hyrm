import { Link } from "react-router-dom";
import { useMemo } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { Activity as ActivityIcon, CalendarClock, Compass, Inbox, Sparkles, Trophy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useData } from "@/lib/data/DataProvider";
import { EmptyState, PersonAvatar, ProvenanceBadge, SectionHeading, Stat } from "@/components/bp/primitives";
import { ProjectCard } from "@/components/bp/ProjectCard";
import { daysLeft, fmtDate, profileById, projectById, timeAgo } from "@/lib/selectors";
import { scoutProjects } from "@shared/agents";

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
    const fundTxs = state.txRecords.filter((t) => t.wallet === actorId && t.kind === "fund_project");
    const claimTxs = state.txRecords.filter((t) => t.wallet === actorId && t.kind === "claim_reward");
    const votes = Object.keys(state.myVotes).length;
    const upcoming = involved
      .flatMap((p) => [
        { projectId: p.id, title: p.title, label: "Project deadline", due: p.deadline },
        ...p.milestones.filter((m) => m.status !== "done").map((m) => ({ projectId: p.id, title: p.title, label: m.title, due: m.dueDate })),
      ])
      .filter((x) => daysLeft(x.due) >= -1 && daysLeft(x.due) <= 14)
      .sort((a, b) => a.due.localeCompare(b.due))
      .slice(0, 6);
    return { owned, joined, involved, invites, pending, requests, wins, fundTxs, claimTxs, votes, upcoming };
  }, [state, actorId]);

  const recs = useMemo(() => (state && me?.skills.length ? scoutProjects(state, me.skills, { now: new Date(), excludeProfileId: me.id, limit: 3 }) : []), [state, me]);

  if (loading || !state)
    return (
      <div className="space-y-6">
        <Skeleton className="h-40 w-full rounded-xl" />
        <div className="grid gap-4 md:grid-cols-3">
          <Skeleton className="h-64 rounded-xl" />
          <Skeleton className="h-64 rounded-xl" />
          <Skeleton className="h-64 rounded-xl" />
        </div>
      </div>
    );

  const active = state.projects.filter((p) => p.status === "open" || p.status === "in_progress" || p.status === "review");
  const completed = state.projects.filter((p) => p.status === "completed");

  return (
    <div className="space-y-12">
      <section className="grid gap-8 lg:grid-cols-[1.25fr_1fr] lg:items-end">
        <div>
          <h1 className="text-4xl font-bold leading-[1.05] sm:text-5xl">
            {me ? `Welcome back, ${me.displayName.replace(/\s*\(demo\)/i, "")}.` : "Bring an idea. Find a builder. Prove what you can create."}
          </h1>
          <p className="mt-4 max-w-xl text-muted-foreground">
            Publish projects with clear deliverables, team up with builders, escrow SOL rewards on Solana, and let the community forecast progress with QuestPulse.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Button asChild>
              <Link to="/projects">Discover projects</Link>
            </Button>
            {!connected && !actorId ? (
              <Button variant="outline" onClick={() => setVisible(true)}>
                Connect wallet
              </Button>
            ) : (
              <Button variant="outline" asChild>
                <Link to="/projects/new">Publish a project</Link>
              </Button>
            )}
          </div>
        </div>
        <div className="rounded-xl border bg-card p-5">
          <p className="mb-3 text-sm text-muted-foreground">Every number on BuildProof says where it comes from.</p>
          <ul className="space-y-3 text-sm">
            <li className="flex gap-3">
              <ProvenanceBadge kind="onchain" className="shrink-0" />
              <span>Escrowed rewards, winners and payouts, read live from the Solana program.</span>
            </li>
            <li className="flex gap-3">
              <ProvenanceBadge kind="offchain" className="shrink-0" />
              <span>Projects, teams, milestones and submissions in the app database.</span>
            </li>
            <li className="flex gap-3">
              <ProvenanceBadge kind="pulse" className="shrink-0" />
              <span>QuestPulse forecasts. Free off-chain votes; opinion, not proof.</span>
            </li>
            <li className="flex gap-3">
              <ProvenanceBadge kind="x402" className="shrink-0" />
              <span>Receipts for paid research bought over HTTP. Never escrow.</span>
            </li>
          </ul>
        </div>
      </section>

      {mine && (
        <section aria-labelledby="your-work">
          <h2 id="your-work" className="sr-only">
            Your work
          </h2>
          <div className="grid grid-cols-2 gap-6 rounded-xl border bg-card p-5 md:grid-cols-5">
            <Stat label="Projects you own" value={mine.owned.length} sub={`${mine.owned.filter((p) => p.status !== "completed" && p.status !== "cancelled").length} active`} />
            <Stat label="Projects joined" value={mine.joined.length} sub={mine.pending.length ? `${mine.pending.length} request pending` : "active participation"} />
            <Stat label="Funding txs sent" value={mine.fundTxs.length} sub={<span className="text-chain">verify on each project</span>} />
            <Stat label="Wins" value={mine.wins.length} sub={`${mine.claimTxs.length} on-chain claim tx${mine.claimTxs.length === 1 ? "" : "s"}`} />
            <Stat label="Forecast votes" value={mine.votes} sub={<span className="text-pulse">QuestPulse</span>} />
          </div>
        </section>
      )}

      {mine && (mine.invites.length > 0 || mine.requests.length > 0) && (
        <section>
          <SectionHeading title="Needs your answer" />
          <div className="space-y-2">
            {mine.invites.map((m) => {
              const p = projectById(state, m.projectId);
              const by = profileById(state, m.invitedBy);
              return (
                <div key={m.id} className="flex flex-wrap items-center gap-3 rounded-xl border bg-card p-4">
                  <Inbox className="h-5 w-5 text-muted-foreground" aria-hidden />
                  <p className="min-w-0 flex-1 text-sm">
                    {by?.displayName ?? "Someone"} invited you to <Link className="font-medium underline-offset-4 hover:underline" to={`/projects/${m.projectId}`}>{p?.title}</Link> as a {m.role}.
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
                <div key={m.id} className="flex flex-wrap items-center gap-3 rounded-xl border bg-card p-4">
                  <PersonAvatar profile={who} size={30} />
                  <p className="min-w-0 flex-1 text-sm">
                    <span className="font-medium">{who?.displayName}</span> wants to join <Link className="underline-offset-4 hover:underline" to={`/projects/${m.projectId}`}>{p?.title}</Link>
                    {m.message ? <span className="block text-muted-foreground">“{m.message}”</span> : null}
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
          </div>
        </section>
      )}

      <div className="grid gap-10 lg:grid-cols-[1fr_320px]">
        <div className="space-y-10">
          {mine && mine.involved.length > 0 && (
            <section>
              <SectionHeading title="Your projects" />
              <div className="grid gap-4 md:grid-cols-2">
                {mine.involved.slice(0, 4).map((p) => (
                  <ProjectCard key={p.id} project={p} state={state} />
                ))}
              </div>
            </section>
          )}

          <section>
            <SectionHeading
              title={recs.length ? "Recommended for your skills" : "Active projects"}
              action={
                <Button variant="ghost" size="sm" asChild>
                  <Link to="/projects">See all</Link>
                </Button>
              }
            >
              {recs.length ? "Ranked by Project Scout from the skills on your profile." : `${active.length} active · ${completed.length} completed`}
            </SectionHeading>
            {(recs.length ? recs.map((r) => r.project) : active.slice(0, 4)).length === 0 ? (
              <EmptyState icon={Compass} title="No active projects yet" action={<Button asChild><Link to="/projects/new">Publish the first project</Link></Button>}>
                Projects appear here once someone publishes one.
              </EmptyState>
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                {(recs.length ? recs.map((r) => r.project) : active.slice(0, 4)).map((p) => (
                  <ProjectCard key={p.id} project={p} state={state} />
                ))}
              </div>
            )}
          </section>
        </div>

        <aside className="space-y-10">
          <section>
            <SectionHeading title="Coming up" />
            {!mine ? (
              <p className="text-sm text-muted-foreground">Connect a wallet to see deadlines for projects you own or joined.</p>
            ) : mine.upcoming.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nothing due in the next two weeks.</p>
            ) : (
              <ol className="space-y-3">
                {mine.upcoming.map((u, i) => {
                  const d = daysLeft(u.due);
                  return (
                    <li key={i} className="flex gap-3">
                      <CalendarClock className={d <= 2 ? "mt-0.5 h-4 w-4 text-destructive" : "mt-0.5 h-4 w-4 text-muted-foreground"} aria-hidden />
                      <div className="min-w-0 text-sm">
                        <Link to={`/projects/${u.projectId}`} className="font-medium hover:underline underline-offset-4">
                          {u.label}
                        </Link>
                        <div className="truncate text-xs text-muted-foreground">
                          {u.title} · {fmtDate(u.due)} ({d < 0 ? "overdue" : d === 0 ? "today" : `in ${d}d`})
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>

          {mine && mine.wins.length > 0 && (
            <section className="rounded-xl border border-chain/30 bg-chain/5 p-4 text-sm">
              <Trophy className="mb-2 h-5 w-5 text-chain" aria-hidden />
              You were selected as winner on {mine.wins.length} project{mine.wins.length > 1 ? "s" : ""}. Claim payouts from the project's Funding tab. Only the on-chain program can release escrow.
            </section>
          )}

          <section>
            <SectionHeading title="Recent activity" />
            {state.activities.length === 0 ? (
              <p className="text-sm text-muted-foreground">No activity yet.</p>
            ) : (
              <ul className="space-y-3">
                {state.activities.slice(0, 10).map((a) => {
                  const who = profileById(state, a.actorId);
                  return (
                    <li key={a.id} className="flex gap-3 text-sm">
                      {who ? <PersonAvatar profile={who} size={26} /> : <ActivityIcon className="h-5 w-5 text-muted-foreground" aria-hidden />}
                      <div className="min-w-0">
                        <p className="leading-snug">{a.message}</p>
                        <p className="text-xs text-muted-foreground">
                          {timeAgo(a.createdAt)}
                          {a.projectId && (
                            <>
                              {" · "}
                              <Link to={`/projects/${a.projectId}`} className="hover:underline">
                                {projectById(state, a.projectId)?.title}
                              </Link>
                            </>
                          )}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {!me?.skills.length && actorId && (
            <section className="rounded-xl border p-4 text-sm text-muted-foreground">
              <Sparkles className="mb-2 h-5 w-5" aria-hidden />
              Add skills to your profile and Project Scout will recommend matching projects here.
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
