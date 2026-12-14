/**
 * Billing readiness: the rules in `./rules` applied to one note. Pure: the caller loads the facts
 * (`./claims` does it in bulk). Every check names its rule id, its source and where to fix it.
 */
import { check, type Check, type Severity } from "./rules";
import { mnPlanShort } from "./mn-payers";
import { mcoForName } from "./profiles/mn-mco";
import { individualRenderingRequired } from "./x12-837p";
import { travelMessage, type TravelConflict } from "@/evv/travel";
import { HIT_PCT } from "@/lib/note-similarity";
import type { PlanDocsResult } from "@/lib/plan-docs";

export { blocking, warnings, type Check, type RuleSource } from "./rules";

export interface Coverage { id: string; payerId: string | null; payerName: string; waiver: string | null; memberId: string | null; priority: string; startDate: string; endDate: string | null; relationshipToSubscriber: string }

/** What billing reads from the visit's EVV record. Billing never writes EVV state. */
export interface EvvFacts {
  /** Whether the service requires EVV: the EVV visit's own flag, else the DHS rule for the code. */
  required: boolean;
  /** An EVV visit is linked to this note. */
  recorded: boolean;
  compliance: "COMPLIANT" | "NONCOMPLIANT" | "INCOMPLETE" | "EXEMPT_LIVE_IN" | "PENDING_REVIEW" | null;
  submission: string | null;
  openExceptions: number;
  evvVisitId: string | null;
  /** Captured by hand, or corrected after capture: confirmed, but not real-time. */
  manual?: boolean;
  corrected?: boolean;
  /** Recorded as shared care (1:2 or more). */
  sharedCare?: boolean;
}

/** How hard EVV problems bite. From the payer profile (`evvAggregatorRecord`) and the EVV policy. */
export interface EvvPolicyFacts { aggregator: Severity | "off"; holdNoncompliant: boolean }

export interface ReadinessFacts {
  date: string;
  personId: string;
  visitId: string;
  staffId: string;
  renderingId: string;
  returnedAt: Date | null;
  evv: EvvFacts;
  evvPolicy: EvvPolicyFacts;
  /** Other notes this one cannot coexist with (`findOverlaps`). */
  overlaps: { caregiver: Overlap[]; service: Overlap[] };
  units: number;
  staffSignedAt: Date | null;
  clientSignedAt: Date | null;
  manualEntry: boolean;
  manualEvidenceAt: Date | null;
  pmi: string;
  address: { address1: string | null; city: string | null; zip: string | null };
  diagnoses: string[];
  /** The coverage this date bills to, chosen by `coverageFor`; null when none is in force. */
  coverage: Coverage | null;
  /** The payer that coverage resolves to; null when it cannot be resolved. */
  payerId: string | null;
  /** Why the coverage did not route, when it names an MCO that is not enabled. */
  payerHint?: string | null;
  /** That payer's last covered date of service, when its Minnesota contract has ended (UCare: 2026-09-30). */
  payerLastDate?: { name: string; lastDate: string } | null;
  /** Today in Central time, for the 12-month timely-filing warning. Omitted, the check is skipped. */
  today?: string;
  serviceCode: string;
  modifiers: string[];
  agreement: { status: string; startDate: string; endDate: string; serviceCode: string; modifiers: string[]; authorizedUnits: number; archivedAt: Date | null; renewalRequestedOn?: string | null };
  /** Units already reserved or billed on this agreement by other notes. */
  unitsUsed: number;
  /** Of `unitsUsed`, units belonging to earlier notes that are not billed yet. */
  unitsPendingEarlier?: number;
  /** CMS place-of-service code on the note. */
  placeOfService?: string;
  /** The caregiver's NetStudy clearance and annual training, for the date of service. */
  qualification?: { backgroundClearedOn: string | null; annualTrainingOn: string | null; hireDate: string };
  /** Hours this caregiver's completed notes add up to on the date of service. */
  dayHours?: number;
  /** The worst implausible hop between this visit and the caregiver's visit before or after it (`detectImpossibleTravel`). */
  travelConflict?: TravelConflict | null;
  /** The note's stored Audit Protection score, 0 to 100, and what a score at or over the hit line does. */
  noteSimilarityPct?: number | null;
  noteSimilarityPolicy?: ShieldPolicy;
  /** Support plan and abuse prevention plan, read on the date of service (`planDocsOn`). */
  clientPlanDocs?: PlanDocsResult | null;
  clientPlanDocsPolicy?: ShieldPolicy;
}

/** How hard an Audit Shield policy rule bites. Both default to "warn". */
export type ShieldPolicy = "off" | "warn" | "block";

export interface Overlap { visitId: string; personName: string; at: Date; end?: Date | null }

/** The primary coverage in force on a date. Secondary and tertiary payers are not billed yet. */
export function coverageFor(date: string, rows: Coverage[]): Coverage | null {
  const live = rows.filter((c) => c.startDate <= date && (!c.endDate || c.endDate >= date));
  return live.find((c) => c.priority === "primary") ?? null;
}

/**
 * Minnesota's disability waivers (BI, CAC, CADI, DD) and Alternative Care are carved out of managed
 * care: their 245D claims always bill MN DHS (MN-ITS FFS) against the MMIS service agreement, even
 * when the client carries an MCO card for medical care (mn-dhs-245d-billing, Dec 14, 2026).
 */
export const CARVED_OUT_WAIVERS: ReadonlySet<string> = new Set(["BI", "CAC", "CADI", "DD", "AC"]);
export const carvedOut = (waiver: string | null | undefined) => Boolean(waiver && CARVED_OUT_WAIVERS.has(waiver.toUpperCase()));

/** The short name of a Minnesota health plan a coverage names, or null. */
const mnPlanName = (name: string) => mcoForName(name)?.short ?? mnPlanShort(name);

/** How the agency's payers can be reached, for {@link resolvePayer}. */
export interface PayerRouting {
  /** The agency's MN DHS (MN-ITS FFS) payer. */
  defaultPayerId: string | null;
  /** The payer a Minnesota plan name bills, only when MCO billing is on and that plan is enabled. */
  mcoPayerId?: (payerName: string) => string | null;
  /** True for any managed-care payer row, enabled or not. */
  isMcoPayer?: (payerId: string) => boolean;
  /** True for an MCO payer the agency has enabled (MCO billing on and the plan active). */
  mcoEnabled?: (payerId: string) => boolean;
}

/**
 * Which payer a coverage bills. The carve-out is checked first, before any link or plan name: a
 * disability waiver or AC never bills an MCO. Elderly Waiver, or coverage with no waiver, bills an
 * MCO only when that plan is enabled for the agency; a plan that is not enabled stays unrouted rather
 * than billing DHS, which would be a wrong-payer claim. Everything else waiver or MA bills DHS.
 */
export function resolvePayer(c: Coverage | null, routing: PayerRouting): string | null {
  if (!c) return null;
  const { defaultPayerId, mcoPayerId, isMcoPayer = () => false, mcoEnabled = () => false } = routing;
  if (carvedOut(c.waiver)) return c.payerId && !isMcoPayer(c.payerId) ? c.payerId : defaultPayerId;
  if (c.payerId) return isMcoPayer(c.payerId) && !mcoEnabled(c.payerId) ? null : c.payerId;
  const mco = mcoPayerId?.(c.payerName);
  if (mco) return mco;
  // A Minnesota health plan that is not enabled here (or that EVVora has no billing profile for,
  // like Molina) is never billed to DHS by default.
  if (mnPlanName(c.payerName)) return null;
  if (c.waiver || /\b(MA|MHCP|DHS)\b|medical assistance|minnesota health care/i.test(c.payerName)) return defaultPayerId;
  return null;
}

/** Why a coverage did not route, in words for the hold, or null when nothing more can be said. */
export function unroutedReason(c: Coverage, routing: Pick<PayerRouting, "isMcoPayer">): string | null {
  const plan = mnPlanName(c.payerName);
  const linkedMco = c.payerId && routing.isMcoPayer?.(c.payerId);
  if (!plan && !linkedMco) return null;
  return `${plan ?? "This MCO"} is not turned on for billing. Elderly Waiver under MSHO or MSC+ bills the plan once it is enabled in Settings, Waystar Billing; fee-for-service coverage bills MN DHS`;
}

const EXPECTED_POS = new Set(["12", "99"]);
/** Warn this many days before a date of service reaches MHCP's 12-month timely-filing limit. */
export const TIMELY_WARN_DAYS = 60;
const RATIO_MODIFIERS = new Set(["UN", "UP", "UQ", "UR", "US"]);
const addYear = (iso: string) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCFullYear(d.getUTCFullYear() + 1); return d.toISOString().slice(0, 10); };

const sameSet = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join("|") === [...b].sort().join("|");

const ACCEPTED = new Set(["accepted", "accepted_with_warning"]);
const REJECTED = new Set(["rejected", "correction_required", "permanently_failed"]);
const fmtTime = (d: Date) => new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" }).format(d);

export function readiness(f: ReadinessFacts): Check[] {
  const out: Check[] = [];
  const block = (id: Parameters<typeof check>[0], message: string, fix?: string) => out.push(check(id, "block", message, fix));
  const warn = (id: Parameters<typeof check>[0], message: string, fix?: string) => out.push(check(id, "warn", message, fix));
  const person = `/clients/${f.personId}`;
  const note = `?visit=${f.visitId}`;

  if (!f.staffSignedAt) block("caregiver_signature", "Caregiver has not signed", note);
  if (!f.clientSignedAt) block("client_signature", "Not signed by client", note);
  if (f.returnedAt) block("note_returned", "Sent back for correction and not resubmitted", note);
  if (f.manualEntry && !f.manualEvidenceAt) block("manual_evidence", "Manual entry: evidence not confirmed", "/attention");
  if (f.units <= 0) block("units", "No units", note);
  // Only individual-worker programs (T1019) name the caregiver on the claim; 245D agency waiver lines bill under the agency.
  if (individualRenderingRequired(f.serviceCode) && !f.renderingId.trim()) block("rendering_id", `${f.serviceCode} names each worker on the claim, and this caregiver has no NPI or UMPI`, `/staff/${f.staffId}`);
  if (!/^\d{8}$/.test(f.pmi)) block("pmi", "PMI is not 8 digits", `${person}?tab=profile`);
  if (!f.diagnoses.length) block("diagnosis", "No diagnosis on the client's profile", `${person}?tab=profile&section=medical`);
  if (!f.address.address1 || !f.address.city || !f.address.zip) block("client_address", "Client's address is incomplete", `${person}/edit`);

  if (!f.coverage) block("coverage", `No coverage in force on ${f.date}`, `${person}?tab=profile&section=funding`);
  else {
    if (!f.payerId) block("payer", f.payerHint ?? `Coverage "${f.coverage.payerName}" is not linked to a billing payer`, f.payerHint ? "/settings?tab=waystar" : `${person}?tab=profile&section=funding`);
    else if (f.payerLastDate && f.date > f.payerLastDate.lastDate) block("payer_ended", `${f.payerLastDate.name} covers dates of service through ${f.payerLastDate.lastDate} only; update the client's coverage to the plan that took over`, `${person}?tab=profile&section=funding`);
    if (f.coverage.relationshipToSubscriber !== "18") block("subscriber", "Client is not the subscriber; dependent claims are not supported yet", `${person}?tab=profile&section=funding`);
  }

  const ag = f.agreement;
  const agFix = `${person}?tab=overview`;
  if (ag.archivedAt || ag.status !== "active") block("authorization_status", `Authorization is ${ag.archivedAt ? "archived" : ag.status}`, agFix);
  // Bridge care on a pending renewal is held here too: nothing is billed against dates the county
  // has not authorized yet. The reason says so, so nobody chases it as an error.
  if (f.date < ag.startDate || f.date > ag.endDate) block("authorization_dates", ag.renewalRequestedOn && f.date > ag.endDate
    ? `Renewal pending with the county since ${ag.renewalRequestedOn}; bills once the renewal is entered (authorization ends ${ag.endDate})`
    : `Date of service is outside the authorization (${ag.startDate} to ${ag.endDate})`, agFix);
  if (f.serviceCode !== ag.serviceCode || !sameSet(f.modifiers, ag.modifiers)) block("authorization_code", `Service ${[f.serviceCode, ...f.modifiers].join(" ")} does not match the authorization (${[ag.serviceCode, ...ag.modifiers].join(" ")})`, agFix);
  const left = ag.authorizedUnits - f.unitsUsed;
  if (f.units > left) {
    const earlier = f.unitsPendingEarlier ? ` after ${f.unitsPendingEarlier} units of earlier notes not billed yet` : "";
    block("authorization_units", left <= 0 ? `Authorization has no units left${earlier}` : `Authorization has ${left} units left${earlier}; this note needs ${f.units}`, agFix);
  }

  for (const o of f.overlaps.caregiver) block("caregiver_overlap", `The caregiver is also on ${o.personName}'s note at ${fmtTime(o.at)}`, `?visit=${o.visitId}`);
  for (const o of f.overlaps.service) block("duplicate_service", `Overlaps another ${f.serviceCode} note for this client at ${fmtTime(o.at)}`, `?visit=${o.visitId}`);

  if (f.placeOfService && !EXPECTED_POS.has(f.placeOfService)) warn("place_of_service", `POS ${f.placeOfService} on the note; 245D home and community services bill POS 12 or 99`, note);
  if (f.evv.recorded && f.evv.sharedCare !== undefined) {
    const ratio = f.modifiers.find((m) => RATIO_MODIFIERS.has(m));
    if (f.evv.sharedCare && !ratio) block("ratio_modifier", "Shared care (1:2 or more) but the service carries no ratio modifier", agFix);
    if (!f.evv.sharedCare && ratio) block("ratio_modifier", `Ratio modifier ${ratio} on a 1:1 visit`, agFix);
  }
  if (f.qualification) {
    const q = f.qualification;
    const staffFix = `/staff/${f.staffId}?tab=compliance`;
    if (!q.backgroundClearedOn || q.backgroundClearedOn > f.date) block("staff_background", "No NetStudy 2.0 clearance on file for the date of service", staffFix);
    const due = addYear(q.annualTrainingOn ?? q.hireDate);
    if (due < f.date) block("staff_training", `Annual training lapsed ${due}`, staffFix);
  }
  if (f.travelConflict) (f.travelConflict.severity === "block" ? block : warn)("impossible_travel", travelMessage(f.travelConflict), `?visit=${f.travelConflict.otherVisitId}`);
  const simPolicy = f.noteSimilarityPolicy ?? "warn";
  if (simPolicy !== "off" && f.noteSimilarityPct != null && f.noteSimilarityPct >= HIT_PCT) (simPolicy === "block" ? block : warn)("note_similarity", `Note is ${Math.round(f.noteSimilarityPct)}% similar to an earlier shift note; review before billing`, note);
  const planPolicy = f.clientPlanDocsPolicy ?? "warn";
  if (planPolicy !== "off" && f.clientPlanDocs) {
    const add = planPolicy === "block" ? block : warn;
    const docsFix = `${person}?tab=documents`;
    if (f.clientPlanDocs.missing.length) add("client_plan_docs", `Missing current ${f.clientPlanDocs.missing.join(" and ")} on file for ${f.date}`, docsFix);
    for (const x of f.clientPlanDocs.expired) add("client_plan_docs", `${x.label} expired ${x.expiredOn}, before this date of service`, docsFix);
  }
  if (f.today) {
    const deadline = addYear(f.date);
    const daysLeft = Math.round((Date.parse(`${deadline}T12:00:00Z`) - Date.parse(`${f.today}T12:00:00Z`)) / 86_400_000);
    if (daysLeft < 0) warn("timely_filing", `Past the 12-month filing limit (${deadline}); bill only with a documented exception`, note);
    else if (daysLeft <= TIMELY_WARN_DAYS) warn("timely_filing", `12-month filing limit is ${deadline} (${daysLeft} day${daysLeft === 1 ? "" : "s"} left)`, note);
  }
  if (f.dayHours !== undefined && f.dayHours > 16) (f.dayHours > 24 ? block : warn)("impossible_day", `The caregiver has ${f.dayHours.toFixed(1)} h of notes on ${f.date}`, note);

  const e = f.evv;
  const evvFix = e.evvVisitId ? `/evv?tab=queue&visit=${e.evvVisitId}` : note;
  const agg = f.evvPolicy.aggregator;
  if (e.required && agg !== "off") {
    const add = agg === "block" ? block : warn;
    if (!e.recorded) add("evv_no_record", "This service requires EVV and no EVV visit is linked", note);
    else if (e.submission && REJECTED.has(e.submission)) add("evv_rejected", "The aggregator rejected the EVV visit", evvFix);
    else if (!e.submission || !ACCEPTED.has(e.submission)) add("evv_not_accepted", e.submission ? `EVV is ${e.submission.replace(/_/g, " ")}, not accepted yet` : "EVV has not been sent to the aggregator yet", evvFix);
  }
  if (e.recorded) {
    if (e.compliance === "NONCOMPLIANT") (f.evvPolicy.holdNoncompliant ? block : warn)("evv_noncompliant", "EVV visit is noncompliant", evvFix);
    else if (e.compliance === "INCOMPLETE" || e.compliance === "PENDING_REVIEW") warn("evv_review", e.compliance === "INCOMPLETE" ? "EVV visit is incomplete" : "EVV visit is waiting for review", evvFix);
    if (e.openExceptions > 0) warn("evv_exceptions", `${e.openExceptions} open EVV exception${e.openExceptions === 1 ? "" : "s"}`, evvFix);
  }
  return out;
}

/**
 * Pairs of notes that cannot both be billed. A caregiver overlaps when two of their visits share
 * minutes and neither is shared care; a service is duplicated when one client has two notes with
 * the same code sharing minutes. Touching end-to-start is not an overlap. Pure.
 */
export interface Span { visitId: string; personId: string; personName: string; staffId: string; serviceCode: string; start: Date; end: Date | null; sharedCare: boolean }

export function findOverlaps(spans: Span[]): Map<string, { caregiver: Overlap[]; service: Overlap[] }> {
  const out = new Map<string, { caregiver: Overlap[]; service: Overlap[] }>();
  const get = (id: string) => out.get(id) ?? out.set(id, { caregiver: [], service: [] }).get(id)!;
  const live = spans.filter((s) => s.end && s.end > s.start).sort((a, b) => +a.start - +b.start);
  for (let i = 0; i < live.length; i++) {
    const a = live[i];
    for (let j = i + 1; j < live.length && live[j].start < a.end!; j++) {
      const b = live[j];
      if (a.staffId === b.staffId && !(a.sharedCare && b.sharedCare)) {
        get(a.visitId).caregiver.push({ visitId: b.visitId, personName: b.personName, at: b.start, end: b.end });
        get(b.visitId).caregiver.push({ visitId: a.visitId, personName: a.personName, at: a.start, end: a.end });
      }
      if (a.personId === b.personId && a.serviceCode === b.serviceCode) {
        get(a.visitId).service.push({ visitId: b.visitId, personName: b.personName, at: b.start, end: b.end });
        get(b.visitId).service.push({ visitId: a.visitId, personName: a.personName, at: a.start, end: a.end });
      }
    }
  }
  return out;
}

/** Agency-level readiness: the billing provider and payer every claim depends on. */
export interface SetupFacts {
  provider: { taxId: string | null; npi: string | null; umpi: string | null; address1: string | null; city: string | null; zip: string | null } | null;
  payer: { name: string; clearinghousePayerId: string | null; profileVerified: boolean } | null;
}

export function setupReadiness(f: SetupFacts): Check[] {
  const out: Check[] = [];
  const p = f.provider;
  if (!p?.taxId) out.push(check("provider_tax_id", "block", "The billing provider has no tax ID", "/settings"));
  if (!p?.npi && !p?.umpi) out.push(check("provider_id", "block", "The billing provider has no NPI or UMPI", "/settings"));
  if (!p?.address1 || !p?.city || !p?.zip) out.push(check("provider_address", "block", "The billing provider's address is incomplete", "/settings"));
  if (f.payer && !f.payer.clearinghousePayerId) out.push(check("payer_route", "warn", `Waystar has not supplied its payer ID for ${f.payer.name}. Sending through Waystar stays off until it does.`));
  if (f.payer && !f.payer.profileVerified) out.push(check("profile_unverified", "warn", `The rules for ${f.payer.name} have not been checked against the companion guides yet.`));
  return out;
}

