/**
 * Incident reports flagged on a note, and the notices that follow them (Dec 16, 2026). Every write
 * goes through `audited`; every read relies on row-level security for the agency boundary. The
 * functions take the executor so callers can run them inside their own transaction.
 */
import { and, asc, eq, like } from "drizzle-orm";
import { audited, type Actor, type Executor } from "./audited";
import { clientContacts, incidentFollowUps, incidentNotices, incidentReports, people, staff, users, visits } from "./schema";
import { parseIncident } from "@/lib/note-fields";
import { reportsIncident, defaultNotices, inferCategory, nextIncidentCode, parseNoteTime, statusFor, type IncidentStatus } from "@/lib/incidents";

export type IncidentReportRow = typeof incidentReports.$inferSelect;
export type IncidentNoticeRow = typeof incidentNotices.$inferSelect;

/** Fields a log changes, so Undo puts exactly these back. */
type NoticeSnapshot = Pick<IncidentNoticeRow, "loggedAt" | "loggedByUserId" | "method" | "referenceCode">;

function pick(n: IncidentNoticeRow): NoticeSnapshot {
  return { loggedAt: n.loggedAt, loggedByUserId: n.loggedByUserId, method: n.method, referenceCode: n.referenceCode };
}

const year = (d: Date) => Number(new Intl.DateTimeFormat("en-US", { year: "numeric", timeZone: "America/Chicago" }).format(d));

/**
 * Called after a note is saved. A note that reports an incident gets its report and its notices;
 * later saves keep the summary current and log any notification the caregiver recorded on the note.
 * A note changed back to "no incident" keeps its report: an incident once flagged is never erased.
 */
export async function syncIncidentForVisit(db: Executor, actor: Actor, visitId: string): Promise<IncidentReportRow | null> {
  const [v] = await db.select({
    id: visits.id, organizationId: visits.organizationId, personId: visits.personId, staffId: visits.staffId,
    incidentNote: visits.incidentNote, clockInAt: visits.clockInAt, clockOutAt: visits.clockOutAt,
  }).from(visits).where(eq(visits.id, visitId)).limit(1);
  if (!v) return null;
  const parsed = parseIncident(v.incidentNote);
  if (!reportsIncident(parsed.kind, parsed.report.what)) return null;
  const w = audited(db, { ...actor, organizationId: v.organizationId });
  const summary = [parsed.report.what.trim(), parsed.report.action.trim() ? `Immediate action: ${parsed.report.action.trim()}` : ""].filter(Boolean).join("\n");
  const legalAt = parseNoteTime(parsed.report.legalRep);
  const caseAt = parseNoteTime(parsed.report.caseManager);

  const [existing] = await db.select().from(incidentReports).where(eq(incidentReports.visitId, v.id)).limit(1);
  if (existing) {
    let report = existing;
    if (existing.summary !== summary) report = await w.update(incidentReports, existing.id, { summary });
    // A notification the caregiver records on the note later still counts.
    const notices = await db.select().from(incidentNotices).where(eq(incidentNotices.incidentId, existing.id));
    for (const [type, at] of [["legal_rep", legalAt], ["case_manager", caseAt]] as const) {
      const n = notices.find((x) => x.noticeType === type && !x.loggedAt);
      if (n && at) await w.update(incidentNotices, n.id, { loggedAt: at, method: "Recorded on the note", previousSnapshot: pick(n) });
    }
    return refreshStatus(db, w, report);
  }

  const occurredAt = v.clockOutAt ?? v.clockInAt;
  const [person] = await db.select({ caseManagerName: people.caseManagerName, guardianName: people.guardianName }).from(people).where(eq(people.id, v.personId)).limit(1);
  const [rep] = await db.select({ name: clientContacts.name }).from(clientContacts)
    .where(and(eq(clientContacts.personId, v.personId), eq(clientContacts.isLegalRepresentative, true))).limit(1);
  const yr = year(occurredAt);
  const codes = await db.select({ code: incidentReports.incidentCode }).from(incidentReports)
    .where(and(eq(incidentReports.organizationId, v.organizationId), like(incidentReports.incidentCode, `INC-${yr}-%`)));
  const category = inferCategory(parsed.report.what);
  const report = await w.insert(incidentReports, {
    organizationId: v.organizationId, visitId: v.id, personId: v.personId, reportedByStaffId: v.staffId,
    incidentCode: nextIncidentCode(yr, codes.map((c) => c.code)), category, occurredAt, summary, status: "open",
  });
  for (const seed of defaultNotices({
    occurredAt, category,
    legalRepName: rep?.name ?? person?.guardianName ?? null,
    caseManagerName: person?.caseManagerName || null,
    legalRepNotifiedAt: legalAt, caseManagerNotifiedAt: caseAt,
  })) {
    await w.insert(incidentNotices, { organizationId: v.organizationId, incidentId: report.id, ...seed, loggedAt: seed.loggedAt ?? null, method: seed.method ?? null });
  }
  return refreshStatus(db, w, report);
}

async function refreshStatus(db: Executor, w: ReturnType<typeof audited>, report: IncidentReportRow): Promise<IncidentReportRow> {
  const notices = await db.select({ loggedAt: incidentNotices.loggedAt }).from(incidentNotices).where(eq(incidentNotices.incidentId, report.id));
  const status = statusFor(notices, report.status as IncidentStatus);
  return status === report.status ? report : w.update(incidentReports, report.id, { status });
}

export type NoticeResult = { ok: true; status: IncidentStatus; notice: IncidentNoticeRow } | { ok: false; error: string };

/** Marks a notice reported. The prior state is kept on the row so Undo can restore it. */
export async function logNotice(db: Executor, actor: Actor & { userId: string }, input: { noticeId: string; referenceCode?: string | null; method: string; at?: Date }): Promise<NoticeResult> {
  return db.transaction(async (tx) => {
    const [n] = await tx.select().from(incidentNotices).where(eq(incidentNotices.id, input.noticeId)).limit(1);
    if (!n) return { ok: false, error: "That notice was not found." };
    if (n.loggedAt) return { ok: false, error: "This notice is already logged." };
    const w = audited(tx, actor);
    const notice = await w.update(incidentNotices, n.id, {
      loggedAt: input.at ?? new Date(), loggedByUserId: actor.userId, method: input.method,
      referenceCode: input.referenceCode?.trim() || null, previousSnapshot: pick(n),
    });
    const [report] = await tx.select().from(incidentReports).where(eq(incidentReports.id, n.incidentId)).limit(1);
    const next = await refreshStatus(tx, w, report);
    return { ok: true, status: next.status as IncidentStatus, notice };
  });
}

/** Undo for a log: the notice goes back to exactly what it held before. */
export async function reopenNotice(db: Executor, actor: Actor & { userId: string }, noticeId: string): Promise<NoticeResult> {
  return db.transaction(async (tx) => {
    const [n] = await tx.select().from(incidentNotices).where(eq(incidentNotices.id, noticeId)).limit(1);
    if (!n) return { ok: false, error: "That notice was not found." };
    if (!n.loggedAt) return { ok: false, error: "This notice is already open." };
    const prev = (n.previousSnapshot ?? {}) as Partial<NoticeSnapshot>;
    const w = audited(tx, actor);
    const notice = await w.update(incidentNotices, n.id, {
      loggedAt: prev.loggedAt ? new Date(prev.loggedAt) : null, loggedByUserId: prev.loggedByUserId ?? null,
      method: prev.method ?? null, referenceCode: prev.referenceCode ?? null, previousSnapshot: pick(n),
    });
    const [report] = await tx.select().from(incidentReports).where(eq(incidentReports.id, n.incidentId)).limit(1);
    const next = await refreshStatus(tx, w, report);
    return { ok: true, status: next.status as IncidentStatus, notice };
  });
}

export async function addFollowUp(db: Executor, actor: Actor & { userId: string }, incidentId: string, body: string) {
  const [r] = await db.select({ id: incidentReports.id }).from(incidentReports).where(eq(incidentReports.id, incidentId)).limit(1);
  if (!r) return { ok: false as const, error: "That incident was not found." };
  const row = await audited(db, actor).insert(incidentFollowUps, { incidentId, body: body.trim(), userId: actor.userId });
  return { ok: true as const, followUp: row };
}

export interface IncidentView {
  report: IncidentReportRow;
  notices: (IncidentNoticeRow & { loggedByName: string | null })[];
  followUps: { id: string; body: string; at: Date; by: string }[];
}

function nameOf(u: { first: string | null; last: string | null; email: string | null } | undefined) {
  if (!u) return null;
  return u.first ? `${u.first} ${u.last ?? ""}`.trim() : u.email;
}

/** The incident on a visit with its notices and follow-ups, or null. */
export async function loadIncidentForVisit(db: Executor, visitId: string): Promise<IncidentView | null> {
  const [report] = await db.select().from(incidentReports).where(eq(incidentReports.visitId, visitId)).limit(1);
  if (!report) return null;
  const [notices, follows] = await Promise.all([
    db.select({ n: incidentNotices, first: staff.firstName, last: staff.lastName, email: users.email }).from(incidentNotices)
      .leftJoin(users, eq(users.id, incidentNotices.loggedByUserId)).leftJoin(staff, eq(staff.id, users.staffId))
      .where(eq(incidentNotices.incidentId, report.id)).orderBy(asc(incidentNotices.sortOrder)),
    db.select({ f: incidentFollowUps, first: staff.firstName, last: staff.lastName, email: users.email }).from(incidentFollowUps)
      .leftJoin(users, eq(users.id, incidentFollowUps.userId)).leftJoin(staff, eq(staff.id, users.staffId))
      .where(eq(incidentFollowUps.incidentId, report.id)).orderBy(asc(incidentFollowUps.createdAt)),
  ]);
  return {
    report,
    notices: notices.map((r) => ({ ...r.n, loggedByName: r.n.loggedByUserId ? nameOf(r) : null })),
    followUps: follows.map((r) => ({ id: r.f.id, body: r.f.body, at: r.f.createdAt, by: nameOf(r) ?? "Office" })),
  };
}
