import { useRef, useState } from "react";
import { Download, FileImage, FileText, Loader2, Trash2, Upload } from "lucide-react";
import type { ProjectDocument } from "@shared/types";
import { DOCUMENT_RULES } from "@shared/domain";
import { Button } from "@/components/ui/button";
import { useData } from "@/lib/data/DataProvider";
import { cn } from "@/lib/utils";

type Doc = Omit<ProjectDocument, "inline">;

const ACCEPT = Object.keys(DOCUMENT_RULES.types)
  .map((e) => `.${e}`)
  .join(",");

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

const typeLabel = (d: Doc) => (d.name.split(".").pop() ?? "").toUpperCase();

function DocIcon({ doc }: { doc: Doc }) {
  const Icon = doc.mime.startsWith("image/") ? FileImage : FileText;
  return <Icon className="h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.5} aria-hidden />;
}

/**
 * Drop zone + file list. Uploads each file as soon as it's chosen and reports the uploaded
 * documents to the parent. Used when publishing a project and when adding documents later.
 */
export function DocumentUploader({
  value,
  onChange,
  max = DOCUMENT_RULES.maxPerProject,
  invalid,
  id,
}: {
  value: Doc[];
  onChange: (docs: Doc[]) => void;
  max?: number;
  invalid?: boolean;
  id?: string;
}) {
  const { uploadDocument } = useData();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string[]>([]);
  const [over, setOver] = useState(false);
  const latest = useRef(value);
  latest.current = value;

  async function add(files: FileList | File[]) {
    const room = max - latest.current.length - busy.length;
    const picked = Array.from(files).slice(0, Math.max(0, room));
    if (!picked.length) return;
    setBusy((b) => [...b, ...picked.map((f) => f.name)]);
    for (const file of picked) {
      const doc = await uploadDocument(file);
      setBusy((b) => {
        const i = b.indexOf(file.name);
        return i < 0 ? b : [...b.slice(0, i), ...b.slice(i + 1)];
      });
      if (doc) onChange((latest.current = [...latest.current, doc]));
    }
  }

  const full = value.length + busy.length >= max;

  return (
    <div className="space-y-2">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          if (!full) add(e.dataTransfer.files);
        }}
        className={cn(
          "flex flex-col items-center gap-2 rounded-xl border border-dashed px-4 py-6 text-center transition-colors",
          over ? "border-brand bg-brand/5" : invalid ? "border-destructive/60" : "border-foreground/15",
        )}
      >
        <Upload className="h-5 w-5 text-muted-foreground" strokeWidth={1.5} aria-hidden />
        <p className="text-sm">
          Drop files here or{" "}
          <button type="button" id={id} className="font-medium text-brand underline-offset-4 hover:underline focus-visible:underline disabled:opacity-50" onClick={() => input.current?.click()} disabled={full}>
            choose files
          </button>
        </p>
        <p className="text-xs text-muted-foreground">PDF, DOCX, Markdown, text or images, up to 10 MB each, {max} files max</p>
        <input
          ref={input}
          type="file"
          multiple
          accept={ACCEPT}
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(e) => {
            if (e.target.files) add(e.target.files);
            e.target.value = "";
          }}
        />
      </div>

      {(value.length > 0 || busy.length > 0) && (
        <ul className="divide-y divide-foreground/[0.06] rounded-xl border border-foreground/10">
          {value.map((d) => (
            <li key={d.id} className="flex h-11 items-center gap-2.5 px-3 text-sm">
              <DocIcon doc={d} />
              <span className="min-w-0 flex-1 truncate">{d.name}</span>
              <span className="font-mono text-xs tabular-nums text-muted-foreground">{formatBytes(d.size)}</span>
              <Button type="button" variant="ghost" size="icon" className="h-8 w-8" aria-label={`Remove ${d.name}`} onClick={() => onChange((latest.current = value.filter((x) => x.id !== d.id)))}>
                <Trash2 className="h-4 w-4" strokeWidth={1.5} />
              </Button>
            </li>
          ))}
          {busy.map((name, i) => (
            <li key={`busy-${i}`} className="flex h-11 items-center gap-2.5 px-3 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} aria-hidden />
              <span className="min-w-0 flex-1 truncate">{name}</span>
              <span className="text-xs">Uploading</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Documents attached to a project: anyone can download; owner and moderators can add or remove. */
export function ProjectDocuments({ projectId, canManage }: { projectId: string; canManage: boolean }) {
  const { state, run, downloadDocument } = useData();
  const [adding, setAdding] = useState(false);
  const [pending, setPending] = useState<Doc[]>([]);
  const [saving, setSaving] = useState(false);
  const docs = (state?.documents ?? []).filter((d) => d.projectId === projectId).sort((a, b) => a.uploadedAt.localeCompare(b.uploadedAt));
  const room = DOCUMENT_RULES.maxPerProject - docs.length;

  async function attach() {
    setSaving(true);
    const ok = await run("addProjectDocuments", { projectId, documentIds: pending.map((d) => d.id) }, { success: pending.length === 1 ? "Document added" : "Documents added" });
    setSaving(false);
    if (ok) {
      setPending([]);
      setAdding(false);
    }
  }

  return (
    <section aria-labelledby="docs-title" className="glass rounded-2xl p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 id="docs-title" className="text-base font-medium">
          Documents
        </h2>
        {canManage && !adding && room > 0 && (
          <Button variant="outline" size="sm" className="gap-1.5" onClick={() => setAdding(true)}>
            <Upload className="h-4 w-4" strokeWidth={1.5} /> Add documents
          </Button>
        )}
      </div>

      {docs.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">No documents attached</p>
      ) : (
        <ul className="mt-3 divide-y divide-foreground/[0.06]">
          {docs.map((d) => (
            <li key={d.id} className="flex h-12 items-center gap-2.5 text-sm">
              <DocIcon doc={d} />
              <button type="button" className="min-w-0 flex-1 truncate text-left hover:underline focus-visible:underline" onClick={() => downloadDocument(d)}>
                {d.name}
              </button>
              <span className="hidden font-mono text-xs tabular-nums text-muted-foreground sm:inline">
                {typeLabel(d)} · {formatBytes(d.size)}
              </span>
              <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`Download ${d.name}`} onClick={() => downloadDocument(d)}>
                <Download className="h-4 w-4" strokeWidth={1.5} />
              </Button>
              {canManage && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8"
                  aria-label={`Remove ${d.name}`}
                  disabled={docs.length <= 1}
                  title={docs.length <= 1 ? "A project needs at least one document" : undefined}
                  onClick={() => run("removeProjectDocument", { projectId, documentId: d.id }, { success: "Document removed" })}
                >
                  <Trash2 className="h-4 w-4" strokeWidth={1.5} />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      {adding && (
        <div className="mt-4 space-y-3">
          <DocumentUploader value={pending} onChange={setPending} max={room} />
          <div className="flex justify-end gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setPending([]);
                setAdding(false);
              }}
            >
              Cancel
            </Button>
            <Button size="sm" disabled={!pending.length || saving} onClick={attach}>
              {saving ? "Adding…" : pending.length > 1 ? `Add ${pending.length} to project` : "Add to project"}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
