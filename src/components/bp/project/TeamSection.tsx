import { useState } from "react";
import { Github, Globe, Crown, Shield, UserPlus, Users, Pencil, Flag, FileText } from "lucide-react";
import type { Membership, Project, PublicState, Team } from "@shared/types";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useData } from "@/lib/data/DataProvider";
import { EmptyState, PersonAvatar, PersonName, ProvenanceBadge } from "../primitives";
import { membershipsOf, myMembership, profileById, submissionsOf, teamsOf, timeAgo } from "@/lib/selectors";
import { cn } from "@/lib/utils";

const ROLE_LABEL: Record<Membership["role"], string> = { owner: "Owner", lead: "Team lead", builder: "Builder", collaborator: "Collaborator" };
const STATUS_LABEL: Record<Membership["status"], string> = { active: "Active", pending: "Requested", invited: "Invited", left: "Left", rejected: "Declined" };

export function TeamSection({ project, state }: { project: Project; state: PublicState }) {
  const { actorId, run } = useData();
  const [inviteFor, setInviteFor] = useState<{ teamId?: string } | null>(null);
  const [creatingTeam, setCreatingTeam] = useState(false);
  const all = membershipsOf(state, project.id);
  const teams = teamsOf(state, project.id);
  const mine = myMembership(state, project.id, actorId);
  const isMod = !!actorId && (project.ownerId === actorId || project.moderatorIds.includes(actorId));
  const ledTeam = teams.find((t) => t.leadId === actorId);

  const active = all.filter((m) => m.status === "active");
  const ownerM = active.find((m) => m.role === "owner");
  const solo = active.filter((m) => m.role !== "owner" && !m.teamId);
  const waiting = all.filter((m) => m.status === "pending" || m.status === "invited");
  const canSeeWaiting = (m: Membership) => isMod || m.profileId === actorId || (m.teamId && teams.find((t) => t.id === m.teamId)?.leadId === actorId);
  const visibleWaiting = waiting.filter(canSeeWaiting);
  const former = all.filter((m) => m.status === "left");

  return (
    <section aria-labelledby="team-title" className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="team-title" className="text-xl font-bold">
            Team and participants
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {active.length} active · {teams.length} team{teams.length === 1 ? "" : "s"} · {project.maxParticipants - active.filter((m) => m.role !== "owner").length} open slot(s)
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {mine?.status === "active" && !ledTeam && !mine.teamId && project.status !== "completed" && project.status !== "cancelled" && (
            <Button variant="outline" onClick={() => setCreatingTeam(true)} className="gap-1.5">
              <Users className="h-4 w-4" /> Form a team
            </Button>
          )}
          {isMod && (
            <Button variant="outline" onClick={() => setInviteFor({})} className="gap-1.5">
              <UserPlus className="h-4 w-4" /> Invite collaborator
            </Button>
          )}
        </div>
      </div>

      {ownerM && (
        <div>
          <h3 className="mb-2 text-sm font-medium text-muted-foreground">Owner</h3>
          <div className="grid gap-3 md:grid-cols-2">
            <PersonCard m={ownerM} project={project} state={state} />
          </div>
        </div>
      )}

      {teams.map((t) => (
        <TeamBlock key={t.id} team={t} project={project} state={state} onInvite={() => setInviteFor({ teamId: t.id })} />
      ))}

      <div>
        <h3 className="mb-2 text-sm font-medium text-muted-foreground">Individual builders</h3>
        {solo.length === 0 ? (
          <EmptyState icon={Users} title={teams.length ? "Everyone is on a team" : "No builders yet"}>
            {project.participation === "open" ? "Builders who join appear here with their role and contribution." : "Approved builders appear here with their role and contribution."}
          </EmptyState>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {solo.map((m) => (
              <PersonCard key={m.id} m={m} project={project} state={state} />
            ))}
          </div>
        )}
      </div>

      {visibleWaiting.length > 0 && (
        <div>
          <h3 className="mb-2 text-sm font-medium text-muted-foreground">Requests and invitations</h3>
          <div className="space-y-2">
            {visibleWaiting.map((m) => {
              const p = profileById(state, m.profileId);
              const team = teams.find((t) => t.id === m.teamId);
              const canDecide = m.status === "pending" && (isMod || team?.leadId === actorId);
              return (
                <div key={m.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed p-3">
                  <PersonAvatar profile={p} size={32} />
                  <div className="min-w-0 flex-1 text-sm">
                    <PersonName profile={p} fallbackId={m.profileId} /> <span className="text-muted-foreground">· {STATUS_LABEL[m.status]} {team ? `for ${team.name}` : ""} · {timeAgo(m.updatedAt)}</span>
                    {m.message && <p className="text-muted-foreground">“{m.message}”</p>}
                  </div>
                  {canDecide && (
                    <>
                      <Button size="sm" onClick={() => run("decideRequest", { membershipId: m.id, approve: true }, { success: "Request approved" })}>
                        Approve
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => run("decideRequest", { membershipId: m.id, approve: false }, { success: "Request declined" })}>
                        Decline
                      </Button>
                    </>
                  )}
                  {m.status === "invited" && m.profileId === actorId && (
                    <>
                      <Button size="sm" onClick={() => run("respondInvite", { membershipId: m.id, accept: true }, { success: "Invitation accepted" })}>
                        Accept
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => run("respondInvite", { membershipId: m.id, accept: false }, { success: "Invitation declined" })}>
                        Decline
                      </Button>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {former.length > 0 && (
        <p className="text-xs text-muted-foreground">
          Former participants: {former.map((m) => profileById(state, m.profileId)?.displayName ?? m.profileId.slice(0, 6)).join(", ")}
        </p>
      )}

      <InviteDialog target={inviteFor} onClose={() => setInviteFor(null)} project={project} teams={isMod ? teams : teams.filter((t) => t.leadId === actorId)} />
      <CreateTeamDialog open={creatingTeam} onOpenChange={setCreatingTeam} project={project} />
    </section>
  );
}

function TeamBlock({ team, project, state, onInvite }: { team: Team; project: Project; state: PublicState; onInvite: () => void }) {
  const { actorId, run } = useData();
  const members = membershipsOf(state, project.id).filter((m) => m.teamId === team.id && m.status === "active");
  const mine = myMembership(state, project.id, actorId);
  const isLead = team.leadId === actorId;
  const isMod = !!actorId && (project.ownerId === actorId || project.moderatorIds.includes(actorId));
  const canRequest = !!actorId && project.ownerId !== actorId && (!mine || mine.status === "left") && (project.status === "open" || project.status === "in_progress");
  const teamSubs = submissionsOf(state, project.id).filter((s) => s.teamId === team.id);

  return (
    <div className="rounded-xl border bg-card/50 p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-display text-lg font-bold">{team.name}</h3>
          <p className="text-sm text-muted-foreground">
            {team.description || "No description"} · {members.length} member{members.length === 1 ? "" : "s"}
            {teamSubs.length ? ` · ${teamSubs.length} submission${teamSubs.length > 1 ? "s" : ""}` : ""}
          </p>
        </div>
        <div className="flex gap-2">
          {(isLead || isMod) && (
            <Button size="sm" variant="outline" onClick={onInvite} className="gap-1.5">
              <UserPlus className="h-4 w-4" /> Invite to team
            </Button>
          )}
          {canRequest && (
            <Button size="sm" variant="outline" onClick={() => run("joinProject", { projectId: project.id, teamId: team.id }, { success: `Request sent to ${team.name}` })}>
              Request to join team
            </Button>
          )}
        </div>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {members
          .sort((a, b) => (a.profileId === team.leadId ? -1 : b.profileId === team.leadId ? 1 : 0))
          .map((m) => (
            <PersonCard key={m.id} m={m} project={project} state={state} />
          ))}
      </div>
    </div>
  );
}

function PersonCard({ m, project, state }: { m: Membership; project: Project; state: PublicState }) {
  const { actorId, run } = useData();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(m.contribution);
  const p = profileById(state, m.profileId);
  const isOwner = m.role === "owner";
  const isMod = project.moderatorIds.includes(m.profileId);
  const milestones = project.milestones.filter((ms) => ms.contributorIds.includes(m.profileId));
  const subs = submissionsOf(state, project.id).filter((s) => s.submitterId === m.profileId);
  const canEdit = actorId === m.profileId || actorId === project.ownerId;
  const ownerCanPromote = actorId === project.ownerId && !isOwner;

  return (
    <article className="rounded-lg border bg-card p-4">
      <div className="flex gap-3">
        <PersonAvatar profile={p} size={44} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <PersonName profile={p} fallbackId={m.profileId} />
            {p && <span className="text-xs text-muted-foreground">@{p.username}</span>}
            {p?.isDemo && <ProvenanceBadge kind="demo" />}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
            <span className={cn("inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium", isOwner ? "bg-primary/15 text-primary" : m.role === "lead" ? "bg-x402/15 text-x402" : "bg-secondary")}>
              {isOwner ? <Crown className="h-3 w-3" aria-hidden /> : null}
              {ROLE_LABEL[m.role]}
            </span>
            {isMod && (
              <span className="inline-flex items-center gap-1 rounded-md bg-secondary px-1.5 py-0.5">
                <Shield className="h-3 w-3" aria-hidden /> Moderator
              </span>
            )}
            <span className="text-muted-foreground">
              {STATUS_LABEL[m.status]} since {new Date(m.joinedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
            </span>
          </div>
        </div>
      </div>

      {p?.bio && <p className="mt-3 line-clamp-2 text-sm text-muted-foreground">{p.bio}</p>}
      {p?.skills.length ? (
        <div className="mt-2 flex flex-wrap gap-1">
          {p.skills.slice(0, 5).map((s) => (
            <span key={s} className={cn("rounded px-1.5 py-0.5 text-[11px]", project.skills.some((x) => x.toLowerCase() === s.toLowerCase()) ? "bg-primary/15 text-primary" : "bg-secondary")}>
              {s}
            </span>
          ))}
        </div>
      ) : null}

      <div className="mt-3 rounded-md bg-secondary/60 p-2.5 text-sm">
        <div className="mb-0.5 flex items-center justify-between text-xs text-muted-foreground">
          <span>Contribution</span>
          {canEdit && !editing && (
            <button onClick={() => setEditing(true)} className="inline-flex items-center gap-1 hover:text-foreground" aria-label="Edit contribution">
              <Pencil className="h-3 w-3" /> Edit
            </button>
          )}
        </div>
        {editing ? (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (await run("updateContribution", { membershipId: m.id, contribution: text }, { success: "Contribution updated" })) setEditing(false);
            }}
            className="space-y-2"
          >
            <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} maxLength={500} aria-label="Contribution" />
            <div className="flex gap-2">
              <Button size="sm" type="submit">
                Save
              </Button>
              <Button size="sm" type="button" variant="ghost" onClick={() => setEditing(false)}>
                Cancel
              </Button>
            </div>
          </form>
        ) : (
          <p>{m.contribution || <span className="text-muted-foreground">Not described yet.</span>}</p>
        )}
      </div>

      {(milestones.length > 0 || subs.length > 0) && (
        <ul className="mt-3 space-y-1 text-xs text-muted-foreground">
          {milestones.map((ms) => (
            <li key={ms.id} className="flex items-center gap-1.5">
              <Flag className={cn("h-3 w-3", ms.status === "done" ? "text-ok" : "")} aria-hidden /> {ms.title} <span>({ms.status.replace("_", " ")})</span>
            </li>
          ))}
          {subs.map((s) => (
            <li key={s.id} className="flex items-center gap-1.5">
              <FileText className="h-3 w-3" aria-hidden /> Submitted “{s.title}” <span>({s.status.replace("_", " ")})</span>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-3 text-xs">
        {p?.githubUrl && (
          <a href={p.githubUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground">
            <Github className="h-3.5 w-3.5" /> GitHub
          </a>
        )}
        {p?.portfolioUrl && (
          <a href={p.portfolioUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground">
            <Globe className="h-3.5 w-3.5" /> Portfolio
          </a>
        )}
        {ownerCanPromote && m.status === "active" && (
          <button
            className="ml-auto text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            onClick={() =>
              run(
                "updateProject",
                { projectId: project.id, patch: { moderatorIds: isMod ? project.moderatorIds.filter((x) => x !== m.profileId) : [...project.moderatorIds, m.profileId] } },
                { success: isMod ? "Moderator removed" : "Moderator added" },
              )
            }
          >
            {isMod ? "Remove moderator" : "Make moderator"}
          </button>
        )}
      </div>
    </article>
  );
}

function InviteDialog({ target, onClose, project, teams }: { target: { teamId?: string } | null; onClose: () => void; project: Project; teams: Team[] }) {
  const { run, actorId } = useData();
  const [username, setUsername] = useState("");
  const [role, setRole] = useState<"builder" | "collaborator">("collaborator");
  const [contribution, setContribution] = useState("");
  const [teamId, setTeamId] = useState<string>("none");
  const isMod = !!actorId && (project.ownerId === actorId || project.moderatorIds.includes(actorId));
  const effectiveTeam = target?.teamId ?? (teamId === "none" ? undefined : teamId);

  return (
    <Dialog open={!!target} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run("inviteCollaborator", { projectId: project.id, username, role, contribution, teamId: effectiveTeam }, { success: `Invitation sent to @${username.replace(/^@/, "")}` })) {
              setUsername("");
              setContribution("");
              onClose();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle className="font-display">Invite a collaborator</DialogTitle>
            <DialogDescription>They'll see the invitation on their dashboard and can accept or decline.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="inv-user">Username</Label>
            <Input id="inv-user" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="@username" required />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Role</Label>
              <Select value={role} onValueChange={(v) => setRole(v as any)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="collaborator">Collaborator</SelectItem>
                  <SelectItem value="builder">Builder</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {!target?.teamId && (
              <div className="space-y-1.5">
                <Label>Team</Label>
                <Select value={teamId} onValueChange={setTeamId}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {isMod && <SelectItem value="none">No team</SelectItem>}
                    {teams.map((t) => (
                      <SelectItem key={t.id} value={t.id}>
                        {t.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="inv-c">Planned contribution</Label>
            <Textarea id="inv-c" rows={2} value={contribution} onChange={(e) => setContribution(e.target.value)} maxLength={500} placeholder="What will they work on?" />
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!username.trim()}>
              Send invitation
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CreateTeamDialog({ open, onOpenChange, project }: { open: boolean; onOpenChange: (o: boolean) => void; project: Project }) {
  const { run } = useData();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run("createTeam", { projectId: project.id, name, description }, { success: `Team “${name}” formed` })) {
              setName("");
              setDescription("");
              onOpenChange(false);
            }
          }}
        >
          <DialogHeader>
            <DialogTitle className="font-display">Form a team</DialogTitle>
            <DialogDescription>You'll become team lead and can invite others or approve requests to join.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="team-n">Team name</Label>
            <Input id="team-n" value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={50} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="team-d">What the team covers</Label>
            <Textarea id="team-d" value={description} onChange={(e) => setDescription(e.target.value)} rows={2} maxLength={400} />
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit">Form team</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
