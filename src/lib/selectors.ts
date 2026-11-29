import type { Forecast, Membership, Profile, Project, PublicState, Submission, Team } from "@shared/types";

export const DAY = 86_400_000;

export function projectById(s: PublicState, id?: string) {
  return s.projects.find((p) => p.id === id);
}
export function profileById(s: PublicState, id?: string) {
  return s.profiles.find((p) => p.id === id);
}
export function membershipsOf(s: PublicState, projectId: string) {
  return s.memberships.filter((m) => m.projectId === projectId);
}
export function activeMembersOf(s: PublicState, projectId: string) {
  return membershipsOf(s, projectId).filter((m) => m.status === "active");
}
export function myMembership(s: PublicState, projectId: string, actorId: string | null): Membership | undefined {
  if (!actorId) return undefined;
  return s.memberships
    .filter((m) => m.projectId === projectId && m.profileId === actorId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
}
export function teamsOf(s: PublicState, projectId: string): Team[] {
  return s.teams.filter((t) => t.projectId === projectId);
}
export function submissionsOf(s: PublicState, projectId: string): Submission[] {
  return s.submissions.filter((x) => x.projectId === projectId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
export function forecastsOf(s: PublicState, projectId: string): Forecast[] {
  return s.forecasts.filter((f) => f.projectId === projectId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function progressOf(p: Project): number {
  if (p.status === "completed") return 100;
  if (!p.milestones.length) return 0;
  return Math.round((p.milestones.filter((m) => m.status === "done").length / p.milestones.length) * 100);
}

export function daysLeft(iso: string, now = Date.now()): number {
  return Math.ceil((new Date(iso).getTime() - now) / DAY);
}

export function deadlineLabel(iso: string): string {
  const d = daysLeft(iso);
  if (d < 0) return `Ended ${Math.abs(d)}d ago`;
  if (d === 0) return "Due today";
  if (d === 1) return "1 day left";
  return `${d} days left`;
}

export function participantCount(s: PublicState, projectId: string) {
  return activeMembersOf(s, projectId).filter((m) => m.role !== "owner").length;
}

export function forecastSummary(s: PublicState, projectId: string): { open: number; headline?: { question: string; leading: string; pct: number; votes: number } } {
  const fs = forecastsOf(s, projectId);
  const open = fs.filter((f) => f.status === "open");
  const f = open[0] ?? fs[0];
  if (!f) return { open: 0 };
  const t = s.tallies[f.id];
  const lead = f.options.slice().sort((a, b) => (t?.counts[b.id] ?? 0) - (t?.counts[a.id] ?? 0))[0];
  return { open: open.length, headline: { question: f.question, leading: lead?.label ?? "—", pct: t?.percentages[lead?.id ?? ""] ?? 0, votes: t?.total ?? 0 } };
}

export function initials(p?: Pick<Profile, "displayName"> | null) {
  if (!p) return "?";
  return p.displayName
    .replace(/\(demo\)/i, "")
    .trim()
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

export function shortAddr(a?: string | null) {
  if (!a) return "";
  return a.length > 12 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a;
}

export const CATEGORIES = ["Analytics", "Developer Tools", "Design", "DeFi", "Infrastructure", "Education", "Community", "Gaming", "AI", "Other"];

export function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}
export function fmtDateTime(iso: string) {
  return new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}
export function timeAgo(iso: string) {
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}
