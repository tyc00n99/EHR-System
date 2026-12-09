/**
 * Shared, client-safe pieces of the Daily Service Note (Dec 9, 2026): how the staff form and the
 * printed note name a service, a medication status, a route and an outcome status, and how the
 * structured parts of a note are kept in the columns that already exist. No schema change was
 * allowed for this pass, so two things are stored as readable text in existing columns:
 *
 * - an outcome's status rides at the front of its progress-log line (`goal_entries.body`), e.g.
 *   "Met: Hal needed one verbal reminder…", which still reads correctly anywhere the log is shown;
 * - the incident attestation is `visits.incident_note`: the exact NO_INCIDENT sentence when staff
 *   affirm nothing happened, or labelled lines for a reported incident.
 */
import { labelForCode } from "./hcpcs";

/** The house shorthand: IHS, w/, w/o. Never a middot. */
export function serviceShort(code: string, modifiers: string[], opts: { ratio?: boolean } = {}) {
  let label = labelForCode(code, modifiers)
    .replace(/individuali[sz]ed home supports?/gi, "IHS")
    .replace(/\bwithout\b/gi, "w/o")
    .replace(/\bwith\b/gi, "w/")
    .replace(/^Night supervision services$/i, "Night supervision")
    .replace(/^Homemaker, assistance w\/ personal cares$/i, "Homemaker w/ cares")
    .replace(/^Respite care, in home$/i, "Respite care")
    .replace(/\s+services$/i, "");
  if (!opts.ratio) label = label.replace(/,\s*1:\d$/, "");
  return label;
}

/** Staff ratio from the DHS group modifiers. */
export function ratioFor(modifiers: string[]) {
  if (modifiers.includes("US")) return "1:6+";
  if (modifiers.includes("UR")) return "1:5";
  if (modifiers.includes("UQ")) return "1:4";
  if (modifiers.includes("UP")) return "1:3";
  if (modifiers.includes("UN")) return "1:2";
  return "1:1";
}

/** U4/U5 mark a service delivered remotely; everything else is in person. */
export function deliveryFor(modifiers: string[]) {
  return modifiers.includes("U4") || modifiers.includes("U5") ? "Remote" : "In-Person";
}

export const codeWithModifiers = (code: string, modifiers: string[]) => `${code}${modifiers.length ? " " + modifiers.join(" ") : ""}`;

/* ---------- medication administration ---------- */

export const MED_STATUS_LABEL: Record<string, string> = { given: "Administered", refused: "Refused", held: "Held", missed: "Omitted" };
export const MED_STATUSES = [["given", "Administered"], ["refused", "Refused"], ["held", "Held"], ["missed", "Omitted"]] as const;

/**
 * A dose that was not given carries a refusal / omission notification log: what happened, who was
 * told, and when. It is kept in the administration's one `note` column as plain text, so a reader
 * of the MAR sees the same sentence: "Refused, offered again at 8:20. Notified Ingrid Lindqvist at 8:30 AM."
 */
export interface MedLog { what: string; who: string; when: string }
const LOG_TAIL = /\s*Notified (.+?) at (\d{1,2}:\d{2} [AP]M)\.\s*$/;
export function parseMedLog(note: string | null | undefined): MedLog {
  const raw = (note ?? "").trim();
  const m = raw.match(LOG_TAIL);
  return m ? { what: raw.slice(0, m.index).trim(), who: m[1].trim(), when: m[2] } : { what: raw, who: "", when: "" };
}
export function composeMedLog(l: MedLog) {
  const what = l.what.trim().replace(/([^.!?])$/, "$1.");
  const tail = l.who.trim() && l.when.trim() ? ` Notified ${l.who.trim()} at ${l.when.trim()}.` : "";
  return `${what}${tail}`.trim();
}
export const medLogComplete = (l: MedLog) => Boolean(l.what.trim() && l.who.trim() && l.when.trim());

const ROUTES: Record<string, string> = {
  oral: "Oral (PO)", po: "Oral (PO)", sublingual: "Sublingual (SL)", topical: "Topical", inhaled: "Inhaled", inhalation: "Inhaled",
  ophthalmic: "Eye drops", otic: "Ear drops", nasal: "Nasal", rectal: "Rectal (PR)", transdermal: "Transdermal patch",
  injection: "Injection", subcutaneous: "Subcutaneous (SC)", intramuscular: "Intramuscular (IM)", gtube: "G-tube", "g-tube": "G-tube",
};
export const routeLabel = (route: string | null | undefined) => (route ? ROUTES[route.toLowerCase()] ?? route.charAt(0).toUpperCase() + route.slice(1) : "Not recorded");

/** "08:00" → "8:00 AM". */
export function ampm(hhmm: string) {
  const [h, m] = hhmm.split(":").map(Number);
  if (!Number.isFinite(h)) return hhmm;
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m || 0).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

/* ---------- outcome status ---------- */

export const OUTCOME_STATUSES = ["Met", "Partial", "Not met", "N/A"] as const;
export type OutcomeStatus = (typeof OUTCOME_STATUSES)[number];
const STATUS_RE = /^(Met|Partial|Not met|N\/A):\s*/;

export function parseOutcomeEntry(body: string | null | undefined): { status: OutcomeStatus | ""; text: string } {
  const b = (body ?? "").trim();
  const m = b.match(STATUS_RE);
  return m ? { status: m[1] as OutcomeStatus, text: b.slice(m[0].length) } : { status: "", text: b };
}
export const formatOutcomeEntry = (status: OutcomeStatus, text: string) => `${status}: ${text.trim()}`;

/* ---------- incident attestation ---------- */

export const NO_INCIDENT = "No incident occurred during this service.";

export interface IncidentReport { what: string; action: string; legalRep: string; caseManager: string }

export function formatIncident(r: IncidentReport) {
  return [
    `Incident: ${r.what.trim()}`,
    `Immediate action: ${r.action.trim()}`,
    `Legal representative notified: ${r.legalRep.trim() || "not yet"}`,
    `Case manager notified: ${r.caseManager.trim() || "not yet"}`,
  ].join("\n");
}

export function parseIncident(note: string | null | undefined): { kind: "none" | "report" | "unknown"; report: IncidentReport; raw: string } {
  const raw = (note ?? "").trim();
  const empty = { what: "", action: "", legalRep: "", caseManager: "" };
  if (!raw) return { kind: "unknown", report: empty, raw };
  if (raw === NO_INCIDENT) return { kind: "none", report: empty, raw };
  const line = (label: string) => raw.split("\n").find((l) => l.startsWith(`${label}:`))?.slice(label.length + 1).trim() ?? "";
  const what = line("Incident");
  return { kind: "report", report: what ? { what, action: line("Immediate action"), legalRep: line("Legal representative notified"), caseManager: line("Case manager notified") } : { ...empty, what: raw }, raw };
}

/* ---------- EVV elements ---------- */

/**
 * The six elements the 21st Century Cures Act requires EVV to capture: type of service, the person
 * served, the date, the location, the person providing the service, and the start and end times.
 */
export function evvElements(v: { serviceCode: string; pmi: string; clockInAt: Date; clockOutAt: Date | null; clockInLat: number | null; clockOutLat?: number | null; renderingId: string }) {
  const items = [
    { k: "Service", ok: Boolean(v.serviceCode) },
    { k: "Client", ok: Boolean(v.pmi) },
    { k: "Date", ok: Boolean(v.clockInAt) },
    { k: "Location", ok: v.clockInLat != null && (v.clockOutAt == null || v.clockOutLat != null) },
    { k: "Staff", ok: Boolean(v.renderingId) },
    { k: "Times", ok: Boolean(v.clockInAt && v.clockOutAt) },
  ];
  return { items, verified: items.filter((i) => i.ok).length };
}

/** Place-of-service codes we use, in words. */
export const PLACE: Record<string, string> = { "12": "Home", "99": "Community", "11": "Office", "14": "Residence", "04": "Shelter" };
export const placeLabel = (pos: string) => PLACE[pos] ?? "On site";
