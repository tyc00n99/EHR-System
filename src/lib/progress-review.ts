/**
 * Semi-annual / annual progress review (Dec 9, 2026): the pure half. Everything here takes plain
 * values and returns plain values, so the compiler in `src/db/progress-review-queries.ts`, the
 * editor and the PDF agree on the arithmetic and the wording. Nothing here prints a statute.
 */

export type ReviewKind = "semi_annual" | "annual";
export type Recommendation = "continue" | "modify" | "discontinue";
export type Rating = "met" | "partial" | "not_met" | "refused" | "addressed";

export const RECOMMENDATIONS: { value: Recommendation; label: string }[] = [
  { value: "continue", label: "Continue current method" },
  { value: "modify", label: "Modify method" },
  { value: "discontinue", label: "Discontinue / Goal met" },
];
export const recommendationLabel = (r: Recommendation) => RECOMMENDATIONS.find((x) => x.value === r)?.label ?? "Continue current method";

export const kindLabel = (k: ReviewKind) => (k === "annual" ? "Annual" : "Semi-Annual");

/** What the coordinator wrote and chose. Stored as `progress_reviews.draft`. */
export interface ProgressReviewDraft {
  outcomes: Record<string, { summary: string; recommendation: Recommendation }>;
  clinicalNote: string;
  includeClinicalInPdf: boolean;
  internalOnly: boolean;
  /** Check-ins from the county case manager or the guardian, attached as written. */
  externalNotes: { id: string; role: "case_manager" | "guardian"; name: string; date: string; text: string }[];
  /** A distinct Designated Manager who co-signs, when the author holds only the coordinator role. */
  cosignStaffId: string | null;
}

export const EMPTY_DRAFT: ProgressReviewDraft = { outcomes: {}, clinicalNote: "", includeClinicalInPdf: true, internalOnly: false, externalNotes: [], cosignStaffId: null };

/** Reads a stored draft defensively: older or partial JSON fills in with defaults. */
export function parseDraft(raw: unknown): ProgressReviewDraft {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<ProgressReviewDraft>;
  const outcomes: ProgressReviewDraft["outcomes"] = {};
  for (const [k, v] of Object.entries(r.outcomes ?? {})) {
    if (!v || typeof v !== "object") continue;
    const rec = RECOMMENDATIONS.some((x) => x.value === v.recommendation) ? v.recommendation : "continue";
    outcomes[k] = { summary: typeof v.summary === "string" ? v.summary.slice(0, 6000) : "", recommendation: rec };
  }
  const externalNotes = Array.isArray(r.externalNotes)
    ? r.externalNotes
        .filter((n) => n && typeof n === "object" && typeof n.text === "string")
        .slice(0, 12)
        .map((n) => ({
          id: String(n.id ?? "").slice(0, 40) || Math.random().toString(36).slice(2),
          role: n.role === "guardian" ? ("guardian" as const) : ("case_manager" as const),
          name: String(n.name ?? "").slice(0, 120),
          date: /^\d{4}-\d{2}-\d{2}$/.test(String(n.date ?? "")) ? String(n.date) : "",
          text: String(n.text).slice(0, 6000),
        }))
    : [];
  const internalOnly = r.internalOnly === true;
  return {
    outcomes,
    clinicalNote: typeof r.clinicalNote === "string" ? r.clinicalNote.slice(0, 12000) : "",
    includeClinicalInPdf: internalOnly ? false : r.includeClinicalInPdf !== false,
    internalOnly,
    externalNotes,
    cosignStaffId: typeof r.cosignStaffId === "string" && /^[0-9a-f-]{36}$/.test(r.cosignStaffId) ? r.cosignStaffId : null,
  };
}

/* ---------- the window ---------- */

const pad = (n: number) => String(n).padStart(2, "0");
export const isoOf = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

/** Months back from an ISO date, clamping the day to the target month's length. */
export function addMonthsIso(iso: string, months: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const total = y * 12 + (m - 1) + months;
  const ty = Math.floor(total / 12), tm = (total % 12) + 1;
  const last = new Date(Date.UTC(ty, tm, 0)).getUTCDate();
  return isoOf(ty, tm, Math.min(d, last));
}

export function addDaysIso(iso: string, days: number): string {
  const t = Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

/** Inclusive day count between two ISO dates. */
export function daysInclusive(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

/** The default window: six months (or twelve) ending on `today`. */
export function defaultWindow(kind: ReviewKind, today: string): { start: string; end: string } {
  return { start: addMonthsIso(today, kind === "annual" ? -12 : -6), end: today };
}

/** The equal-length period immediately before the window, for the "vs prior period" delta. */
export function priorWindow(start: string, end: string): { start: string; end: string } {
  const len = daysInclusive(start, end);
  return { start: addDaysIso(start, -len), end: addDaysIso(start, -1) };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Jun 1 – Dec 1, 2026", or "Dec 9, 2025 – Jun 9, 2026" across a year. */
export function spanText(from: string, to: string): string {
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  return fy === ty ? `${MONTHS[fm - 1]} ${fd} – ${MONTHS[tm - 1]} ${td}, ${ty}` : `${MONTHS[fm - 1]} ${fd}, ${fy} – ${MONTHS[tm - 1]} ${td}, ${ty}`;
}
/** "Nov 18" */
export const shortDay = (iso: string) => { const [, m, d] = iso.split("-").map(Number); return `${MONTHS[m - 1]} ${d}`; };
/** "Nov 18, 2026" */
export const longDay = (iso: string) => { const [y, m, d] = iso.split("-").map(Number); return `${MONTHS[m - 1]} ${d}, ${y}`; };

/* ---------- ratings ---------- */

const REFUSAL = /\brefus|\bdeclin/i;

/**
 * One visit's rating for one outcome. Met when every answered question was yes; Partial when some
 * were; Not met when none were; Refused when none were (or there were no questions) and the
 * caregiver's line for the outcome says the person refused or declined. A visit that ticked the
 * outcome without questions or a refusal is only "addressed" and is not rated.
 */
export function rateVisit(answers: ("yes" | "no" | "na")[], line: string | null): Rating {
  const real = answers.filter((a) => a !== "na");
  const yes = real.filter((a) => a === "yes").length;
  const refused = Boolean(line && REFUSAL.test(line));
  if (real.length) {
    if (yes === real.length) return "met";
    if (yes > 0) return "partial";
    return refused ? "refused" : "not_met";
  }
  return refused ? "refused" : "addressed";
}

export interface Tally { met: number; partial: number; notMet: number; refused: number; addressed: number }
export const emptyTally = (): Tally => ({ met: 0, partial: 0, notMet: 0, refused: 0, addressed: 0 });
export function addRating(t: Tally, r: Rating) {
  if (r === "met") t.met++; else if (r === "partial") t.partial++; else if (r === "not_met") t.notMet++; else if (r === "refused") t.refused++; else t.addressed++;
}
export const rated = (t: Tally) => t.met + t.partial + t.notMet + t.refused;
/** Percent met among rated visits, or null when nothing was rated. */
export const pctMet = (t: Tally) => (rated(t) ? Math.round((t.met / rated(t)) * 100) : null);

/** "99 Met, 14 Partial, 5 Refused" — Not met appears only when there is any. */
export function tallyText(t: Tally): string {
  const parts = [`${t.met} Met`, `${t.partial} Partial`, `${t.refused} Refused`];
  if (t.notMet) parts.push(`${t.notMet} Not met`);
  return parts.join(", ");
}

/** "+22% vs prior period", "−5% vs prior period", "No change vs prior period", or null without a prior figure. */
export function deltaText(now: number | null, prior: number | null): string | null {
  if (now == null || prior == null) return null;
  const d = now - prior;
  if (d === 0) return "No change vs prior period";
  return `${d > 0 ? "+" : "−"}${Math.abs(d)}% vs prior period`;
}

/** "with" → "w/", "without" → "w/o", Individualized home supports → IHS. */
export function shorthand(s: string): string {
  return s.replace(/\bwithout\b/gi, "w/o").replace(/\bwith\b/gi, "w/").replace(/individuali[sz]ed home supports?/gi, "IHS");
}

/** The first sentence of a paragraph, capped, for one-line display. */
export function firstSentence(s: string | null | undefined, max = 140): string {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  if (!t) return "";
  const m = t.match(/^(.+?[.!?])(\s|$)/);
  const one = m ? m[1] : t;
  return one.length > max ? `${one.slice(0, max - 1).trimEnd()}…` : one;
}

/**
 * The editable summary the screen starts from: only numbers the period actually holds, and the
 * latest review's words when there is one. Never a claim the data does not support.
 */
export function draftSummary(o: { name: string; tally: Tally; prior: Tally; latestReview: { note: string; date: string } | null; questionCount: number }): string {
  const { name, tally, prior } = o;
  const n = rated(tally);
  const pct = pctMet(tally);
  const priorPct = pctMet(prior);
  const parts: string[] = [];
  if (n && pct != null) {
    let s = `${name} met this outcome in ${tally.met} of ${n} rated visits (${pct}%)`;
    if (priorPct != null) s += pct === priorPct ? `, the same as the prior period` : `, ${pct > priorPct ? "up" : "down"} from ${priorPct}% in the prior period`;
    parts.push(`${s}.`);
    const other: string[] = [];
    if (tally.partial) other.push(`${tally.partial} partial`);
    if (tally.notMet) other.push(`${tally.notMet} not met`);
    if (tally.refused) other.push(`${tally.refused} refused`);
    if (other.length) parts.push(`The rest were ${other.join(", ")}.`);
  } else if (tally.addressed) {
    parts.push(`Staff worked on this outcome in ${tally.addressed} visit${tally.addressed === 1 ? "" : "s"} this period.`);
  } else {
    parts.push(o.questionCount ? `No visit notes answered this outcome's questions this period.` : `No visit notes addressed this outcome this period.`);
  }
  if (tally.addressed && n) parts.push(`It was also worked on without a rating in ${tally.addressed} visit${tally.addressed === 1 ? "" : "s"}.`);
  if (o.latestReview?.note) parts.push(`Latest review (${shortDay(o.latestReview.date)}): ${o.latestReview.note.trim()}`);
  return shorthand(parts.join(" "));
}

/* ---------- coordination roles ---------- */

export interface CoordinationRoles { dc: boolean; dm: boolean }

/** Reads the 245D coordination roles off a staff job title (see `JOB_TITLES`). */
export function rolesFromTitle(title: string | null | undefined): CoordinationRoles {
  const t = (title ?? "").toLowerCase();
  const both = /\bdc\s*\/\s*dm\b/.test(t) || (t.includes("coordinator") && t.includes("manager"));
  return { dc: both || /designated coordinator/.test(t), dm: both || /designated manager/.test(t) };
}

export function rolesText(r: CoordinationRoles): string {
  if (r.dc && r.dm) return "Designated Coordinator & Designated Manager";
  if (r.dc) return "Designated Coordinator";
  if (r.dm) return "Designated Manager";
  return "Staff";
}

/** Pulls a quotable excerpt from a narrative: the first two sentences, capped. */
export function excerpt(text: string, max = 220): string {
  const t = text.replace(/\s+/g, " ").trim();
  const sentences = t.match(/[^.!?]+[.!?]+(\s|$)/g) ?? [t];
  let out = "";
  for (const s of sentences) {
    if ((out + s).length > max && out) break;
    out += s;
  }
  out = out.trim() || t;
  return out.length > max ? `${out.slice(0, max - 1).trimEnd()}…` : out;
}
