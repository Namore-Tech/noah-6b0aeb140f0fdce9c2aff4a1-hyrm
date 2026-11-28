import { useState } from "react";
import { ClipboardCheck, ExternalLink, FileText, Plus, Trophy } from "lucide-react";
import type { Project, PublicState, Submission } from "@shared/types";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useData } from "@/lib/data/DataProvider";
import { EmptyState, PersonAvatar, PersonName, TxLink } from "../primitives";
import { daysLeft, fmtDateTime, myMembership, profileById, submissionsOf, teamsOf } from "@/lib/selectors";
import { reviewSubmission, type ReviewRubric } from "@shared/agents";
import { cn } from "@/lib/utils";

const S_STATUS: Record<Submission["status"], { label: string; cls: string }> = {
  submitted: { label: "Submitted", cls: "bg-secondary" },
  under_review: { label: "Under review", cls: "bg-pulse/15 text-pulse" },
  accepted: { label: "Accepted", cls: "bg-ok/15 text-ok" },
  rejected: { label: "Not accepted", cls: "bg-destructive/15 text-destructive" },
  winner: { label: "Winner", cls: "bg-chain/15 text-chain" },
};

export function SubmissionsSection({ project, state }: { project: Project; state: PublicState }) {
  const { actorId } = useData();
  const [open, setOpen] = useState(false);
  const subs = submissionsOf(state, project.id);
  const mine = myMembership(state, project.id, actorId);
  const canSubmit = mine?.status === "active" && mine.role !== "owner" && daysLeft(project.deadline) >= 0 && !["completed", "cancelled"].includes(project.status);
  const isOwner = actorId === project.ownerId;

  return (
    <section aria-labelledby="subs-title" className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="subs-title" className="text-xl font-bold">
            Submissions
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">Work and proof submitted against this project's deliverables. The owner reviews and selects the winner.</p>
        </div>
        {canSubmit && (
          <Button onClick={() => setOpen(true)} className="gap-1.5">
            <Plus className="h-4 w-4" /> Submit work
          </Button>
        )}
      </div>
      {subs.length === 0 ? (
        <EmptyState icon={FileText} title="No submissions yet">
          {canSubmit ? "Submit your work with links to code, a demo or docs." : "Participants submit work here before the deadline."}
        </EmptyState>
      ) : (
        <div className="space-y-3">
          {subs.map((s) => (
            <SubmissionCard key={s.id} s={s} project={project} state={state} isOwner={isOwner} />
          ))}
        </div>
      )}
      <SubmitDialog open={open} onOpenChange={setOpen} project={project} />
    </section>
  );
}

function SubmissionCard({ s, project, state, isOwner }: { s: Submission; project: Project; state: PublicState; isOwner: boolean }) {
  const { run } = useData();
  const [rubric, setRubric] = useState<ReviewRubric | null>(null);
  const [note, setNote] = useState(s.reviewNote ?? "");
  const who = profileById(state, s.submitterId);
  const team = teamsOf(state, project.id).find((t) => t.id === s.teamId);
  const st = S_STATUS[s.status];

  return (
    <article className="rounded-xl border bg-card p-5">
      <div className="flex flex-wrap items-start gap-3">
        <PersonAvatar profile={who} size={36} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-display text-base font-bold">{s.title}</h3>
            <span className={cn("rounded-md px-2 py-0.5 text-xs font-medium", st.cls)}>
              {s.status === "winner" && <Trophy className="mr-1 inline h-3 w-3" />}
              {st.label}
            </span>
          </div>
          <p className="text-xs text-muted-foreground">
            <PersonName profile={who} fallbackId={s.submitterId} />
            {team ? ` for ${team.name}` : ""} · {fmtDateTime(s.createdAt)}
          </p>
        </div>
      </div>
      <p className="mt-3 whitespace-pre-line text-sm">{s.description}</p>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {s.deliverableIds.map((id) => (
          <span key={id} className="rounded bg-secondary px-2 py-0.5 text-xs">
            {project.deliverables.find((d) => d.id === id)?.title ?? "Unknown deliverable"}
          </span>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-3 text-sm">
        {s.links.map((l) => (
          <a key={l} href={l} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-x402 hover:underline">
            {(() => {
              try {
                return new URL(l).hostname;
              } catch {
                return l;
              }
            })()}
            <ExternalLink className="h-3 w-3" />
          </a>
        ))}
        {s.onchainTx && <TxLink sig={s.onchainTx}>On-chain proof</TxLink>}
      </div>
      {s.reviewNote && !isOwner && <p className="mt-3 rounded-md bg-secondary p-2.5 text-sm">Owner's note: {s.reviewNote}</p>}

      {isOwner && (
        <div className="mt-4 space-y-3 border-t pt-4">
          <Button variant="outline" size="sm" onClick={() => setRubric(rubric ? null : reviewSubmission(project, s))} className="gap-1.5">
            <ClipboardCheck className="h-4 w-4" /> {rubric ? "Hide review assistant" : "Run review assistant"}
          </Button>
          {rubric && <RubricView rubric={rubric} />}
          <div className="space-y-1.5">
            <Label htmlFor={`note-${s.id}`}>Review note</Label>
            <Textarea id={`note-${s.id}`} rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Feedback for the builder" />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={() => run("reviewSubmission", { submissionId: s.id, status: "under_review", note }, { success: "Marked under review" })}>
              Mark under review
            </Button>
            <Button size="sm" variant="secondary" onClick={() => run("reviewSubmission", { submissionId: s.id, status: "accepted", note }, { success: "Submission accepted" })}>
              Accept
            </Button>
            <Button size="sm" variant="ghost" onClick={() => run("reviewSubmission", { submissionId: s.id, status: "rejected", note }, { success: "Submission not accepted" })}>
              Don't accept
            </Button>
            <Button size="sm" onClick={() => run("reviewSubmission", { submissionId: s.id, status: "winner", note }, { success: "Winner selected in the app" })} className="gap-1.5">
              <Trophy className="h-4 w-4" /> Select as winner
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">Selecting a winner here records your decision in the app. To release escrowed SOL, also select the winner on-chain in the Funding tab.</p>
        </div>
      )}
    </article>
  );
}

function RubricView({ rubric }: { rubric: ReviewRubric }) {
  const tone = { evidenced: "text-ok", claimed: "text-pulse", missing: "text-destructive" } as const;
  const label = { evidenced: "Claimed with evidence", claimed: "Claimed, weak evidence", missing: "Not covered" } as const;
  return (
    <div className="rounded-lg border bg-secondary/40 p-4 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-medium">{rubric.summary}</p>
        <span className="font-display text-lg font-bold">{rubric.coverageScore}% coverage</span>
      </div>
      <ul className="mt-3 space-y-2">
        {rubric.items.map((i) => (
          <li key={i.deliverableId}>
            <span className="font-medium">{i.title}</span>
            {!i.required && <span className="text-muted-foreground"> (optional)</span>} · <span className={tone[i.status]}>{label[i.status]}</span>
            <ul className="ml-4 list-disc text-xs text-muted-foreground">
              {i.notes.map((n, k) => (
                <li key={k}>{n}</li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      {rubric.linkChecks.length > 0 && <p className="mt-3 text-xs text-muted-foreground">Links: {rubric.linkChecks.map((l) => l.kind).join(", ")}</p>}
      <p className="mt-3 text-xs text-muted-foreground">{rubric.disclaimer}</p>
    </div>
  );
}

function SubmitDialog({ open, onOpenChange, project }: { open: boolean; onOpenChange: (o: boolean) => void; project: Project }) {
  const { run } = useData();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [links, setLinks] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setSaving(true);
            const ok = await run(
              "createSubmission",
              { projectId: project.id, title, description, deliverableIds: picked, links: links.split(/\s|,/).map((l) => l.trim()).filter(Boolean) },
              { success: "Work submitted" },
            );
            setSaving(false);
            if (ok) {
              setTitle("");
              setDescription("");
              setLinks("");
              setPicked([]);
              onOpenChange(false);
            }
          }}
        >
          <DialogHeader>
            <DialogTitle className="font-display">Submit work</DialogTitle>
            <DialogDescription>Explain what you built and link the proof. The owner sees which deliverables you claim to cover.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="sub-t">Title</Label>
            <Input id="sub-t" value={title} onChange={(e) => setTitle(e.target.value)} required minLength={4} maxLength={120} />
          </div>
          <fieldset className="space-y-2">
            <legend className="mb-1 text-sm font-medium">Deliverables covered</legend>
            {project.deliverables.map((d) => (
              <label key={d.id} className="flex items-start gap-2 text-sm">
                <Checkbox checked={picked.includes(d.id)} onCheckedChange={(v) => setPicked((p) => (v ? [...p, d.id] : p.filter((x) => x !== d.id)))} className="mt-0.5" />
                <span>
                  {d.title} {d.required ? "" : <span className="text-muted-foreground">(optional)</span>}
                  {d.description && <span className="block text-xs text-muted-foreground">{d.description}</span>}
                </span>
              </label>
            ))}
          </fieldset>
          <div className="space-y-1.5">
            <Label htmlFor="sub-d">What you built</Label>
            <Textarea id="sub-d" rows={5} value={description} onChange={(e) => setDescription(e.target.value)} required minLength={20} placeholder="Describe how each deliverable is met and how to verify it." />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="sub-l">Links</Label>
            <Textarea id="sub-l" rows={2} value={links} onChange={(e) => setLinks(e.target.value)} placeholder="https://github.com/… https://demo…" required />
            <p className="text-xs text-muted-foreground">One or more http(s) links, separated by spaces or new lines.</p>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving || picked.length === 0}>
              {saving ? "Submitting…" : "Submit work"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
