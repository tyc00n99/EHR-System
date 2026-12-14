"use server";

import { and, eq, inArray, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { audited } from "@/db/audited";
import { requireAbility } from "@/lib/auth";
import { chicagoDate } from "@/lib/pay-period";
import { uncoveredVisits, visitsForRenewal } from "@/lib/renewal-bridge";

/**
 * Renewal-pending bridge actions (Dec 14, 2026). See `src/lib/renewal-bridge.ts` for the rules.
 * Every write goes through `audited`; every id that comes from the page is checked against the
 * client it is said to belong to.
 */

type Result = { ok: boolean; message: string };
const { serviceAgreements, visits, shifts, billingExclusions } = schema;
const uuid = z.string().uuid();
const isoDay = /^\d{4}-\d{2}-\d{2}$/;
const todayChicago = () => chicagoDate(new Date());

function refresh(personId: string) {
  revalidatePath(`/clients/${personId}`);
  revalidatePath("/scheduling");
  revalidatePath("/attention");
  revalidatePath("/billing");
}

async function agreementFor(personId: string, agreementId: string) {
  if (!uuid.safeParse(agreementId).success || !uuid.safeParse(personId).success) return null;
  const db = await getDb();
  const [a] = await db.select().from(serviceAgreements).where(eq(serviceAgreements.id, agreementId)).limit(1);
  return a && a.personId === personId ? a : null;
}

/** Records that the county was asked to renew, which opens the bridge. */
export async function markRenewalPending(personId: string, agreementId: string, requestedOn: string, note?: string): Promise<Result> {
  const user = await requireAbility("manage_people");
  const a = await agreementFor(personId, agreementId);
  if (!a) return { ok: false, message: "That authorization was not found." };
  if (a.archivedAt || a.status === "cancelled") return { ok: false, message: "This authorization is archived or cancelled. Restore it before marking a renewal." };
  if (!isoDay.test(requestedOn) || requestedOn > todayChicago()) return { ok: false, message: "Enter the date you asked the county, today or earlier." };
  const db = await getDb();
  // An agreement marked expired or exhausted goes back to active: the renewal is what it waits on.
  await audited(db, { userId: user.id }).update(serviceAgreements, a.id, {
    renewalRequestedOn: requestedOn, renewalMarkedBy: user.id, renewalNote: note?.trim().slice(0, 500) || null,
    ...(a.status !== "active" ? { status: "active" as const } : {}),
  });
  refresh(personId);
  return { ok: true, message: "Renewal marked as pending. Care can continue for 90 days past the end date while you wait." };
}

/** Closes the bridge without moving anything, for when the renewal was entered on this agreement or the request was withdrawn. */
export async function clearRenewalPending(personId: string, agreementId: string): Promise<Result> {
  const user = await requireAbility("manage_people");
  const a = await agreementFor(personId, agreementId);
  if (!a) return { ok: false, message: "That authorization was not found." };
  if (!a.renewalRequestedOn) return { ok: true, message: "No renewal was pending." };
  await audited(await getDb(), { userId: user.id }).update(serviceAgreements, a.id, { renewalRequestedOn: null, renewalMarkedBy: null, renewalNote: null });
  refresh(personId);
  return { ok: true, message: "Renewal no longer pending." };
}

/**
 * The county's renewal came in as a new agreement: the notes and booked shifts from the gap move
 * onto it, so they bill against the dates the county backdated. Only same-service notes dated
 * inside the new agreement move, and never one already on a claim. The bridge closes.
 */
export async function applyRenewal(personId: string, fromId: string, toId: string): Promise<Result> {
  const user = await requireAbility("manage_people");
  const [from, to] = await Promise.all([agreementFor(personId, fromId), agreementFor(personId, toId)]);
  if (!from || !to || from.id === to.id) return { ok: false, message: "Choose the renewal agreement for this client." };
  if (to.status !== "active" || to.archivedAt) return { ok: false, message: "The renewal agreement must be active." };
  if (to.serviceCode !== from.serviceCode || [...to.modifiers].sort().join(" ") !== [...from.modifiers].sort().join(" ")) {
    return { ok: false, message: "The renewal must be for the same service code and modifiers." };
  }
  const db = await getDb();
  const done = await db.transaction(async (tx) => {
    const w = audited(tx, { userId: user.id });
    const rows = await tx.select({ id: visits.id, clockInAt: visits.clockInAt, units: visits.units, lockedAt: visits.lockedAt }).from(visits)
      .where(and(eq(visits.serviceAgreementId, from.id), eq(visits.status, "completed")));
    const locked = new Set(rows.filter((r) => r.lockedAt).map((r) => r.id));
    const uncovered = uncoveredVisits(from, rows.map((r) => ({ id: r.id, date: chicagoDate(r.clockInAt), units: r.units })));
    const moving = visitsForRenewal(to, uncovered).filter((v) => !locked.has(v.id));
    for (const v of moving) await w.update(visits, v.id, { serviceAgreementId: to.id });
    // Booked care past the old end date follows the renewal too.
    const future = await tx.select({ id: shifts.id, startAt: shifts.startAt }).from(shifts)
      .where(and(eq(shifts.serviceAgreementId, from.id), inArray(shifts.status, ["scheduled", "in_progress"])));
    let shiftsMoved = 0;
    for (const s of future) {
      const day = chicagoDate(s.startAt);
      if (day > from.endDate && day >= to.startDate && day <= to.endDate) { await w.update(shifts, s.id, { serviceAgreementId: to.id }); shiftsMoved++; }
    }
    await w.update(serviceAgreements, from.id, { renewalRequestedOn: null, renewalMarkedBy: null, renewalNote: null });
    return { notes: moving.length, shifts: shiftsMoved, left: uncovered.length - moving.length };
  });
  refresh(personId);
  const parts = [`${done.notes} note${done.notes === 1 ? "" : "s"}`, `${done.shifts} booked shift${done.shifts === 1 ? "" : "s"}`];
  return { ok: true, message: `Moved ${parts.join(" and ")} onto the renewal.${done.left ? ` ${done.left} note${done.left === 1 ? " is" : "s are"} still outside any authorization.` : ""}` };
}

/** Takes uncovered notes out of billing for good, when no renewal covers them. Reversible from Billing. */
export async function writeOffBridgeNotes(personId: string, visitIds: string[]): Promise<Result> {
  const user = await requireAbility("billing");
  const ids = visitIds.filter((v) => uuid.safeParse(v).success).slice(0, 500);
  if (!ids.length || !uuid.safeParse(personId).success) return { ok: false, message: "Choose the notes to write off." };
  const db = await getDb();
  const rows = await db.select({ id: visits.id }).from(visits)
    .where(and(inArray(visits.id, ids), eq(visits.personId, personId), isNull(visits.lockedAt)));
  const had = new Set((await db.select({ visitId: billingExclusions.visitId }).from(billingExclusions).where(inArray(billingExclusions.visitId, ids))).map((r) => r.visitId));
  const todo = rows.filter((r) => !had.has(r.id));
  const w = audited(db, { userId: user.id });
  for (const r of todo) await w.insert(billingExclusions, { organizationId: user.organizationId, visitId: r.id, reason: "Written off: no authorization covers this date", createdBy: user.id });
  refresh(personId);
  return { ok: true, message: todo.length ? `Wrote off ${todo.length} note${todo.length === 1 ? "" : "s"}. They stay on the record and can be put back from Billing.` : "Nothing left to write off." };
}
