import "server-only";
import { and, eq, ne } from "drizzle-orm";
import { z } from "zod";
import { schema, type Db } from "@/db";
import { audited } from "@/db/audited";
import type { CurrentUser } from "@/lib/auth";
import { signedLockMessage } from "@/billing/notes";
import { performClockIn, performClockOut, punchTime } from "@/app/(app)/visits/clock-core";

/**
 * `POST /api/mobile/evv/sync`: the caregiver app's queue, replayed (Dec 13, 2026).
 *
 * The phone writes every Clock In, Clock Out and service note to its encrypted local queue first,
 * with a `clientEventId` it minted and the device's own UTC time, then sends the queue here oldest
 * first. Each record is answered on its own:
 *  - `applied`: done now. `duplicate`: this event id was already applied, nothing happened twice.
 *  - `retry`: not yet (a clock-out whose clock-in is still behind it); the phone keeps it and stops
 *    there, so the queue never runs out of order.
 *  - `rejected`: final (not your client, a 72-hour-old punch, a wrong code entered online). The
 *    phone shows the reason and drops it from the automatic queue.
 *  - `conflict` (Dec 14, 2026): the office voided, closed or edited this visit while the phone was
 *    offline. The office's version is never overwritten: the caregiver's record is kept in
 *    `mobile_sync_conflicts` (code withheld), an admin task points the office at it, and the phone
 *    keeps its copy marked "kept for office review". Replaying it answers the same conflict.
 *
 * Clock rules are `performClockIn` / `performClockOut`, the same code the web /clock page runs. Every
 * applied or rejected record leaves a `mobile_sync_events` row with the device time, the server
 * receipt time and whether it was recorded offline: the EVV audit trail of a queued punch.
 */

const eventId = z.string().regex(/^[A-Za-z0-9-]{8,80}$/, "clientEventId must be 8–80 letters, digits or dashes.");
const gps = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), accuracy: z.number().min(0).max(100_000).nullable().optional() }).nullable().optional();
const base = { clientEventId: eventId, recordedAt: z.string().datetime({ offset: true }), offline: z.boolean().default(false), gps };
const visitRef = { visitId: z.uuid().optional(), clockInEventId: eventId.optional() };
const tasks = z.record(z.string().max(80), z.enum(["planned", "met", "partial", "not_met"])).default({});

export const syncOp = z.discriminatedUnion("type", [
  z.object({ ...base, type: z.literal("clock_in"), personId: z.uuid(), serviceAgreementId: z.uuid(), placeOfService: z.string().regex(/^\d{2}$/).default("12") }),
  z.object({
    ...base, ...visitRef, type: z.literal("clock_out"), placeOfService: z.string().regex(/^\d{2}$/).optional(), tasks,
    narrative: z.string().max(4000),
    signature: z.discriminatedUnion("mode", [
      z.object({ mode: z.literal("pin"), code: z.string().regex(/^\d{6}$/) }),
      z.object({ mode: z.literal("unable"), reason: z.string().trim().min(5).max(500) }),
    ]),
  }),
  z.object({ ...base, ...visitRef, type: z.literal("service_note"), tasks, narrative: z.string().max(4000) }),
]);
export type SyncOp = z.infer<typeof syncOp>;

export const syncBody = z.object({ ops: z.array(z.unknown()).min(1).max(50) });

export type ConflictReason = "voided" | "closed" | "edited_by_office" | "signed_locked";

export type SyncOutcome =
  | { clientEventId: string; status: "applied" | "duplicate"; visitId: string; warning?: string }
  | { clientEventId: string; status: "conflict"; visitId: string; reason: ConflictReason; message: string }
  | { clientEventId: string; status: "retry" | "pending"; message: string }
  | { clientEventId: string | null; status: "rejected"; message: string; field?: string };

type Caregiver = CurrentUser & { staffId: string };

async function findVisit(db: Db, user: Caregiver, op: { visitId?: string; clockInEventId?: string }) {
  if (op.visitId) {
    const [v] = await db.select().from(schema.visits).where(eq(schema.visits.id, op.visitId)).limit(1);
    return v ?? null;
  }
  if (op.clockInEventId) {
    const [v] = await db.select().from(schema.visits).where(and(eq(schema.visits.clockInKey, op.clockInEventId), eq(schema.visits.staffId, user.staffId))).limit(1);
    return v ?? null;
  }
  return null;
}

const CONFLICT_MESSAGE: Record<ConflictReason, string> = {
  voided: "The office voided this visit while you were offline. Your record was kept for the office to review.",
  closed: "This visit was already closed when your clock-out arrived. Your times and note were kept for the office to review.",
  edited_by_office: "The office changed this visit while you were offline. Your version was kept for the office to review, nothing was overwritten.",
  signed_locked: "This note was already signed and locked. Your update was kept for the office to review.",
};

/** Fields each kind of record would write. An office edit to any of them is never overwritten. */
const WRITES: Record<"clock_out" | "service_note", string[]> = {
  clock_out: ["clockOutAt", "shiftNote", "placeOfService", "status", "tasks", "units"],
  service_note: ["shiftNote", "tasks", "status"],
};

/** Whether anyone but this caregiver recorded an edit (visit_edits) to a field this record writes. */
async function officeEdited(db: Db, user: Caregiver, visitId: string, kind: keyof typeof WRITES): Promise<boolean> {
  const edits = await db.select({ changes: schema.visitEdits.changes }).from(schema.visitEdits)
    .where(and(eq(schema.visitEdits.visitId, visitId), ne(schema.visitEdits.editedBy, user.id)));
  return edits.some((e) => Object.keys(e.changes ?? {}).some((f) => WRITES[kind].includes(f)));
}

type Visit = typeof schema.visits.$inferSelect;

/** What the caregiver sent, minus the client's code: a signing code is never stored outside its hash. */
function conflictPayload(op: Extract<SyncOp, { type: "clock_out" | "service_note" }>): Record<string, unknown> {
  return {
    recordedAt: op.recordedAt,
    gps: op.gps ?? null,
    narrative: op.narrative,
    tasks: op.tasks,
    ...(op.type === "clock_out" ? {
      placeOfService: op.placeOfService ?? null,
      signature: op.signature.mode === "pin" ? { mode: "pin", codeEntered: true } : { mode: "unable", reason: op.signature.reason },
    } : {}),
  };
}

/**
 * Keeps the caregiver's record for the office and opens (or refreshes) one admin task for the
 * visit. Nothing on the visit itself changes.
 */
async function preserveConflict(db: Db, user: Caregiver, op: Extract<SyncOp, { type: "clock_out" | "service_note" }>, v: Visit, reason: ConflictReason): Promise<SyncOutcome> {
  const w = audited(db, { userId: user.id });
  const [have] = await db.select({ id: schema.mobileSyncConflicts.id }).from(schema.mobileSyncConflicts)
    .where(and(eq(schema.mobileSyncConflicts.userId, user.id), eq(schema.mobileSyncConflicts.clientEventId, op.clientEventId))).limit(1);
  if (!have) {
    await w.insert(schema.mobileSyncConflicts, {
      userId: user.id, staffId: user.staffId, visitId: v.id, clientEventId: op.clientEventId, kind: op.type, reason,
      recordedAt: new Date(op.recordedAt), offline: op.offline, payload: conflictPayload(op),
    });
  }
  try {
    const [person] = await db.select({ first: schema.people.firstName, last: schema.people.lastName }).from(schema.people).where(eq(schema.people.id, v.personId)).limit(1);
    const what = op.type === "clock_out" ? "clock-out" : "note";
    const why = { voided: "voided", closed: "closed", edited_by_office: "edited", signed_locked: "signed and locked" }[reason];
    const values = {
      kind: "mobile_sync_conflict",
      severity: "needs_review",
      dedupeKey: `mobile_conflict:${v.id}`,
      title: `Caregiver record kept for review${person ? `, ${person.first} ${person.last}` : ""}`,
      summary: `${user.staffName ?? "A caregiver"}'s phone sent a ${what} after the office ${why} this visit. Their times and note were kept, and nothing was overwritten. Compare them with the visit and correct it if needed.`,
      staffId: user.staffId,
      personId: v.personId,
      visitId: v.id,
    };
    const [open] = await db.select({ id: schema.adminTasks.id }).from(schema.adminTasks)
      .where(and(eq(schema.adminTasks.dedupeKey, values.dedupeKey), eq(schema.adminTasks.status, "open"))).limit(1);
    if (open) await w.update(schema.adminTasks, open.id, values); else await w.insert(schema.adminTasks, values);
  } catch (e) {
    console.error("[mobile sync] conflict task failed", e instanceof Error ? e.name : "unknown");
  }
  return { clientEventId: op.clientEventId, status: "conflict", visitId: v.id, reason, message: CONFLICT_MESSAGE[reason] };
}

/** A note written during the shift (or after, until the caregiver signs). Never changes clock times. */
async function applyNote(db: Db, user: Caregiver, op: Extract<SyncOp, { type: "service_note" }>): Promise<SyncOutcome> {
  if (!op.visitId && !op.clockInEventId) return { clientEventId: op.clientEventId, status: "rejected", message: "Which visit is this note for?" };
  const v = await findVisit(db, user, op);
  if (!v) return { clientEventId: op.clientEventId, status: "retry", message: "The visit has not reached the agency yet." };
  if (v.staffId !== user.staffId) return { clientEventId: op.clientEventId, status: "rejected", message: "This is not your visit." };
  if (v.status === "void") return preserveConflict(db, user, op, v, "voided");
  if (signedLockMessage(v)) return preserveConflict(db, user, op, v, "signed_locked");
  if (await officeEdited(db, user, v.id, "service_note")) return preserveConflict(db, user, op, v, "edited_by_office");
  const at = punchTime(op.recordedAt);
  if (typeof at === "string") return { clientEventId: op.clientEventId, status: "rejected", message: at };
  await audited(db, { userId: user.id }).update(schema.visits, v.id, {
    shiftNote: op.narrative.trim() || v.shiftNote,
    tasks: v.tasks.map((t) => {
      const status = op.tasks[t.code] ?? t.status ?? (t.completed ? "met" : "planned");
      return { ...t, status, completed: status === "met" || status === "partial" };
    }),
    updatedBy: user.id,
  });
  return { clientEventId: op.clientEventId, status: "applied", visitId: v.id };
}

async function applyOne(db: Db, user: Caregiver, op: SyncOp): Promise<SyncOutcome> {
  const fix = op.gps ? { lat: op.gps.lat, lng: op.gps.lng, accuracy: op.gps.accuracy ?? null } : { lat: null, lng: null, accuracy: null };
  const common = { idempotencyKey: op.clientEventId, clientRecordedAt: op.recordedAt, offline: op.offline, ...fix };
  if (op.type === "service_note") return applyNote(db, user, op);
  if (op.type === "clock_in") {
    const r = await performClockIn(user, { ...common, personId: op.personId, serviceAgreementId: op.serviceAgreementId, placeOfService: op.placeOfService });
    if (r.ok) return { clientEventId: op.clientEventId, status: r.duplicate ? "duplicate" : "applied", visitId: r.visitId, warning: [r.warning, r.authWarning].filter(Boolean).join(" ") || undefined };
    return r.retry ? { clientEventId: op.clientEventId, status: "retry", message: r.message } : { clientEventId: op.clientEventId, status: "rejected", message: r.message, field: r.field };
  }
  // A clock-out names its visit, or its clock-in's event id when that clock-in was queued too.
  if (!op.visitId && !op.clockInEventId) return { clientEventId: op.clientEventId, status: "rejected", message: "Which visit is this clock-out for?" };
  const v = await findVisit(db, user, op);
  if (v && v.staffId !== user.staffId) return { clientEventId: op.clientEventId, status: "rejected", message: "This is not your visit." };
  // Anything the office did to this visit first wins; the caregiver's clock-out is kept, not applied.
  if (v && v.clockOutKey !== op.clientEventId) {
    if (v.status === "void") return preserveConflict(db, user, op, v, "voided");
    if (v.status !== "in_progress") return preserveConflict(db, user, op, v, "closed");
    if (await officeEdited(db, user, v.id, "clock_out")) return preserveConflict(db, user, op, v, "edited_by_office");
  }
  const r = await performClockOut(user, {
    ...common, visitId: op.visitId, clockInKey: op.clockInEventId, placeOfService: op.placeOfService, outcomes: op.tasks, shiftNote: op.narrative, signature: op.signature,
  }, { fromQueue: op.offline });
  if (r.ok) return { clientEventId: op.clientEventId, status: r.duplicate ? "duplicate" : "applied", visitId: r.visitId, warning: r.warning };
  return r.retry ? { clientEventId: op.clientEventId, status: "retry", message: r.message } : { clientEventId: op.clientEventId, status: "rejected", message: r.message, field: r.field };
}

/**
 * Replays a batch in order. Runs inside the caregiver's tenant scope (the route sets it), so every
 * read and write is bound to their agency by row-level security.
 */
export async function syncBatch(db: Db, user: Caregiver, rawOps: unknown[], now = new Date()): Promise<SyncOutcome[]> {
  const out: SyncOutcome[] = [];
  let halted = false;
  for (const raw of rawOps) {
    const parsed = syncOp.safeParse(raw);
    const id = typeof (raw as { clientEventId?: unknown })?.clientEventId === "string" ? (raw as { clientEventId: string }).clientEventId : null;
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      out.push({ clientEventId: id, status: "rejected", message: issue ? `${issue.path.join(".") || "record"}: ${issue.message}` : "Unreadable record." });
      continue;
    }
    const op = parsed.data;
    if (halted) { out.push({ clientEventId: op.clientEventId, status: "pending", message: "Waiting for an earlier record." }); continue; }

    const [seen] = await db.select().from(schema.mobileSyncEvents).where(and(eq(schema.mobileSyncEvents.userId, user.id), eq(schema.mobileSyncEvents.clientEventId, op.clientEventId))).limit(1);
    if (seen) {
      if (seen.status === "conflict" && seen.visitId) {
        const [c] = await db.select({ reason: schema.mobileSyncConflicts.reason }).from(schema.mobileSyncConflicts)
          .where(and(eq(schema.mobileSyncConflicts.userId, user.id), eq(schema.mobileSyncConflicts.clientEventId, op.clientEventId))).limit(1);
        const reason = (c?.reason ?? "edited_by_office") as ConflictReason;
        out.push({ clientEventId: op.clientEventId, status: "conflict", visitId: seen.visitId, reason, message: CONFLICT_MESSAGE[reason] });
      } else {
        out.push(seen.status === "applied" && seen.visitId
          ? { clientEventId: op.clientEventId, status: "duplicate", visitId: seen.visitId }
          : { clientEventId: op.clientEventId, status: "rejected", message: seen.message ?? "This record was refused earlier." });
      }
      continue;
    }

    let r: SyncOutcome;
    try { r = await applyOne(db, user, op); }
    catch (e) {
      console.error("[mobile sync] failed", e instanceof Error ? e.name : "unknown");
      r = { clientEventId: op.clientEventId, status: "retry", message: "The agency could not save this yet." };
    }
    out.push(r);
    if (r.status === "retry") { halted = true; continue; }
    try {
      await db.insert(schema.mobileSyncEvents).values({
        organizationId: user.organizationId, userId: user.id, clientEventId: op.clientEventId, kind: op.type,
        visitId: "visitId" in r ? r.visitId : null, recordedAt: new Date(op.recordedAt), receivedAt: now, offline: op.offline,
        status: r.status === "rejected" ? "rejected" : r.status === "conflict" ? "conflict" : "applied",
        message: r.status === "rejected" || r.status === "conflict" ? r.message.slice(0, 300) : null,
      });
    } catch { /* a concurrent replay recorded it first */ }
  }
  return out;
}
