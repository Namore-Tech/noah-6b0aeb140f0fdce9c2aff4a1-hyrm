import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Search, SlidersHorizontal, X, Compass } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useData } from "@/lib/data/DataProvider";
import { ProjectCard } from "@/components/bp/ProjectCard";
import { EmptyState } from "@/components/bp/primitives";
import { daysLeft, participantCount, progressOf } from "@/lib/selectors";
import { cn } from "@/lib/utils";
import type { ProjectStatus } from "@shared/types";

type Sort = "newest" | "deadline" | "reward" | "progress";

export default function Projects() {
  const { state, loading } = useData();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(params.get("q") ?? "");
  const [category, setCategory] = useState("all");
  const [status, setStatus] = useState<"all" | ProjectStatus>("all");
  const [deadline, setDeadline] = useState("any");
  const [minReward, setMinReward] = useState("0");
  const [teamSize, setTeamSize] = useState("any");
  const [completion, setCompletion] = useState("any");
  const [openOnly, setOpenOnly] = useState(false);
  const [skills, setSkills] = useState<string[]>([]);
  const [sort, setSort] = useState<Sort>("newest");
  const [showFilters, setShowFilters] = useState(false);

  const categories = useMemo(() => Array.from(new Set(state?.projects.map((p) => p.category) ?? [])).sort(), [state]);
  const allSkills = useMemo(() => {
    const counts = new Map<string, number>();
    state?.projects.forEach((p) => p.skills.forEach((s) => counts.set(s, (counts.get(s) ?? 0) + 1)));
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]).map(([s]) => s).slice(0, 18);
  }, [state]);

  const results = useMemo(() => {
    if (!state) return [];
    const needle = q.trim().toLowerCase();
    const list = state.projects.filter((p) => {
      if (needle && !`${p.title} ${p.summary} ${p.skills.join(" ")} ${p.category}`.toLowerCase().includes(needle)) return false;
      if (category !== "all" && p.category !== category) return false;
      if (status !== "all" && p.status !== status) return false;
      if (deadline !== "any") {
        const d = daysLeft(p.deadline);
        if (d < 0 || d > Number(deadline)) return false;
      }
      if (p.plannedRewardSol < Number(minReward)) return false;
      if (teamSize === "solo" && p.maxParticipants > 1) return false;
      if (teamSize === "small" && (p.maxParticipants < 2 || p.maxParticipants > 4)) return false;
      if (teamSize === "large" && p.maxParticipants < 5) return false;
      if (openOnly && (p.participation !== "open" || participantCount(state, p.id) >= p.maxParticipants || !["open", "in_progress"].includes(p.status))) return false;
      const prog = progressOf(p);
      if (completion === "early" && prog > 33) return false;
      if (completion === "mid" && (prog <= 33 || prog >= 100)) return false;
      if (completion === "done" && p.status !== "completed") return false;
      if (skills.length && !skills.every((s) => p.skills.some((x) => x.toLowerCase() === s.toLowerCase()))) return false;
      return true;
    });
    const by: Record<Sort, (a: (typeof list)[0], b: (typeof list)[0]) => number> = {
      newest: (a, b) => b.createdAt.localeCompare(a.createdAt),
      deadline: (a, b) => a.deadline.localeCompare(b.deadline),
      reward: (a, b) => b.plannedRewardSol - a.plannedRewardSol,
      progress: (a, b) => progressOf(b) - progressOf(a),
    };
    return list.sort(by[sort]);
  }, [state, q, category, status, deadline, minReward, teamSize, completion, openOnly, skills, sort]);

  const activeFilterCount = [category !== "all", status !== "all", deadline !== "any", minReward !== "0", teamSize !== "any", completion !== "any", openOnly, skills.length > 0].filter(Boolean).length;
  const clear = () => {
    setCategory("all");
    setStatus("all");
    setDeadline("any");
    setMinReward("0");
    setTeamSize("any");
    setCompletion("any");
    setOpenOnly(false);
    setSkills([]);
    setQ("");
    setParams({});
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-medium tracking-tight sm:text-3xl">Discover projects</h1>
          <p className="mt-1 text-muted-foreground">Open briefs from owners, filtered by skill, reward and deadline</p>
        </div>
        <Button asChild>
          <Link to="/projects/new">Publish a project</Link>
        </Button>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search by title, skill or category"
            className="pl-9"
            aria-label="Search projects"
          />
        </div>
        <Select value={sort} onValueChange={(v) => setSort(v as Sort)}>
          <SelectTrigger className="sm:w-44" aria-label="Sort by">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="newest">Newest</SelectItem>
            <SelectItem value="deadline">Deadline soonest</SelectItem>
            <SelectItem value="reward">Highest planned reward</SelectItem>
            <SelectItem value="progress">Most progress</SelectItem>
          </SelectContent>
        </Select>
        <Button variant="outline" onClick={() => setShowFilters((s) => !s)} aria-expanded={showFilters} className="gap-2">
          <SlidersHorizontal className="h-4 w-4" />
          Filters{activeFilterCount ? ` (${activeFilterCount})` : ""}
        </Button>
      </div>

      {showFilters && (
        <div className="space-y-5 panel rounded-2xl p-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <FilterSelect label="Category" value={category} onChange={setCategory} options={[["all", "All categories"], ...categories.map((c) => [c, c] as [string, string])]} />
            <FilterSelect label="Status" value={status} onChange={(v) => setStatus(v as any)} options={[["all", "Any status"], ["open", "Open"], ["in_progress", "In progress"], ["review", "In review"], ["completed", "Completed"], ["cancelled", "Cancelled"]]} />
            <FilterSelect label="Deadline" value={deadline} onChange={setDeadline} options={[["any", "Any time"], ["7", "Within 7 days"], ["14", "Within 14 days"], ["30", "Within 30 days"]]} />
            <FilterSelect label="Planned reward" value={minReward} onChange={setMinReward} options={[["0", "Any reward"], ["1", "1+ SOL"], ["3", "3+ SOL"], ["5", "5+ SOL"]]} />
            <FilterSelect label="Team size" value={teamSize} onChange={setTeamSize} options={[["any", "Any size"], ["solo", "Solo (1)"], ["small", "Small (2–4)"], ["large", "Large (5+)"]]} />
            <FilterSelect label="Completion" value={completion} onChange={setCompletion} options={[["any", "Any progress"], ["early", "Early (0–33%)"], ["mid", "Underway (34–99%)"], ["done", "Completed"]]} />
          </div>
          <div>
            <p className="mb-2 text-sm font-medium">Skills</p>
            <div className="flex flex-wrap gap-2">
              {allSkills.map((s) => {
                const on = skills.includes(s);
                return (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setSkills((cur) => (on ? cur.filter((x) => x !== s) : [...cur, s]))}
                    className={cn("h-7 rounded-md border px-2.5 text-xs transition-colors", on ? "border-primary bg-primary text-primary-foreground" : "hover:bg-secondary")}
                  >
                    {s}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Switch id="open-only" checked={openOnly} onCheckedChange={setOpenOnly} />
              <Label htmlFor="open-only">Only projects I can join right now</Label>
            </div>
            <Button variant="ghost" size="sm" onClick={clear} className="gap-1.5">
              <X className="h-4 w-4" /> Clear filters
            </Button>
          </div>
        </div>
      )}

      {loading || !state ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-80 rounded-xl" />
          ))}
        </div>
      ) : results.length === 0 ? (
        <EmptyState
          icon={Compass}
          title={state.projects.length ? "No projects match these filters" : "No projects yet"}
          action={state.projects.length ? <Button variant="outline" onClick={clear}>Clear filters</Button> : <Button asChild><Link to="/projects/new">Publish a project</Link></Button>}
        >
          {state.projects.length ? "Try removing a filter or searching for a broader skill." : "Be the first to publish one."}
        </EmptyState>
      ) : (
        <>
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {results.length} project{results.length === 1 ? "" : "s"}
          </p>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {results.map((p) => (
              <ProjectCard key={p.id} project={p} state={state} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function FilterSelect({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }) {
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map(([v, l]) => (
            <SelectItem key={v} value={v}>
              {l}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
