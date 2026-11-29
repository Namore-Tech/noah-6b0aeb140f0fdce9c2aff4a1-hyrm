import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, CircleAlert, ClipboardList, XCircle } from "lucide-react";
import { reviewProject, type CheckStatus, type ProjectReview, type ReviewArea } from "@shared/agents";
import type { PublicState } from "@shared/types";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { EmptyState } from "@/components/bp/primitives";
import { useData } from "@/lib/data/DataProvider";
import { cn } from "@/lib/utils";

const AREAS: ReviewArea[] = ["Brief", "Documents", "Deliverables", "Milestones", "Reward", "Team"];

const STATUS: Record<CheckStatus, { icon: typeof CheckCircle2; className: string; label: string }> = {
  pass: { icon: CheckCircle2, className: "text-ok", label: "Pass" },
  warn: { icon: CircleAlert, className: "text-warn", label: "Needs attention" },
  fail: { icon: XCircle, className: "text-destructive", label: "Blocking" },
};

const VERDICT: Record<ProjectReview["verdict"], string> = {
  ready: "Ready for builders",
  needs_work: "Needs work",
  not_ready: "Not ready",
};

export function runProjectReview(state: PublicState, projectId: string, now = new Date()) {
  const project = state.projects.find((p) => p.id === projectId);
  if (!project) return null;
  return reviewProject(project, {
    now,
    documents: state.documents.filter((d) => d.projectId === project.id),
    pendingRequests: state.memberships.filter((m) => m.projectId === project.id && m.status === "pending").length,
  });
}

/** Project Review agent: checks a brief the way a builder would before committing time. */
export function ProjectReviewAgent({ initialProjectId }: { initialProjectId?: string | null }) {
  const { state, actorId } = useData();
  const projects = useMemo(() => {
    const all = state?.projects ?? [];
    const mine = all.filter((p) => p.ownerId === actorId);
    return [...mine, ...all.filter((p) => p.ownerId !== actorId)];
  }, [state, actorId]);
  const [picked, setPicked] = useState<string | null>(initialProjectId ?? null);
  const projectId = picked && projects.some((p) => p.id === picked) ? picked : projects[0]?.id ?? null;
  const review = useMemo(() => (state && projectId ? runProjectReview(state, projectId) : null), [state, projectId]);
  const project = projects.find((p) => p.id === projectId);

  if (!projects.length) return <EmptyState icon={ClipboardList} title="No projects to review yet" />;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="w-full max-w-md space-y-1.5">
          <Label htmlFor="review-project">Project</Label>
          <Select value={projectId ?? undefined} onValueChange={setPicked}>
            <SelectTrigger id="review-project">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {projects.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.title}
                  {p.ownerId === actorId ? " (yours)" : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <p className="max-w-sm text-xs text-muted-foreground">Rule-based checks on the brief, documents, deliverables, timeline, reward and team. It reads file types and sizes, not file contents.</p>
      </div>

      {review && project && (
        <div className="grid gap-6 lg:grid-cols-[280px_minmax(0,1fr)]">
          <section className="panel h-fit rounded-2xl p-5" aria-labelledby="review-summary">
            <h2 id="review-summary" className="sr-only">
              Summary
            </h2>
            <p className="text-sm text-muted-foreground">Readiness</p>
            <p className="mt-1 text-4xl font-medium tabular-nums tracking-tight">
              {review.score}
              <span className="text-lg text-muted-foreground">/100</span>
            </p>
            <p className={cn("mt-1 text-sm font-medium", review.verdict === "ready" ? "text-ok" : review.verdict === "needs_work" ? "text-warn" : "text-destructive")}>{VERDICT[review.verdict]}</p>
            <dl className="mt-4 grid grid-cols-3 gap-2 border-t border-foreground/[0.06] pt-4 text-center">
              {(["pass", "warn", "fail"] as CheckStatus[]).map((st) => (
                <div key={st}>
                  <dt className="text-xs text-muted-foreground">{st === "pass" ? "Passed" : st === "warn" ? "Attention" : "Blocking"}</dt>
                  <dd className="text-lg font-medium tabular-nums">{review.counts[st]}</dd>
                </div>
              ))}
            </dl>
            {review.nextSteps.length > 0 && (
              <div className="mt-4 border-t border-foreground/[0.06] pt-4">
                <h3 className="text-sm font-medium">Fix first</h3>
                <ol className="mt-2 list-decimal space-y-1.5 pl-4 text-sm text-muted-foreground marker:text-muted-foreground">
                  {review.nextSteps.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ol>
              </div>
            )}
            <Link to={`/projects/${project.id}`} className="mt-4 inline-block text-sm font-medium text-brand underline-offset-4 hover:underline">
              Open project
            </Link>
          </section>

          <div className="space-y-4">
            {AREAS.map((area) => {
              const items = review.checks.filter((c) => c.area === area);
              if (!items.length) return null;
              return (
                <section key={area} className="panel rounded-2xl p-5" aria-labelledby={`area-${area}`}>
                  <h3 id={`area-${area}`} className="text-sm font-medium">
                    {area}
                  </h3>
                  <ul className="mt-2 divide-y divide-foreground/[0.06]">
                    {items.map((c) => {
                      const S = STATUS[c.status];
                      return (
                        <li key={c.id} className="grid grid-cols-[20px_minmax(0,1fr)] gap-x-3 py-3">
                          <S.icon className={cn("mt-0.5 h-4 w-4", S.className)} strokeWidth={1.5} aria-label={S.label} />
                          <div className="min-w-0">
                            <p className="text-sm">{c.title}</p>
                            <p className="mt-0.5 text-sm text-muted-foreground">{c.detail}</p>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
