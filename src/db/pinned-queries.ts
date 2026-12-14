import "server-only";
import { and, desc, eq, or } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { getPerson, getStaff, listAgreementsForPerson, listCredentials, listShifts, listStaffDocuments } from "@/db/queries";
import { attentionItems } from "@/lib/attention";
import { authorizationPace } from "@/lib/auth-pace";
import { buildPersonnelFile } from "@/lib/personnel-file";
import { areaLabel, snippet, type PinnedSnapshot } from "@/lib/pinned";
import { fullName } from "@/lib/format";
import { billableLines } from "@/billing/claims";
import { complianceSummary } from "@/evv/reporting";
import { makeCtx } from "@/evv/context";
import { externalEvvmsid } from "@/evv/outbound";

type Snap<T extends PinnedSnapshot["type"]> = Extract<PinnedSnapshot, { type: T }>;

const TZ = "America/Chicago";
const chicagoDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

/** The personnel-file items a coordinator cross-checks before booking a shift. */
const KEY_CREDENTIALS = ["background_study_results", "annual_training", "medication_admin", "orientation"];

/**
 * The client card: identity, live authorization runway, active outcomes, the coverage in force and
 * open alerts. The caller has already checked `canViewPerson`.
 */
export async function pinnedClient(id: string, today = chicagoDay(new Date())): Promise<Snap<"client"> | null> {
  const person = await getPerson(id);
  if (!person) return null;
  const db = await getDb();
  const [agreements, goals, funding, alerts] = await Promise.all([
    listAgreementsForPerson(id),
    db.select({ id: schema.goals.id, title: schema.goals.title, category: schema.goals.category }).from(schema.goals)
      .where(and(eq(schema.goals.personId, id), eq(schema.goals.status, "active"))).orderBy(schema.goals.createdAt),
    db.select().from(schema.clientFundingSources).where(eq(schema.clientFundingSources.personId, id)),
    attentionItems().catch(() => []),
  ]);
  const inForce = funding
    .filter((f) => f.startDate <= today && (!f.endDate || f.endDate >= today))
    .sort((a, b) => (a.priority === "primary" ? -1 : 0) - (b.priority === "primary" ? -1 : 0))[0] ?? null;
  return {
    type: "client", id, title: fullName(person), href: `/clients/${id}`,
    status: person.status, pmi: person.pmi, dob: person.dob ?? null, waiver: person.waiverProgram ?? null, county: person.county ?? null,
    agreements: agreements
      .filter((a) => !a.agreement.archivedAt && a.agreement.status === "active")
      .map(({ agreement: a, unitsUsed }) => {
        const p = authorizationPace({ startDate: a.startDate, endDate: a.endDate, authorizedUnits: a.authorizedUnits, unitsUsed }, today);
        return { id: a.id, agreementNumber: a.agreementNumber, code: [a.serviceCode, ...a.modifiers].join(" "), endDate: a.endDate, authorizedUnits: a.authorizedUnits, unitsLeft: p.unitsLeft, used: p.used, elapsed: p.elapsed, paceTone: p.tone, paceLabel: p.label };
      }),
    goals: goals.map((g) => ({ id: g.id, title: g.title, area: areaLabel(g.category) })),
    coverage: inForce ? { payer: inForce.payer, memberId: inForce.memberId, waiver: inForce.waiver } : null,
    alerts: alerts.filter((a) => a.href.includes(id)).slice(0, 6).map((a) => ({ title: a.title, detail: a.detail, href: a.href, severity: a.severity })),
  };
}

/** The caregiver card: credentials that gate scheduling, this month's EVV rate and today's shifts. */
export async function pinnedStaff(id: string, orgId: string, actorUserId: string, now = new Date()): Promise<Snap<"staff"> | null> {
  const s = await getStaff(id);
  if (!s) return null;
  const today = chicagoDay(now);
  const monthStart = `${today.slice(0, 7)}-01`;
  const dayStart = new Date(`${today}T00:00:00-06:00`), dayEnd = new Date(dayStart.getTime() + 30 * 3_600_000);
  const db = await getDb();
  const [credentials, documents, shifts, evv] = await Promise.all([
    listCredentials(id),
    listStaffDocuments(id),
    listShifts(dayStart, dayEnd, { staffId: id }),
    complianceSummary(makeCtx(db, orgId, actorUserId), monthStart, today).catch(() => null),
  ]);
  const items = buildPersonnelFile(s.hireDate, credentials, documents, today);
  const flagged = (st: string) => st === "overdue" || st === "due_soon" || st === "missing" || st === "undocumented" || st === "pending";
  const picked = items.filter((i) => KEY_CREDENTIALS.includes(i.key) || (i.required && flagged(i.status)));
  const mine = evv?.byCaregiver.find((c) => c.staffId === id) ?? null;
  return {
    type: "staff", id, title: `${s.firstName} ${s.lastName}`, href: `/staff/${id}`,
    active: s.active, jobTitle: s.title, renderingId: s.npi ? `NPI ${s.npi}` : s.umpi ? `UMPI ${s.umpi}` : null,
    credentials: picked.map((i) => ({ key: i.key, label: i.key === "background_study_results" ? "NETStudy 2.0 clearance" : i.key === "medication_admin" ? "Medication admin cert" : i.label, status: i.status, due: i.due })),
    openItems: items.filter((i) => i.required && flagged(i.status)).length,
    evvPercent: mine?.percent ?? null, evvVisits: mine?.required ?? 0,
    evvMonth: new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" }).format(new Date(`${monthStart}T12:00:00Z`)),
    shifts: shifts.map((r) => ({ id: r.shift.id, startAt: r.shift.startAt.toISOString(), endAt: r.shift.endAt.toISOString(), client: `${r.personFirst} ${r.personLast.slice(0, 1)}.`, code: [r.serviceCode, ...r.modifiers].join(" "), status: r.shift.status })),
  };
}

/**
 * The visit card. `id` is the note's id, or the EVV visit's (they are the same when the clock wrote
 * both). Returns the person id so the route can ask `canViewPerson` before answering.
 */
export async function pinnedVisit(id: string, orgId: string): Promise<Snap<"visit"> | null> {
  const db = await getDb();
  const [evv] = await db.select().from(schema.evvVisits).where(or(eq(schema.evvVisits.id, id), eq(schema.evvVisits.visitId, id))).orderBy(desc(schema.evvVisits.version)).limit(1);
  const noteId = evv?.visitId ?? id;
  const [row] = await db.select({ visit: schema.visits, person: schema.people, staff: schema.staff }).from(schema.visits)
    .innerJoin(schema.people, eq(schema.visits.personId, schema.people.id))
    .innerJoin(schema.staff, eq(schema.visits.staffId, schema.staff.id))
    .where(eq(schema.visits.id, noteId)).limit(1);
  if (!row) return null;
  const v = row.visit;
  let billing: Snap<"visit">["billing"] = null;
  if (v.status === "completed" && v.clockInAt) {
    const from = new Date(v.clockInAt.getTime() - 36 * 3_600_000), to = new Date(v.clockInAt.getTime() + 36 * 3_600_000);
    const line = (await billableLines(db, orgId, from, to).catch(() => [])).find((l) => l.visitId === v.id);
    if (line) billing = { state: line.state, checks: line.checks.map((c) => ({ message: c.message, severity: c.severity })) };
  }
  return {
    type: "visit", id: v.id, title: fullName(row.person), href: `/visits?open=${v.id}`,
    personId: row.person.id, pmi: row.person.pmi, caregiver: `${row.staff.firstName} ${row.staff.lastName}`, staffId: row.staff.id,
    code: v.serviceCode, modifiers: v.modifiers, clockInAt: v.clockInAt?.toISOString() ?? null, clockOutAt: v.clockOutAt?.toISOString() ?? null, units: v.units, status: v.status,
    evv: evv ? { compliance: evv.complianceStatus, submission: evv.submissionStatus, evvmsid: evv.aggregatorVisitId ?? externalEvvmsid(evv.id), externalId: evv.externalReferenceId } : null,
    narrative: snippet(v.shiftNote), similarityPct: v.maxSimilarityPct,
    billing,
  };
}

/** The claim card (1A, Dec 14, 2026): where a claim stands at Waystar and the lines it carries. The caller checks `canViewPerson`. */
export async function pinnedClaim(id: string): Promise<Snap<"claim"> | null> {
  const db = await getDb();
  const [row] = await db.select({ claim: schema.claims, person: schema.people, payer: schema.payers.name }).from(schema.claims)
    .innerJoin(schema.people, eq(schema.claims.personId, schema.people.id))
    .leftJoin(schema.payers, eq(schema.claims.payerId, schema.payers.id))
    .where(eq(schema.claims.id, id)).limit(1);
  if (!row) return null;
  const c = row.claim;
  const lines = await db.select().from(schema.claimLines).where(eq(schema.claimLines.claimId, id)).orderBy(schema.claimLines.lineNumber);
  const tab = c.status === "denied" ? "denials" : c.status === "paid" ? "paid" : "sent";
  return {
    type: "claim", id, title: fullName(row.person), href: `/billing?tab=${tab}`,
    personId: row.person.id, pmi: row.person.pmi, pcn: c.patientControlNumber, payer: row.payer ?? null,
    status: c.status, statusMessage: c.statusMessage, frequency: c.frequencyCode, ackStage: c.ackStage,
    total: c.total, paid: c.paidAmount, payerClaimNumber: c.payerClaimNumber, sentAt: c.createdAt.toISOString(),
    lines: lines.map((l) => ({ lineNumber: l.lineNumber, serviceDate: l.serviceDate, code: [l.serviceCode, ...l.modifiers].join(" "), units: l.units, amount: l.amount, visitId: l.visitId })),
  };
}
