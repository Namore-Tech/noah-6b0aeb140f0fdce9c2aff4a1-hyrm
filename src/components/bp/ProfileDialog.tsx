import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useData } from "@/lib/data/DataProvider";

export function ProfileDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { me, run, actorId } = useData();
  const [form, setForm] = useState({ username: "", displayName: "", bio: "", skills: "", githubUrl: "", portfolioUrl: "" });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open)
      setForm({
        username: me?.username ?? "",
        displayName: me?.displayName ?? "",
        bio: me?.bio ?? "",
        skills: me?.skills.join(", ") ?? "",
        githubUrl: me?.githubUrl ?? "",
        portfolioUrl: me?.portfolioUrl ?? "",
      });
  }, [open, me]);

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    const ok = await run("upsertProfile", { ...form, skills: form.skills.split(",").map((s) => s.trim()).filter(Boolean) }, { success: me ? "Profile saved" : "Profile created" });
    setSaving(false);
    if (ok) onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <form onSubmit={save} className="space-y-4">
          <DialogHeader>
            <DialogTitle className="font-display">{me ? "Edit your profile" : "Create your builder profile"}</DialogTitle>
            <DialogDescription>Your profile is linked to {actorId?.startsWith("demo:") ? "this demo persona" : "your wallet address"} and shown on every project you join.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="pf-user">Username</Label>
              <Input id="pf-user" value={form.username} onChange={set("username")} placeholder="ada.builds" required minLength={3} maxLength={24} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pf-name">Display name</Label>
              <Input id="pf-name" value={form.displayName} onChange={set("displayName")} required minLength={2} maxLength={60} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pf-bio">Bio</Label>
            <Textarea id="pf-bio" value={form.bio} onChange={set("bio")} rows={3} maxLength={600} placeholder="What do you build? What are you looking for?" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pf-skills">Skills</Label>
            <Input id="pf-skills" value={form.skills} onChange={set("skills")} placeholder="Rust, Anchor, React" />
            <p className="text-xs text-muted-foreground">Comma-separated. Project Scout uses these to match you.</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="pf-gh">GitHub</Label>
              <Input id="pf-gh" type="url" value={form.githubUrl} onChange={set("githubUrl")} placeholder="https://github.com/you" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pf-port">Portfolio</Label>
              <Input id="pf-port" type="url" value={form.portfolioUrl} onChange={set("portfolioUrl")} placeholder="https://…" />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Saving…" : me ? "Save profile" : "Create profile"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
