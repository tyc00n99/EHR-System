/**
 * Pure rules behind the Team directory (Dec 13, 2026): who needs attention, whether a login invite
 * is still waiting, and the one-line compliance signal. No database, so `node:test` covers it and
 * the list, the filter counts and the quick view can never disagree.
 */
import type { PersonnelStatus } from "./personnel-file";

/** "pending": a login was made and never used. "none": no login at all. Null: nothing to say. */
export type InviteState = "pending" | "none" | null;

export interface TeamRow {
  id: string;
  name: string;
  title: string | null;
  email: string | null;
  hireDate: string | null;
  active: boolean;
  overdue: number;
  dueSoon: number;
  compliantCount: number;
  totalRequired: number;
  nextIssue: { label: string; due: string | null; dueIso: string | null; status: PersonnelStatus } | null;
  /** The soonest renewal among current items, ISO, for "Next renewal Mar 2027". */
  nextRenewal: string | null;
  /** Every open required item, then everything due soon, for the quick view. */
  issues: { label: string; due: string | null; status: PersonnelStatus }[];
  /** `detail` is "CADI, Hennepin" for the caseload popover. */
  assignedClients: { id: string; name: string; oriented: boolean; detail?: string }[];
  unorientedCount: number;
  /** Null when the staff record has no login at all. */
  login: { active: boolean; lastLogin: string | null } | null;
  invite: InviteState;
}

/**
 * Exception-only: an active team member whose login exists but has never been used is "pending";
 * one with no login at all is "none". A login that was turned off on purpose is not an invite.
 */
export function inviteState(active: boolean, login: { active: boolean; lastLoginAt: Date | string | null } | null): InviteState {
  if (!active) return null;
  if (!login) return "none";
  if (!login.active) return null;
  return login.lastLoginAt ? null : "pending";
}

/** Anything overdue or coming due, an invite nobody has accepted, or a client they are not oriented to. */
export function teamNeedsAttention(r: Pick<TeamRow, "active" | "overdue" | "dueSoon" | "unorientedCount" | "invite">): boolean {
  return r.active && (r.overdue > 0 || r.dueSoon > 0 || r.invite !== null || r.unorientedCount > 0);
}

export type TeamFilter = "active" | "attention" | "inactive" | "all";

export function teamFilterPass(r: TeamRow, f: TeamFilter): boolean {
  switch (f) {
    case "all": return true;
    case "active": return r.active;
    case "inactive": return !r.active;
    case "attention": return teamNeedsAttention(r);
  }
}

const DAY = 86_400_000;
/** Whole days from `today` to `iso` (both YYYY-MM-DD); negative once it has passed. */
export function daysUntil(iso: string, today: string): number {
  return Math.round((Date.parse(`${iso}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / DAY);
}

export interface ComplianceSignal {
  tone: "ok" | "warn" | "danger";
  badge: string;
  /** The line under the bar. */
  detail: string | null;
}

const monthYear = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", year: "numeric" }).format(new Date(`${iso}T12:00:00Z`));
const monthDay = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" }).format(new Date(`${iso}T12:00:00Z`));
const fullDate = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" }).format(new Date(`${iso}T12:00:00Z`));

/** "1 overdue" in red, "Due in 10d" in amber, or "All current"; and the human line beneath. */
export function complianceSignal(r: Pick<TeamRow, "overdue" | "dueSoon" | "nextIssue" | "nextRenewal">, today: string): ComplianceSignal {
  const i = r.nextIssue;
  if (r.overdue > 0) {
    const detail = !i ? null
      : i.dueIso ? `${i.label}, due ${fullDate(i.dueIso)}`
      : `${i.label}, ${i.status === "pending" ? "pending" : i.status === "undocumented" ? "no document" : "missing"}`;
    return { tone: "danger", badge: `${r.overdue} overdue`, detail };
  }
  if (r.dueSoon > 0 && i) {
    const d = i.dueIso ? Math.max(0, daysUntil(i.dueIso, today)) : null;
    return {
      tone: "warn",
      badge: d == null ? "Due soon" : d === 0 ? "Due today" : `Due in ${d}d`,
      detail: i.dueIso ? `${i.label}, due ${monthDay(i.dueIso)}` : i.label,
    };
  }
  return { tone: "ok", badge: "All current", detail: r.nextRenewal ? `Next renewal ${monthYear(r.nextRenewal)}` : null };
}
