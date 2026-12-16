/**
 * The Audit Readiness Matrix (Dec 16, 2026). Pure functions that fold each person's personnel file
 * (`buildPersonnelFile`), their CPR policy cell and their medication certificate into five pillars,
 * then sort, bucket and score the roster. Nothing here decides whether an item is current: that
 * stays in `personnel-file.ts` and `compliance-hub.ts`, so the matrix can never disagree with the
 * staff record's own Compliance tab.
 */
import type { CellStatus } from "./compliance-hub";

export type PillarKey = "background" | "training" | "cpr" | "med" | "orientation";
export type PillarState = "late" | "due" | "ok" | "none";
export type RowState = "overdue" | "due" | "ok";
export type HorizonBucket = "all" | "overdue" | "next14" | "current";

export const PILLARS: { key: PillarKey; label: string; hint: string }[] = [
  { key: "background", label: "Background", hint: "Background study, results, application and hiring papers" },
  { key: "training", label: "Training", hint: "Qualifications, maltreatment reporting, annual training and evaluation" },
  { key: "cpr", label: "CPR", hint: "The agency's CPR policy" },
  { key: "med", label: "Med Admin", hint: "Medication administration certificate" },
  { key: "orientation", label: "Orientation", hint: "Orientation and first direct contact" },
];

/** Which personnel item belongs to which pillar. CPR comes from `cprCell`; Med Admin is the optional certificate. */
export const PILLAR_OF: Record<string, PillarKey> = {
  background_study: "background",
  background_study_results: "background",
  application: "background",
  duties_acknowledgment: "background",
  position_requirements: "background",
  qualifications: "training",
  maltreatment_reporting: "training",
  annual_training: "training",
  evaluation: "training",
  cpr: "cpr",
  medication_admin: "med",
  orientation: "orientation",
  first_supervised_contact: "orientation",
  first_unsupervised_contact: "orientation",
};

/** One item as the matrix and the inspector see it. */
export interface MatrixItem {
  key: string;
  label: string;
  status: CellStatus;
  due: string | null;
  /** Whole days to the due date, negative once passed. */
  days: number | null;
}

export interface Pillar {
  key: PillarKey;
  label: string;
  state: PillarState;
  /** The pill text: "Due 6d", "13d late", "Missing", "No PDF"; empty for ok and none. */
  chip: string;
  /** The item that decided the state, worst first. */
  worst: MatrixItem | null;
  items: MatrixItem[];
}

const LATE: CellStatus[] = ["overdue", "missing", "undocumented"];
const DUE: CellStatus[] = ["due_soon", "pending"];
const rank = (s: CellStatus) => (s === "overdue" ? 0 : s === "missing" ? 1 : s === "undocumented" ? 2 : s === "pending" ? 3 : s === "due_soon" ? 4 : s === "ok" ? 5 : 6);

export function itemChip(i: Pick<MatrixItem, "status" | "days">): string {
  switch (i.status) {
    case "overdue": return i.days != null && i.days < 0 ? `${-i.days}d late` : "Late";
    case "missing": return "Missing";
    case "undocumented": return "No PDF";
    case "pending": return "DHS pending";
    case "due_soon": return i.days != null ? `Due ${Math.max(0, i.days)}d` : "Due soon";
    default: return "";
  }
}

/** Folds a person's items into the five pillars, each in a fixed order. */
export function buildPillars(items: MatrixItem[]): Pillar[] {
  return PILLARS.map((p) => {
    const mine = items.filter((i) => PILLAR_OF[i.key] === p.key).sort((a, b) => rank(a.status) - rank(b.status) || (a.days ?? 0) - (b.days ?? 0));
    const worst = mine[0] ?? null;
    let state: PillarState = "none";
    if (mine.some((i) => LATE.includes(i.status))) state = "late";
    else if (mine.some((i) => DUE.includes(i.status))) state = "due";
    else if (mine.some((i) => i.status === "ok")) state = "ok";
    return { key: p.key, label: p.label, state, chip: state === "late" || state === "due" ? itemChip(worst!) : "", worst: state === "none" ? null : worst, items: mine };
  });
}

export function rowState(pillars: Pick<Pillar, "state">[]): RowState {
  if (pillars.some((p) => p.state === "late")) return "overdue";
  if (pillars.some((p) => p.state === "due")) return "due";
  return "ok";
}

/** Soonest due day among the row's due items, for the 14-day bucket and for sorting inside a state. */
export function soonest(pillars: Pick<Pillar, "items">[]): number | null {
  const days = pillars.flatMap((p) => p.items).filter((i) => DUE.includes(i.status) || LATE.includes(i.status)).map((i) => i.days ?? 0);
  return days.length ? Math.min(...days) : null;
}

const ORDER: Record<RowState, number> = { overdue: 0, due: 1, ok: 2 };

/** Overdue first, then due soon, then current; the most urgent first inside each, then by name. */
export function sortRows<T extends { name: string; pillars: Pillar[] }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    const s = ORDER[rowState(a.pillars)] - ORDER[rowState(b.pillars)];
    if (s) return s;
    const d = (soonest(a.pillars) ?? 9e9) - (soonest(b.pillars) ?? 9e9);
    return d || a.name.localeCompare(b.name);
  });
}

/** Whether a row belongs in a Horizon bucket. "Next 14 days" is anything due, or waiting on DHS, within two weeks. */
export function inBucket(row: { pillars: Pillar[] }, b: HorizonBucket): boolean {
  const st = rowState(row.pillars);
  if (b === "all") return true;
  if (b === "overdue") return st === "overdue";
  if (b === "current") return st === "ok";
  if (st !== "due") return false;
  return row.pillars.some((p) => p.items.some((i) => (i.status === "pending") || (i.status === "due_soon" && (i.days ?? 99) <= 14)));
}

export function bucketCounts(rows: { pillars: Pillar[] }[]): Record<HorizonBucket, number> {
  const out: Record<HorizonBucket, number> = { all: rows.length, overdue: 0, next14: 0, current: 0 };
  for (const r of rows) for (const b of ["overdue", "next14", "current"] as const) if (inBucket(r, b)) out[b]++;
  return out;
}

/** "98.1%": satisfied licensor items over all of them, one decimal, never rounded up to 100. */
export function readiness(rows: { fraction: { ok: number; total: number } }[]) {
  const ok = rows.reduce((s, r) => s + r.fraction.ok, 0);
  const total = rows.reduce((s, r) => s + r.fraction.total, 0);
  const pct = total ? Math.floor((ok / total) * 1000) / 10 : 100;
  return { ok, total, pct, label: `${pct.toFixed(1)}%` };
}

/** The sidebar badge: late wins, then due, then all current. */
export function sidebarBadge(late: number, due: number): { tone: "danger" | "warn" | "ok"; text: string } {
  if (late > 0) return { tone: "danger", text: `${late} late` };
  if (due > 0) return { tone: "warn", text: `${due} due` };
  return { tone: "ok", text: "All current" };
}

/**
 * The text that asks a caregiver for a document. It names the agency and the place to sign in,
 * nothing else: no client, no credential, no health detail, so it is safe over SMS.
 */
export function uploadRequestText(agency: string, origin: string): string {
  const name = agency.trim().slice(0, 60) || "Your agency";
  return `${name}: please upload a document to your EVVora account. Sign in at ${origin.replace(/\/$/, "")}/me?upload=1`;
}

/** Who may write from the Compliance inspector: the page's own ability and the staff record's. */
export function canWriteCompliance(abilities: readonly string[]): boolean {
  return abilities.includes("review") && abilities.includes("view_team");
}

/** Audit mode is read-only on the server too: a write that arrives with it on is refused. */
export function auditModeRefusal(fd: FormData): string | null {
  return fd.get("auditMode") === "1" ? "Audit mode is read-only. Turn it off to record a renewal." : null;
}
