import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, Bell, BellOff, BookOpen, CalendarClock, Github, Globe, MonitorPlay, Target, UserPlus, LogOut, Flag, Users } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useData } from "@/lib/data/DataProvider";
import { EmptyState, Lane, PersonAvatar, PersonName, ProvenanceBadge, StatusPill } from "@/components/bp/primitives";
import { TeamSection } from "@/components/bp/project/TeamSection";
import { QuestPulseSection, ForecastCard } from "@/components/bp/project/QuestPulse";
import { OnchainPanel, useOnchainProject } from "@/components/bp/project/OnchainPanel";
import { SubmissionsSection } from "@/components/bp/project/SubmissionsSection";
import { MilestonesSection } from "@/components/bp/project/MilestonesSection";
import { activeMembersOf, deadlineLabel, fmtDate, forecastsOf, myMembership, participantCount, profileById, progressOf, submissionsOf, teamsOf, timeAgo } from "@/lib/selectors";
import { lamportsToSol } from "@/lib/solana/program";
import type { Project, ProjectStatus, PublicState } from "@shared/types";

const TABS = ["overview", "team", "milestones", "submissions", "questpulse", "funding", "activity"] as const;
type Tab = (typeof TABS)[number];

export default function ProjectDetail() {
  const { id } = useParams();
  const { state, loading } = useData();
  const [params, setParams] = useSearchParams();
  const tab = (TABS.includes(params.get("tab") as Tab) ? params.get("tab") : "overview") as Tab;
  const setTab = (t: string) => setParams(t === "overview" ? {} : { tab: t }, { replace: true });

  if (loading || !state)
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-32 w-full rounded-xl" />
        <Skeleton className="h-96 w-full rounded-xl" />
      </div>
    );
  const project = state.projects.find((p) => p.id === id);
  if (!project)
    return (
      <EmptyState icon={Target} title="Project not found" action={<Button asChild><Link to="/projects">Browse projects</Link></Button>}>
        It may have been removed, or the link is incorrect.
      </EmptyState>
    );

  const forecasts = forecastsOf(state, project.id);
  const subs = submissionsOf(state, project.id);
  const active = activeMembersOf(state, project.id);

  return (
    <div className="space-y-8">
      <Link to="/projects" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> All projects
      </Link>

      <Header project={project} state={state} onTab={setTab} />
      <ProofStrip project={project} state={state} onTab={setTab} />

      <Tabs value={tab} onValueChange={setTab}>
        <div className="-mx-4 overflow-x-auto px-4 md:mx-0 md:px-0">
          <TabsList className="h-auto w-max gap-1 bg-transparent p-0">
            {(
              [
                ["overview", "Overview"],
                ["team", `Team · ${active.length}`],
                ["milestones", `Milestones · ${project.milestones.length}`],
                ["submissions", `Submissions · ${subs.length}`],
                ["questpulse", `QuestPulse · ${forecasts.length}`],
                ["funding", "Funding"],
                ["activity", "Activity"],
              ] as const
            ).map(([v, l]) => (
              <TabsTrigger key={v} value={v} className="rounded-full border border-transparent px-4 py-1.5 data-[state=active]:border-border data-[state=active]:bg-card data-[state=active]:shadow-none">
                {l}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        <div className="mt-6">
          <TabsContent value="overview">
            <Overview project={project} state={state} onTab={setTab} />
          </TabsContent>
          <TabsContent value="team">
            <TeamSection project={project} state={state} />
          </TabsContent>
          <TabsContent value="milestones">
            <MilestonesSection project={project} state={state} />
          </TabsContent>
          <TabsContent value="submissions">
            <SubmissionsSection project={project} state={state} />
          </TabsContent>
          <TabsContent value="questpulse">
            <QuestPulseSection project={project} state={state} />
          </TabsContent>
          <TabsContent value="funding">
            <OnchainPanel project={project} state={state} />
          </TabsContent>
          <TabsContent value="activity">
            <ActivityList project={project} state={state} />
          </TabsContent>
        </div>
      </Tabs>
    </div>
  );
}

const NEXT_STATUS: Record<ProjectStatus, { to: ProjectStatus; label: string }[]> = {
  open: [{ to: "in_progress", label: "Mark in progress" }, { to: "cancelled", label: "Cancel project" }],
  in_progress: [{ to: "review", label: "Move to review" }, { to: "open", label: "Reopen for joining" }, { to: "cancelled", label: "Cancel project" }],
  review: [{ to: "completed", label: "Mark completed" }, { to: "in_progress", label: "Back to in progress" }, { to: "cancelled", label: "Cancel project" }],
  completed: [],
  cancelled: [],
};

function Header({ project, state, onTab }: { project: Project; state: PublicState; onTab: (t: string) => void }) {
  const { actorId, me, run } = useData();
  const [joinOpen, setJoinOpen] = useState(false);
  const owner = profileById(state, project.ownerId);
  const mine = myMembership(state, project.id, actorId);
  const isOwner = actorId === project.ownerId;
  const following = !!actorId && state.follows.some((f) => f.projectId === project.id && f.profileId === actorId);
  const full = participantCount(state, project.id) >= project.maxParticipants;
  const joinable = (project.status === "open" || project.status === "in_progress") && new Date(project.deadline) > new Date();

  let participation: React.ReactNode = null;
  if (isOwner) {
    participation = NEXT_STATUS[project.status].length ? (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline">Change status</Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {NEXT_STATUS[project.status].map((s) => (
            <DropdownMenuItem
              key={s.to}
              className={s.to === "cancelled" ? "text-destructive" : ""}
              onClick={() => {
                if (s.to !== "cancelled" || window.confirm("Cancel this project in the app? Escrowed SOL is refunded only by cancelling on-chain in the Funding tab.")) run("setProjectStatus", { projectId: project.id, status: s.to }, { success: "Status updated" });
              }}
            >
              {s.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    ) : null;
  } else if (mine?.status === "active") {
    participation = (
      <Button variant="ghost" className="gap-1.5 text-muted-foreground" onClick={() => window.confirm("Leave this project?") && run("leaveProject", { projectId: project.id }, { success: "You left the project" })}>
        <LogOut className="h-4 w-4" /> Leave
      </Button>
    );
  } else if (mine?.status === "pending") {
    participation = (
      <div className="flex items-center gap-2">
        <span className="text-sm text-muted-foreground">Request pending</span>
        <Button variant="ghost" size="sm" onClick={() => run("leaveProject", { projectId: project.id }, { success: "Request withdrawn" })}>
          Withdraw
        </Button>
      </div>
    );
  } else if (mine?.status === "invited") {
    participation = (
      <Button onClick={() => run("respondInvite", { membershipId: mine.id, accept: true }, { success: "Invitation accepted" })}>Accept invitation</Button>
    );
  } else if (mine?.status === "rejected") {
    participation = <span className="text-sm text-muted-foreground">The owner declined your request.</span>;
  } else if (joinable) {
    participation = (
      <Button onClick={() => setJoinOpen(true)} disabled={!me || (full && project.participation === "open")} className="gap-1.5" title={!me ? "Connect a wallet and create a profile first" : undefined}>
        <UserPlus className="h-4 w-4" />
        {project.participation === "open" ? (full ? "Project full" : "Join project") : "Request to join"}
      </Button>
    );
  }

  return (
    <header className="grid gap-6 lg:grid-cols-[1fr_auto]">
      <div className="min-w-0">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <StatusPill status={project.status} />
          <span className="text-sm text-muted-foreground">{project.category}</span>
          <span className="text-sm text-muted-foreground">· {project.participation === "open" ? "Open participation" : "Approval required"}</span>
          {project.isDemo && <ProvenanceBadge kind="demo">Demo project</ProvenanceBadge>}
        </div>
        <h1 className="text-3xl font-bold leading-tight sm:text-4xl">{project.title}</h1>
        <p className="mt-2 max-w-3xl text-lg text-muted-foreground">{project.summary}</p>
        <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
          <span className="flex items-center gap-2">
            <PersonAvatar profile={owner} size={26} />
            <span>
              <span className="text-muted-foreground">Owner </span>
              <PersonName profile={owner} fallbackId={project.ownerId} />
            </span>
          </span>
          <span className="flex items-center gap-1.5 text-muted-foreground">
            <CalendarClock className="h-4 w-4" /> Deadline {fmtDate(project.deadline)} ({deadlineLabel(project.deadline)})
          </span>
          <span className="text-muted-foreground">Created {fmtDate(project.createdAt)}</span>
          <button className="flex items-center gap-1.5 text-muted-foreground hover:text-foreground" onClick={() => onTab("team")}>
            <Users className="h-4 w-4" /> {participantCount(state, project.id)}/{project.maxParticipants} builders
          </button>
        </div>
      </div>
      <div className="flex flex-wrap items-start gap-2 lg:justify-end">
        {me && !isOwner && (
          <Button variant="outline" size="icon" aria-label={following ? "Unfollow project" : "Follow project"} title={following ? "Unfollow" : "Follow"} onClick={() => run("follow", { projectId: project.id, follow: !following }, { success: following ? "Unfollowed" : "Following project" })}>
            {following ? <BellOff className="h-4 w-4" /> : <Bell className="h-4 w-4" />}
          </Button>
        )}
        {participation}
      </div>
      <JoinDialog open={joinOpen} onOpenChange={setJoinOpen} project={project} />
    </header>
  );
}

function JoinDialog({ open, onOpenChange, project }: { open: boolean; onOpenChange: (o: boolean) => void; project: Project }) {
  const { run } = useData();
  const [contribution, setContribution] = useState("");
  const [message, setMessage] = useState("");
  const restricted = project.participation === "restricted";
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            const r = await run<{ status: string }>("joinProject", { projectId: project.id, contribution, message }, { success: restricted ? "Request sent to the owner" : "You joined the project" });
            if (r) onOpenChange(false);
          }}
        >
          <DialogHeader>
            <DialogTitle className="font-display">{restricted ? "Request to join" : "Join project"}</DialogTitle>
            <DialogDescription>{restricted ? "The owner reviews requests before you can participate." : "You'll join as a builder and can form or join a team afterwards."}</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <label htmlFor="join-c" className="text-sm font-medium">
              What will you contribute?
            </label>
            <Textarea id="join-c" rows={3} value={contribution} onChange={(e) => setContribution(e.target.value)} maxLength={500} placeholder="e.g. Indexer service and data model" />
          </div>
          {restricted && (
            <div className="space-y-1.5">
              <label htmlFor="join-m" className="text-sm font-medium">
                Message to the owner
              </label>
              <Textarea id="join-m" rows={2} value={message} onChange={(e) => setMessage(e.target.value)} maxLength={500} />
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit">{restricted ? "Send request" : "Join project"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ProofStrip({ project, state, onTab }: { project: Project; state: PublicState; onTab: (t: string) => void }) {
  const chain = useOnchainProject(project);
  const progress = progressOf(project);
  const done = project.milestones.filter((m) => m.status === "done").length;
  const forecasts = forecastsOf(state, project.id);
  const f = forecasts.find((x) => x.status === "open") ?? forecasts[0];
  const t = f ? state.tallies[f.id] : undefined;
  const yes = f?.options.find((o) => /^yes$/i.test(o.label)) ?? f?.options[0];
  const c = chain.data;

  const escrowValue = c && c.rewardLamports > 0 ? (c.fundedLamports / c.rewardLamports) * 100 : null;
  const escrowDetail = !chain.configured
    ? "Program not configured"
    : !chain.linked
      ? "No escrow account. Reward unfunded."
      : chain.loading && !c
        ? "Reading from chain…"
        : c
          ? `${lamportsToSol(c.fundedLamports)} of ${lamportsToSol(c.rewardLamports)} SOL escrowed${c.verifiedFunded ? ", verified" : ""}`
          : chain.error
            ? "Could not read account"
            : "Account not found";

  return (
    <div className="grid gap-6 rounded-xl border bg-card p-5 md:grid-cols-3">
      <button className="w-full min-w-0 rounded-lg text-left" onClick={() => onTab("milestones")}>
        <Lane label="Built" value={progress} tone="built" provenance="offchain" detail={project.milestones.length ? `${done} of ${project.milestones.length} milestones done` : "No milestones defined"} />
      </button>
      <button className="w-full min-w-0 rounded-lg text-left" onClick={() => onTab("funding")}>
        <Lane label="Escrow" value={escrowValue} tone="chain" provenance="onchain" detail={escrowDetail} />
      </button>
      <button className="w-full min-w-0 rounded-lg text-left" onClick={() => onTab("questpulse")}>
        <Lane
          label="Pulse"
          value={f && t?.total ? t.percentages[yes!.id] : null}
          tone="pulse"
          provenance="pulse"
          detail={f ? (t?.total ? `${t.percentages[yes!.id]}% ${yes!.label} · ${t.total} votes · ${f.question}` : `No votes yet · ${f.question}`) : "No forecasts yet"}
        />
      </button>
    </div>
  );
}

function Overview({ project, state, onTab }: { project: Project; state: PublicState; onTab: (t: string) => void }) {
  const members = activeMembersOf(state, project.id);
  const teams = teamsOf(state, project.id);
  const openForecast = forecastsOf(state, project.id).find((f) => f.status === "open");
  const links = [
    { href: project.links.github, label: "GitHub", icon: Github },
    { href: project.links.site, label: "Website", icon: Globe },
    { href: project.links.demo, label: "Demo", icon: MonitorPlay },
    { href: project.links.docs, label: "Documentation", icon: BookOpen },
  ].filter((l) => l.href);

  return (
    <div className="grid gap-10 lg:grid-cols-[1fr_340px]">
      <div className="space-y-8">
        <section>
          <h2 className="mb-2 text-xl font-bold">About</h2>
          <p className="max-w-prose whitespace-pre-line leading-relaxed">{project.description}</p>
        </section>
        <section>
          <h2 className="mb-2 text-xl font-bold">Problem</h2>
          <p className="max-w-prose leading-relaxed text-muted-foreground">{project.problem}</p>
        </section>
        <section>
          <h2 className="mb-2 text-xl font-bold">Goals</h2>
          <ul className="max-w-prose space-y-1.5">
            {project.goals.map((g) => (
              <li key={g} className="flex gap-2">
                <Target className="mt-1 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden /> {g}
              </li>
            ))}
          </ul>
        </section>
        <section>
          <h2 className="mb-3 text-xl font-bold">Deliverables</h2>
          <ol className="divide-y rounded-xl border">
            {project.deliverables.map((d, i) => {
              const covered = submissionsOf(state, project.id).some((s) => s.deliverableIds.includes(d.id) && s.status !== "rejected");
              return (
                <li key={d.id} className="flex gap-4 p-4">
                  <span className="font-display text-lg font-bold text-muted-foreground">{i + 1}</span>
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">
                      {d.title} <span className="text-xs font-normal text-muted-foreground">{d.required ? "Required" : "Optional"}</span>
                    </p>
                    {d.description && <p className="text-sm text-muted-foreground">{d.description}</p>}
                  </div>
                  <span className={covered ? "text-xs text-ok" : "text-xs text-muted-foreground"}>{covered ? "Submitted" : "Not yet submitted"}</span>
                </li>
              );
            })}
          </ol>
        </section>
      </div>

      <aside className="space-y-8">
        <section>
          <h2 className="mb-2 text-base font-bold">Required skills</h2>
          <div className="flex flex-wrap gap-1.5">
            {project.skills.map((s) => (
              <span key={s} className="rounded-md bg-secondary px-2 py-1 text-sm">
                {s}
              </span>
            ))}
          </div>
        </section>
        <section>
          <h2 className="mb-2 text-base font-bold">Links</h2>
          {links.length ? (
            <ul className="space-y-1.5 text-sm">
              {links.map((l) => (
                <li key={l.label}>
                  <a href={l.href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 hover:underline underline-offset-4">
                    <l.icon className="h-4 w-4 text-muted-foreground" /> {l.label}
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">No links added yet.</p>
          )}
        </section>
        <section>
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-base font-bold">Who's involved</h2>
            <button className="text-sm text-muted-foreground hover:text-foreground" onClick={() => onTab("team")}>
              Full team
            </button>
          </div>
          <ul className="space-y-2.5">
            {members.slice(0, 6).map((m) => {
              const p = profileById(state, m.profileId);
              const team = teams.find((t) => t.id === m.teamId);
              return (
                <li key={m.id} className="flex gap-3">
                  <PersonAvatar profile={p} size={32} />
                  <div className="min-w-0 text-sm">
                    <PersonName profile={p} fallbackId={m.profileId} />{" "}
                    <span className="text-xs text-muted-foreground">
                      {m.role === "owner" ? "Owner" : m.role === "lead" ? `Lead, ${team?.name}` : team ? `${m.role}, ${team.name}` : m.role}
                    </span>
                    <p className="line-clamp-1 text-xs text-muted-foreground">{m.contribution || "Contribution not described"}</p>
                  </div>
                </li>
              );
            })}
            {members.length > 6 && <li className="text-sm text-muted-foreground">and {members.length - 6} more</li>}
          </ul>
        </section>
        {openForecast && (
          <section>
            <h2 className="mb-2 text-base font-bold">Open forecast</h2>
            <ForecastCard forecast={openForecast} project={project} state={state} compact />
          </section>
        )}
      </aside>
    </div>
  );
}

function ActivityList({ project, state }: { project: Project; state: PublicState }) {
  const items = state.activities.filter((a) => a.projectId === project.id);
  if (!items.length) return <EmptyState icon={Flag} title="No activity yet" />;
  return (
    <ul className="space-y-3">
      {items.map((a) => {
        const p = profileById(state, a.actorId);
        return (
          <li key={a.id} className="flex gap-3 text-sm">
            <PersonAvatar profile={p} size={28} />
            <div>
              <p>{a.message}</p>
              <p className="text-xs text-muted-foreground">
                {timeAgo(a.createdAt)} · {a.type === "onchain_tx" ? <ProvenanceBadge kind="onchain" /> : <ProvenanceBadge kind="offchain" />}
              </p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
