/**
 * Incident reports and the notices that follow them (Dec 16, 2026). Pure rules, no database, safe
 * to import from client components. Wording here is plain operational language: no statute
 * numbers and no licence names ever reach a label.
 */

export const INCIDENT_CATEGORIES = ["serious_injury", "maltreatment", "eumr", "medication_error", "other"] as const;
export type IncidentCategory = (typeof INCIDENT_CATEGORIES)[number];

export const CATEGORY_LABEL: Record<IncidentCategory, string> = {
  serious_injury: "Serious injury",
  maltreatment: "Suspected maltreatment",
  eumr: "Emergency use of manual restraint",
  medication_error: "Medication error",
  other: "Other incident",
};

export const NOTICE_TYPES = ["maarc", "legal_rep", "case_manager", "licensing_review"] as const;
export type NoticeType = (typeof NOTICE_TYPES)[number];

export const NOTICE_METHODS = ["Phone call", "Online report", "Email", "County portal", "In person"] as const;

/** "None", "N/A", "No incidents." and the like say nothing happened. */
const NONE_TEXT = /^\s*(none|n\/a|no|none reported|no incidents?( occurred| reported)?)\s*\.?\s*$/i;

/** True when a note's incident text reports something, rather than saying nothing happened. */
export function reportsIncident(kind: string, what: string): boolean {
  return kind === "report" && what.trim().length > 0 && !NONE_TEXT.test(what);
}

export const MAARC_PHONE = "844-880-1574";

/** Every notice is due a day after the incident. */
export const NOTICE_WINDOW_MS = 24 * 60 * 60 * 1000;

export function noticeDueAt(occurredAt: Date): Date {
  return new Date(occurredAt.getTime() + NOTICE_WINDOW_MS);
}

/** INC-2026-041: the year of the incident and a three-digit sequence for the agency that year. */
export function incidentCode(year: number, seq: number): string {
  return `INC-${year}-${String(Math.max(1, seq)).padStart(3, "0")}`;
}

/** The next code given the codes this agency already used. Gaps are never reused. */
export function nextIncidentCode(year: number, existing: string[]): string {
  const prefix = `INC-${year}-`;
  const max = existing.filter((c) => c.startsWith(prefix)).reduce((m, c) => Math.max(m, Number(c.slice(prefix.length)) || 0), 0);
  return incidentCode(year, max + 1);
}

/** A first guess at the category from the caregiver's words. A supervisor can read the summary. */
export function inferCategory(text: string): IncidentCategory {
  const t = text.toLowerCase();
  if (/\b(restrain|restraint|held (him|her|them) down|physical hold)/.test(t)) return "eumr";
  if (/\b(abuse|neglect|exploit|maltreat|hit (him|her|them)|bruis(e|es|ing) of unknown)/.test(t)) return "maltreatment";
  if (/\b(wrong (dose|med|medication)|missed (dose|med)|medication error|double dose|gave .* twice)/.test(t)) return "medication_error";
  if (/\b(fell|fall|slip|tripped|injur|fractur|broken|bleed|bruis|cut|wound|hospital|emergency room|\ber\b|911|ambulance|seizure|burn)/.test(t)) return "serious_injury";
  return "other";
}

export interface NoticeSeed {
  noticeType: NoticeType;
  title: string;
  channelHint: string;
  dueAt: Date;
  sortOrder: number;
  /** Already notified on the note itself: logged from the start. */
  loggedAt?: Date | null;
  method?: string | null;
}

/** The notices a new incident starts with. */
export function defaultNotices(input: {
  occurredAt: Date;
  category: IncidentCategory;
  legalRepName?: string | null;
  caseManagerName?: string | null;
  legalRepNotifiedAt?: Date | null;
  caseManagerNotifiedAt?: Date | null;
}): NoticeSeed[] {
  const due = noticeDueAt(input.occurredAt);
  const rows: NoticeSeed[] = [
    { noticeType: "maarc", title: "MAARC verbal / online report", channelHint: "Due within 24 hours", dueAt: due, sortOrder: 0 },
    {
      noticeType: "legal_rep", title: input.legalRepName ? `Legal representative, ${input.legalRepName}` : "Legal representative",
      channelHint: "Phone call", dueAt: due, sortOrder: 1,
      ...(input.legalRepNotifiedAt ? { loggedAt: input.legalRepNotifiedAt, method: "Recorded on the note" } : {}),
    },
    {
      noticeType: "case_manager", title: input.caseManagerName ? `Case manager, ${input.caseManagerName}` : "Case manager",
      channelHint: "Phone call or county portal", dueAt: due, sortOrder: 2,
      ...(input.caseManagerNotifiedAt ? { loggedAt: input.caseManagerNotifiedAt, method: "Recorded on the note" } : {}),
    },
  ];
  if (input.category === "eumr") rows.push({ noticeType: "licensing_review", title: "Restraint report to the state licensor", channelHint: "Online form", dueAt: due, sortOrder: 3 });
  return rows;
}

/** "01/02/2026 3:30 PM CT", the way the note records a notification, back to an instant. */
export function parseNoteTime(s: string | null | undefined): Date | null {
  const m = (s ?? "").match(/^(\d{2})\/(\d{2})\/(\d{4}) (\d{1,2}):(\d{2}) (AM|PM)/);
  if (!m) return null;
  const [, mo, d, y, hh, mi, ap] = m;
  const h = (Number(hh) % 12) + (ap === "PM" ? 12 : 0);
  // Central time: try the CDT offset, then CST, and keep the one that formats back to the same wall clock.
  for (const off of [5, 6]) {
    const at = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d), h + off, Number(mi)));
    const wall = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", hour: "numeric", hourCycle: "h23", minute: "2-digit", day: "2-digit" }).formatToParts(at);
    const get = (t: string) => Number(wall.find((p) => p.type === t)?.value);
    if (get("hour") === h && get("minute") === Number(mi) && get("day") === Number(d)) return at;
  }
  return null;
}

export type IncidentStatus = "open" | "all_logged" | "closed";

export function statusFor(notices: { loggedAt: Date | string | null }[], current: IncidentStatus = "open"): IncidentStatus {
  if (current === "closed") return "closed";
  return notices.length > 0 && notices.every((n) => n.loggedAt) ? "all_logged" : "open";
}

export function openCount(notices: { loggedAt: Date | string | null }[]): number {
  return notices.filter((n) => !n.loggedAt).length;
}

/** The header pill: "1 required notice open" or "All required notices logged". */
export function pillText(open: number): string {
  return open === 0 ? "All required notices logged" : `${open} required notice${open === 1 ? "" : "s"} open`;
}

/** Countdown text for a deadline: "21:14:38" inside a day, "Due in 30h" beyond, "Overdue by 3h 05m" after. */
export function countdown(dueAt: Date | number, now: Date | number): { text: string; overdue: boolean; urgent: boolean } {
  const ms = +dueAt - +now;
  const abs = Math.abs(ms);
  const h = Math.floor(abs / 3_600_000), m = Math.floor((abs % 3_600_000) / 60_000), s = Math.floor((abs % 60_000) / 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  if (ms < 0) return { text: h > 0 ? `Overdue by ${h}h ${pad(m)}m` : `Overdue by ${m}m`, overdue: true, urgent: true };
  if (h >= 24) return { text: `Due in ${h}h`, overdue: false, urgent: false };
  return { text: `${pad(h)}:${pad(m)}:${pad(s)}`, overdue: false, urgent: h < 4 };
}

/** Who may log notices and write follow-ups: anyone who reviews notes for the agency. */
export function canLogNotices(abilities: readonly string[]): boolean {
  return abilities.includes("edit_visits");
}
