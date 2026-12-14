import "server-only";
import { signatureStyleOf } from "@/lib/signature-styles";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { audited } from "@/db/audited";
import { findShiftForClockIn, getAgreement, getOrganization, getPerson, getStaff, listAssignmentsForStaff } from "@/db/queries";
import type { VisitTask } from "@/db/schema";
import type { CurrentUser } from "@/lib/auth";
import { applyRollingRule, baselinesFor, scoreNarrative } from "@/lib/audit-protection";
import { NUDGE_PCT } from "@/lib/note-similarity";
import { chicagoDate } from "@/lib/pay-period";
import { verifyPassword } from "@/lib/password";
import { computeUnits } from "@/lib/units";
import { completedUnitsFor } from "@/lib/auth-runway-server";
import { coversDay, renewalPending } from "@/lib/renewal-bridge";
import { DEFAULT_TASKS } from "@/lib/validation";
import { mirrorClockIn, mirrorClockOut } from "@/evv/bridge";

/**
 * Clock-in and clock-out for the mobile shift companion (Dec 11, 2026). One implementation serves
 * the server actions the /clock page calls while online and `POST /api/visits/sync`, which replays
 * punches a phone queued with no signal. Both carry the device's idempotency key, so a retry never
 * makes a second visit or closes one twice, and the device's own timestamp, so a punch synced from
 * a basement an hour later records when it happened.
 */

const { visits } = schema;

/** How far back a queued punch may land, and how far a device clock may run ahead of ours. */
export const MAX_PUNCH_AGE_MS = 72 * 3_600_000;
const MAX_CLOCK_SKEW_MS = 2 * 60_000;

export type OutcomeStatus = NonNullable<VisitTask["status"]>;
export const OUTCOME_STATUSES: OutcomeStatus[] = ["planned", "met", "partial", "not_met"];

/** Two settings a caregiver picks between on the phone. 99 is the agency's community code (billing expects 12 or 99). */
export const SHIFT_PLACES = [{ code: "12", label: "Home" }, { code: "99", label: "Community" }] as const;

const key = z.string().regex(/^[A-Za-z0-9-]{8,80}$/);
const coord = z.number().finite();

export const clockInInput = z.object({
  personId: z.uuid(),
  serviceAgreementId: z.uuid(),
  placeOfService: z.string().regex(/^\d{2}$/),
  lat: coord.min(-90).max(90).nullable().optional(),
  lng: coord.min(-180).max(180).nullable().optional(),
  accuracy: coord.min(0).nullable().optional(),
  idempotencyKey: key.optional(),
  clientRecordedAt: z.string().datetime({ offset: true }).optional(),
  offline: z.boolean().optional(),
});
export type ClockInInput = z.infer<typeof clockInInput>;

export const clockOutInput = z.object({
  visitId: z.uuid().optional(),
  /** A clock-in that was itself queued offline has no visit id yet; its key finds it. */
  clockInKey: key.optional(),
  lat: coord.min(-90).max(90).nullable().optional(),
  lng: coord.min(-180).max(180).nullable().optional(),
  accuracy: coord.min(0).nullable().optional(),
  placeOfService: z.string().regex(/^\d{2}$/).optional(),
  outcomes: z.record(z.string().max(80), z.enum(["planned", "met", "partial", "not_met"])).default({}),
  shiftNote: z.string().trim().min(1, "Write the shift note before clocking out.").max(4000),
  signature: z.discriminatedUnion("mode", [
    z.object({ mode: z.literal("pin"), code: z.string().regex(/^\d{6}$/, "The client code is 6 digits") }),
    z.object({ mode: z.literal("unable"), reason: z.string().trim().min(5, "Explain why the client could not sign.").max(500) }),
    /** Face ID: the visit closes, then the client signs it with their passkey (`/sign/<token>`). */
    z.object({ mode: z.literal("faceid") }),
  ]),
  idempotencyKey: key.optional(),
  clientRecordedAt: z.string().datetime({ offset: true }).optional(),
  offline: z.boolean().optional(),
}).refine((v) => v.visitId || v.clockInKey, { message: "Which visit is this?" });
export type ClockOutInput = z.infer<typeof clockOutInput>;

export type ClockResult =
  | { ok: true; visitId: string; duplicate?: boolean; warning?: string; similarity?: number | null; authWarning?: string }
  | { ok: false; message: string; field?: string; retry?: boolean };

/** The device time of a punch, held to sane bounds; now when the punch was not queued. */
export function punchTime(clientRecordedAt: string | undefined, now = new Date()): Date | string {
  if (!clientRecordedAt) return now;
  const at = new Date(clientRecordedAt);
  if (Number.isNaN(at.getTime())) return "The punch time could not be read.";
  if (at.getTime() > now.getTime() + MAX_CLOCK_SKEW_MS) return "This phone's clock is ahead of the agency's. Check the date and time settings, then try again.";
  if (now.getTime() - at.getTime() > MAX_PUNCH_AGE_MS) return "This punch is more than 72 hours old, so it cannot sync on its own. Ask your supervisor to enter the visit manually.";
  return at;
}

/**
 * What a visit plans for a client: one row per active support plan outcome, or the general task
 * list when the client has none on file. The /clock page draws the same rows before clock-in, so a
 * punch queued offline shows what the server will save.
 */
export async function plannedTasksFor(personIds: string[]): Promise<Map<string, VisitTask[]>> {
  const out = new Map<string, VisitTask[]>();
  if (!personIds.length) return out;
  const db = await getDb();
  const rows = await db.select({ id: schema.goals.id, personId: schema.goals.personId, title: schema.goals.title })
    .from(schema.goals).where(and(inArray(schema.goals.personId, personIds), eq(schema.goals.status, "active"))).orderBy(schema.goals.createdAt);
  for (const id of personIds) {
    const goals = rows.filter((r) => r.personId === id);
    out.set(id, goals.length
      ? goals.map((g) => ({ code: `goal:${g.id}`, label: g.title, completed: false, status: "planned" as const }))
      : DEFAULT_TASKS.map((t) => ({ code: t.code, label: t.label, completed: false, status: "planned" as const })));
  }
  return out;
}

async function snapshotFor(personId: string, staffId: string, agreementId: string) {
  const [org, person, staffRow, agreement] = await Promise.all([getOrganization(), getPerson(personId), getStaff(staffId), getAgreement(agreementId)]);
  if (!person) return "Client not found.";
  if (!staffRow) return "Staff member not found.";
  if (!agreement || agreement.personId !== person.id) return "Service agreement does not belong to this client.";
  if (agreement.status !== "active") return `Service agreement is ${agreement.status}.`;
  const rendering = staffRow.npi ? { renderingIdType: "npi" as const, renderingId: staffRow.npi } : staffRow.umpi ? { renderingIdType: "umpi" as const, renderingId: staffRow.umpi } : null;
  if (!rendering) return "Your staff record has no NPI or UMPI. Ask an administrator to add one.";
  return { person, agreement, snapshot: { providerTaxId: org.taxId, pmi: person.pmi, serviceCode: agreement.serviceCode, modifiers: agreement.modifiers, ...rendering } };
}

/**
 * Clock-in never stops real care over an authorization (Dec 14, 2026). When the agreement has no
 * units left, or this is its last day, the caregiver gets a heads-up and the office gets one open
 * admin task per agreement, updated in place on every later clock-in rather than repeated.
 * Best-effort: a failure here is logged without PHI and the clock-in stands.
 */
async function authorizationOverrun(
  db: Awaited<ReturnType<typeof getDb>>, userId: string,
  agreement: { id: string; agreementNumber: string; serviceCode: string; authorizedUnits: number; priorUnitsUsed: number; endDate: string; personId: string; renewalRequestedOn?: string | null },
  person: { firstName: string; lastName: string }, day: string,
): Promise<string | undefined> {
  // A renewal already asked of the county: the office knows, and the chart lists the bridge notes.
  if (renewalPending(agreement)) return undefined;
  try {
    const used = agreement.priorUnitsUsed + await completedUnitsFor(db, agreement.id);
    const left = agreement.authorizedUnits - used;
    const lastDay = agreement.endDate <= day;
    if (left > 0 && !lastDay) return undefined;
    const why = left <= 0 ? `${used.toLocaleString("en-US")} of ${agreement.authorizedUnits.toLocaleString("en-US")} units used` : `ends ${agreement.endDate}`;
    const values = {
      kind: "authorization_overrun",
      severity: left <= 0 ? "blocker" : "needs_review",
      dedupeKey: `auth_overrun:${agreement.id}`,
      title: `Care past authorization, ${person.firstName} ${person.lastName}`,
      summary: `A caregiver clocked in on ${agreement.agreementNumber} (${agreement.serviceCode}), ${why}. Ask the county case manager for a renewal.`,
      personId: agreement.personId,
    };
    const w = audited(db, { userId });
    const [open] = await db.select({ id: schema.adminTasks.id }).from(schema.adminTasks)
      .where(and(eq(schema.adminTasks.dedupeKey, values.dedupeKey), eq(schema.adminTasks.status, "open"))).limit(1);
    if (open) await w.update(schema.adminTasks, open.id, values); else await w.insert(schema.adminTasks, values);
    return left <= 0
      ? "Heads up: this client's service authorization has no units left. Please notify your coordinator."
      : "Heads up: this client's service authorization ends today. Please notify your coordinator.";
  } catch (e) {
    console.error("[clock-in] authorization check failed", e instanceof Error ? e.name : "unknown");
    return undefined;
  }
}

const isUniqueViolation = (e: unknown) => e instanceof Error && /unique|duplicate key/i.test(`${e.message} ${(e as { cause?: Error }).cause?.message ?? ""}`);

export async function performClockIn(user: CurrentUser, raw: unknown): Promise<ClockResult> {
  if (!user.staffId) return { ok: false, message: "Your login is not linked to a staff record, so you cannot clock in." };
  const parsed = clockInInput.safeParse(raw);
  if (!parsed.success) return { ok: false, message: "This punch is missing something. Choose the client and service again." };
  const d = parsed.data;
  const db = await getDb();

  if (d.idempotencyKey) {
    const [dup] = await db.select({ id: visits.id }).from(visits).where(eq(visits.clockInKey, d.idempotencyKey)).limit(1);
    if (dup) return { ok: true, visitId: dup.id, duplicate: true };
  }
  const at = punchTime(d.clientRecordedAt);
  if (typeof at === "string") return { ok: false, message: at };

  const [open] = await db.select({ id: visits.id }).from(visits).where(and(eq(visits.staffId, user.staffId), eq(visits.status, "in_progress"), isNull(visits.clockOutAt))).limit(1);
  if (open) return { ok: false, message: "You are already clocked in. Clock out first." };

  if (!user.abilities.includes("edit_visits")) {
    const mine = (await listAssignmentsForStaff(user.staffId)).find((a) => a.assignment.active && a.person.id === d.personId);
    if (!mine) return { ok: false, message: "This client is not assigned to you." };
    if (!mine.assignment.orientedOn) return { ok: false, message: "Your orientation to this person has not been recorded. Ask your supervisor." };
  }
  const snap = await snapshotFor(d.personId, user.staffId, d.serviceAgreementId);
  if (typeof snap === "string") return { ok: false, message: snap };
  const { person, agreement, snapshot } = snap;
  if (person.status !== "active") return { ok: false, message: "This client is not active." };
  const day = chicagoDate(at);
  // A pending renewal stretches the window by the bridge's grace (src/lib/renewal-bridge.ts).
  if (!coversDay(agreement, day)) return { ok: false, message: "That day is outside the service agreement dates." };

  const hasFix = d.lat != null && d.lng != null;
  const tasks = (await plannedTasksFor([d.personId])).get(d.personId) ?? [];
  const shift = await findShiftForClockIn(user.staffId, d.personId, at);
  let row;
  try {
    row = await db.transaction(async (tx) => {
      const w = audited(tx, { userId: user.id });
      const v = await w.insert(visits, {
        shiftId: shift?.id ?? null,
        personId: d.personId,
        staffId: user.staffId!,
        serviceAgreementId: d.serviceAgreementId,
        programId: agreement.programId,
        ...snapshot,
        placeOfService: d.placeOfService,
        clockInAt: at,
        clockInLat: hasFix ? d.lat! : null,
        clockInLng: hasFix ? d.lng! : null,
        clockInAccuracyM: hasFix ? d.accuracy ?? null : null,
        clockInKey: d.idempotencyKey ?? null,
        recordedOffline: Boolean(d.offline && d.clientRecordedAt),
        gpsPending: !hasFix,
        manualEntry: false,
        tasks,
        status: "in_progress",
        createdBy: user.id,
        updatedBy: user.id,
      });
      if (shift) await w.update(schema.shifts, shift.id, { status: "in_progress" });
      return v;
    });
  } catch (e) {
    // Two retries of the same punch raced: the first one won, so this one is a duplicate.
    if (d.idempotencyKey && isUniqueViolation(e)) {
      const [dup] = await db.select({ id: visits.id }).from(visits).where(eq(visits.clockInKey, d.idempotencyKey)).limit(1);
      if (dup) return { ok: true, visitId: dup.id, duplicate: true };
    }
    console.error("[clock-in] failed", e instanceof Error ? e.name : "unknown");
    return { ok: false, message: "Could not clock in. Try again.", retry: true };
  }
  await mirrorClockIn(row, user);
  const authWarning = await authorizationOverrun(db, user.id, agreement, person, day);
  return { ok: true, visitId: row.id, warning: hasFix ? undefined : "No GPS fix yet. The visit is saved and flagged for location review.", authWarning };
}

export async function performClockOut(user: CurrentUser, raw: unknown, opts: { fromQueue?: boolean } = {}): Promise<ClockResult> {
  const parsed = clockOutInput.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { ok: false, message: issue?.message ?? "Check the shift note and the client signature.", field: String(issue?.path.at(-1) ?? "") };
  }
  const d = parsed.data;
  const db = await getDb();
  if (d.idempotencyKey) {
    const [dup] = await db.select({ id: visits.id }).from(visits).where(eq(visits.clockOutKey, d.idempotencyKey)).limit(1);
    if (dup) return { ok: true, visitId: dup.id, duplicate: true };
  }
  const [v] = d.visitId
    ? await db.select().from(visits).where(eq(visits.id, d.visitId)).limit(1)
    : await db.select().from(visits).where(eq(visits.clockInKey, d.clockInKey!)).limit(1);
  if (!v) return { ok: false, message: "That visit has not reached the agency yet. It will sync after its clock-in.", retry: true };
  if (v.staffId !== user.staffId && !user.abilities.includes("edit_visits")) return { ok: false, message: "This is not your visit." };
  if (v.status !== "in_progress") return { ok: false, message: "This visit is already closed." };
  const at = punchTime(d.clientRecordedAt);
  if (typeof at === "string") return { ok: false, message: at };
  if (at.getTime() <= v.clockInAt.getTime()) return { ok: false, message: "Clock-out must come after clock-in. Check this phone's time." };

  const [agreement, person] = await Promise.all([getAgreement(v.serviceAgreementId), getPerson(v.personId)]);
  let clientSignedAt: Date | null = null;
  let clientUnsignedReason: string | null = null;
  let method: "pin" | "unable" | null = null;
  let warning: string | undefined;
  if (d.signature.mode === "unable") {
    clientUnsignedReason = d.signature.reason;
    method = "unable";
  } else if (d.signature.mode === "pin") {
    const good = Boolean(person?.signatureCodeHash) && (await verifyPassword(d.signature.code, person!.signatureCodeHash!));
    if (good) { clientSignedAt = at; method = "pin"; }
    // A queued punch cannot ask again: the times are real, so the visit closes and waits for the client.
    else if (opts.fromQueue) warning = "The client's code did not match, so the note is waiting for the client's signature.";
    else return { ok: false, message: person?.signatureCodeHash ? "That code is not correct." : "This client has no signing code yet. Use Face ID, or mark the client unable to sign.", field: "code" };
  }

  // Audit protection: scored against this caregiver's recent notes. It never blocks the clock-out.
  let scored: { pct: number; match: { id: string } | null } | null = null;
  try { scored = scoreNarrative(d.shiftNote, await baselinesFor(db, v)); } catch { scored = null; }

  const hasFix = d.lat != null && d.lng != null;
  const place = d.placeOfService && /^(12|99|14|11|04|33|03)$/.test(d.placeOfService) ? d.placeOfService : v.placeOfService;
  let closed;
  try {
    closed = await db.transaction(async (tx) => {
      const w = audited(tx, { userId: user.id });
      const row = await w.update(visits, v.id, {
        clockOutAt: at,
        clientSignedAt,
        clientSignatureStyle: clientSignedAt ? signatureStyleOf(person?.signatureStyle) : null,
        clientUnsignedReason,
        clientSignMethod: method,
        clockOutLat: hasFix ? d.lat! : null,
        clockOutLng: hasFix ? d.lng! : null,
        clockOutAccuracyM: hasFix ? d.accuracy ?? null : null,
        clockOutKey: d.idempotencyKey ?? null,
        recordedOffline: v.recordedOffline || Boolean(d.offline && d.clientRecordedAt),
        gpsPending: v.gpsPending || !hasFix,
        placeOfService: place,
        tasks: v.tasks.map((t) => {
          const status = d.outcomes[t.code] ?? t.status ?? (t.completed ? "met" : "planned");
          return { ...t, status, completed: status === "met" || status === "partial" };
        }),
        shiftNote: d.shiftNote,
        units: computeUnits(v.clockInAt, at, agreement?.unitMinutes ?? 15),
        ...(scored ? { maxSimilarityPct: scored.pct, matchedSessionId: scored.match?.id ?? null, auditProtectionTriggered: scored.pct >= NUDGE_PCT } : {}),
        status: "completed",
        updatedBy: user.id,
      });
      if (v.shiftId) await w.update(schema.shifts, v.shiftId, { status: "completed" });
      return row;
    });
  } catch (e) {
    if (d.idempotencyKey && isUniqueViolation(e)) return { ok: true, visitId: v.id, duplicate: true };
    console.error("[clock-out] failed", e instanceof Error ? e.name : "unknown");
    return { ok: false, message: "Could not clock out. Try again.", retry: true };
  }
  await mirrorClockOut(closed, user);
  // Two or more of the last seven sessions for this client at 80% or more opens a gentle admin task.
  if (scored) {
    try { await applyRollingRule(db, { userId: user.id }, v.staffId, v.personId); }
    catch (err) { console.error("[audit protection] rule failed", err instanceof Error ? err.name : "unknown"); }
  }
  return { ok: true, visitId: v.id, warning, similarity: scored?.pct ?? null };
}
