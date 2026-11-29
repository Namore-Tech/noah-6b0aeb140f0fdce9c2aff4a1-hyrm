import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { Plus, Trash2, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useData } from "@/lib/data/DataProvider";
import { CATEGORIES, fmtDate } from "@/lib/selectors";
import { draftMilestones } from "@shared/agents";
import { ProfileDialog } from "@/components/bp/ProfileDialog";
import { DocumentUploader } from "@/components/bp/project/Documents";
import type { ProjectDocument } from "@shared/types";

interface DeliverableDraft {
  title: string;
  description: string;
  required: boolean;
}
interface MilestoneForm {
  title: string;
  description: string;
  dueDate: string;
}

const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

export default function NewProject() {
  const { actorId, me, run } = useData();
  const { setVisible } = useWalletModal();
  const navigate = useNavigate();
  const [profileOpen, setProfileOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [f, setF] = useState({
    title: "",
    summary: "",
    description: "",
    problem: "",
    goals: "",
    skills: "",
    category: "Developer Tools",
    deadline: inDays(21),
    restricted: false,
    maxParticipants: "4",
    plannedRewardSol: "1",
    github: "",
    site: "",
    demo: "",
    docs: "",
  });
  const [deliverables, setDeliverables] = useState<DeliverableDraft[]>([{ title: "", description: "", required: true }]);
  const [milestones, setMilestones] = useState<MilestoneForm[]>([]);
  const [documents, setDocuments] = useState<Omit<ProjectDocument, "inline">[]>([]);
  const [docsError, setDocsError] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF((s) => ({ ...s, [k]: e.target.value }));
  const deadlineIso = new Date(`${f.deadline}T23:59:00`).toISOString();

  if (!actorId)
    return (
      <div className="mx-auto max-w-lg py-16 text-center">
        <h1 className="text-2xl font-medium tracking-tight sm:text-3xl">Publish a project</h1>
        <p className="mt-2 text-muted-foreground">Connect your wallet to publish. Your wallet address becomes the project owner, and only it can manage on-chain escrow.</p>
        <Button className="mt-4" onClick={() => setVisible(true)}>
          Connect wallet
        </Button>
      </div>
    );
  if (!me)
    return (
      <div className="mx-auto max-w-lg py-16 text-center">
        <h1 className="text-2xl font-medium tracking-tight sm:text-3xl">Create your profile first</h1>
        <p className="mt-2 text-muted-foreground">Builders see who owns a project before they join</p>
        <Button className="mt-4" onClick={() => setProfileOpen(true)}>
          Create profile
        </Button>
        <ProfileDialog open={profileOpen} onOpenChange={setProfileOpen} />
      </div>
    );

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!documents.length) {
      setDocsError(true);
      document.getElementById("np-docs-upload")?.focus();
      document.getElementById("np-docs-upload")?.scrollIntoView({ block: "center", behavior: "smooth" });
      return;
    }
    setSaving(true);
    const res = await run<{ id: string }>(
      "createProject",
      {
        title: f.title,
        summary: f.summary,
        description: f.description,
        problem: f.problem,
        goals: f.goals.split("\n").map((s) => s.trim()).filter(Boolean),
        skills: f.skills.split(",").map((s) => s.trim()).filter(Boolean),
        category: f.category,
        deadline: deadlineIso,
        participation: f.restricted ? "restricted" : "open",
        maxParticipants: Number(f.maxParticipants),
        plannedRewardSol: Number(f.plannedRewardSol),
        links: { github: f.github, site: f.site, demo: f.demo, docs: f.docs },
        documentIds: documents.map((d) => d.id),
        deliverables: deliverables.filter((d) => d.title.trim()),
        milestones: milestones.filter((m) => m.title.trim()).map((m) => ({ ...m, dueDate: new Date(Math.min(new Date(`${m.dueDate}T23:59:00`).getTime(), new Date(deadlineIso).getTime())).toISOString() })),
      },
      { success: "Project published" },
    );
    setSaving(false);
    if (res) navigate(`/projects/${res.id}`);
  }

  function draft() {
    const ds = draftMilestones({ title: f.title, deadline: deadlineIso, deliverables: deliverables.filter((d) => d.title.trim()).map((d, i) => ({ ...d, id: String(i) })) }, { now: new Date() });
    setMilestones(ds.map((d) => ({ title: d.title.slice(0, 120), description: d.description.slice(0, 600), dueDate: d.dueDate.slice(0, 10) })));
  }

  return (
    <form onSubmit={submit} className="mx-auto max-w-3xl space-y-3">
      <div>
        <h1 className="text-2xl font-medium tracking-tight sm:text-3xl">Publish a project</h1>
        <p className="mt-1 text-muted-foreground">Clear deliverables and milestones help builders commit, and give the community something concrete to forecast.</p>
      </div>

      <Group title="The idea">
        <Field id="np-title" label="Project title">
          <Input id="np-title" value={f.title} onChange={set("title")} required minLength={4} maxLength={100} />
        </Field>
        <Field id="np-sum" label="One-line summary" hint="Shown on project cards, 10–240 characters">
          <Input id="np-sum" value={f.summary} onChange={set("summary")} required minLength={10} maxLength={240} />
        </Field>
        <Field id="np-prob" label="Problem">
          <Textarea id="np-prob" rows={3} value={f.problem} onChange={set("problem")} required minLength={10} placeholder="Who has this problem, and why existing tools fall short" />
        </Field>
        <Field id="np-desc" label="Detailed description">
          <Textarea id="np-desc" rows={6} value={f.description} onChange={set("description")} required minLength={20} />
        </Field>
        <Field id="np-goals" label="Goals" hint="One per line">
          <Textarea id="np-goals" rows={3} value={f.goals} onChange={set("goals")} required />
        </Field>
      </Group>

      <Group title="Documentation" hint="Required. Upload at least one file builders read before they join: a spec, design, research notes or a wireframe. PDF, DOCX, Markdown, text or images, up to 10 MB each">
        <DocumentUploader
          id="np-docs-upload"
          value={documents}
          invalid={docsError}
          onChange={(d) => {
            setDocuments(d);
            if (d.length) setDocsError(false);
          }}
        />
        {docsError && (
          <p className="text-sm text-destructive" role="alert">
            Upload at least one document to publish
          </p>
        )}
        <Field id="np-docs" label="Documentation link (optional)" hint="If the docs also live online, for example a GitBook or Notion page">
          <Input id="np-docs" type="url" value={f.docs} onChange={set("docs")} placeholder="https://" />
        </Field>
      </Group>

      <Group title="Deliverables">
        <div className="space-y-3">
          {deliverables.map((d, i) => (
            <div key={i} className="rounded-xl border border-foreground/10 p-3">
              <div className="flex gap-2">
                <Input aria-label={`Deliverable ${i + 1} title`} placeholder={`Deliverable ${i + 1}`} value={d.title} onChange={(e) => setDeliverables((ds) => ds.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))} required={i === 0} minLength={3} />
                <Button type="button" variant="ghost" size="icon" aria-label="Remove deliverable" disabled={deliverables.length === 1} onClick={() => setDeliverables((ds) => ds.filter((_, j) => j !== i))}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
              <Textarea className="mt-2" rows={2} aria-label="Acceptance notes" placeholder="Acceptance notes: what does done look like?" value={d.description} onChange={(e) => setDeliverables((ds) => ds.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} />
              <label className="mt-2 flex items-center gap-2 text-sm">
                <Switch checked={d.required} onCheckedChange={(v) => setDeliverables((ds) => ds.map((x, j) => (j === i ? { ...x, required: v } : x)))} /> Required
              </label>
            </div>
          ))}
          <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={() => setDeliverables((ds) => [...ds, { title: "", description: "", required: true }])} disabled={deliverables.length >= 15}>
            <Plus className="h-4 w-4" /> Add deliverable
          </Button>
        </div>
      </Group>

      <Group title="Team and timing">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="np-skills" label="Required skills" hint="Separate with commas">
            <Input id="np-skills" value={f.skills} onChange={set("skills")} required placeholder="Rust, Anchor, React" />
          </Field>
          <Field id="np-cat" label="Category">
            <Select value={f.category} onValueChange={(v) => setF((s) => ({ ...s, category: v }))}>
              <SelectTrigger id="np-cat">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CATEGORIES.map((c) => (
                  <SelectItem key={c} value={c}>
                    {c}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field id="np-dl" label="Deadline">
            <Input id="np-dl" type="date" min={inDays(1)} value={f.deadline} onChange={set("deadline")} required />
          </Field>
          <Field id="np-max" label="Max participants">
            <Input id="np-max" type="number" min={1} max={100} value={f.maxParticipants} onChange={set("maxParticipants")} required />
          </Field>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <Switch checked={f.restricted} onCheckedChange={(v) => setF((s) => ({ ...s, restricted: v }))} /> Require my approval before builders join
        </label>
      </Group>

      <Group title="Milestones">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-foreground/15 p-3 text-sm">
          <span className="text-muted-foreground">The Milestone Assistant spreads your deliverables evenly up to the deadline (template-based). Edit the drafts before publishing.</span>
          <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={draft} disabled={!deliverables.some((d) => d.title.trim())}>
            <Wand2 className="h-4 w-4" /> Draft milestones
          </Button>
        </div>
        {milestones.map((m, i) => (
          <div key={i} className="grid gap-2 rounded-xl border border-foreground/10 p-3 sm:grid-cols-[1fr_160px_auto]">
            <Input aria-label="Milestone title" value={m.title} onChange={(e) => setMilestones((ms) => ms.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))} placeholder="Milestone title" />
            <Input aria-label="Due date" type="date" max={f.deadline} value={m.dueDate} onChange={(e) => setMilestones((ms) => ms.map((x, j) => (j === i ? { ...x, dueDate: e.target.value } : x)))} />
            <Button type="button" variant="ghost" size="icon" aria-label="Remove milestone" onClick={() => setMilestones((ms) => ms.filter((_, j) => j !== i))}>
              <Trash2 className="h-4 w-4" />
            </Button>
            <Textarea aria-label="Acceptance criteria" className="sm:col-span-3" rows={2} value={m.description} onChange={(e) => setMilestones((ms) => ms.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} placeholder="Acceptance criteria" />
          </div>
        ))}
        <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={() => setMilestones((ms) => [...ms, { title: "", description: "", dueDate: f.deadline }])} disabled={milestones.length >= 12}>
          <Plus className="h-4 w-4" /> Add milestone
        </Button>
        {milestones.length > 0 && <p className="text-xs text-muted-foreground">All milestones must be due by {fmtDate(deadlineIso)}.</p>}
      </Group>

      <Group title="Reward">
        <Field id="np-rew" label="Planned reward (SOL)" hint="This is a stated intention. Builders see it as unfunded until you create and fund the on-chain escrow from the project's Funding tab.">
          <Input id="np-rew" type="number" min={0} step="0.01" value={f.plannedRewardSol} onChange={set("plannedRewardSol")} required className="max-w-[200px]" />
        </Field>
      </Group>

      <Group title="Links">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="np-gh" label="GitHub">
            <Input id="np-gh" type="url" value={f.github} onChange={set("github")} placeholder="https://github.com/…" />
          </Field>
          <Field id="np-site" label="Website">
            <Input id="np-site" type="url" value={f.site} onChange={set("site")} />
          </Field>
          <Field id="np-demo" label="Demo">
            <Input id="np-demo" type="url" value={f.demo} onChange={set("demo")} />
          </Field>
        </div>
      </Group>

      <div className="flex justify-end gap-2 pt-2">
        <Button type="button" variant="ghost" onClick={() => navigate(-1)}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          {saving ? "Publishing…" : "Publish project"}
        </Button>
      </div>
    </form>
  );
}

function Group({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  const id = `grp-${title.toLowerCase().replace(/[^a-z]+/g, "-")}`;
  return (
    <section role="group" aria-labelledby={id} className="panel space-y-3 rounded-2xl p-4">
      <div>
        <h2 id={id} className="text-base font-medium">
          {title}
        </h2>
        {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
