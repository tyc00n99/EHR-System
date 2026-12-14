/**
 * The Compliance hub (Dec 14, 2026): one audit matrix over the 13-item personnel files, the client
 * 245D documents and the note audit flags. Pure functions over what `buildPersonnelFile` and
 * `buildDocumentChecklist` already decide, so the hub never disagrees with the staff Compliance tab
 * or the client Documents tab. It only reshapes their answers into cells, counts and one readiness
 * figure.
 */
import type { StaffCredential, StaffDocument } from "@/db/schema";
import type { ChecklistItem } from "./client-documents";
import { fmtDate } from "./format";
import type { PersonnelItem, PersonnelStatus } from "./personnel-file";
import { personnelSummary } from "./personnel-file";

export type CellStatus = "ok" | "due_soon" | "overdue" | "missing" | "undocumented" | "pending" | "none";
export type HubFilter = "all" | "late" | "undocumented" | "due30";

export interface HubCell {
  key: string;
  label: string;
  cite: string;
  status: CellStatus;
  due: string | null;
  /** Whole days from today to the due date: negative once it has passed. */
  days: number | null;
  detail: string;
  /** The attached file's name, when there is one. */
  pdf: string | null;
}

/** The staff matrix columns, in the order the licensor reads them. `cpr` is the agency's own policy. */
export const STAFF_COLUMNS: { key: string; label: string }[] = [
  { key: "background_study", label: "NETStudy 2.0" },
  { key: "background_study_results", label: "DHS Results" },
  { key: "orientation", label: "Orientation" },
  { key: "maltreatment_reporting", label: "Maltreatment" },
  { key: "annual_training", label: "Annual 12h" },
  { key: "evaluation", label: "Evaluation" },
  { key: "position_requirements", label: "Position Req" },
  { key: "first_unsupervised_contact", label: "Unsupervised" },
  { key: "cpr", label: "CPR Policy" },
];

/** The items the Staff Training pillar watches. */
export const TRAINING_KEYS = ["orientation", "maltreatment_reporting", "annual_training", "evaluation"];

const DAY = 86_400_000;
export function daysUntil(due: string | null, today: string): number | null {
  if (!due) return null;
  return Math.round((new Date(due + "T12:00:00Z").getTime() - new Date(today + "T12:00:00Z").getTime()) / DAY);
}

/** The short word a cell prints beside its icon. Never colour alone. */
export function cellText(c: Pick<HubCell, "status" | "days">): string {
  switch (c.status) {
    case "ok": return "OK";
    case "due_soon": return c.days != null ? `Due ${Math.max(0, c.days)}d` : "Due soon";
    case "overdue": return c.days != null && c.days < 0 ? `${-c.days}d late` : "Late";
    case "missing": return "Miss";
    case "undocumented": return "No PDF";
    case "pending": return "Wait";
    default: return "None";
  }
}

/** The plain status a popover's badge reads. */
export const STATUS_WORD: Record<CellStatus, string> = {
  ok: "Current", due_soon: "Due soon", overdue: "Overdue", missing: "Missing", undocumented: "No PDF", pending: "Waiting on DHS", none: "Not recorded",
};

const fromPersonnel = (s: PersonnelStatus): CellStatus => (s === "optional" ? "none" : s);

export function personnelCell(item: PersonnelItem, today: string): HubCell {
  const latest = item.records[0];
  const doc = latest?.documents[0];
  return { key: item.key, label: item.label, cite: item.cite, status: fromPersonnel(item.status), due: item.due, days: daysUntil(item.due, today), detail: item.detail, pdf: doc?.fileName ?? null };
}

/**
 * CPR is the agency's policy, not a licensor item (it left the personnel file Sept 13, 2026), so it
 * is filed as a `cpr` credential or as `other` with CPR in its note or document title. It never
 * counts toward readiness; an unrecorded CPR reads "None", not red.
 */
export function cprCell(rows: StaffCredential[], docs: StaffDocument[], today: string): HubCell {
  const isCpr = (r: StaffCredential) => r.type === "cpr" || (r.type === "other" && (/\bcpr\b/i.test(r.note ?? "") || docs.some((d) => d.credentialId === r.id && /\bcpr\b/i.test(d.title))));
  const latest = rows.filter(isCpr).sort((a, b) => (a.completedOn < b.completedOn ? 1 : -1))[0];
  const base = { key: "cpr", label: "CPR certification", cite: "License holder policy" };
  if (!latest) return { ...base, status: "none", due: null, days: null, detail: "No CPR certificate recorded. CPR is the agency's own policy, not a licensor item.", pdf: null };
  const doc = docs.find((d) => d.credentialId === latest.id);
  const days = daysUntil(latest.expiresOn, today);
  if (!doc) return { ...base, status: "undocumented", due: latest.expiresOn, days, detail: `Recorded ${fmtDate(latest.completedOn)}, but no certificate is attached.`, pdf: null };
  if (!latest.expiresOn || days == null) return { ...base, status: "ok", due: null, days: null, detail: `Completed ${fmtDate(latest.completedOn)}.`, pdf: doc.fileName };
  const status: CellStatus = days < 0 ? "overdue" : days <= 30 ? "due_soon" : "ok";
  return { ...base, status, due: latest.expiresOn, days, detail: `Expires ${fmtDate(latest.expiresOn)}.`, pdf: doc.fileName };
}

export function clientCell(item: ChecklistItem, today: string): HubCell {
  const detail = item.status === "missing" ? "Nothing on file."
    : item.renewBy ? `On file, renew by ${fmtDate(item.renewBy)}.`
    : "On file. Kept once, at intake.";
  return { key: item.type.id, label: item.type.label, cite: "", status: item.status, due: item.renewBy, days: daysUntil(item.renewBy, today), detail, pdf: item.latest?.fileName ?? null };
}

/** Whether a cell is one the chosen filter pill is asking about. */
export function cellMatches(c: Pick<HubCell, "status">, f: HubFilter): boolean {
  if (f === "all") return true;
  if (f === "late") return c.status === "overdue" || c.status === "missing";
  if (f === "undocumented") return c.status === "undocumented";
  return c.status === "due_soon";
}

const satisfied = (s: CellStatus) => s === "ok" || s === "due_soon";

export interface StaffHubInput { items: PersonnelItem[] }
export interface ClientHubInput { checklist: ChecklistItem[] }

/** The four ribbon pillars and the overall readiness figure. */
export function hubCounts(staff: StaffHubInput[], clients: ClientHubInput[], openFlags: number) {
  let noPdf = 0, wait = 0, trainingLate = 0, trainingSoon = 0, staffOk = 0, staffTotal = 0;
  for (const s of staff) {
    const sum = personnelSummary(s.items);
    staffOk += sum.satisfied; staffTotal += sum.total;
    for (const i of s.items) {
      if (!i.required) continue;
      if (i.status === "undocumented") noPdf++;
      if (i.status === "pending") wait++;
      if (TRAINING_KEYS.includes(i.key)) {
        if (i.status === "overdue" || i.status === "missing") trainingLate++;
        else if (i.status === "due_soon") trainingSoon++;
      }
    }
  }
  let clientOverdue = 0, clientMissing = 0, clientSoon = 0, clientOk = 0, clientTotal = 0;
  for (const c of clients) {
    for (const i of c.checklist) {
      clientTotal++;
      if (i.status === "overdue") clientOverdue++;
      else if (i.status === "missing") clientMissing++;
      else { clientOk++; if (i.status === "due_soon") clientSoon++; }
    }
  }
  const ok = staffOk + clientOk, total = staffTotal + clientTotal;
  return {
    netstudy: { noPdf, wait },
    training: { late: trainingLate, soon: trainingSoon },
    clients: { overdue: clientOverdue, missing: clientMissing, soon: clientSoon },
    flags: { open: openFlags },
    readiness: { ok, total, pct: total ? Math.floor((ok / total) * 100) : 100 },
  };
}

export type HubCounts = ReturnType<typeof hubCounts>;

/** "11/13" for one person: satisfied licensor items over all of them. */
export function fileFraction(items: PersonnelItem[]) {
  const s = personnelSummary(items);
  return { ok: s.satisfied, total: s.total };
}

export function docsFraction(checklist: ChecklistItem[]) {
  return { ok: checklist.filter((i) => satisfied(i.status)).length, total: checklist.length };
}

/** The CSV the Export DHS Packet button downloads: one line per item, staff then clients. */
export function packetCsv(rows: { section: string; name: string; id: string; item: string; status: string; due: string; detail: string; file: string }[]): string {
  const esc = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const head = ["Section", "Name", "Identifier", "Item", "Status", "Due", "Detail", "File"];
  return [head, ...rows.map((r) => [r.section, r.name, r.id, r.item, r.status, r.due, r.detail, r.file])].map((l) => l.map(esc).join(",")).join("\r\n") + "\r\n";
}

/* ---------- 3A-1 tiers (Dec 14, 2026, Tycoon's workspace kit) ---------- */

export type StaffTier = "green" | "amber" | "red";
const LATE: CellStatus[] = ["overdue", "missing", "undocumented"];
const DUE: CellStatus[] = ["due_soon", "pending"];

/** Red when any required item is late, missing or has no PDF; amber when one is due or waiting on DHS; green otherwise. */
export function staffTier(file: Pick<HubCell, "status">[]): StaffTier {
  if (file.some((c) => LATE.includes(c.status))) return "red";
  if (file.some((c) => DUE.includes(c.status))) return "amber";
  return "green";
}

/** The items a shelf lists, worst first: late, then missing or undocumented, then due. Soonest first inside each. */
export function exceptions<T extends Pick<HubCell, "status" | "days">>(file: T[]): T[] {
  const rank = (s: CellStatus) => (s === "overdue" ? 0 : s === "missing" ? 1 : s === "undocumented" ? 2 : s === "pending" ? 3 : s === "due_soon" ? 4 : 9);
  return file.filter((c) => rank(c.status) < 9).sort((a, b) => rank(a.status) - rank(b.status) || (a.days ?? 0) - (b.days ?? 0));
}

export type TickTone = "ok" | "due" | "late";
/** The 13-tick meter, sorted good to bad so the exceptions sit at the right edge. */
export function meterTicks(file: Pick<HubCell, "status">[]): TickTone[] {
  const tone = (s: CellStatus): TickTone => (LATE.includes(s) ? "late" : DUE.includes(s) ? "due" : "ok");
  const order: Record<TickTone, number> = { ok: 0, due: 1, late: 2 };
  return file.map((c) => tone(c.status)).sort((a, b) => order[a] - order[b]);
}

/** "Annual training, due 12d", "CPR, 4d late", "NETStudy 2.0, missing": the worst item in one short line. */
export function exceptionLabel(c: Pick<HubCell, "label" | "status" | "days">): string {
  if (c.status === "overdue") return `${c.label}, ${Math.abs(c.days ?? 0)}d late`;
  if (c.status === "missing") return `${c.label}, missing`;
  if (c.status === "undocumented") return `${c.label}, no PDF`;
  if (c.status === "pending") return `${c.label}, waiting on DHS`;
  if (c.status === "due_soon") return `${c.label}, due ${Math.max(0, c.days ?? 0)}d`;
  return c.label;
}
