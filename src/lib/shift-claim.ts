import "server-only";
import { and, eq, gt, lt, ne } from "drizzle-orm";
import { currentOrganizationId, getDb, schema } from "@/db";
import { audited } from "@/db/audited";
import { checkEligibility } from "@/lib/shift-eligibility";
import { guardrailFor, weekHours } from "@/lib/shift-guardrail-server";
import { chicagoDate } from "@/lib/pay-period";

/**
 * First-to-claim open shifts (Dec 12, 2026; shared with the caregiver app Dec 13, 2026). One rule
 * for the web offer page and `POST /api/mobile/open-shifts/[shiftId]/claim`:
 *  1. the shift was offered to this caregiver and the offer is still open;
 *  2. assigned and oriented to the client (`checkEligibility`), and no guardrail blocker;
 *  3. a self-claim never takes a caregiver past 40 hours in the agency's workweek: overtime is
 *     the office's call, so the office assigns it instead;
 *  4. then one transaction locks the offer and the shift, re-checks both are open and that the
 *     caregiver is free, and writes the claim.
 */

const { shifts, shiftOffers } = schema;

/** A self-claimed shift may not take a caregiver past this many hours in the workweek. */
export const SELF_CLAIM_WEEK_HOURS = 40;

const chicagoClock = (d: Date) => new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" }).format(d);
const dayName = (d: Date) => new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "America/Chicago" }).format(d);
export const shiftWhen = (a: Date, b: Date) => `${dayName(a)}, ${chicagoClock(a)}–${chicagoClock(b)}`;

export type ClaimResult = { ok: true; message: string; shiftId: string } | { ok: false; message: string; code: "NOT_OFFERED" | "CLOSED" | "TAKEN" | "INELIGIBLE" | "OVERTIME" | "CLASH" };

/** Would `hours` more in that workweek pass the self-claim line? Pure, for the tests. */
export function overSelfClaimLine(alreadyScheduled: number, shiftHours: number, cap = SELF_CLAIM_WEEK_HOURS): boolean {
  return alreadyScheduled + shiftHours > cap + 1e-9;
}

export async function claimOffer(actor: { userId: string; staffId: string }, offerId: string, now = new Date()): Promise<ClaimResult> {
  const { staffId } = actor;
  const db = await getDb();
  const [o0] = await db.select().from(shiftOffers).where(eq(shiftOffers.id, offerId)).limit(1);
  if (!o0 || !o0.offeredStaffIds.includes(staffId)) return { ok: false, code: "NOT_OFFERED", message: "This shift was not offered to you." };
  const [s0] = await db.select().from(shifts).where(eq(shifts.id, o0.shiftId)).limit(1);
  if (!s0 || s0.status !== "scheduled") return { ok: false, code: "CLOSED", message: "This shift is no longer open." };
  if (o0.status === "claimed") return o0.claimedByStaffId === staffId ? { ok: true, shiftId: s0.id, message: "You already have this shift." } : { ok: false, code: "TAKEN", message: "Someone else claimed this shift first." };
  if (o0.status !== "open" || o0.expiresAt <= now) return { ok: false, code: "CLOSED", message: "This offer has closed." };

  const elig = await checkEligibility(staffId, s0.personId);
  if (elig.problem) return { ok: false, code: "INELIGIBLE", message: elig.problem };
  const g = await guardrailFor(staffId, s0.personId, s0.startAt, s0.endAt);
  const block = g?.checks.find((c) => c.state === "blocker");
  if (block) return { ok: false, code: "INELIGIBLE", message: `${block.label}: ${block.detail}` };

  const [org] = await db.select({ workweekStartDay: schema.organizations.workweekStartDay }).from(schema.organizations).where(eq(schema.organizations.id, await currentOrganizationId(db))).limit(1);
  const already = await weekHours(staffId, chicagoDate(s0.startAt), org?.workweekStartDay ?? 0, s0.id);
  const length = (s0.endAt.getTime() - s0.startAt.getTime()) / 3_600_000;
  if (overSelfClaimLine(already, length)) {
    return { ok: false, code: "OVERTIME", message: `Taking this shift would put you over ${SELF_CLAIM_WEEK_HOURS} hours this week. Ask the office to assign it.` };
  }

  return db.transaction(async (tx) => {
    const [o] = await tx.select().from(shiftOffers).where(eq(shiftOffers.id, offerId)).for("update").limit(1);
    if (!o) return { ok: false as const, code: "CLOSED" as const, message: "This offer is gone." };
    if (o.status === "claimed") return o.claimedByStaffId === staffId ? { ok: true as const, shiftId: o.shiftId, message: "You already have this shift." } : { ok: false as const, code: "TAKEN" as const, message: "Someone else claimed this shift first." };
    if (o.status !== "open" || o.expiresAt <= now) return { ok: false as const, code: "CLOSED" as const, message: "This offer has closed." };
    const [s] = await tx.select().from(shifts).where(eq(shifts.id, o.shiftId)).for("update").limit(1);
    if (!s || s.status !== "scheduled") return { ok: false as const, code: "CLOSED" as const, message: "This shift is no longer open." };
    const [clash] = await tx.select({ id: shifts.id }).from(shifts)
      .where(and(eq(shifts.staffId, staffId), ne(shifts.status, "cancelled"), ne(shifts.id, s.id), lt(shifts.startAt, s.endAt), gt(shifts.endAt, s.startAt))).limit(1);
    if (clash) return { ok: false as const, code: "CLASH" as const, message: "You already have a shift in that window." };
    const w = audited(tx, { userId: actor.userId });
    await w.update(shifts, s.id, { staffId });
    await w.update(shiftOffers, o.id, { status: "claimed", claimedByStaffId: staffId });
    const others = await tx.select({ id: shiftOffers.id }).from(shiftOffers)
      .where(and(eq(shiftOffers.shiftId, s.id), eq(shiftOffers.status, "open"), ne(shiftOffers.id, o.id)));
    for (const x of others) await w.update(shiftOffers, x.id, { status: "expired" });
    return { ok: true as const, shiftId: s.id, message: `The shift is yours: ${shiftWhen(s.startAt, s.endAt)}.` };
  });
}
