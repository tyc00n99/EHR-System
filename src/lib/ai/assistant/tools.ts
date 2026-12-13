import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import { and, eq, gte, inArray, lt, ne } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema, currentOrganizationId } from "@/db";
import { getClientProfile } from "@/db/profile-queries";
import {
  canViewPerson, getPerson, getStaff, getVisitRecord, listAgreementsForPerson, listAssignmentsForPerson, listAssignmentsForStaff, listClientDocuments,
  listCredentials, listDocumentTypes, listGoalsWithStats, listMedAdmins, listMedications, listPeople, listShifts, listStaff, listStaffDocuments, listVisits, notesDetailForVisits,
} from "@/db/queries";
import { evaluateCompliance } from "@/lib/credentials";
import { attentionItems } from "@/lib/attention";
import type { CurrentUser } from "@/lib/auth";
import { buildDocumentChecklist } from "@/lib/client-documents";
import { buildPersonnelFile, personnelSummary } from "@/lib/personnel-file";
import { compileProgressReview } from "@/db/progress-review-queries";
import { fmtMoney } from "@/lib/format";
import { billingSnapshot, evvSnapshot } from "./briefing";
import type { AssistantActionProposal, AssistantContext, AssistantDraft, AssistantSource, AssistantSummary, DraftKind, SummaryLink, SummaryTone } from "./types";

/**
 * The assistant's read-only window onto the record (Oct 18, 2026). Claude never touches the
 * database: it asks for one of these lookups, and each one re-checks the asking person's own
 * abilities before it reads anything — the same rules the screens apply. A caregiver's assistant
 * sees only assigned clients and never lists past notes (they could be pasted into a new one).
 *
 * Every record returned carries a `ref` the model cites, and the same ref is registered as a
 * source the UI turns into a link, so each claim can be traced to the record behind it.
 */

const TZ = "America/Chicago";
const day = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: TZ });
const when = (d: Date) => d.toLocaleString("en-US", { timeZone: TZ, month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
const short = (id: string) => id.replace(/-/g, "").slice(0, 8);
const clip = (s: string | null | undefined, n: number) => (s ? (s.length > n ? `${s.slice(0, n)}…` : s) : null);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
/** A Chicago calendar date as an instant; close enough for day ranges (DST shifts it by an hour). */
const startOf = (iso: string) => new Date(`${iso}T00:00:00-05:00`);
const endOf = (iso: string) => new Date(`${iso}T23:59:59-05:00`);

export class Denied extends Error {}

export interface ToolScope {
  user: CurrentUser;
  context: AssistantContext;
  sources: Map<string, AssistantSource>;
  drafts: AssistantDraft[];
  /** Clients whose records were read, for the audit entry. */
  people: Set<string>;
  /** Ids the model may cite, mapped back to full ids. */
  ids: Map<string, string>;
  /** Structured answers to lay out on the canvas. */
  summaries: AssistantSummary[];
  /** Every lookup's output this turn, so a figure the model quotes can be checked against it. */
  facts: string[];
  /** Action cards proposed this turn (Agent 2.0). Nothing runs until a person approves one. */
  actions?: AssistantActionProposal[];
}

function cite(scope: ToolScope, s: AssistantSource): string {
  scope.sources.set(s.ref, s);
  return s.ref;
}

function resolveId(scope: ToolScope, raw: string): string {
  const v = raw.trim().replace(/^\[|\]$/g, "").replace(/^[a-z]+:/, "");
  return scope.ids.get(v) ?? v;
}

function remember(scope: ToolScope, full: string) {
  scope.ids.set(short(full), full);
  return short(full);
}

const has = (u: CurrentUser, a: CurrentUser["abilities"][number]) => u.abilities.includes(a);

async function personFor(scope: ToolScope, rawId: string) {
  const id = resolveId(scope, rawId);
  if (!z.uuid().safeParse(id).success) throw new Denied("That is not a client id. Use find_clients first.");
  const person = await getPerson(id);
  if (!person || !(await canViewPerson(scope.user, id))) throw new Denied("This person is not on your caseload, so the record cannot be opened.");
  scope.people.add(id);
  return person;
}

function staffRef(scope: ToolScope, s: { id: string; firstName: string; lastName: string; title?: string | null }) {
  return cite(scope, { ref: `staff:${remember(scope, s.id)}`, kind: "staff", label: `${s.firstName} ${s.lastName}`, detail: s.title ?? undefined, href: `/staff/${s.id}`, id: s.id });
}

function clientRef(scope: ToolScope, p: { id: string; firstName: string; lastName: string; pmi: string }) {
  return cite(scope, { ref: `client:${remember(scope, p.id)}`, kind: "client", label: `${p.firstName} ${p.lastName}`, detail: `PMI ${p.pmi}`, href: `/clients/${p.id}`, id: p.id });
}

/* ------------------------------------------------------------------------------------------------ */

interface ToolDef<S extends z.ZodType> {
  name: string;
  description: string;
  /** Plain words for the panel while the lookup runs. */
  status: (input: z.infer<S>) => string;
  /** The record kind it reads, as a trace chip under the question ("Schedule", "Waystar 835"). */
  chip?: string;
  schema: S;
  json: Anthropic.Tool["input_schema"];
  allowed?: (u: CurrentUser) => boolean;
  run: (scope: ToolScope, input: z.infer<S>) => Promise<unknown>;
}

function tool<S extends z.ZodType>(t: ToolDef<S>) {
  return t;
}

const obj = (properties: Record<string, unknown>, required: string[] = []): Anthropic.Tool["input_schema"] => ({ type: "object", properties, required, additionalProperties: false });
const str = (description: string) => ({ type: "string", description });

const findClients = tool({
  name: "find_clients",
  chip: "Clients",
  description: "Find clients on the asking person's caseload by name or PMI. Returns ids to pass to the other tools. Leave query empty to list everyone they can see.",
  status: (i) => (i.query ? `Looking up "${i.query}"` : "Listing the caseload"),
  schema: z.object({ query: z.string().max(80).optional() }),
  json: obj({ query: str("Part of a first or last name, or a PMI number") }),
  async run(scope, { query }) {
    const q = (query ?? "").trim().toLowerCase();
    const people = await listPeople();
    const visible: typeof people = [];
    for (const p of people) if (await canViewPerson(scope.user, p.id)) visible.push(p);
    const hits = visible.filter((p) => !q || `${p.firstName} ${p.lastName} ${p.preferredName ?? ""} ${p.pmi}`.toLowerCase().includes(q)).slice(0, 25);
    return { clients: hits.map((p) => ({ ref: clientRef(scope, p), id: short(p.id), name: `${p.firstName} ${p.lastName}`, status: p.status, waiver: p.waiverProgram })) };
  },
});

const clientOverview = tool({
  name: "get_client_overview",
  chip: "Chart",
  description: "One client's chart: status, waiver, county, case manager, authorizations with units used, care team, active outcomes, active medications and diagnoses.",
  status: () => "Reading the client's chart",
  schema: z.object({ client_id: z.string() }),
  json: obj({ client_id: str("Client id from find_clients or the page context") }, ["client_id"]),
  async run(scope, { client_id }) {
    const p = await personFor(scope, client_id);
    const [agreements, team, goals, meds, profile] = await Promise.all([
      listAgreementsForPerson(p.id), listAssignmentsForPerson(p.id), listGoalsWithStats(p.id, new Date(Date.now() - 90 * 86_400_000), new Date()), listMedications(p.id, true), getClientProfile(p.id),
    ]);
    const today = day(new Date());
    return {
      client: {
        ref: clientRef(scope, p), name: `${p.firstName} ${p.lastName}`, preferredName: p.preferredName, dob: p.dob, status: p.status, waiver: p.waiverProgram, county: p.county,
        serviceStart: p.serviceStartDate, caseManager: p.caseManagerName, guardian: p.guardianName ? `${p.guardianName} (${p.guardianRelationship ?? "guardian"})` : null,
        medicationSupport: p.medicationSupport, activityLibrary: p.activityLibrary,
      },
      authorizations: agreements.filter((a) => !a.agreement.archivedAt).map((a) => ({
        ref: cite(scope, { ref: `auth:${remember(scope, a.agreement.id)}`, kind: "auth", label: `Authorization ${a.agreement.agreementNumber}`, detail: `${a.agreement.serviceCode} ${a.agreement.modifiers.join(" ")}`, href: `/clients/${p.id}?tab=profile&section=authorizations` }),
        service: `${a.agreement.serviceCode} ${a.agreement.modifiers.join(" ")}`.trim(), status: a.agreement.status, from: a.agreement.startDate, through: a.agreement.endDate,
        unitsAuthorized: a.agreement.authorizedUnits, unitsUsed: a.unitsUsed, percentUsed: Math.round((a.unitsUsed / Math.max(1, a.agreement.authorizedUnits)) * 100), current: a.agreement.status === "active" && a.agreement.endDate >= today,
      })),
      careTeam: team.map((t) => ({ name: `${t.staff.firstName} ${t.staff.lastName}`, title: t.staff.title, orientedOn: t.assignment.orientedOn })),
      outcomes: goals.filter((g) => g.goal.status === "active").map((g) => ({
        ref: cite(scope, { ref: `goal:${remember(scope, g.goal.id)}`, kind: "goal", label: g.goal.title, detail: "Outcome", href: `/clients/${p.id}?tab=lifeplan` }),
        title: g.goal.title, outcome: clip(g.goal.outcome, 600), questions: g.questions.map((q) => q.question.prompt), latestReview: g.reviews[0] ? { assessment: g.reviews[0].assessment, on: day(g.reviews[0].reviewedAt) } : null,
      })),
      medications: meds.map((m) => ({ name: m.name, dose: m.dose, times: m.times, instructions: m.instructions })),
      diagnoses: profile.diagnoses.filter((d) => !d.archivedAt).map((d) => ({ code: d.icdCode, description: d.description, primary: d.isPrimary })),
      medicationRef: meds.length ? cite(scope, { ref: `mar:${short(p.id)}`, kind: "mar", label: `${p.firstName}'s MAR`, href: `/clients/${p.id}?tab=medical` }) : null,
    };
  },
});

const NoteRange = z.object({ client_id: z.string().optional(), staff_id: z.string().optional(), from: isoDate.optional(), to: isoDate.optional(), limit: z.number().int().min(1).max(60).optional() });
const noteRangeJson = obj({
  client_id: str("Client id, to limit to one person"), staff_id: str("Staff id, to limit to one caregiver"), from: str("First day, YYYY-MM-DD (default 30 days ago)"), to: str("Last day, YYYY-MM-DD (default today)"), limit: { type: "integer", description: "Most notes to return, newest first (default 30, max 60)" },
});

async function rangeOf(scope: ToolScope, i: z.infer<typeof NoteRange>) {
  const to = i.to ? endOf(i.to) : new Date();
  const from = i.from ? startOf(i.from) : new Date(to.getTime() - 30 * 86_400_000);
  const person = i.client_id ? await personFor(scope, i.client_id) : null;
  const staffId = i.staff_id ? resolveId(scope, i.staff_id) : undefined;
  if (staffId && !z.uuid().safeParse(staffId).success) throw new Denied("That is not a staff id.");
  return { from, to, person, staffId };
}

function noteRef(scope: ToolScope, v: { id: string; clockInAt: Date }, who: string) {
  return cite(scope, { ref: `note:${remember(scope, v.id)}`, kind: "note", label: `Note, ${who}`, detail: when(v.clockInAt), href: `?note=${v.id}` });
}

const listNotes = tool({
  name: "list_notes",
  chip: "Notes",
  description: "Service notes (visits) in a date range, newest first, with the progress review, incident note, signatures, review state and flags. For trends, summaries and gap checks across notes.",
  status: (i) => `Reading notes${i.from ? ` from ${i.from}` : ""}${i.to ? ` to ${i.to}` : ""}`,
  schema: NoteRange,
  json: noteRangeJson,
  allowed: (u) => has(u, "edit_visits"),
  async run(scope, i) {
    const { from, to, person, staffId } = await rangeOf(scope, i);
    const rows = await listVisits({ personId: person?.id, staffId, from, to, limit: i.limit ?? 30 });
    for (const r of rows) scope.people.add(r.visit.personId);
    return {
      range: { from: day(from), to: day(to) },
      count: rows.length,
      notes: rows.map(({ visit: v, personFirst, personLast, staffFirst, staffLast, editCount }) => ({
        ref: noteRef(scope, v, `${personFirst} ${personLast}`), client: `${personFirst} ${personLast}`, caregiver: `${staffFirst} ${staffLast}`, at: when(v.clockInAt),
        minutes: v.clockOutAt ? Math.round((v.clockOutAt.getTime() - v.clockInAt.getTime()) / 60000) : null, service: `${v.serviceCode} ${v.modifiers.join(" ")}`.trim(), units: v.units, status: v.status,
        interaction: v.interactionLevel, skills: v.skills, activities: v.activities, progressReview: clip(v.shiftNote, 1200), incident: v.incidentNote,
        caregiverSigned: Boolean(v.staffSignedAt), clientSigned: Boolean(v.clientSignedAt), clientUnsignedReason: v.clientUnsignedReason, returned: v.returnedAt ? v.returnReason ?? "returned" : null,
        manualEntry: v.manualEntry ? v.manualEntryReason ?? "yes" : null, edits: editCount,
      })),
    };
  },
});

const getNote = tool({
  name: "get_note",
  chip: "Note",
  description: "One service note in full: times, service, everything the caregiver marked, outcomes addressed and question answers, the day's medication record, signatures and review state.",
  status: () => "Opening the note",
  schema: z.object({ note_id: z.string() }),
  json: obj({ note_id: str("Note id or ref") }, ["note_id"]),
  async run(scope, { note_id }) {
    const id = resolveId(scope, note_id);
    if (!z.uuid().safeParse(id).success) throw new Denied("That is not a note id.");
    const r = await getVisitRecord(id);
    if (!r) throw new Denied("Note not found.");
    // Caregivers can open the note they are working on; past notes stay out of reach.
    if (!has(scope.user, "edit_visits") && !(r.visit.staffId === scope.user.staffId && scope.context.visitId === id)) throw new Denied("Caregivers can only work with the note that is open.");
    if (!(await canViewPerson(scope.user, r.person.id))) throw new Denied("This person is not on your caseload.");
    scope.people.add(r.person.id);
    const detail = await notesDetailForVisits(r.person.id, [id], [day(r.visit.clockInAt)]);
    const v = r.visit;
    return {
      ref: noteRef(scope, v, `${r.person.firstName} ${r.person.lastName}`), client: `${r.person.firstName} ${r.person.lastName}`, caregiver: `${r.staff.firstName} ${r.staff.lastName}`,
      clockIn: when(v.clockInAt), clockOut: v.clockOutAt ? when(v.clockOutAt) : null, service: `${v.serviceCode} ${v.modifiers.join(" ")}`.trim(), program: r.program?.name ?? null, units: v.units, status: v.status,
      interaction: v.interactionLevel, skills: v.skills, activities: v.activities, tasks: v.tasks.filter((t) => t.completed).map((t) => t.label), progressReview: v.shiftNote, incident: v.incidentNote,
      outcomesAndAnswers: detail.responses.get(id) ?? [], medications: detail.admins.get(day(v.clockInAt)) ?? [],
      caregiverSigned: Boolean(v.staffSignedAt), clientSigned: Boolean(v.clientSignedAt), clientUnsignedReason: v.clientUnsignedReason, returned: v.returnedAt ? v.returnReason : null, manualEntry: v.manualEntry ? v.manualEntryReason : null, edits: r.edits.length,
    };
  },
});

const outcomeProgress = tool({
  name: "get_outcome_progress",
  chip: "Outcomes",
  description: "Progress on a client's support-plan outcomes over a window: each outcome's statement, how it is measured, yes/no answer tallies (this month against last), the progress log, and supervisor reviews.",
  status: (i) => `Reading outcome progress (${i.days ?? 90} days)`,
  schema: z.object({ client_id: z.string(), days: z.number().int().min(7).max(365).optional() }),
  json: obj({ client_id: str("Client id"), days: { type: "integer", description: "How far back to count, 7 to 365 (default 90)" } }, ["client_id"]),
  async run(scope, { client_id, days }) {
    const p = await personFor(scope, client_id);
    const window = days ?? 90;
    const from = new Date(Date.now() - window * 86_400_000);
    const goals = await listGoalsWithStats(p.id, from, new Date());
    const office = has(scope.user, "edit_visits");
    return {
      client: clientRef(scope, p), windowDays: window,
      outcomes: goals.map((g) => ({
        ref: cite(scope, { ref: `goal:${remember(scope, g.goal.id)}`, kind: "goal", label: g.goal.title, detail: "Outcome", href: `/clients/${p.id}?tab=lifeplan` }),
        title: g.goal.title, status: g.goal.status, outcome: clip(g.goal.outcome, 900), supports: clip(g.goal.supports, 600), measurement: clip(g.goal.measurement, 400), started: g.goal.startDate, target: g.goal.targetDate,
        questions: g.questions.map((q) => ({ prompt: q.question.prompt, yes: q.yes, no: q.no, notApplicable: q.na, last30Days: q.thisMonth, prior30Days: q.lastMonth })),
        reviews: g.reviews.slice(0, 4).map((r) => ({ on: day(r.reviewedAt), assessment: r.assessment, note: clip(r.note, 300), by: r.by })),
        // The log under an outcome holds other caregivers' lines; only reviewers read them.
        logInWindow: g.entries.filter((e) => e.at >= from).length,
        recentLog: office ? g.entries.filter((e) => e.at >= from).slice(0, 8).map((e) => ({ on: day(e.at), by: e.by, line: clip(e.body, 240), note: e.visitId ? noteRef(scope, { id: e.visitId, clockInAt: e.at }, `${p.firstName} ${p.lastName}`) : null })) : undefined,
      })),
    };
  },
});

const medicationRecord = tool({
  name: "get_medication_record",
  chip: "MAR",
  description: "A client's medication administration record (MAR) between two dates: per medication how many doses were given, refused, held or missed, and every exception with its note.",
  status: () => "Reading the medication record",
  schema: z.object({ client_id: z.string(), from: isoDate.optional(), to: isoDate.optional() }),
  json: obj({ client_id: str("Client id"), from: str("YYYY-MM-DD (default 30 days ago)"), to: str("YYYY-MM-DD (default today)") }, ["client_id"]),
  async run(scope, i) {
    const p = await personFor(scope, i.client_id);
    const to = i.to ?? day(new Date());
    const from = i.from ?? day(new Date(Date.now() - 30 * 86_400_000));
    const [meds, admins] = await Promise.all([listMedications(p.id), listMedAdmins(p.id, from, to)]);
    const ref = cite(scope, { ref: `mar:${short(p.id)}`, kind: "mar", label: `${p.firstName}'s MAR`, detail: `${from} to ${to}`, href: `/clients/${p.id}?tab=medical` });
    return {
      ref, medicationSupport: p.medicationSupport, range: { from, to },
      medications: meds.map((m) => {
        const mine = admins.filter((a) => a.medicationId === m.id);
        const n = (s: string) => mine.filter((a) => a.status === s).length;
        return { name: m.name, dose: m.dose, times: m.times, active: m.active, given: n("given"), refused: n("refused"), held: n("held"), missed: n("missed") };
      }),
      exceptions: admins.filter((a) => a.status !== "given").slice(0, 40).map((a) => ({ medication: meds.find((m) => m.id === a.medicationId)?.name, date: a.scheduledDate, time: a.scheduledTime, status: a.status, note: a.note, by: a.byName })),
    };
  },
});

const documentationGaps = tool({
  name: "get_documentation_gaps",
  chip: "Documentation",
  description: "Documentation problems a manager should act on, for one client or the whole agency in a date range: notes with no progress review, missing signatures, returned notes, manual entries without evidence, notes that address no outcome, visits never clocked out, required client documents missing or overdue, and authorizations running low or ending.",
  status: () => "Checking for documentation gaps",
  schema: NoteRange,
  json: noteRangeJson,
  allowed: (u) => has(u, "edit_visits") || has(u, "review"),
  async run(scope, i) {
    const { from, to, person, staffId } = await rangeOf(scope, i);
    const rows = await listVisits({ personId: person?.id, staffId, from, to, limit: 500 });
    const ids = rows.map((r) => r.visit.id);
    const db = await getDb();
    const addressed = ids.length ? new Set((await db.select({ v: schema.goalEntries.visitId }).from(schema.goalEntries).where(inArray(schema.goalEntries.visitId, ids))).map((r) => r.v)) : new Set<string | null>();
    const answered = ids.length ? new Set((await db.select({ v: schema.goalResponses.visitId }).from(schema.goalResponses).where(inArray(schema.goalResponses.visitId, ids))).map((r) => r.v)) : new Set<string>();
    const gaps: { problem: string; note: string; client: string; caregiver: string; at: string }[] = [];
    for (const { visit: v, personFirst, personLast, staffFirst, staffLast } of rows) {
      scope.people.add(v.personId);
      const who = `${personFirst} ${personLast}`;
      const add = (problem: string) => gaps.push({ problem, note: noteRef(scope, v, who), client: who, caregiver: `${staffFirst} ${staffLast}`, at: when(v.clockInAt) });
      if (v.status === "in_progress" && Date.now() - v.clockInAt.getTime() > 12 * 3_600_000) add("Still clocked in after 12 hours; probably a missed clock-out");
      if (v.status !== "completed") continue;
      if (!v.shiftNote?.trim()) add("No progress review written");
      else if (v.shiftNote.trim().length < 80) add("Progress review is very short");
      if (!v.staffSignedAt) add("Caregiver has not signed");
      if (!v.clientSignedAt && !v.clientUnsignedReason) add("No client signature and no reason recorded");
      if (v.returnedAt) add(`Returned for correction: ${v.returnReason ?? ""}`.trim());
      if (v.manualEntry && !v.manualEvidenceAt) add("Manual entry without evidence on file");
      if (!addressed.has(v.id) && !answered.has(v.id)) add("Addresses no support-plan outcome");
    }
    const result: Record<string, unknown> = { range: { from: day(from), to: day(to) }, notesChecked: rows.length, noteGaps: gaps.slice(0, 80), more: Math.max(0, gaps.length - 80) };
    if (person) {
      const [docs, types, agreements] = await Promise.all([listClientDocuments(person.id), listDocumentTypes(), listAgreementsForPerson(person.id)]);
      const docRef = cite(scope, { ref: `doc:${short(person.id)}`, kind: "doc", label: `${person.firstName}'s documents`, href: `/clients/${person.id}?tab=files` });
      result.requiredDocuments = buildDocumentChecklist(docs.map((d) => d.doc).filter((d) => !d.archivedAt), types).filter((c) => c.status !== "ok").map((c) => ({ ref: docRef, document: c.type.label, status: c.status, renewBy: c.renewBy }));
      const today = day(new Date()), in60 = day(new Date(Date.now() + 60 * 86_400_000));
      result.authorizations = agreements.filter((a) => a.agreement.status === "active" && !a.agreement.archivedAt && a.agreement.endDate >= today).map((a) => ({ a, pct: Math.round((a.unitsUsed / Math.max(1, a.agreement.authorizedUnits)) * 100) })).filter(({ a, pct }) => pct >= 75 || a.agreement.endDate <= in60).map(({ a, pct }) => ({
        ref: cite(scope, { ref: `auth:${remember(scope, a.agreement.id)}`, kind: "auth", label: `Authorization ${a.agreement.agreementNumber}`, href: `/clients/${person.id}?tab=profile&section=authorizations` }),
        service: a.agreement.serviceCode, percentUsed: pct, through: a.agreement.endDate,
      }));
    }
    return result;
  },
});

const reviewQueue = tool({
  name: "get_review_queue",
  chip: "Review queue",
  description: "The agency's review queue: everything an office user should act on now (unsigned and returned notes, manual entries, compliance items, missing or rotated signing codes, authorizations, open visits, missed shifts), most urgent first.",
  status: () => "Reading the review queue",
  schema: z.object({}),
  json: obj({}),
  allowed: (u) => has(u, "review"),
  async run(scope) {
    const items = await attentionItems();
    return {
      total: items.length,
      byKind: Object.fromEntries([...new Set(items.map((i) => i.kind))].map((k) => [k, items.filter((i) => i.kind === k).length])),
      items: items.slice(0, 60).map((it, n) => ({ ref: cite(scope, { ref: `queue:${n + 1}`, kind: "queue", label: it.title, detail: it.detail, href: it.href }), kind: it.kind, severity: it.severity, title: it.title, detail: it.detail })),
    };
  },
});

const staffOverview = tool({
  name: "get_staff_overview",
  chip: "Staff record",
  description: "One staff member: job, hire date, personnel-file status (each licensor item and what is open), clients assigned and whether oriented, and their documentation over the last 30 days.",
  status: () => "Reading the staff record",
  schema: z.object({ staff_id: z.string() }),
  json: obj({ staff_id: str("Staff id") }, ["staff_id"]),
  allowed: (u) => has(u, "view_team"),
  async run(scope, { staff_id }) {
    const id = resolveId(scope, staff_id);
    if (!z.uuid().safeParse(id).success) throw new Denied("That is not a staff id.");
    const s = await getStaff(id);
    if (!s) throw new Denied("Staff member not found.");
    const [creds, docs, assigned, notes] = await Promise.all([listCredentials(id), listStaffDocuments(id), listAssignmentsForStaff(id), listVisits({ staffId: id, from: new Date(Date.now() - 30 * 86_400_000), limit: 300 })]);
    const file = buildPersonnelFile(s.hireDate, creds, docs);
    const done = notes.filter((n) => n.visit.status === "completed");
    return {
      ref: staffRef(scope, s),
      name: `${s.firstName} ${s.lastName}`, title: s.title, hired: s.hireDate, active: s.active,
      personnelFile: { ...personnelSummary(file), open: file.filter((f) => f.required && f.status !== "ok" && f.status !== "due_soon").map((f) => ({ item: f.label, status: f.status, due: f.due, detail: f.detail })), dueSoon: file.filter((f) => f.status === "due_soon").map((f) => ({ item: f.label, due: f.due })) },
      clients: assigned.filter((a) => a.assignment.active).map((a) => ({ name: `${a.person.firstName} ${a.person.lastName}`, orientedOn: a.assignment.orientedOn })),
      last30Days: { notes: done.length, noProgressReview: done.filter((n) => !n.visit.shiftNote?.trim()).length, clientUnsigned: done.filter((n) => !n.visit.clientSignedAt).length, returned: done.filter((n) => n.visit.returnedAt).length, manual: done.filter((n) => n.visit.manualEntry).length },
    };
  },
});

const schedule = tool({
  name: "get_schedule",
  chip: "Schedule",
  description: "Scheduled shifts between two dates with client, caregiver, service and status (scheduled, in progress, completed, missed, cancelled). Caregivers see only their own.",
  status: () => "Reading the schedule",
  schema: z.object({ from: isoDate.optional(), to: isoDate.optional(), client_id: z.string().optional(), staff_id: z.string().optional() }),
  json: obj({ from: str("YYYY-MM-DD (default today)"), to: str("YYYY-MM-DD (default 7 days on)"), client_id: str("Client id"), staff_id: str("Staff id") }),
  async run(scope, i) {
    const from = i.from ? startOf(i.from) : startOf(day(new Date()));
    const to = i.to ? endOf(i.to) : new Date(from.getTime() + 7 * 86_400_000);
    const person = i.client_id ? await personFor(scope, i.client_id) : null;
    const staffId = has(scope.user, "schedule") || has(scope.user, "all_clients") ? (i.staff_id ? resolveId(scope, i.staff_id) : undefined) : scope.user.staffId ?? "00000000-0000-0000-0000-000000000000";
    const rows = await listShifts(from, to, { personId: person?.id, staffId });
    cite(scope, { ref: "schedule:week", kind: "schedule", label: "Schedule", href: has(scope.user, "schedule") ? "/scheduling" : "/" });
    for (const r of rows) scope.people.add(r.shift.personId);
    return { ref: "schedule:week", shifts: rows.slice(0, 80).map((r) => ({ shift_id: remember(scope, r.shift.id), client: `${r.personFirst} ${r.personLast}`, caregiver: `${r.staffFirst} ${r.staffLast}`, start: when(r.shift.startAt), end: when(r.shift.endAt), service: `${r.serviceCode} ${r.modifiers.join(" ")}`.trim(), status: r.shift.status })) };
  },
});


const money = (cents: number) => fmtMoney(cents / 100);

const billingReadiness = tool({
  name: "get_billing_readiness",
  chip: "Waystar queue",
  description: "Billing for the current pay period, from the same numbers the Billing screen shows: the total ready to send to Waystar, every line held and why (with the fix), claims in flight, and denials or rejections still owed from 835 remittances (CARC/RARC codes, the plain reason, the appeal cutoff). Money is pre-formatted; quote it exactly.",
  status: () => "Reading billing and remittances",
  schema: z.object({}),
  json: obj({}),
  allowed: (u) => has(u, "billing"),
  async run(scope) {
    const { range, ws } = await billingSnapshot();
    const p = ws.pipeline;
    cite(scope, { ref: "billing:queue", kind: "billing", label: "Billing queue", href: "/billing?tab=queue" });
    cite(scope, { ref: "billing:denials", kind: "billing", label: "Denials", href: "/billing?tab=denials" });
    cite(scope, { ref: "billing:sent", kind: "billing", label: "Sent claims", href: "/billing?tab=sent" });
    const held = ws.queue.filter((q) => q.attention && !q.excluded);
    for (const q of held) scope.people.add(q.personId);
    const heldCents = held.reduce((n, q) => n + q.amountCents, 0);
    const owed = ws.denials;
    const owedCents = owed.reduce((n, d) => n + d.deniedCents, 0);
    return {
      period: range,
      readyToBill: money(p.readyCents), readyLines: p.readyCount,
      heldTotal: money(heldCents), heldLines: held.length,
      inFlight: money(p.inflightCents), awaiting277CA: p.awaiting277, paidLast30Days: money(p.paid30Cents),
      owedFromRemittances: money(owedCents), deniedClaims: owed.length,
      itemsNeedingAction: held.length + owed.length,
      held: held.slice(0, 25).map((q) => ({
        ref: cite(scope, { ref: `billing:${remember(scope, q.visitId)}`, kind: "billing", label: q.personName, detail: `${q.date} ${q.service}`, href: q.fix?.href ?? "/billing?tab=queue" }),
        client: q.personName, date: q.date, service: q.service, code: q.code, units: q.units, amount: money(q.amountCents),
        problem: q.alert ?? q.kicker, evv: q.evv.label, status: q.status.label, suggestedAction: q.fix?.label.replace(/\s*→\s*$/, "") ?? "Open",
      })),
      owed: owed.slice(0, 25).map((d) => ({
        ref: cite(scope, { ref: `billing:d${short(d.id)}`, kind: "billing", label: d.personName, detail: `${d.date} ${d.service}`, href: "/billing?tab=denials" }),
        client: d.personName, date: d.date, service: d.service, code: d.code, billed: money(d.billedCents), denied: money(d.deniedCents),
        icn: d.icn, carc: d.carc, rarc: d.rarc, reason: d.headline, kind: d.kind, authorization: d.agreementNumber, appealCutoff: d.appealCutoff, payer: d.payerName,
      })),
    };
  },
});

const evvCompliance = tool({
  name: "get_evv_compliance",
  chip: "EVV compliance",
  description: "MN DHS real-time EVV compliance for the current pay period (EVVora's own estimate, not the DHS determination) against the agency's threshold, with counts of manual or corrected visits, rejections, unsubmitted visits, visits near the submission deadline, and the caregivers with the lowest rates.",
  status: () => "Checking EVV compliance",
  schema: z.object({}),
  json: obj({}),
  allowed: (u) => has(u, "review"),
  async run(scope) {
    const { range, summary, threshold } = await evvSnapshot();
    cite(scope, { ref: "evv:queue", kind: "evv", label: "EVV review queue", href: "/evv?tab=queue" });
    cite(scope, { ref: "evv:compliance", kind: "evv", label: "EVV compliance", href: "/evv" });
    const pctText = summary.estimatedCompliancePercent == null ? "No EVV visits yet" : `${summary.estimatedCompliancePercent.toFixed(1)}%`;
    return {
      period: range, realTimeEvv: pctText, thresholdPercent: `${threshold}%`,
      meetsThreshold: summary.estimatedCompliancePercent == null ? null : summary.estimatedCompliancePercent >= threshold,
      totals: summary.totals,
      approachingDeadline: summary.approachingDeadline.count,
      lowestCaregivers: summary.byCaregiver.filter((c) => c.percent != null).sort((a, b) => (a.percent ?? 0) - (b.percent ?? 0)).slice(0, 5).map((c) => ({ name: c.name, percent: `${c.percent}%`, visits: c.required })),
    };
  },
});

const progressNumbers = tool({
  name: "get_progress_review_numbers",
  chip: "Progress review",
  description: "The compiled numbers for a client's 245D progress review over a period, the same figures the Progress review screen prints: visits, hours, units against the prorated authorization, outcome ratings per outcome (met / partial / not met / refused / addressed, with the earlier equal-length period for comparison), medication adherence from the MAR, incidents written on notes, and short evidence quotes. Use these numbers exactly.",
  status: () => "Compiling the progress review",
  schema: z.object({ client_id: z.string(), from: isoDate, to: isoDate }),
  json: obj({ client_id: str("Client id"), from: str("First day, YYYY-MM-DD"), to: str("Last day, YYYY-MM-DD") }, ["client_id", "from", "to"]),
  allowed: (u) => has(u, "edit_visits"),
  async run(scope, i) {
    const p = await personFor(scope, i.client_id);
    const d = await compileProgressReview(p.id, p.preferredName || p.firstName, i.from, i.to);
    const sum = (k: "met" | "partial" | "notMet" | "refused" | "addressed") => d.outcomes.reduce((n, o) => n + o.tally[k], 0);
    return {
      client: clientRef(scope, p), period: { from: d.start, to: d.end },
      serviceDelivery: { visits: d.visits, hours: Math.round(d.hours * 10) / 10, unitsDelivered: d.unitsDelivered, unitsAuthorized: d.unitsAuthorized, pacePercent: d.pacePct },
      outcomesTotals: { met: sum("met"), partial: sum("partial"), notMet: sum("notMet"), refused: sum("refused"), addressedUnrated: sum("addressed") },
      outcomes: d.outcomes.map((o) => ({
        ref: cite(scope, { ref: `goal:${remember(scope, o.goalId)}`, kind: "goal", label: o.title, detail: "Outcome", href: `/clients/${p.id}?tab=lifeplan` }),
        title: o.title, met: o.tally.met, partial: o.tally.partial, notMet: o.tally.notMet, refused: o.tally.refused, addressed: o.tally.addressed,
        percentMet: o.pct, earlierPercentMet: o.priorPct,
      })),
      medicationAdherence: d.meds,
      incidents: { count: d.incidents.count, items: d.incidents.items.slice(0, 8).map((x) => ({ date: x.date, text: clip(x.text, 300) })) },
      evidence: d.evidence.slice(0, 8).map((e) => ({ ref: noteRef(scope, { id: e.visitId, clockInAt: new Date(`${e.date}T12:00:00Z`) }, p.firstName), date: e.date, staff: e.staff, outcome: e.outcome, quote: clip(e.quote, 280) })),
      notesWithNarrative: d.notesWithNarrative,
    };
  },
});

const TONES = ["danger", "warn", "info", "quiet"] as const satisfies readonly SummaryTone[];
const linkFrom = (scope: ToolScope, ref: string | undefined, label: string | undefined): SummaryLink | undefined => {
  if (!ref) return undefined;
  const s = scope.sources.get(ref.replace(/^\[|\]$/g, ""));
  if (!s) return undefined;
  const text = (label ?? "").replace(/\s*(→|->)\s*$/, "").trim().slice(0, 28) || "Open";
  return { label: text, href: s.href };
};

const presentSummary = tool({
  name: "present_summary",
  description: "Lay out an operational answer (a morning briefing, billing or EVV readiness, what needs attention) on the user's screen: up to three headline figures, then findings grouped under short uppercase kickers, each with an action link to the exact record. Use it once per answer that has figures or a list of items to act on, then add at most one short sentence. Figure values must be copied exactly from a lookup's output. Links are given as refs returned by lookups, never as URLs.",
  status: () => "Laying out the summary",
  schema: z.object({
    figures: z.array(z.object({ label: z.string().min(1).max(60), value: z.string().min(1).max(24), tone: z.enum(TONES) })).max(3),
    groups: z.array(z.object({
      kicker: z.string().min(1).max(60),
      items: z.array(z.object({ tone: z.enum(TONES), lead: z.string().min(1).max(80), text: z.string().min(1).max(400), action_ref: z.string().optional(), action_label: z.string().max(28).optional() })).min(1).max(12),
    })).max(6),
    primary_ref: z.string().optional(),
    primary_label: z.string().max(28).optional(),
  }),
  json: obj({
    figures: { type: "array", description: "Up to three headline numbers, e.g. Ready for Waystar, Items needing action, MN DHS real-time EVV", items: obj({ label: str("Short label under the number"), value: str("The number exactly as a lookup returned it, e.g. $4,820.00 or 95.8%"), tone: { type: "string", enum: TONES, description: "danger for money held or below threshold, warn for at risk, info for healthy totals, quiet otherwise" } }, ["label", "value", "tone"]) },
    groups: { type: "array", items: obj({
      kicker: str("Short uppercase heading, e.g. HOLDING TODAY'S WAYSTAR SUBMISSION or OWED FROM 835 REMITTANCES"),
      items: { type: "array", items: obj({
        tone: { type: "string", enum: TONES },
        lead: str("Who or what, usually the client's full name"),
        text: str("One plain sentence: date, service (IHS, w/, w/o), amount and codes, what is wrong and the fix. No middots."),
        action_ref: str("Ref of the record the action opens, from a lookup, e.g. billing:3f2a91bc"),
        action_label: str("Two or three words, e.g. Fix in EVV, Open Auth, Request PIN, Resend Freq 7"),
      }, ["tone", "lead", "text"]) },
    }, ["kicker", "items"]) },
    primary_ref: str("Ref for the one primary link, e.g. billing:queue"),
    primary_label: str("e.g. Open Billing"),
  }, ["figures", "groups"]),
  async run(scope, i) {
    const facts = scope.facts.join("\n");
    const unverified = i.figures.filter((f) => !facts.includes(f.value));
    if (unverified.length) throw new Denied(`These figures do not appear in any lookup this turn: ${unverified.map((f) => f.value).join(", ")}. Run the lookup that gives them and copy the value exactly, or leave the figure out.`);
    const summary: AssistantSummary = {
      id: crypto.randomUUID(),
      figures: i.figures,
      groups: i.groups.map((g) => ({ kicker: g.kicker.toUpperCase(), items: g.items.map((it) => ({ tone: it.tone, lead: it.lead, text: it.text.replace(/\s*·\s*/g, ", "), action: linkFrom(scope, it.action_ref, it.action_label) })) })),
      primary: linkFrom(scope, i.primary_ref, i.primary_label),
    };
    scope.summaries.push(summary);
    return { shown: true, note: "The summary is on the user's screen. Do not repeat it. Add at most one short sentence, or nothing." };
  },
});

const DRAFT_KINDS = ["progress_review", "progress_summary", "incident_report", "message", "other"] as const satisfies readonly DraftKind[];

const proposeDraft = tool({
  name: "propose_draft",
  description: "Show the user a draft to review: a progress review for a note, a progress summary, an incident report, a message, or other documentation. The draft is NOT saved; the user edits and approves it. Put every fact you could not find in `missing` instead of inventing it, and list the refs the draft rests on.",
  status: (i) => `Preparing the ${i.kind.replace("_", " ")}`,
  schema: z.object({ kind: z.enum(DRAFT_KINDS), title: z.string().min(1).max(160), body: z.string().min(1).max(12000), client_id: z.string().optional(), note_id: z.string().optional(), missing: z.array(z.string().max(200)).max(20).optional(), source_refs: z.array(z.string()).max(60).optional() }),
  json: obj({
    kind: { type: "string", enum: DRAFT_KINDS, description: "progress_review for the open note's progress review; progress_summary and incident_report for reports" },
    title: str("Short title, e.g. 'Progress summary, Kevin Nguyen, Jul–Sep 2026'"),
    body: str("The full draft in plain text. Paragraphs separated by blank lines; short headings on their own line are fine for reports. For a progress_review: one paragraph, past tense, objective."),
    client_id: str("Client the draft is about"),
    note_id: str("The note a progress_review belongs to"),
    missing: { type: "array", items: { type: "string" }, description: "Details the draft needs that are not in the record (e.g. 'Time the fall happened')" },
    source_refs: { type: "array", items: { type: "string" }, description: "Refs of the records used, e.g. note:3f2a91bc" },
  }, ["kind", "title", "body"]),
  async run(scope, i) {
    let personId: string | undefined;
    if (i.client_id) personId = (await personFor(scope, i.client_id)).id;
    else if (scope.context.personId && (await canViewPerson(scope.user, scope.context.personId))) personId = scope.context.personId;
    const visitId = i.kind === "progress_review" ? (i.note_id ? resolveId(scope, i.note_id) : scope.context.visitId) : undefined;
    const draft: AssistantDraft = {
      id: crypto.randomUUID(), kind: i.kind, title: i.title, body: i.body.trim(), personId, visitId: visitId && z.uuid().safeParse(visitId).success ? visitId : undefined,
      missing: i.missing ?? [], sources: (i.source_refs ?? []).map((r) => r.replace(/^\[|\]$/g, "")).filter((r) => scope.sources.has(r)),
    };
    scope.drafts.push(draft);
    return { shown: true, note: "The draft is on the user's screen for review. It is not saved. Do not repeat its text; say in a sentence or two what it covers and what is still missing." };
  },
});

/* ---------------------------------------------------------------------------------------------- *
 * Agent 2.0 (Dec 12, 2026): three reads that closed the assistant's operational blind spots, and
 * propose_action, which lays an action card on the screen. A card is only a proposal: a person
 * approves it, and `executeApprovedAction` re-checks everything before anything is written.
 * ---------------------------------------------------------------------------------------------- */

/** The workweek holding `at`, from the agency's workweek start day, as instants. */
function workweek(at: Date, startDay: number) {
  const d = new Date(`${day(at)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() - startDay + 7) % 7));
  const from = startOf(d.toISOString().slice(0, 10));
  d.setUTCDate(d.getUTCDate() + 7);
  return { from, to: startOf(d.toISOString().slice(0, 10)) };
}

const listStaffTool = tool({
  name: "list_staff",
  chip: "Staff hours",
  description: "Active team members with this workweek's scheduled hours against the 40-hour overtime line, credentials or trainings overdue or due within 30 days, how many clients they are assigned and oriented to, and whether they are clocked in now. For coverage, overtime and compliance questions across the team.",
  status: () => "Reading team hours and credentials",
  schema: z.object({}),
  json: obj({}),
  allowed: (u) => has(u, "view_team") && (has(u, "schedule") || has(u, "review")),
  async run(scope) {
    const db = await getDb();
    const [org] = await db.select({ ws: schema.organizations.workweekStartDay }).from(schema.organizations).where(eq(schema.organizations.id, await currentOrganizationId(db))).limit(1);
    const week = workweek(new Date(), org?.ws ?? 0);
    const team = await listStaff(true);
    const ids = team.map((t) => t.id);
    const none = ["00000000-0000-0000-0000-000000000000"];
    const [shiftRows, creds, assigned, live] = await Promise.all([
      db.select({ staffId: schema.shifts.staffId, startAt: schema.shifts.startAt, endAt: schema.shifts.endAt }).from(schema.shifts)
        .where(and(inArray(schema.shifts.staffId, ids.length ? ids : none), ne(schema.shifts.status, "cancelled"), gte(schema.shifts.startAt, week.from), lt(schema.shifts.startAt, week.to))),
      db.select().from(schema.staffCredentials).where(inArray(schema.staffCredentials.staffId, ids.length ? ids : none)),
      db.select({ staffId: schema.assignments.staffId, orientedOn: schema.assignments.orientedOn }).from(schema.assignments).where(and(inArray(schema.assignments.staffId, ids.length ? ids : none), eq(schema.assignments.active, true))),
      db.select({ staffId: schema.visits.staffId }).from(schema.visits).where(and(inArray(schema.visits.staffId, ids.length ? ids : none), eq(schema.visits.status, "in_progress"))),
    ]);
    const today = day(new Date());
    cite(scope, { ref: "staff:team", kind: "staff", label: "Team", href: "/staff" });
    return {
      workweek: { from: day(week.from), through: day(new Date(week.to.getTime() - 86_400_000)) },
      overtimeLineHours: 40,
      staff: team.map((s) => {
        const hours = Math.round(shiftRows.filter((r) => r.staffId === s.id).reduce((n, r) => n + (r.endAt.getTime() - r.startAt.getTime()) / 3_600_000, 0) * 10) / 10;
        const items = evaluateCompliance(s.hireDate, creds.filter((c) => c.staffId === s.id), today);
        const mine = assigned.filter((a) => a.staffId === s.id);
        return {
          ref: staffRef(scope, s), staff_id: short(s.id), name: `${s.firstName} ${s.lastName}`, title: s.title,
          scheduledHoursThisWeek: hours, hoursLeftUnder40: Math.max(0, Math.round((40 - hours) * 10) / 10), atOrOver40: hours >= 40,
          credentials: items.filter((c) => c.status === "overdue" || c.status === "missing" || c.status === "due_soon").map((c) => ({ item: c.label, status: c.status, due: c.due })),
          clientsAssigned: mine.length, clientsOriented: mine.filter((a) => a.orientedOn).length,
          clockedInNow: live.some((v) => v.staffId === s.id),
        };
      }),
    };
  },
});

const billingAndDenials = tool({
  name: "get_billing_and_denials",
  chip: "Waystar 835",
  description: "Claims for the current pay period at claim level: lines held from the Waystar queue and why, the batch queue (ready, in flight, awaiting 277CA), and every 835 denial or rejection with its claim_id, CARC/RARC codes (e.g. CO-16), the plain reason, the field to fix, the matching service agreement and service line, the amount and the appeal cutoff. Use claim_id with propose_action stage_corrected_claim. Money is pre-formatted; quote it exactly.",
  status: () => "Reading Waystar claims and 835 denials",
  schema: z.object({}),
  json: obj({}),
  allowed: (u) => has(u, "billing"),
  async run(scope) {
    const { range, ws } = await billingSnapshot();
    const p = ws.pipeline;
    cite(scope, { ref: "billing:queue", kind: "billing", label: "Waystar queue", href: "/billing?tab=queue" });
    cite(scope, { ref: "billing:denials", kind: "billing", label: "Denials", href: "/billing?tab=denials" });
    const held = ws.queue.filter((q) => q.attention && !q.excluded);
    for (const q of held) scope.people.add(q.personId);
    return {
      period: range,
      batchQueue: { readyToSend: money(p.readyCents), readyLines: p.readyCount, held: money(p.heldCents), heldLines: p.heldCount, inFlight: money(p.inflightCents), latestBatch: p.latestBatch, awaiting277CA: p.awaiting277, paidLast30Days: money(p.paid30Cents) },
      held: held.slice(0, 20).map((q) => ({ client: q.personName, date: q.date, service: q.service, code: q.code, amount: money(q.amountCents), problem: q.alert ?? q.kicker })),
      denials: ws.denials.slice(0, 20).map((d) => ({
        ref: cite(scope, { ref: `billing:${remember(scope, d.id)}`, kind: "billing", label: `${d.personName}, ${d.date}`, detail: d.code, href: "/billing?tab=denials" }),
        claim_id: short(d.id), client: d.personName, date: d.date, service: d.service, serviceLine: d.code, modifiers: d.modifiers, units: d.units,
        billed: money(d.billedCents), denied: money(d.deniedCents), carc: d.carc, rarc: d.rarc, reason: d.headline, fieldToFix: d.field, posture: d.posture,
        serviceAgreement: d.agreementNumber, icn: d.icn, payer: d.payerName, appealCutoff: d.appealCutoff, kind: d.kind, status: d.status.label,
      })),
    };
  },
});

const evvStatus = tool({
  name: "get_evv_status",
  chip: "Live EVV",
  description: "EVV right now: who is clocked in (caregiver, client, service, when they clocked in, minutes elapsed, whether the clock-in was inside the client's geofence), visits still open past 12 hours (missed clock-outs), and the agency's real-time EVV compliance rate for the pay period against its threshold. Caregivers see only their own visit.",
  status: () => "Checking live EVV",
  schema: z.object({}),
  json: obj({}),
  async run(scope) {
    const db = await getDb();
    const mineOnly = !(has(scope.user, "all_clients") || has(scope.user, "review"));
    const where = mineOnly ? and(eq(schema.visits.status, "in_progress"), eq(schema.visits.staffId, scope.user.staffId ?? "00000000-0000-0000-0000-000000000000")) : eq(schema.visits.status, "in_progress");
    const open = await db.select({ id: schema.visits.id, personId: schema.visits.personId, at: schema.visits.clockInAt, code: schema.visits.serviceCode, mods: schema.visits.modifiers, lat: schema.visits.clockInLat,
      pf: schema.people.firstName, pl: schema.people.lastName, sf: schema.staff.firstName, sl: schema.staff.lastName })
      .from(schema.visits).innerJoin(schema.people, eq(schema.people.id, schema.visits.personId)).innerJoin(schema.staff, eq(schema.staff.id, schema.visits.staffId)).where(where);
    const visible = [];
    for (const v of open) if (await canViewPerson(scope.user, v.personId)) visible.push(v);
    const states = visible.length ? await db.select({ id: schema.evvEvents.evvVisitId, state: schema.evvEvents.locationState }).from(schema.evvEvents)
      .where(and(inArray(schema.evvEvents.evvVisitId, visible.map((v) => v.id)), eq(schema.evvEvents.type, "clock_in"))) : [];
    const GEO: Record<string, string> = { inside_geofence: "Inside geofence", outside_geofence: "Outside geofence", community: "Community setting", registered_location: "Registered location", protected_address: "Protected address" };
    const now = Date.now();
    cite(scope, { ref: "evv:queue", kind: "evv", label: "EVV review queue", href: "/evv?tab=queue" });
    const rows = visible.map((v) => {
      scope.people.add(v.personId);
      const mins = Math.round((now - v.at.getTime()) / 60000);
      const st = states.find((x) => x.id === v.id)?.state;
      return {
        ref: noteRef(scope, { id: v.id, clockInAt: v.at }, `${v.pf} ${v.pl}`), caregiver: `${v.sf} ${v.sl}`, client: `${v.pf} ${v.pl}`, service: `${v.code} ${v.mods.join(" ")}`.trim(),
        clockedInAt: when(v.at), elapsed: `${Math.floor(mins / 60)}h ${mins % 60}m`, geofence: st ? GEO[st] ?? "Location captured" : v.lat == null ? "No GPS fix" : "Location captured",
        missedClockOut: mins > 12 * 60,
      };
    });
    const out: Record<string, unknown> = {
      centralTime: new Date().toLocaleString("en-US", { timeZone: TZ, weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }),
      clockedInNow: rows.filter((r) => !r.missedClockOut), missedClockOuts: rows.filter((r) => r.missedClockOut),
    };
    if (!mineOnly) {
      const { summary, threshold } = await evvSnapshot();
      out.complianceRate = summary.estimatedCompliancePercent == null ? "No EVV visits yet" : `${summary.estimatedCompliancePercent.toFixed(1)}%`;
      out.thresholdPercent = `${threshold}%`;
    }
    return out;
  },
});

const ACTION_KINDS = ["cover_shift", "stage_corrected_claim", "return_held_note", "send_signing_codes", "send_message"] as const;

/** What each card needs before it may even be proposed. Approval re-checks the same rule. */
export const ACTION_ABILITY = { cover_shift: "schedule", stage_corrected_claim: "billing", return_held_note: "edit_visits", send_signing_codes: "manage_people", send_message: null } as const;

const proposeAction = tool({
  name: "propose_action",
  description: "Lay a one-click action card on the user's screen for them to approve. Nothing happens until they press its button, and the server re-checks every rule then. Kinds: cover_shift (shift_id from get_schedule: ranks oriented caregivers under 40 hours with drive time, to Assign or Offer to all), stage_corrected_claim (claim_id from get_billing_and_denials: stages a frequency 7 replacement in the Waystar queue for review, never submits), return_held_note (note_id: returns the note to its caregiver with a respectful message you write saying exactly what to fix), send_signing_codes (texts fresh visit signing codes to active clients who have none; client_ids optional), send_message (staff_id and body: an in-app EVVora message). You can never sign or approve a note, submit a claim, or clock anyone out. After proposing, add at most one sentence.",
  status: () => "Preparing an action for your approval",
  schema: z.object({
    kind: z.enum(ACTION_KINDS),
    shift_id: z.string().optional(), claim_id: z.string().optional(), note_id: z.string().optional(), staff_id: z.string().optional(),
    client_ids: z.array(z.string()).max(40).optional(), message: z.string().max(1200).optional(),
  }),
  json: obj({
    kind: { type: "string", enum: ACTION_KINDS },
    shift_id: str("For cover_shift: shift_id from get_schedule"),
    claim_id: str("For stage_corrected_claim: claim_id from get_billing_and_denials"),
    note_id: str("For return_held_note: the note's id or ref"),
    staff_id: str("For send_message: the team member's staff_id"),
    client_ids: { type: "array", items: { type: "string" }, description: "For send_signing_codes: limit to these clients (default: every active client without a code)" },
    message: str("For return_held_note: the message to the caregiver, plain and respectful, naming exactly what to fix. For send_message: the message body."),
  }, ["kind"]),
  allowed: (u) => Object.values(ACTION_ABILITY).some((a) => a && has(u, a)),
  async run(scope, i) {
    const need = ACTION_ABILITY[i.kind];
    if (need && !has(scope.user, need)) throw new Denied("That action is outside what your role can do.");
    const action = await buildProposal(scope, i);
    (scope.actions ??= []).push(action);
    return { shown: true, note: "The action card is on the user's screen awaiting their approval. Nothing has been done yet. Do not repeat the card; add at most one short sentence." };
  },
});

async function buildProposal(scope: ToolScope, i: { kind: (typeof ACTION_KINDS)[number]; shift_id?: string; claim_id?: string; note_id?: string; staff_id?: string; client_ids?: string[]; message?: string }): Promise<AssistantActionProposal> {
  const id = crypto.randomUUID();
  const db = await getDb();
  const uuid = (raw: string | undefined, what: string) => {
    const v = raw ? resolveId(scope, raw) : "";
    if (!z.uuid().safeParse(v).success) throw new Denied(`Give the ${what} from a lookup first.`);
    return v;
  };
  switch (i.kind) {
    case "cover_shift": {
      const shiftId = uuid(i.shift_id, "shift_id (get_schedule)");
      const [s] = await db.select({ personId: schema.shifts.personId, code: schema.serviceAgreements.serviceCode, mods: schema.serviceAgreements.modifiers, startAt: schema.shifts.startAt })
        .from(schema.shifts).innerJoin(schema.serviceAgreements, eq(schema.serviceAgreements.id, schema.shifts.serviceAgreementId)).where(eq(schema.shifts.id, shiftId)).limit(1);
      if (!s) throw new Denied("That shift was not found.");
      await personFor(scope, s.personId);
      const { findDspCover } = await import("@/app/(app)/scheduling/actions");
      const c = await findDspCover(shiftId);
      if ("error" in c) throw new Denied(c.error);
      const [loc] = await db.select({ city: schema.clientLocations.city }).from(schema.clientLocations).where(and(eq(schema.clientLocations.personId, s.personId), eq(schema.clientLocations.isDefault, true))).limit(1);
      const sameDay = day(s.startAt) === day(new Date());
      return { kind: "cover_shift", id, shiftId, client: c.client, service: `${s.code} ${s.mods.join(" ")}`.trim(), when: `${sameDay ? "Today, " : ""}${c.range}`, place: loc?.city ? `${loc.city}, MN` : null, candidates: c.candidates.filter((x) => !x.nearOt).slice(0, 3), eligible: c.eligible };
    }
    case "stage_corrected_claim": {
      const claimId = uuid(i.claim_id, "claim_id (get_billing_and_denials)");
      const { ws } = await billingSnapshot();
      const d = ws.denials.find((x) => x.id === claimId);
      if (!d) throw new Denied("That claim is not among this pay period's denials.");
      const codes = [d.carc, d.rarc].filter(Boolean) as string[];
      return {
        kind: "stage_corrected_claim", id, claimId, remittanceClaimId: d.remittanceClaimId, claimLabel: d.icn ? `Claim #${d.icn}` : `Claim, ${d.date}`, client: d.personName, amount: money(d.billedCents),
        codes, reason: d.headline, matched: d.agreementNumber ? `SA #${d.agreementNumber} (${d.code})` : d.code, appealHref: d.kind === "denied" ? `/billing/denials/${claimId}/appeal` : null,
      };
    }
    case "return_held_note": {
      if (!has(scope.user, "edit_visits")) throw new Denied("Returning notes is outside what your role can do.");
      const visitId = uuid(i.note_id, "note_id");
      const r = await getVisitRecord(visitId);
      if (!r || !(await canViewPerson(scope.user, r.person.id))) throw new Denied("That note is not on your caseload.");
      scope.people.add(r.person.id);
      const v = r.visit;
      const [addressed] = await db.select({ id: schema.goalEntries.id }).from(schema.goalEntries).where(eq(schema.goalEntries.visitId, v.id)).limit(1);
      const [answered] = addressed ? [addressed] : await db.select({ id: schema.goalResponses.id }).from(schema.goalResponses).where(eq(schema.goalResponses.visitId, v.id)).limit(1);
      const problems = [
        !v.clientSignedAt && !v.clientUnsignedReason ? "Missing client signature" : null,
        !v.staffSignedAt ? "Caregiver has not signed" : null,
        !v.shiftNote?.trim() ? "No progress review" : v.shiftNote.trim().length < 80 ? "Progress review is very short" : null,
        !addressed && !answered ? "No outcome addressed" : null,
      ].filter(Boolean) as string[];
      const message = (i.message ?? "").trim();
      if (message.length < 10) throw new Denied("Write the message to the caregiver: what to fix, plainly and respectfully.");
      return { kind: "return_held_note", id, visitId: v.id, client: `${r.person.firstName} ${r.person.lastName}`, caregiver: `${r.staff.firstName} ${r.staff.lastName}`, caregiverFirst: r.staff.firstName,
        when: `${v.clockInAt.toLocaleDateString("en-US", { timeZone: TZ, month: "short", day: "numeric" })} ${v.serviceCode}`, problems, message: message.replace(/\s*·\s*/g, ", ") };
    }
    case "send_signing_codes": {
      const people = await listPeople();
      const wanted = i.client_ids?.map((c) => resolveId(scope, c));
      const out: { personId: string; name: string; phone: string | null; textable: boolean }[] = [];
      for (const p of people) {
        if (p.status !== "active" || p.signatureCodeHash) continue;
        if (wanted && !wanted.includes(p.id)) continue;
        if (!(await canViewPerson(scope.user, p.id))) continue;
        scope.people.add(p.id);
        out.push({ personId: p.id, name: `${p.firstName} ${p.lastName}`, phone: p.phone, textable: Boolean(p.phone) && p.smsConsent !== false });
      }
      if (!out.length) throw new Denied("Every active client you can see already has a signing code.");
      return { kind: "send_signing_codes", id, clients: out.slice(0, 40) };
    }
    case "send_message": {
      const staffId = uuid(i.staff_id, "staff_id");
      const [u] = await db.select({ id: schema.users.id, active: schema.users.active, f: schema.staff.firstName, l: schema.staff.lastName }).from(schema.users).innerJoin(schema.staff, eq(schema.staff.id, schema.users.staffId)).where(eq(schema.users.staffId, staffId)).limit(1);
      if (!u || !u.active) throw new Denied("That team member has no active login to message.");
      if (u.id === scope.user.id) throw new Denied("You cannot message yourself.");
      const body = (i.message ?? "").trim();
      if (!body) throw new Denied("Write the message first.");
      return { kind: "send_message", id, recipientUserId: u.id, recipient: `${u.f} ${u.l}`, body: body.replace(/\s*·\s*/g, ", ") };
    }
  }
}

/**
 * Names records an earlier answer already found, after re-checking each against this person's own
 * permissions, so a follow-up question can use them without searching again. Anything the person
 * may not open is dropped silently.
 */
export async function seedKnownRefs(scope: ToolScope, refs: readonly string[] | undefined): Promise<string | null> {
  const lines: string[] = [];
  const seen = new Set<string>();
  for (const raw of (refs ?? []).slice(0, 20)) {
    const m = /^(client|staff):([0-9a-f-]{36})$/.exec(raw);
    if (!m || seen.has(m[2])) continue;
    seen.add(m[2]);
    if (m[1] === "client") {
      if (!(await canViewPerson(scope.user, m[2]))) continue;
      const p = await getPerson(m[2]);
      if (p) lines.push(`${p.firstName} ${p.lastName}: client_id ${remember(scope, p.id)}, ref ${clientRef(scope, p)}`);
    } else if (has(scope.user, "view_team")) {
      const st = await getStaff(m[2]);
      if (st) lines.push(`${st.firstName} ${st.lastName}: staff_id ${remember(scope, st.id)}, ref ${staffRef(scope, st)}`);
    }
  }
  return lines.length ? `Records already found earlier in this conversation (use these ids directly; do not search for them again):\n${lines.join("\n")}` : null;
}

const ALL = [findClients, clientOverview, listNotes, getNote, outcomeProgress, medicationRecord, documentationGaps, reviewQueue, staffOverview, schedule, billingReadiness, evvCompliance, progressNumbers, listStaffTool, billingAndDenials, evvStatus, presentSummary, proposeDraft, proposeAction];
type AnyTool = ToolDef<z.ZodType>;

/**
 * The tools this person may use, as the API expects them. Tools they lack are not offered at all.
 * Not `strict`: the API caps strict tools at 24 optional parameters across the whole request (ours
 * have more and it answered 400), and `runTool` validates every input against its Zod schema anyway.
 */
export function toolsFor(user: CurrentUser): { defs: Anthropic.Tool[]; byName: Map<string, AnyTool> } {
  const mine = (ALL as unknown as AnyTool[]).filter((t) => !t.allowed || t.allowed(user));
  return {
    defs: mine.map((t) => ({ name: t.name, description: t.description, input_schema: t.json })),
    byName: new Map(mine.map((t) => [t.name, t])),
  };
}

/** Runs one tool call. Errors become a sentence the model can relay; nothing throws past here. */
export async function runTool(scope: ToolScope, t: AnyTool, input: unknown): Promise<{ ok: boolean; content: string; status: string }> {
  const parsed = t.schema.safeParse(input ?? {});
  if (!parsed.success) return { ok: false, content: `Invalid input: ${parsed.error.issues.map((x) => `${x.path.join(".")} ${x.message}`).join("; ")}`, status: t.name };
  const status = t.status(parsed.data);
  if (t.allowed && !t.allowed(scope.user)) return { ok: false, content: "Not permitted for this user.", status };
  try {
    const content = JSON.stringify(await t.run(scope, parsed.data));
    scope.facts.push(content);
    return { ok: true, content, status };
  } catch (e) {
    if (e instanceof Denied) return { ok: false, content: e.message, status };
    console.error("assistant tool failed", t.name, e instanceof Error ? e.message : "error");
    return { ok: false, content: "That lookup failed. Tell the user it could not be read right now.", status };
  }
}

/** A short description of the page the person is on, resolved under their permissions. */
export async function describeContext(scope: ToolScope): Promise<string> {
  const c = scope.context;
  const lines: string[] = [];
  if (c.personId && z.uuid().safeParse(c.personId).success && (await canViewPerson(scope.user, c.personId))) {
    const p = await getPerson(c.personId);
    if (p) lines.push(`They are on the record of client ${p.firstName} ${p.lastName} (client_id ${remember(scope, p.id)}, ref ${clientRef(scope, p)}).`);
  }
  if (c.staffId && z.uuid().safeParse(c.staffId).success && has(scope.user, "view_team")) {
    const s = await getStaff(c.staffId);
    if (s) lines.push(`They are on the staff record of ${s.firstName} ${s.lastName} (staff_id ${remember(scope, s.id)}).`);
  }
  if (c.visitId && z.uuid().safeParse(c.visitId).success) {
    const db = await getDb();
    const [v] = await db.select({ id: schema.visits.id, personId: schema.visits.personId, staffId: schema.visits.staffId, at: schema.visits.clockInAt }).from(schema.visits).where(eq(schema.visits.id, c.visitId)).limit(1);
    const mine = v && (has(scope.user, "edit_visits") || v.staffId === scope.user.staffId);
    if (v && mine && (await canViewPerson(scope.user, v.personId))) {
      const p = await getPerson(v.personId);
      lines.push(`They have the service record of a note open: note_id ${remember(scope, v.id)}, ${p ? `${p.firstName} ${p.lastName}, ` : ""}${when(v.at)}. A progress_review draft for it can be placed straight into the note's Progress review field once they approve it.`);
      if (p) clientRef(scope, p);
      if (c.noteDraft) {
        const d = c.noteDraft;
        lines.push(`What they have marked on this note so far (unsaved, from the form):\n${JSON.stringify({ interactionLevel: d.interactionLevel ?? null, skills: d.skills, activities: d.activities, tasksCompleted: d.tasks, outcomesAddressed: d.outcomes, goalAnswers: d.goalAnswers, progressReviewAsWritten: d.text || null })}`);
      }
    } else {
      scope.context.visitId = undefined;
    }
  }
  if (!lines.length && c.path) lines.push(`They are on ${c.path}.`);
  return lines.join("\n");
}
