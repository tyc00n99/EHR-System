import "server-only";
import { cache } from "react";
import { currentOrganizationId } from "@/db";
import { and, count, desc, eq, gte, ilike, inArray, isNotNull, isNull, lte, or, sql, sum } from "drizzle-orm";
import { getDb, schema } from "./index";

const { people, staff, sites, programs, serviceAgreements, visits, visitEdits, auditLog, users, organizations, assignments, staffCredentials, clientDocuments, documentTypes, goals, goalQuestions, goalResponses, shifts, medications, medicationAdministrations } = schema;

/** The signed-in agency's row. Memoised per request: the layout and every page ask for it. */
export const getOrganization = cache(async function getOrganization() {
  const db = await getDb();
  const [org] = await db.select().from(organizations).where(eq(organizations.id, await currentOrganizationId(db))).limit(1);
  if (!org) throw new Error("Organization is not configured. Run `npm run db:seed`.");
  return org;
});

export async function listPeople() {
  const db = await getDb();
  return db.select().from(people).orderBy(people.lastName, people.firstName);
}

export async function getPerson(id: string) {
  const db = await getDb();
  const [p] = await db.select().from(people).where(eq(people.id, id)).limit(1);
  return p ?? null;
}

export async function listStaff(activeOnly = false) {
  const db = await getDb();
  return db
    .select()
    .from(staff)
    .where(activeOnly ? eq(staff.active, true) : undefined)
    .orderBy(staff.lastName, staff.firstName);
}

export async function getStaff(id: string) {
  const db = await getDb();
  const [s] = await db.select().from(staff).where(eq(staff.id, id)).limit(1);
  return s ?? null;
}

export async function listSitesWithPrograms() {
  const db = await getDb();
  const s = await db.select().from(sites).orderBy(sites.name);
  const p = await db.select().from(programs).orderBy(programs.name);
  return s.map((site) => ({ ...site, programs: p.filter((x) => x.siteId === site.id) }));
}

export async function getSite(id: string) {
  const db = await getDb();
  const [s] = await db.select().from(sites).where(eq(sites.id, id)).limit(1);
  if (!s) return null;
  const p = await db.select().from(programs).where(eq(programs.siteId, id)).orderBy(programs.name);
  return { ...s, programs: p };
}

export async function listPrograms() {
  const db = await getDb();
  return db
    .select({ id: programs.id, name: programs.name, serviceTypeId: programs.serviceTypeId, siteName: sites.name, active: programs.active })
    .from(programs)
    .innerJoin(sites, eq(programs.siteId, sites.id))
    .orderBy(sites.name, programs.name);
}

/** Agreements for a person with units consumed by completed notes. */
export async function listAgreementsForPerson(personId: string) {
  const db = await getDb();
  const used = db
    .select({ agreementId: visits.serviceAgreementId, used: sum(visits.units).as("used") })
    .from(visits)
    .where(eq(visits.status, "completed"))
    .groupBy(visits.serviceAgreementId)
    .as("used");
  return db
    .select({
      agreement: serviceAgreements,
      programName: programs.name,
      serviceTypeId: programs.serviceTypeId,
      unitsUsed: sql<number>`(coalesce(${used.used}, 0) + ${serviceAgreements.priorUnitsUsed})::int`,
    })
    .from(serviceAgreements)
    .leftJoin(programs, eq(serviceAgreements.programId, programs.id))
    .leftJoin(used, eq(used.agreementId, serviceAgreements.id))
    .where(eq(serviceAgreements.personId, personId))
    .orderBy(desc(serviceAgreements.startDate));
}

export async function getAgreement(id: string) {
  const db = await getDb();
  const [a] = await db.select().from(serviceAgreements).where(eq(serviceAgreements.id, id)).limit(1);
  return a ?? null;
}

/** Active agreements a staff member can clock against right now. Pass `staffId` to limit to that caregiver's assignments. */
export async function listClockableAgreements(staffId?: string) {
  const db = await getDb();
  const today = new Date().toISOString().slice(0, 10);
  const assigned = staffId
    ? (await db.select({ personId: assignments.personId, orientedOn: assignments.orientedOn }).from(assignments).where(and(eq(assignments.staffId, staffId), eq(assignments.active, true))))
    : null;
  const rows = await db
    .select({
      agreement: serviceAgreements,
      person: people,
      programName: programs.name,
      serviceTypeId: programs.serviceTypeId,
    })
    .from(serviceAgreements)
    .innerJoin(people, eq(serviceAgreements.personId, people.id))
    .leftJoin(programs, eq(serviceAgreements.programId, programs.id))
    .where(
      and(
        eq(serviceAgreements.status, "active"),
        sql`${serviceAgreements.startDate} <= ${today}`,
        sql`${serviceAgreements.endDate} >= ${today}`,
        eq(people.status, "active"),
      ),
    )
    .orderBy(people.lastName, people.firstName);
  if (!assigned) return rows.map((r) => ({ ...r, orientedOn: null as string | null }));
  const byPerson = new Map(assigned.map((a) => [a.personId, a.orientedOn]));
  return rows.filter((r) => byPerson.has(r.person.id)).map((r) => ({ ...r, orientedOn: byPerson.get(r.person.id) ?? null }));
}

export async function listAssignmentsForStaff(staffId: string) {
  const db = await getDb();
  return db
    .select({ assignment: assignments, person: people })
    .from(assignments)
    .innerJoin(people, eq(assignments.personId, people.id))
    .where(eq(assignments.staffId, staffId))
    .orderBy(desc(assignments.active), people.lastName);
}

export async function listAssignmentsForPerson(personId: string) {
  const db = await getDb();
  return db
    .select({ assignment: assignments, staff })
    .from(assignments)
    .innerJoin(staff, eq(assignments.staffId, staff.id))
    .where(and(eq(assignments.personId, personId), eq(assignments.active, true)))
    .orderBy(staff.lastName);
}

/** Active caregiver-client assignments with names for list-page caseload and facepile summaries. */
export async function listActiveAssignmentsSummary() {
  const db = await getDb();
  return db
    .select({
      staffId: assignments.staffId,
      staffFirst: staff.firstName,
      staffLast: staff.lastName,
      staffTitle: staff.title,
      personId: assignments.personId,
      personFirst: people.firstName,
      personPreferred: people.preferredName,
      personLast: people.lastName,
      personWaiver: people.waiverProgram,
      personCounty: people.county,
      orientedOn: assignments.orientedOn,
    })
    .from(assignments)
    .innerJoin(staff, eq(assignments.staffId, staff.id))
    .innerJoin(people, eq(assignments.personId, people.id))
    .where(eq(assignments.active, true));
}

export async function listCredentials(staffId: string) {
  const db = await getDb();
  return db.select().from(staffCredentials).where(eq(staffCredentials.staffId, staffId)).orderBy(desc(staffCredentials.completedOn));
}

/** All credentials keyed by staff id, for list-page status badges. */
export async function listAllCredentials() {
  const db = await getDb();
  const rows = await db.select().from(staffCredentials);
  const map = new Map<string, typeof rows>();
  for (const r of rows) map.set(r.staffId, [...(map.get(r.staffId) ?? []), r]);
  return map;
}

/** All staff documents keyed by staff id, for personnel-file compliance counts on the Team list. */
export async function listAllStaffDocuments() {
  const db = await getDb();
  const rows = await db.select().from(schema.staffDocuments);
  const map = new Map<string, typeof rows>();
  for (const r of rows) map.set(r.staffId, [...(map.get(r.staffId) ?? []), r]);
  return map;
}

export async function getUserForStaff(staffId: string) {
  const db = await getDb();
  const [u] = await db.select({ id: users.id, email: users.email, username: users.username, role: users.role, active: users.active, createdAt: users.createdAt }).from(users).where(eq(users.staffId, staffId)).limit(1);
  return u ?? null;
}

/** Per-staff totals for a date range: completed notes, units, minutes, unsigned count. */
export async function staffPeriodTotals(staffId: string, from: Date, to: Date) {
  const db = await getDb();
  const rows = await db
    .select({ status: visits.status, units: visits.units, clockInAt: visits.clockInAt, clockOutAt: visits.clockOutAt, signed: visits.clientSignedAt })
    .from(visits)
    .where(and(eq(visits.staffId, staffId), gte(visits.clockInAt, from), lte(visits.clockInAt, to)));
  const completed = rows.filter((r) => r.status === "completed");
  return {
    visits: completed.length,
    units: completed.reduce((n, r) => n + r.units, 0),
    minutes: completed.reduce((n, r) => n + (r.clockOutAt ? Math.round((r.clockOutAt.getTime() - r.clockInAt.getTime()) / 60000) : 0), 0),
    unsigned: completed.filter((r) => !r.signed).length,
  };
}

export interface VisitFilter {
  /** One visit by id; the other filters still apply. */
  id?: string;
  serviceCode?: string;
  personId?: string;
  staffId?: string;
  from?: Date;
  to?: Date;
  limit?: number;
}

export async function listVisits(f: VisitFilter = {}) {
  const db = await getDb();
  const where = [
    f.id ? eq(visits.id, f.id) : undefined,
    f.personId ? eq(visits.personId, f.personId) : undefined,
    f.staffId ? eq(visits.staffId, f.staffId) : undefined,
    f.serviceCode ? eq(visits.serviceCode, f.serviceCode) : undefined,
    f.from ? gte(visits.clockInAt, f.from) : undefined,
    f.to ? lte(visits.clockInAt, f.to) : undefined,
  ].filter(Boolean);
  return db
    .select({
      visit: visits,
      personFirst: people.firstName,
      personLast: people.lastName,
      staffFirst: staff.firstName,
      staffLast: staff.lastName,
      staffTitle: staff.title,
      staffSignatureStyle: staff.signatureStyle,
      agreementNumber: serviceAgreements.agreementNumber,
      agreementStart: serviceAgreements.startDate,
      agreementEnd: serviceAgreements.endDate,
      authorizedUnits: serviceAgreements.authorizedUnits,
      editCount: sql<number>`(select count(*) from ${visitEdits} where ${visitEdits.visitId} = ${visits.id})::int`,
    })
    .from(visits)
    .innerJoin(people, eq(visits.personId, people.id))
    .innerJoin(staff, eq(visits.staffId, staff.id))
    .innerJoin(serviceAgreements, eq(visits.serviceAgreementId, serviceAgreements.id))
    .where(where.length ? and(...where) : undefined)
    .orderBy(desc(visits.clockInAt))
    .limit(f.limit ?? 200);
}

/** How many notes a caregiver has written, for the staff record's Notes tab count. */
export async function countVisitsForStaff(staffId: string): Promise<number> {
  const db = await getDb();
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(visits).where(eq(visits.staffId, staffId));
  return r?.n ?? 0;
}

export async function getVisit(id: string) {
  const db = await getDb();
  const [row] = await db
    .select({ visit: visits, person: people, staff: staff, agreement: serviceAgreements })
    .from(visits)
    .innerJoin(people, eq(visits.personId, people.id))
    .innerJoin(staff, eq(visits.staffId, staff.id))
    .innerJoin(serviceAgreements, eq(visits.serviceAgreementId, serviceAgreements.id))
    .where(eq(visits.id, id))
    .limit(1);
  if (!row) return null;
  const edits = await db
    .select({ edit: visitEdits, editorEmail: users.email })
    .from(visitEdits)
    .innerJoin(users, eq(visitEdits.editedBy, users.id))
    .where(eq(visitEdits.visitId, id))
    .orderBy(desc(visitEdits.editedAt));
  return { ...row, edits };
}

export async function getOpenVisitForStaff(staffId: string) {
  const db = await getDb();
  const [row] = await db
    .select({ visit: visits, person: people, agreement: serviceAgreements })
    .from(visits)
    .innerJoin(people, eq(visits.personId, people.id))
    .innerJoin(serviceAgreements, eq(visits.serviceAgreementId, serviceAgreements.id))
    .where(and(eq(visits.staffId, staffId), eq(visits.status, "in_progress"), isNull(visits.clockOutAt)))
    .orderBy(desc(visits.clockInAt))
    .limit(1);
  return row ?? null;
}

export async function dashboardCounts(period: { start: Date; end: Date }) {
  const db = await getDb();
  const [[active], [intake], [open], [inPeriod], [manual]] = await Promise.all([
    db.select({ n: count() }).from(people).where(eq(people.status, "active")),
    db.select({ n: count() }).from(people).where(eq(people.status, "intake")),
    db.select({ n: count() }).from(visits).where(eq(visits.status, "in_progress")),
    db.select({ n: count(), units: sum(visits.units) }).from(visits).where(and(gte(visits.clockInAt, period.start), lte(visits.clockInAt, period.end), eq(visits.status, "completed"))),
    db.select({ n: count() }).from(visits).where(and(eq(visits.manualEntry, true), eq(visits.evvStatus, "pending"))),
  ]);
  const inPeriodAnd = (...more: Parameters<typeof and>) => and(eq(visits.status, "completed"), gte(visits.clockInAt, period.start), lte(visits.clockInAt, period.end), ...more);
  const [returned] = await db.select({ n: count() }).from(visits).where(inPeriodAnd(isNotNull(visits.returnedAt)));
  const [unsigned] = await db.select({ n: count() }).from(visits).where(inPeriodAnd(isNull(visits.clientSignedAt)));
  return { active: active.n, intake: intake.n, open: open.n, periodVisits: inPeriod.n, periodUnits: Number(inPeriod.units ?? 0), manualPending: manual.n, returned: returned.n, unsigned: unsigned.n };
}

export async function listAudit(limit = 200) {
  const db = await getDb();
  return db
    .select({ entry: auditLog, actorEmail: users.email })
    .from(auditLog)
    .leftJoin(users, eq(auditLog.actorUserId, users.id))
    .orderBy(desc(auditLog.at))
    .limit(limit);
}

export async function listAuditForRecord(tableName: string, recordId: string) {
  const db = await getDb();
  return db
    .select({ entry: auditLog, actorEmail: users.email })
    .from(auditLog)
    .leftJoin(users, eq(auditLog.actorUserId, users.id))
    .where(and(eq(auditLog.tableName, tableName), eq(auditLog.recordId, recordId)))
    .orderBy(desc(auditLog.at));
}

/** Every document type the agency has defined, in checklist order. Inactive ones stay so old files keep a label. */
export async function listDocumentTypes() {
  const db = await getDb();
  return db.select().from(documentTypes).orderBy(documentTypes.sortOrder, documentTypes.createdAt);
}

/** Every live (not archived) client document, keyed by person, for the Compliance hub's client matrix. */
export async function listLiveClientDocumentsByPerson() {
  const db = await getDb();
  const rows = await db.select().from(clientDocuments).where(isNull(clientDocuments.archivedAt));
  const map = new Map<string, typeof rows>();
  for (const r of rows) map.set(r.personId, [...(map.get(r.personId) ?? []), r]);
  return map;
}

export async function listClientDocuments(personId: string) {
  const db = await getDb();
  return db
    .select({ doc: clientDocuments, uploaderEmail: users.email, uploaderFirst: staff.firstName, uploaderLast: staff.lastName })
    .from(clientDocuments)
    .innerJoin(users, eq(clientDocuments.uploadedBy, users.id))
    .leftJoin(staff, eq(users.staffId, staff.id))
    .where(eq(clientDocuments.personId, personId))
    .orderBy(clientDocuments.category, desc(clientDocuments.effectiveOn), desc(clientDocuments.createdAt));
}

/** Office roles see everyone; caregivers see only people currently assigned to them. */
export async function canViewPerson(user: { role: string; staffId: string | null; abilities?: readonly string[] }, personId: string): Promise<boolean> {
  if (user.abilities ? user.abilities.includes("all_clients") : user.role !== "dsp") return true;
  if (!user.staffId) return false;
  const db = await getDb();
  const [row] = await db.select({ id: assignments.id }).from(assignments).where(and(eq(assignments.staffId, user.staffId), eq(assignments.personId, personId), eq(assignments.active, true))).limit(1);
  return Boolean(row);
}

/* ---------- owner view ---------- */

export interface PeriodLine {
  visitId: string;
  staffId: string;
  staffName: string;
  personId: string;
  personName: string;
  serviceCode: string;
  units: number;
  clockInAt: Date;
  clockOutAt: Date | null;
  minutes: number;
  /** The rates frozen on the visit at completion (Dec 14, 2026); the current ones only if none was taken. */
  unitRate: number;
  payRate: number;
  /** Today's agreement rate and the caregiver's current hourly rate, for comparison only. */
  currentUnitRate: number;
  currentPayRate: number;
  locked: boolean;
  serviceModifiers: string[];
  signed: boolean;
  manual: boolean;
  evvStatus: string;
}

/** Completed visits in a range with the numbers needed to price them: billable revenue and gross pay. */
export async function periodLines(from: Date, to: Date): Promise<PeriodLine[]> {
  const db = await getDb();
  const rows = await db
    .select({
      visitId: visits.id,
      staffId: visits.staffId,
      staffFirst: staff.firstName,
      staffLast: staff.lastName,
      personId: visits.personId,
      personFirst: people.firstName,
      personLast: people.lastName,
      serviceCode: visits.serviceCode,
      units: visits.units,
      clockInAt: visits.clockInAt,
      clockOutAt: visits.clockOutAt,
      unitRate: serviceAgreements.unitRate,
      payRate: staff.payRate,
      unitRateSnapshot: visits.unitRateSnapshot,
      payRateSnapshot: visits.payRateSnapshot,
      ratesLockedAt: visits.ratesLockedAt,
      modifiers: visits.modifiers,
      signed: visits.clientSignedAt,
      manual: visits.manualEntry,
      evvStatus: visits.evvStatus,
    })
    .from(visits)
    .innerJoin(staff, eq(visits.staffId, staff.id))
    .innerJoin(people, eq(visits.personId, people.id))
    .innerJoin(serviceAgreements, eq(visits.serviceAgreementId, serviceAgreements.id))
    .where(and(eq(visits.status, "completed"), gte(visits.clockInAt, from), lte(visits.clockInAt, to)));
  return rows.map((r) => ({
    visitId: r.visitId,
    staffId: r.staffId,
    staffName: `${r.staffFirst} ${r.staffLast}`,
    personId: r.personId,
    personName: `${r.personFirst} ${r.personLast}`,
    serviceCode: r.serviceCode,
    units: r.units,
    clockInAt: r.clockInAt,
    clockOutAt: r.clockOutAt,
    minutes: r.clockOutAt ? Math.round((r.clockOutAt.getTime() - r.clockInAt.getTime()) / 60000) : 0,
    unitRate: Number(r.unitRateSnapshot ?? r.unitRate),
    payRate: Number(r.payRateSnapshot ?? r.payRate),
    currentUnitRate: Number(r.unitRate),
    currentPayRate: Number(r.payRate),
    locked: Boolean(r.ratesLockedAt && r.unitRateSnapshot != null && r.payRateSnapshot != null),
    serviceModifiers: r.modifiers,
    signed: Boolean(r.signed),
    manual: r.manual,
    evvStatus: r.evvStatus,
  }));
}

/** Every agreement with units used, for the authorization health board. */
export async function listAgreementsWithUsage() {
  const db = await getDb();
  const used = db
    .select({ agreementId: visits.serviceAgreementId, used: sum(visits.units).as("used") })
    .from(visits)
    .where(eq(visits.status, "completed"))
    .groupBy(visits.serviceAgreementId)
    .as("used");
  return db
    .select({ agreement: serviceAgreements, personFirst: people.firstName, personLast: people.lastName, unitsUsed: sql<number>`(coalesce(${used.used}, 0) + ${serviceAgreements.priorUnitsUsed})::int` })
    .from(serviceAgreements)
    .innerJoin(people, eq(serviceAgreements.personId, people.id))
    .leftJoin(used, eq(used.agreementId, serviceAgreements.id))
    .where(isNull(serviceAgreements.archivedAt))
    .orderBy(serviceAgreements.endDate);
}

export async function countOpenVisits() {
  const db = await getDb();
  return db.select({ visit: visits, personFirst: people.firstName, personLast: people.lastName, staffFirst: staff.firstName, staffLast: staff.lastName }).from(visits).innerJoin(people, eq(visits.personId, people.id)).innerJoin(staff, eq(visits.staffId, staff.id)).where(eq(visits.status, "in_progress"));
}

/* ---------- service record ---------- */

/** Everything the service-record panel needs for one visit. */
export async function getVisitRecord(id: string) {
  const base = await getVisit(id);
  if (!base) return null;
  const db = await getDb();
  const [questions, responses, meds, admins, program, approver, returnedByName, activeGoals, entries] = await Promise.all([
    db.select({ q: goalQuestions, goal: goals }).from(goalQuestions).innerJoin(goals, eq(goalQuestions.goalId, goals.id)).where(and(eq(goals.personId, base.person.id), eq(goals.status, "active"), eq(goalQuestions.active, true))).orderBy(goals.createdAt, goalQuestions.sortOrder),
    db.select().from(goalResponses).where(eq(goalResponses.visitId, id)),
    db.select().from(medications).where(and(eq(medications.personId, base.person.id), eq(medications.active, true))).orderBy(medications.name),
    db.select().from(medicationAdministrations).where(and(eq(medicationAdministrations.personId, base.person.id), eq(medicationAdministrations.scheduledDate, new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(base.visit.clockInAt)))),
    base.visit.programId ? db.select().from(programs).where(eq(programs.id, base.visit.programId)).limit(1).then((r) => r[0] ?? null) : Promise.resolve(null),
    base.visit.approvedBy ? db.select({ email: users.email }).from(users).where(eq(users.id, base.visit.approvedBy)).limit(1).then((r) => r[0]?.email ?? null) : Promise.resolve(null),
    base.visit.returnedBy ? db.select({ name: sql<string>`coalesce(${staff.firstName} || ' ' || ${staff.lastName}, ${users.email})` }).from(users).leftJoin(staff, eq(users.staffId, staff.id)).where(eq(users.id, base.visit.returnedBy)).limit(1).then((r) => r[0]?.name ?? null) : Promise.resolve(null),
    // The outcomes a caregiver can mark as addressed on this note, and what this note already logged.
    db.select({ id: goals.id, title: goals.title, outcome: goals.outcome, supports: goals.supports }).from(goals).where(and(eq(goals.personId, base.person.id), eq(goals.status, "active"))).orderBy(goals.createdAt),
    db.select().from(schema.goalEntries).where(eq(schema.goalEntries.visitId, id)),
  ]);
  const addenda = await db.select({ id: schema.noteAddenda.id, body: schema.noteAddenda.body, createdAt: schema.noteAddenda.createdAt, name: sql<string>`coalesce(${staff.firstName} || ' ' || ${staff.lastName}, ${users.email})` })
    .from(schema.noteAddenda).innerJoin(users, eq(schema.noteAddenda.authorId, users.id)).leftJoin(staff, eq(users.staffId, staff.id))
    .where(eq(schema.noteAddenda.visitId, id)).orderBy(schema.noteAddenda.createdAt);
  return { ...base, questions, responses, meds, admins, program, approverEmail: approver, returnedByName, activeGoals, entries, addenda };
}

/* ---------- life plan ---------- */

export async function listGoalsWithStats(personId: string, from: Date, to: Date) {
  const db = await getDb();
  const gs = await db.select().from(goals).where(eq(goals.personId, personId)).orderBy(desc(goals.status), goals.createdAt);
  if (gs.length === 0) return [];
  const qs = await db.select().from(goalQuestions).where(sql`${goalQuestions.goalId} in ${gs.map((g) => g.id)}`).orderBy(goalQuestions.sortOrder);
  const reviews = await db.select({ review: schema.goalReviews, email: users.email, first: staff.firstName, last: staff.lastName }).from(schema.goalReviews).leftJoin(users, eq(schema.goalReviews.reviewedBy, users.id)).leftJoin(staff, eq(users.staffId, staff.id)).where(sql`${schema.goalReviews.goalId} in ${gs.map((g) => g.id)}`).orderBy(desc(schema.goalReviews.reviewedAt));
  // The log under each outcome: every visit that addressed it (newest first) and hand-written entries.
  const entries = await db
    .select({ e: schema.goalEntries, visitAt: visits.clockInAt, visitStaffFirst: staff.firstName, visitStaffLast: staff.lastName, byEmail: users.email })
    .from(schema.goalEntries)
    .leftJoin(visits, eq(schema.goalEntries.visitId, visits.id))
    .leftJoin(staff, eq(visits.staffId, staff.id))
    .leftJoin(users, eq(schema.goalEntries.recordedBy, users.id))
    .where(sql`${schema.goalEntries.goalId} in ${gs.map((g) => g.id)}`)
    .orderBy(desc(schema.goalEntries.recordedAt));
  const authors = await db.select({ userId: users.id, first: staff.firstName, last: staff.lastName, email: users.email }).from(users).leftJoin(staff, eq(users.staffId, staff.id)).where(sql`${users.id} in ${[...new Set(entries.map((e) => e.e.recordedBy).filter(Boolean))].concat(["00000000-0000-0000-0000-000000000000"])}`);
  const authorName = (id: string | null) => { const a = authors.find((x) => x.userId === id); return a ? (a.first ? `${a.first} ${a.last}` : a.email) : "—"; };
  const rs = qs.length
    ? await db
        .select({ questionId: goalResponses.questionId, response: goalResponses.response, at: visits.clockInAt })
        .from(goalResponses)
        .innerJoin(visits, eq(goalResponses.visitId, visits.id))
        .where(and(sql`${goalResponses.questionId} in ${qs.map((q) => q.id)}`, gte(visits.clockInAt, from), lte(visits.clockInAt, to)))
    : [];
  return gs.map((g) => ({
    goal: g,
    reviews: reviews.filter((r) => r.review.goalId === g.id).map((r) => ({ ...r.review, by: r.first ? `${r.first} ${r.last}` : (r.email ?? "—") })),
    entries: entries.filter((x) => x.e.goalId === g.id).map((x) => ({
      id: x.e.id,
      visitId: x.e.visitId,
      at: x.visitAt ?? x.e.recordedAt,
      by: x.e.visitId ? (x.visitStaffFirst ? `${x.visitStaffFirst} ${x.visitStaffLast}` : authorName(x.e.recordedBy)) : authorName(x.e.recordedBy),
      body: x.e.body,
    })),
    questions: qs.filter((q) => q.goalId === g.id).map((q) => {
      const mine = rs.filter((r) => r.questionId === q.id);
      const tally = (from: number, until: number) => { const w = mine.filter((r) => r.at.getTime() >= from && r.at.getTime() < until); return { yes: w.filter((r) => r.response === "yes").length, no: w.filter((r) => r.response === "no").length }; };
      const end = to.getTime(), month = 30 * 86_400_000;
      return { question: q, yes: mine.filter((r) => r.response === "yes").length, no: mine.filter((r) => r.response === "no").length, na: mine.filter((r) => r.response === "na").length, thisMonth: tally(end - month, end + 1), lastMonth: tally(end - 2 * month, end - month) };
    }),
  }));
}

/* ---------- scheduling ---------- */

export async function listShifts(from: Date, to: Date, f: { staffId?: string; personId?: string } = {}) {
  const db = await getDb();
  const where = [gte(shifts.startAt, from), lte(shifts.startAt, to), f.staffId ? eq(shifts.staffId, f.staffId) : undefined, f.personId ? eq(shifts.personId, f.personId) : undefined].filter(Boolean);
  return db
    .select({
      shift: shifts, personFirst: people.firstName, personLast: people.lastName, staffFirst: staff.firstName, staffLast: staff.lastName, serviceCode: serviceAgreements.serviceCode, modifiers: serviceAgreements.modifiers,
      // The note a completed shift produced, so the schedule can open it in place (Sept 28, 2026).
      // Matched by the shift link when clock-in recorded one, else by the same client, caregiver and a clock-in within two hours of the start (notes entered by hand, and older data, carry no link).
      visitId: sql<string | null>`(select ${visits.id} from ${visits} where ${visits.status} <> 'void' and (${visits.shiftId} = ${shifts.id} or (${visits.personId} = ${shifts.personId} and ${visits.staffId} = ${shifts.staffId} and ${visits.clockInAt} between ${shifts.startAt} - interval '2 hours' and ${shifts.startAt} + interval '2 hours')) order by (${visits.shiftId} = ${shifts.id}) desc, ${visits.clockInAt} desc limit 1)`,
    })
    .from(shifts)
    .innerJoin(people, eq(shifts.personId, people.id))
    .innerJoin(staff, eq(shifts.staffId, staff.id))
    .innerJoin(serviceAgreements, eq(shifts.serviceAgreementId, serviceAgreements.id))
    .where(and(...where))
    .orderBy(shifts.startAt);
}

export async function getShift(id: string) {
  const db = await getDb();
  const [row] = await db
    .select({ shift: shifts, person: people, staff, agreement: serviceAgreements })
    .from(shifts)
    .innerJoin(people, eq(shifts.personId, people.id))
    .innerJoin(staff, eq(shifts.staffId, staff.id))
    .innerJoin(serviceAgreements, eq(shifts.serviceAgreementId, serviceAgreements.id))
    .where(eq(shifts.id, id))
    .limit(1);
  if (!row) return null;
  const [visit] = await db.select().from(visits).where(eq(visits.shiftId, id)).limit(1);
  return { ...row, visit: visit ?? null };
}

/** The scheduled shift a clock-in most plausibly fulfils: same staff and person, starting within 2 hours of now. */
export async function findShiftForClockIn(staffId: string, personId: string, at: Date) {
  const db = await getDb();
  const lo = new Date(at.getTime() - 2 * 3_600_000), hi = new Date(at.getTime() + 2 * 3_600_000);
  const [row] = await db.select().from(shifts).where(and(eq(shifts.staffId, staffId), eq(shifts.personId, personId), eq(shifts.status, "scheduled"), gte(shifts.startAt, lo), lte(shifts.startAt, hi))).orderBy(shifts.startAt).limit(1);
  return row ?? null;
}

/* ---------- medications ---------- */

export async function listMedications(personId: string, activeOnly = false) {
  const db = await getDb();
  return db.select().from(medications).where(activeOnly ? and(eq(medications.personId, personId), eq(medications.active, true)) : eq(medications.personId, personId)).orderBy(desc(medications.active), medications.name);
}

/** Administrations in a date range, each with the initials of whoever recorded it (the paper MAR shows initials in every cell). */
export async function listMedAdmins(personId: string, fromDate: string, toDate: string) {
  const db = await getDb();
  const rows = await db.select({ a: medicationAdministrations, first: staff.firstName, last: staff.lastName, email: users.email })
    .from(medicationAdministrations)
    .leftJoin(users, eq(medicationAdministrations.recordedBy, users.id))
    .leftJoin(staff, eq(users.staffId, staff.id))
    .where(and(eq(medicationAdministrations.personId, personId), gte(medicationAdministrations.scheduledDate, fromDate), lte(medicationAdministrations.scheduledDate, toDate)));
  return rows.map((r) => ({ ...r.a, by: r.first ? `${r.first[0] ?? ""}${r.last?.[0] ?? ""}`.toUpperCase() : (r.email?.[0] ?? "?").toUpperCase(), byName: r.first ? `${r.first} ${r.last}` : (r.email ?? "") }));
}

/** The agency's role overrides (Settings → Roles). */
export async function listRoleAbilities() {
  const db = await getDb();
  return db.select({ role: schema.roleAbilities.role, ability: schema.roleAbilities.ability, allowed: schema.roleAbilities.allowed }).from(schema.roleAbilities);
}

/* ---------- client feed ---------- */

export type FeedEvent =
  | { kind: "visit"; at: Date; id: string; staff: string; service: string; modifiers: string[]; units: number; minutes: number | null; status: string; note: string | null; interaction: string | null; skills: string[]; signed: boolean; staffSigned: boolean; approved: boolean; manual: boolean; goalYes: number; goalNo: number }
  | { kind: "med"; at: Date; id: string; name: string; dose: string; time: string; status: string; note: string | null; by: string | null }
  | { kind: "shift"; at: Date; id: string; staff: string; service: string; status: string }
  | { kind: "document"; at: Date; id: string; title: string; category: string; by: string }
  | { kind: "agreement"; at: Date; id: string; number: string; service: string; modifiers: string[]; units: number; status: string }
  | { kind: "goal"; at: Date; id: string; title: string; status: string };

/** Everything that happened to a person in a window, newest first. */
export async function personFeed(personId: string, from: Date, to: Date): Promise<FeedEvent[]> {
  const db = await getDb();
  const fromDate = from.toISOString().slice(0, 10), toDate = to.toISOString().slice(0, 10);
  const [vs, resp, meds, shs, docs, ags, gs] = await Promise.all([
    db.select({ v: visits, staffFirst: staff.firstName, staffLast: staff.lastName }).from(visits).innerJoin(staff, eq(visits.staffId, staff.id)).where(and(eq(visits.personId, personId), gte(visits.clockInAt, from), lte(visits.clockInAt, to))),
    db.select({ visitId: goalResponses.visitId, response: goalResponses.response }).from(goalResponses).innerJoin(visits, eq(goalResponses.visitId, visits.id)).where(and(eq(visits.personId, personId), gte(visits.clockInAt, from), lte(visits.clockInAt, to))),
    db.select({ a: medicationAdministrations, name: medications.name, dose: medications.dose, first: staff.firstName, last: staff.lastName }).from(medicationAdministrations).innerJoin(medications, eq(medicationAdministrations.medicationId, medications.id)).leftJoin(staff, eq(medicationAdministrations.staffId, staff.id)).where(and(eq(medicationAdministrations.personId, personId), gte(medicationAdministrations.scheduledDate, fromDate), lte(medicationAdministrations.scheduledDate, toDate))),
    db.select({ s: shifts, first: staff.firstName, last: staff.lastName, code: serviceAgreements.serviceCode, mods: serviceAgreements.modifiers }).from(shifts).innerJoin(staff, eq(shifts.staffId, staff.id)).innerJoin(serviceAgreements, eq(shifts.serviceAgreementId, serviceAgreements.id)).where(and(eq(shifts.personId, personId), gte(shifts.startAt, from), lte(shifts.startAt, to), sql`${shifts.status} in ('missed', 'cancelled')`)),
    db.select({ d: clientDocuments, by: users.email }).from(clientDocuments).innerJoin(users, eq(clientDocuments.uploadedBy, users.id)).where(and(eq(clientDocuments.personId, personId), gte(clientDocuments.createdAt, from), lte(clientDocuments.createdAt, to))),
    db.select().from(serviceAgreements).where(and(eq(serviceAgreements.personId, personId), gte(serviceAgreements.createdAt, from), lte(serviceAgreements.createdAt, to))),
    db.select().from(goals).where(and(eq(goals.personId, personId), gte(goals.createdAt, from), lte(goals.createdAt, to))),
  ]);
  const yes = new Map<string, number>(), no = new Map<string, number>();
  for (const r of resp) { if (r.response === "yes") yes.set(r.visitId, (yes.get(r.visitId) ?? 0) + 1); if (r.response === "no") no.set(r.visitId, (no.get(r.visitId) ?? 0) + 1); }
  const events: FeedEvent[] = [
    ...vs.map(({ v, staffFirst, staffLast }): FeedEvent => ({ kind: "visit", at: v.clockInAt, id: v.id, staff: `${staffFirst} ${staffLast}`, service: v.serviceCode, modifiers: v.modifiers, units: v.units, minutes: v.clockOutAt ? Math.round((v.clockOutAt.getTime() - v.clockInAt.getTime()) / 60000) : null, status: v.status, note: v.shiftNote, interaction: v.interactionLevel, skills: v.skills, signed: Boolean(v.clientSignedAt), staffSigned: Boolean(v.staffSignedAt), approved: Boolean(v.approvedAt), manual: v.manualEntry, goalYes: yes.get(v.id) ?? 0, goalNo: no.get(v.id) ?? 0 })),
    ...meds.map(({ a, name, dose, first, last }): FeedEvent => ({ kind: "med", at: a.givenAt ?? new Date(`${a.scheduledDate}T${a.scheduledTime}:00-05:00`), id: a.id, name, dose, time: a.scheduledTime, status: a.status, note: a.note, by: first ? `${first} ${last}` : null })),
    ...shs.map(({ s, first, last, code, mods }): FeedEvent => ({ kind: "shift", at: s.startAt, id: s.id, staff: `${first} ${last}`, service: code, status: s.status, ...(mods.length ? {} : {}) })),
    ...docs.map(({ d, by }): FeedEvent => ({ kind: "document", at: d.createdAt, id: d.id, title: d.title, category: d.category, by })),
    ...ags.map((a): FeedEvent => ({ kind: "agreement", at: a.createdAt, id: a.id, number: a.agreementNumber, service: a.serviceCode, modifiers: a.modifiers, units: a.authorizedUnits, status: a.status })),
    ...gs.map((g): FeedEvent => ({ kind: "goal", at: g.createdAt, id: g.id, title: g.title, status: g.status })),
  ];
  return events.sort((a, b) => b.at.getTime() - a.at.getTime());
}

/** Office review queue for the current pay period. */

export async function goalCountsForVisits(visitIds: string[]) {
  const db = await getDb();
  const rows = visitIds.length ? await db.select({ visitId: goalResponses.visitId, response: goalResponses.response }).from(goalResponses).where(sql`${goalResponses.visitId} in ${visitIds}`) : [];
  const map = new Map<string, { yes: number; no: number }>();
  for (const r of rows) { const m = map.get(r.visitId) ?? { yes: 0, no: 0 }; if (r.response === "yes") m.yes++; if (r.response === "no") m.no++; map.set(r.visitId, m); }
  return map;
}

/** Note saves for a person: who, when, and where. */
export async function countNotes(personId: string) {
  const db = await getDb();
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(visits).where(and(eq(visits.personId, personId), sql`${visits.shiftNote} is not null`));
  return row?.n ?? 0;
}

export async function listNoteEvents(personId: string) {
  const db = await getDb();
  const rows = await db
    .select({ visitId: visits.id, visitAt: visits.clockInAt, savedAt: visits.noteSavedAt, lat: visits.noteSavedLat, lng: visits.noteSavedLng, by: sql<string | null>`coalesce(${staff.firstName} || ' ' || ${staff.lastName}, ${users.email})`, edits: sql<number>`(select count(*) from ${visitEdits} where ${visitEdits.visitId} = ${visits.id})::int` })
    .from(visits)
    .leftJoin(users, eq(visits.noteSavedBy, users.id))
    .leftJoin(staff, eq(users.staffId, staff.id))
    .where(and(eq(visits.personId, personId), sql`${visits.shiftNote} is not null`))
    .orderBy(desc(visits.noteSavedAt), desc(visits.clockInAt))
    .limit(300);
  return rows;
}

/* ---------- notes export ---------- */

/** Everything the printed service note needs beyond the visit row, fetched in a handful of queries for many visits at once. */
export interface NoteOutcomeRow { goal: string; method: string | null; status: string; text: string }
export interface NoteQuestionRow { goal: string; prompt: string; response: string }
export interface NoteMedRow { name: string; dose: string; route: string; time: string; status: string; note: string | null }

export async function notesDetailForVisits(personId: string, visitIds: string[], dates: string[]) {
  const db = await getDb();
  if (visitIds.length === 0) return { plan: new Map<string, NoteOutcomeRow[]>(), responses: new Map<string, NoteQuestionRow[]>(), admins: new Map<string, NoteMedRow[]>(), edits: new Map<string, number>(), postSignEdits: new Map<string, number>(), approvers: new Map<string, string>(), countersigners: new Map<string, string>() };
  const [resp, adm, ed, appr, counter] = await Promise.all([
    db.select({ visitId: goalResponses.visitId, response: goalResponses.response, prompt: goalQuestions.prompt, sortOrder: goalQuestions.sortOrder, goal: goals.title })
      .from(goalResponses).innerJoin(goalQuestions, eq(goalResponses.questionId, goalQuestions.id)).innerJoin(goals, eq(goalQuestions.goalId, goals.id))
      .where(inArray(goalResponses.visitId, visitIds)).orderBy(goals.createdAt, goalQuestions.sortOrder),
    dates.length
      ? db.select({ date: medicationAdministrations.scheduledDate, time: medicationAdministrations.scheduledTime, status: medicationAdministrations.status, note: medicationAdministrations.note, name: medications.name, dose: medications.dose, route: medications.route })
          .from(medicationAdministrations).innerJoin(medications, eq(medicationAdministrations.medicationId, medications.id))
          .where(and(eq(medicationAdministrations.personId, personId), inArray(medicationAdministrations.scheduledDate, dates))).orderBy(medicationAdministrations.scheduledTime)
      : Promise.resolve([] as { date: string; time: string; status: string; note: string | null; name: string; dose: string; route: string }[]),
    db.select({ visitId: visitEdits.visitId, at: visitEdits.editedAt, signed: visits.staffSignedAt }).from(visitEdits).innerJoin(visits, eq(visitEdits.visitId, visits.id)).where(inArray(visitEdits.visitId, visitIds)),
    db.select({ visitId: visits.id, name: sql<string>`coalesce(${staff.firstName} || ' ' || ${staff.lastName}, ${users.email})` })
      .from(visits).innerJoin(users, eq(visits.approvedBy, users.id)).leftJoin(staff, eq(users.staffId, staff.id)).where(inArray(visits.id, visitIds)),
    db.select({ visitId: visits.id, name: sql<string>`coalesce(${staff.firstName} || ' ' || ${staff.lastName}, ${users.email})` })
      .from(visits).innerJoin(users, eq(visits.manualEvidenceBy, users.id)).leftJoin(staff, eq(users.staffId, staff.id)).where(inArray(visits.id, visitIds)),
  ]);
  const addressed = await db.select({ visitId: schema.goalEntries.visitId, body: schema.goalEntries.body, goal: goals.title, method: goals.supports })
    .from(schema.goalEntries).innerJoin(goals, eq(schema.goalEntries.goalId, goals.id))
    .where(inArray(schema.goalEntries.visitId, visitIds)).orderBy(goals.createdAt);
  // An outcome the visit addressed: its plan method, the status the caregiver chose, and their own words.
  const plan = new Map<string, NoteOutcomeRow[]>();
  for (const a of addressed) {
    if (!a.visitId) continue;
    const m = /^(Met|Partial|Not met|N\/A):\s*([\s\S]*)$/.exec(a.body?.trim() ?? "");
    plan.set(a.visitId, [...(plan.get(a.visitId) ?? []), { goal: a.goal, method: a.method, status: m?.[1] ?? "", text: (m ? m[2] : a.body ?? "").trim() || "Worked on during this visit." }]);
  }
  const responses = new Map<string, NoteQuestionRow[]>();
  for (const r of resp) responses.set(r.visitId, [...(responses.get(r.visitId) ?? []), { goal: r.goal, prompt: r.prompt, response: r.response }]);
  const admins = new Map<string, NoteMedRow[]>();
  for (const a of adm) admins.set(a.date, [...(admins.get(a.date) ?? []), { name: a.name, dose: a.dose, route: a.route, time: a.time, status: a.status, note: a.note }]);
  const edits = new Map<string, number>(), postSignEdits = new Map<string, number>();
  for (const e of ed) { edits.set(e.visitId, (edits.get(e.visitId) ?? 0) + 1); if (e.signed && e.at > e.signed) postSignEdits.set(e.visitId, (postSignEdits.get(e.visitId) ?? 0) + 1); }
  return { plan, responses, admins, edits, postSignEdits, approvers: new Map(appr.map((a) => [a.visitId, a.name])), countersigners: new Map(counter.map((a) => [a.visitId, a.name])) };
}

/** A staff member's documents, newest first, with the credential each one is attached to. */
export async function listStaffDocuments(staffId: string) {
  const db = await getDb();
  return db.select().from(schema.staffDocuments).where(eq(schema.staffDocuments.staffId, staffId)).orderBy(desc(schema.staffDocuments.createdAt));
}

export async function listStaffAvailability(staffId: string) {
  const db = await getDb();
  return db.select().from(schema.staffAvailability).where(eq(schema.staffAvailability.staffId, staffId)).orderBy(schema.staffAvailability.weekday);
}

/** Every caregiver's week in one read, for the schedule's Team view. */
export async function listAllStaffAvailability() {
  const db = await getDb();
  return db.select().from(schema.staffAvailability).orderBy(schema.staffAvailability.weekday);
}

/**
 * Full-text-ish search over the documents' text layers (and titles), both sides of the visit.
 * ILIKE over a capped column is enough at an agency's scale; a snippet around the first hit is
 * cut here so the results page can show why a file matched.
 */
export async function searchDocumentText(q: string, limit = 20) {
  const db = await getDb();
  const needle = `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
  const [client, staffDocs] = await Promise.all([
    db.select({ id: clientDocuments.id, title: clientDocuments.title, fileName: clientDocuments.fileName, text: clientDocuments.extractedText, summary: clientDocuments.extractionSummary, ownerId: clientDocuments.personId, first: people.firstName, last: people.lastName })
      .from(clientDocuments).innerJoin(people, eq(clientDocuments.personId, people.id))
      .where(or(ilike(clientDocuments.extractedText, needle), ilike(clientDocuments.title, needle))).orderBy(desc(clientDocuments.createdAt)).limit(limit),
    db.select({ id: schema.staffDocuments.id, title: schema.staffDocuments.title, fileName: schema.staffDocuments.fileName, text: schema.staffDocuments.extractedText, summary: schema.staffDocuments.extractionSummary, ownerId: schema.staffDocuments.staffId, first: staff.firstName, last: staff.lastName })
      .from(schema.staffDocuments).innerJoin(staff, eq(schema.staffDocuments.staffId, staff.id))
      .where(or(ilike(schema.staffDocuments.extractedText, needle), ilike(schema.staffDocuments.title, needle))).orderBy(desc(schema.staffDocuments.createdAt)).limit(limit),
  ]);
  const snippet = (text: string | null) => {
    if (!text) return null;
    const i = text.toLowerCase().indexOf(q.toLowerCase());
    if (i < 0) return null;
    const from = Math.max(0, i - 60), to = Math.min(text.length, i + q.length + 90);
    return `${from > 0 ? "…" : ""}${text.slice(from, to).replace(/\s+/g, " ")}${to < text.length ? "…" : ""}`;
  };
  return [
    ...client.map((d) => ({ kind: "client" as const, id: d.id, title: d.title, fileName: d.fileName, summary: d.summary, snippet: snippet(d.text), ownerId: d.ownerId, owner: `${d.first} ${d.last}`, href: `/clients/${d.ownerId}?tab=files` })),
    ...staffDocs.map((d) => ({ kind: "staff" as const, id: d.id, title: d.title, fileName: d.fileName, summary: d.summary, snippet: snippet(d.text), ownerId: d.ownerId, owner: `${d.first} ${d.last}`, href: `/staff/${d.ownerId}?tab=compliance` })),
  ];
}

/** Everyone who has ever recorded a visit with this person, for the Sessions staff filter. Former caregivers stay listed so their notes remain findable. */
export async function listVisitStaffForPerson(personId: string) {
  const db = await getDb();
  return db
    .selectDistinct({ id: staff.id, firstName: staff.firstName, lastName: staff.lastName })
    .from(visits)
    .innerJoin(staff, eq(visits.staffId, staff.id))
    .where(eq(visits.personId, personId))
    .orderBy(staff.lastName, staff.firstName);
}

/** The last few sign-ins for one login, newest first, from the audit log. */
export async function listRecentLogins(userId: string, limit = 3) {
  const db = await getDb();
  return db.select({ at: schema.auditLog.at }).from(schema.auditLog).where(and(eq(schema.auditLog.actorUserId, userId), eq(schema.auditLog.action, "login"))).orderBy(desc(schema.auditLog.at)).limit(limit);
}

/** Login ids for these staff records (only active logins), so a care-team row can open a direct message. */
export async function userIdsForStaff(staffIds: string[]): Promise<Map<string, string>> {
  if (staffIds.length === 0) return new Map();
  const db = await getDb();
  const rows = await db.select({ id: users.id, staffId: users.staffId }).from(users).where(and(inArray(users.staffId, staffIds), eq(users.active, true)));
  return new Map(rows.filter((r) => r.staffId).map((r) => [r.staffId as string, r.id]));
}

/** The client's own Messages channel (one per client), for "Message care team". */
export async function clientChannelId(personId: string): Promise<string | null> {
  const db = await getDb();
  const [row] = await db.select({ id: schema.chatChannels.id }).from(schema.chatChannels).where(eq(schema.chatChannels.personId, personId)).limit(1);
  return row?.id ?? null;
}

/** Every active caregiver-client pairing with its orientation date, for the schedule's Point & Ask suggestions. */
export async function listActiveAssignmentPairs() {
  const db = await getDb();
  return db
    .select({ staffId: assignments.staffId, personId: assignments.personId, orientedOn: assignments.orientedOn })
    .from(assignments)
    .where(eq(assignments.active, true));
}

/**
 * The chart's tab badges in one round trip, so a tab's own lists load only when that tab is open
 * (Dec 12, 2026): active outcomes, active medications, and documents not archived.
 */
export async function chartTabCounts(personId: string): Promise<{ goals: number; meds: number; docs: number }> {
  const db = await getDb();
  const n = sql<number>`count(*)::int`;
  const [[g], [m], [d]] = await Promise.all([
    db.select({ n }).from(goals).where(and(eq(goals.personId, personId), eq(goals.status, "active"))),
    db.select({ n }).from(medications).where(and(eq(medications.personId, personId), eq(medications.active, true))),
    db.select({ n }).from(clientDocuments).where(and(eq(clientDocuments.personId, personId), isNull(clientDocuments.archivedAt))),
  ]);
  return { goals: g?.n ?? 0, meds: m?.n ?? 0, docs: d?.n ?? 0 };
}

/**
 * Login readiness for every staff record in one read (Team list, Dec 12, 2026): whether a login
 * exists, whether it is turned on, and when it last signed in (the audit log's `login` events).
 * A staff record with several logins reports the active one, then the most recent sign-in.
 */
export async function listStaffLoginSummary(): Promise<Map<string, { hasLogin: boolean; active: boolean; lastLoginAt: Date | null }>> {
  const db = await getDb();
  const last = db
    .select({ userId: auditLog.actorUserId, at: sql<Date | null>`max(${auditLog.at})`.as("last_at") })
    .from(auditLog)
    .where(eq(auditLog.action, "login"))
    .groupBy(auditLog.actorUserId)
    .as("last_login");
  const rows = await db
    .select({ staffId: users.staffId, active: users.active, lastAt: last.at })
    .from(users)
    .leftJoin(last, eq(last.userId, users.id))
    .where(isNotNull(users.staffId));
  const out = new Map<string, { hasLogin: boolean; active: boolean; lastLoginAt: Date | null }>();
  for (const r of rows) {
    if (!r.staffId) continue;
    const at = r.lastAt ? new Date(r.lastAt) : null;
    const cur = out.get(r.staffId);
    if (!cur) { out.set(r.staffId, { hasLogin: true, active: r.active, lastLoginAt: at }); continue; }
    const active = cur.active || r.active;
    const lastLoginAt = !cur.lastLoginAt ? at : at && at > cur.lastLoginAt ? at : cur.lastLoginAt;
    out.set(r.staffId, { hasLogin: true, active, lastLoginAt });
  }
  return out;
}

/** Current agreements for several clients in one read (replaces a per-client `listAgreementsForPerson` loop). */
export async function listActiveAgreementServicesForPeople(personIds: string[]) {
  if (personIds.length === 0) return [];
  const db = await getDb();
  return db
    .select({ personId: serviceAgreements.personId, serviceCode: serviceAgreements.serviceCode, modifiers: serviceAgreements.modifiers })
    .from(serviceAgreements)
    .where(and(inArray(serviceAgreements.personId, [...new Set(personIds)]), eq(serviceAgreements.status, "active"), isNull(serviceAgreements.archivedAt)))
    .orderBy(desc(serviceAgreements.startDate));
}

/** Units left on each authorization (authorized minus completed visits' units), for the schedule's burn pill. */
export async function agreementUnitsLeft(agreementIds: string[]): Promise<Map<string, number>> {
  const ids = [...new Set(agreementIds)];
  if (!ids.length) return new Map();
  const db = await getDb();
  const { serviceAgreements, visits } = schema;
  const rows = await db
    .select({ id: serviceAgreements.id, authorized: serviceAgreements.authorizedUnits, used: sql<number>`coalesce(sum(${visits.units}) filter (where ${visits.status} = 'completed'), 0)::int` })
    .from(serviceAgreements)
    .leftJoin(visits, eq(visits.serviceAgreementId, serviceAgreements.id))
    .where(inArray(serviceAgreements.id, ids))
    .groupBy(serviceAgreements.id, serviceAgreements.authorizedUnits);
  return new Map(rows.map((r) => [r.id, r.authorized - Number(r.used)]));
}

/** Open, unexpired first-to-claim offers by shift: how many caregivers each went to. */
export async function openShiftOffers(shiftIds: string[]): Promise<Map<string, number>> {
  if (!shiftIds.length) return new Map();
  const db = await getDb();
  const { shiftOffers } = schema;
  const rows = await db.select({ shiftId: shiftOffers.shiftId, ids: shiftOffers.offeredStaffIds }).from(shiftOffers)
    .where(and(inArray(shiftOffers.shiftId, shiftIds), eq(shiftOffers.status, "open"), sql`${shiftOffers.expiresAt} > now()`));
  return new Map(rows.map((r) => [r.shiftId, r.ids.length]));
}
