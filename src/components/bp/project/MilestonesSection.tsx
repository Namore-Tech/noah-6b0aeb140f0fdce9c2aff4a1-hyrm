import { useState } from "react";
import { CheckCircle2, Circle, CircleDot, Plus, Radio, Wand2 } from "lucide-react";
import type { Milestone, MilestoneStatus, Project, PublicState } from "@shared/types";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useData } from "@/lib/data/DataProvider";
import { EmptyState, PersonAvatar } from "../primitives";
import { daysLeft, fmtDate, forecastsOf, myMembership, profileById } from "@/lib/selectors";
import { draftMilestones, type MilestoneDraft } from "@shared/agents";
import { cn } from "@/lib/utils";

const ICON: Record<MilestoneStatus, typeof Circle> = { pending: Circle, in_progress: CircleDot, done: CheckCircle2 };

export function MilestonesSection({ project, state }: { project: Project; state: PublicState }) {
  const { actorId, run } = useData();
  const [adding, setAdding] = useState(false);
  const isMod = !!actorId && (project.ownerId === actorId || project.moderatorIds.includes(actorId));
  const mine = myMembership(state, project.id, actorId);
  const canUpdate = isMod || (mine?.status === "active" && mine.role === "lead");
  const forecasts = forecastsOf(state, project.id);
  const sorted = project.milestones.slice().sort((a, b) => a.dueDate.localeCompare(b.dueDate));

  return (
    <section aria-labelledby="ms-title" className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="ms-title" className="text-xl font-bold">
            Milestones
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">Measurable checkpoints. The owner, moderators and team leads update their status.</p>
        </div>
        {isMod && project.status !== "completed" && project.status !== "cancelled" && (
          <Button variant="outline" onClick={() => setAdding(true)} className="gap-1.5">
            <Plus className="h-4 w-4" /> Add milestone
          </Button>
        )}
      </div>
      {sorted.length === 0 ? (
        <EmptyState icon={Circle} title="No milestones yet" action={isMod ? <Button onClick={() => setAdding(true)}>Add or draft milestones</Button> : undefined}>
          Milestones make progress visible and give QuestPulse something to forecast.
        </EmptyState>
      ) : (
        <ol className="relative space-y-4 border-l pl-6">
          {sorted.map((m) => (
            <MilestoneRow key={m.id} m={m} project={project} state={state} canUpdate={!!canUpdate} forecastCount={forecasts.filter((f) => f.milestoneId === m.id).length} onStatus={(status) => run("updateMilestone", { projectId: project.id, milestoneId: m.id, status }, { success: "Milestone updated" })} />
          ))}
        </ol>
      )}
      <AddMilestoneDialog open={adding} onOpenChange={setAdding} project={project} />
    </section>
  );
}

function MilestoneRow({ m, project, state, canUpdate, forecastCount, onStatus }: { m: Milestone; project: Project; state: PublicState; canUpdate: boolean; forecastCount: number; onStatus: (s: MilestoneStatus) => void }) {
  const Icon = ICON[m.status];
  const d = daysLeft(m.dueDate);
  const overdue = m.status !== "done" && d < 0;
  return (
    <li className="relative">
      <Icon className={cn("absolute -left-[33px] top-0.5 h-5 w-5 bg-background", m.status === "done" ? "text-ok" : m.status === "in_progress" ? "text-x402" : "text-muted-foreground")} aria-hidden />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-display font-bold">{m.title}</h3>
          <p className={cn("text-xs", overdue ? "text-destructive" : "text-muted-foreground")}>
            Due {fmtDate(m.dueDate)}
            {m.status === "done" && m.completedAt ? ` · completed ${fmtDate(m.completedAt)}` : overdue ? ` · ${Math.abs(d)}d overdue` : ""}
            {forecastCount > 0 && (
              <span className="text-pulse">
                {" "}
                · <Radio className="inline h-3 w-3" /> {forecastCount} forecast{forecastCount > 1 ? "s" : ""}
              </span>
            )}
          </p>
          {m.description && <p className="mt-1 text-sm text-muted-foreground">{m.description}</p>}
          {m.contributorIds.length > 0 && (
            <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
              <div className="flex -space-x-2">
                {m.contributorIds.map((id) => (
                  <PersonAvatar key={id} profile={profileById(state, id)} size={22} />
                ))}
              </div>
              {m.contributorIds.map((id) => profileById(state, id)?.displayName ?? "?").join(", ")}
            </div>
          )}
        </div>
        {canUpdate && project.status !== "cancelled" && (
          <Select value={m.status} onValueChange={(v) => onStatus(v as MilestoneStatus)}>
            <SelectTrigger className="w-36" aria-label={`Status of ${m.title}`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="pending">Pending</SelectItem>
              <SelectItem value="in_progress">In progress</SelectItem>
              <SelectItem value="done">Done</SelectItem>
            </SelectContent>
          </Select>
        )}
      </div>
    </li>
  );
}

function AddMilestoneDialog({ open, onOpenChange, project }: { open: boolean; onOpenChange: (o: boolean) => void; project: Project }) {
  const { run } = useData();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [dueDate, setDueDate] = useState(project.deadline.slice(0, 10));
  const [drafts, setDrafts] = useState<MilestoneDraft[] | null>(null);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            const due = new Date(`${dueDate}T23:59:00`);
            const iso = (due > new Date(project.deadline) ? new Date(project.deadline) : due).toISOString();
            if (await run("addMilestone", { projectId: project.id, title, description, dueDate: iso }, { success: "Milestone added" })) {
              setTitle("");
              setDescription("");
              onOpenChange(false);
            }
          }}
        >
          <DialogHeader>
            <DialogTitle className="font-display">Add a milestone</DialogTitle>
            <DialogDescription>Make it measurable: what will be publicly demonstrable, and by when?</DialogDescription>
          </DialogHeader>
          <div className="rounded-lg border border-dashed p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm">
                <span className="font-medium">Milestone Assistant</span>
                <span className="text-muted-foreground"> drafts milestones from your deliverables and deadline (template-based).</span>
              </p>
              <Button type="button" size="sm" variant="outline" className="shrink-0 gap-1.5" onClick={() => setDrafts(draftMilestones(project, { now: new Date() }))}>
                <Wand2 className="h-4 w-4" /> Draft
              </Button>
            </div>
            {drafts && (
              <ul className="mt-3 space-y-2">
                {drafts.length === 0 && <li className="text-sm text-muted-foreground">The deadline has passed, so there is nothing to draft.</li>}
                {drafts.map((d, i) => (
                  <li key={i}>
                    <button
                      type="button"
                      className="w-full rounded-md bg-secondary p-2.5 text-left text-sm hover:bg-accent"
                      onClick={() => {
                        setTitle(d.title.slice(0, 120));
                        setDescription(d.description.slice(0, 600));
                        setDueDate(d.dueDate.slice(0, 10));
                      }}
                    >
                      <span className="font-medium">{d.title}</span> <span className="text-xs text-muted-foreground">· due {fmtDate(d.dueDate)}</span>
                      <span className="mt-0.5 block text-xs text-muted-foreground">Forecast idea: {d.forecast.question}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ms-t">Title</Label>
            <Input id="ms-t" value={title} onChange={(e) => setTitle(e.target.value)} required minLength={3} maxLength={120} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ms-d">Acceptance criteria</Label>
            <Textarea id="ms-d" value={description} onChange={(e) => setDescription(e.target.value)} rows={3} maxLength={600} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ms-due">Due date</Label>
            <Input id="ms-due" type="date" value={dueDate} max={project.deadline.slice(0, 10)} onChange={(e) => setDueDate(e.target.value)} required />
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit">Add milestone</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
