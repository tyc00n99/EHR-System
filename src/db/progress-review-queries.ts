import "server-only";
import { and, desc, eq, gte, inArray, lt, lte, ne } from "drizzle-orm";
import { getDb, schema } from "./index";
import { fromLocalInput } from "@/lib/format";
import { chicagoDate } from "@/lib/pay-period";
import {
  addDaysIso, addRating, daysInclusive, draftSummary, emptyTally, excerpt, firstSentence, pctMet, priorWindow, rateVisit, rolesFromTitle, shorthand,
  type CoordinationRoles, type ReviewKind, type Tally,
} from "@/lib/progress-review";

const { visits, staff, goals, goalQuestions, goalResponses, goalEntries, goalReviews, medications, medicationAdministrations, serviceAgreements, progressReviews, users } = schema;

export interface OutcomeMetrics {
  goalId: string;
  title: string;
  method: string;
  tally: Tally;
  prior: Tally;
  pct: number | null;
  priorPct: number | null;
  /** The summary the screen starts from when nobody has written one yet. */
  autoSummary: string;
}

export interface EvidenceExcerpt { visitId: string; date: string; staff: string; quote: string; outcome: string | null }

export interface ProgressReviewData {
  start: string;
  end: string;
  visits: number;
  hours: number;
  unitsDelivered: number;
  /** Authorized units prorated to the window; null when no authorization covers it. */
  unitsAuthorized: number | null;
  pacePct: number | null;
  /** `since`: the first day the MAR holds anything for this client; doses before it are not counted. */
  meds: { given: number; scheduled: number; refused: number; held: number; missed: number; since: string | null };
  incidents: { count: number; items: { date: string; text: string }[] };
  outcomes: OutcomeMetrics[];
  evidence: EvidenceExcerpt[];
  /** Notes in the window with a narrative, the evidence pool's size. */
  notesWithNarrative: number;
}

const bounds = (start: string, end: string) => ({ from: fromLocalInput(`${start}T00:00`), to: fromLocalInput(`${addDaysIso(end, 1)}T00:00`) });
const NONE_INCIDENT = /^\s*(none|n\/a|no|none reported|no incidents?\.?)\s*\.?\s*$/i;

async function tallies(db: Awaited<ReturnType<typeof getDb>>, personId: string, goalIds: string[], visitIds: string[]) {
  const out = new Map<string, Tally>(goalIds.map((g) => [g, emptyTally()]));
  if (!goalIds.length || !visitIds.length) return { out, lines: [] as { goalId: string; visitId: string; body: string }[] };
  const [answers, entries] = await Promise.all([
    db.select({ goalId: goalQuestions.goalId, visitId: goalResponses.visitId, response: goalResponses.response })
      .from(goalResponses).innerJoin(goalQuestions, eq(goalQuestions.id, goalResponses.questionId))
      .where(and(inArray(goalQuestions.goalId, goalIds), inArray(goalResponses.visitId, visitIds))),
    db.select({ goalId: goalEntries.goalId, visitId: goalEntries.visitId, body: goalEntries.body })
      .from(goalEntries).where(and(inArray(goalEntries.goalId, goalIds), inArray(goalEntries.visitId, visitIds))),
  ]);
  const key = (g: string, v: string) => `${g}|${v}`;
  const byPair = new Map<string, { answers: ("yes" | "no" | "na")[]; line: string | null }>();
  for (const a of answers) { const k = key(a.goalId, a.visitId); const p = byPair.get(k) ?? { answers: [], line: null }; p.answers.push(a.response); byPair.set(k, p); }
  for (const e of entries) { if (!e.visitId) continue; const k = key(e.goalId, e.visitId); const p = byPair.get(k) ?? { answers: [], line: null }; p.line = e.body ?? p.line; byPair.set(k, p); }
  for (const [k, p] of byPair) { const g = k.split("|")[0]; const t = out.get(g); if (t) addRating(t, rateVisit(p.answers, p.line)); }
  void personId;
  return { out, lines: entries.filter((e) => e.body && e.visitId).map((e) => ({ goalId: e.goalId, visitId: e.visitId as string, body: e.body as string })) };
}

/**
 * Compiles a period: completed notes, hours and units against the authorizations, the MAR, the
 * incidents written on notes, and each active outcome's Met / Partial / Refused tally against the
 * equal-length period before it. Read-only.
 */
export async function compileProgressReview(personId: string, callName: string, start: string, end: string): Promise<ProgressReviewData> {
  const db = await getDb();
  const { from, to } = bounds(start, end);
  const prior = priorWindow(start, end);
  const pb = bounds(prior.start, prior.end);
  const today = chicagoDate(new Date());

  const [rows, priorRows, goalRows, agreements, meds] = await Promise.all([
    db.select({ id: visits.id, clockInAt: visits.clockInAt, clockOutAt: visits.clockOutAt, units: visits.units, shiftNote: visits.shiftNote, incidentNote: visits.incidentNote, first: staff.firstName, last: staff.lastName })
      .from(visits).innerJoin(staff, eq(staff.id, visits.staffId))
      .where(and(eq(visits.personId, personId), eq(visits.status, "completed"), gte(visits.clockInAt, from), lt(visits.clockInAt, to)))
      .orderBy(desc(visits.clockInAt)),
    db.select({ id: visits.id }).from(visits).where(and(eq(visits.personId, personId), eq(visits.status, "completed"), gte(visits.clockInAt, pb.from), lt(visits.clockInAt, pb.to))),
    db.select().from(goals).where(and(eq(goals.personId, personId), ne(goals.status, "discontinued"))).orderBy(goals.createdAt),
    db.select({ authorizedUnits: serviceAgreements.authorizedUnits, startDate: serviceAgreements.startDate, endDate: serviceAgreements.endDate, status: serviceAgreements.status })
      .from(serviceAgreements).where(and(eq(serviceAgreements.personId, personId), lte(serviceAgreements.startDate, end), gte(serviceAgreements.endDate, start))),
    db.select().from(medications).where(and(eq(medications.personId, personId), lte(medications.startDate, end))),
  ]);

  // Hours and units.
  const hours = rows.reduce((s, r) => s + (r.clockOutAt ? (r.clockOutAt.getTime() - r.clockInAt.getTime()) / 3_600_000 : 0), 0);
  const unitsDelivered = rows.reduce((s, r) => s + r.units, 0);
  let unitsAuthorized: number | null = null;
  for (const a of agreements) {
    if (a.status === "cancelled") continue;
    const len = daysInclusive(a.startDate, a.endDate);
    const os = a.startDate > start ? a.startDate : start, oe = a.endDate < end ? a.endDate : end;
    if (len <= 0 || oe < os) continue;
    unitsAuthorized = (unitsAuthorized ?? 0) + a.authorizedUnits * (daysInclusive(os, oe) / len);
  }
  if (unitsAuthorized != null) unitsAuthorized = Math.round(unitsAuthorized);

  // MAR: doses due in the window (through today), counted from the day the client's MAR began in
  // EVVora, so an agency that started recording mid-period is not charged with doses before it.
  const [firstAdmin] = meds.length
    ? await db.select({ d: medicationAdministrations.scheduledDate }).from(medicationAdministrations).where(eq(medicationAdministrations.personId, personId)).orderBy(medicationAdministrations.scheduledDate).limit(1)
    : [];
  const marSince = firstAdmin?.d ?? null;
  const countFrom = marSince && marSince > start ? marSince : start;
  let scheduled = 0;
  const lastDue = end < today ? end : today;
  for (const m of meds) {
    if (!m.times.length || !marSince) continue;
    const s = m.startDate > countFrom ? m.startDate : countFrom;
    const e0 = m.endDate && m.endDate < lastDue ? m.endDate : lastDue;
    if (e0 < s) continue;
    scheduled += daysInclusive(s, e0) * m.times.length;
  }
  const admins = meds.length
    ? await db.select({ status: medicationAdministrations.status }).from(medicationAdministrations)
        .where(and(eq(medicationAdministrations.personId, personId), gte(medicationAdministrations.scheduledDate, start), lte(medicationAdministrations.scheduledDate, end)))
    : [];
  const medCount = (s: string) => admins.filter((a) => a.status === s).length;

  // Incidents written on the notes.
  const incidentItems = rows
    .filter((r) => r.incidentNote && r.incidentNote.trim() && !NONE_INCIDENT.test(r.incidentNote))
    .map((r) => ({ date: chicagoDate(r.clockInAt), text: (r.incidentNote as string).trim() }))
    .reverse();

  // Outcomes: active and met ones that existed during the window.
  const inWindow = goalRows.filter((g) => !g.startDate || g.startDate <= end);
  const goalIds = inWindow.map((g) => g.id);
  const [now, before, latestReviews] = await Promise.all([
    tallies(db, personId, goalIds, rows.map((r) => r.id)),
    tallies(db, personId, goalIds, priorRows.map((r) => r.id)),
    goalIds.length
      ? db.select({ goalId: goalReviews.goalId, note: goalReviews.note, at: goalReviews.reviewedAt }).from(goalReviews)
          .where(and(inArray(goalReviews.goalId, goalIds), lt(goalReviews.reviewedAt, to))).orderBy(desc(goalReviews.reviewedAt))
      : Promise.resolve([]),
  ]);
  const questionCounts = goalIds.length
    ? await db.select({ goalId: goalQuestions.goalId }).from(goalQuestions).where(and(inArray(goalQuestions.goalId, goalIds), eq(goalQuestions.active, true)))
    : [];

  const outcomes: OutcomeMetrics[] = inWindow.map((g) => {
    const tally = now.out.get(g.id) ?? emptyTally();
    const p = before.out.get(g.id) ?? emptyTally();
    const review = latestReviews.find((r) => r.goalId === g.id);
    return {
      goalId: g.id,
      title: shorthand(g.title),
      method: shorthand(firstSentence(g.supports ?? g.description ?? g.measurement, 120)),
      tally,
      prior: p,
      pct: pctMet(tally),
      priorPct: pctMet(p),
      autoSummary: draftSummary({ name: callName, tally, prior: p, latestReview: review ? { note: review.note, date: chicagoDate(review.at) } : null, questionCount: questionCounts.filter((q) => q.goalId === g.id).length }),
    };
  });

  // Evidence: the caregiver's own lines on outcomes first, then the opening of each narrative.
  const goalTitle = new Map(inWindow.map((g) => [g.id, shorthand(g.title)]));
  const byVisit = new Map(rows.map((r) => [r.id, r]));
  const evidence: EvidenceExcerpt[] = [];
  const seen = new Set<string>();
  for (const l of now.lines) {
    const v = byVisit.get(l.visitId);
    if (!v || l.body.trim().length < 12) continue;
    evidence.push({ visitId: v.id, date: chicagoDate(v.clockInAt), staff: `${v.first} ${v.last}`, quote: shorthand(excerpt(l.body)), outcome: goalTitle.get(l.goalId) ?? null });
    seen.add(v.id);
  }
  const narrated = rows.filter((r) => r.shiftNote && r.shiftNote.trim().length >= 20);
  for (const r of narrated) {
    if (seen.has(r.id)) continue;
    evidence.push({ visitId: r.id, date: chicagoDate(r.clockInAt), staff: `${r.first} ${r.last}`, quote: shorthand(excerpt(r.shiftNote as string)), outcome: null });
  }
  evidence.sort((a, b) => b.date.localeCompare(a.date));

  return {
    start, end,
    visits: rows.length,
    hours: Math.round(hours * 10) / 10,
    unitsDelivered,
    unitsAuthorized,
    pacePct: unitsAuthorized ? Math.round((unitsDelivered / unitsAuthorized) * 100) : null,
    meds: { given: medCount("given"), scheduled, refused: medCount("refused"), held: medCount("held"), missed: medCount("missed"), since: marSince },
    incidents: { count: incidentItems.length, items: incidentItems },
    outcomes,
    evidence: evidence.slice(0, 60),
    notesWithNarrative: narrated.length,
  };
}

/** The review row for a window: the newest draft or final for exactly these dates and kind. */
export async function getProgressReview(personId: string, kind: ReviewKind, start: string, end: string) {
  const db = await getDb();
  const [row] = await db.select().from(progressReviews)
    .where(and(eq(progressReviews.personId, personId), eq(progressReviews.kind, kind), eq(progressReviews.periodStart, start), eq(progressReviews.periodEnd, end)))
    .orderBy(desc(progressReviews.createdAt)).limit(1);
  return row ?? null;
}

export async function getProgressReviewById(id: string) {
  const db = await getDb();
  const [row] = await db.select().from(progressReviews).where(eq(progressReviews.id, id)).limit(1);
  return row ?? null;
}

/** Earlier reviews for this client, newest first, for the picker under the title. */
export async function listProgressReviews(personId: string) {
  const db = await getDb();
  return db.select({ id: progressReviews.id, kind: progressReviews.kind, periodStart: progressReviews.periodStart, periodEnd: progressReviews.periodEnd, status: progressReviews.status, finalizedAt: progressReviews.finalizedAt, updatedAt: progressReviews.updatedAt })
    .from(progressReviews).where(eq(progressReviews.personId, personId)).orderBy(desc(progressReviews.updatedAt)).limit(20);
}

export interface Signer { userId: string | null; staffId: string | null; name: string; roles: CoordinationRoles; title: string }

/** A login's staff record with its coordination roles, read off the job title. */
export async function signerForUser(userId: string): Promise<Signer | null> {
  const db = await getDb();
  const [row] = await db.select({ staffId: staff.id, first: staff.firstName, last: staff.lastName, title: staff.title, email: users.email })
    .from(users).leftJoin(staff, eq(staff.id, users.staffId)).where(eq(users.id, userId)).limit(1);
  if (!row) return null;
  const title = row.title ?? "";
  return { userId, staffId: row.staffId ?? null, name: row.first ? `${row.first} ${row.last}` : row.email, roles: rolesFromTitle(title), title };
}

export async function signerForStaff(staffId: string): Promise<Signer | null> {
  const db = await getDb();
  const [row] = await db.select({ first: staff.firstName, last: staff.lastName, title: staff.title }).from(staff).where(eq(staff.id, staffId)).limit(1);
  return row ? { userId: null, staffId, name: `${row.first} ${row.last}`, roles: rolesFromTitle(row.title), title: row.title } : null;
}

/** Active staff who hold the Designated Manager role, for a coordinator who needs a co-signer. */
export async function listDesignatedManagers(excludeStaffId: string | null) {
  const db = await getDb();
  const rows = await db.select({ id: staff.id, first: staff.firstName, last: staff.lastName, title: staff.title }).from(staff).where(eq(staff.active, true));
  return rows.filter((r) => r.id !== excludeStaffId && rolesFromTitle(r.title).dm).map((r) => ({ id: r.id, name: `${r.first} ${r.last}` }));
}
