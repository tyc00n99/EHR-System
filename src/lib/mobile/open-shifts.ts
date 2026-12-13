import "server-only";
import { and, desc, eq, gt, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { serviceTypeLabel } from "@/lib/hcpcs";
import { claimOffer, type ClaimResult } from "@/lib/shift-claim";

/**
 * Open shifts offered to one caregiver (`GET /api/mobile/open-shifts`) and the 1-tap claim
 * (`POST /api/mobile/open-shifts/[shiftId]/claim`). Only offers that name this caregiver are listed,
 * and only those were built from the eligible care team, so the list is short and claimable. The
 * claim itself re-runs every rule in `claimOffer`.
 */

export interface MobileOpenShift { offerId: string; shiftId: string; clientName: string; city: string | null; serviceCode: string; serviceLabel: string; startAt: string; endAt: string; hours: number; expiresAt: string }

export async function openShiftsFor(staffId: string, now = new Date()): Promise<MobileOpenShift[]> {
  const db = await getDb();
  const { shiftOffers, shifts, people, serviceAgreements, clientLocations } = schema;
  const rows = await db
    .select({
      offerId: shiftOffers.id, expiresAt: shiftOffers.expiresAt, shift: shifts, first: people.firstName, preferred: people.preferredName, last: people.lastName,
      code: serviceAgreements.serviceCode, modifiers: serviceAgreements.modifiers,
      city: sql<string | null>`(select ${clientLocations.city} from ${clientLocations} where ${clientLocations.personId} = ${people.id} and ${clientLocations.protectedAddress} = false order by ${clientLocations.isDefault} desc limit 1)`,
    })
    .from(shiftOffers)
    .innerJoin(shifts, eq(shifts.id, shiftOffers.shiftId))
    .innerJoin(people, eq(people.id, shifts.personId))
    .innerJoin(serviceAgreements, eq(serviceAgreements.id, shifts.serviceAgreementId))
    .where(and(eq(shiftOffers.status, "open"), gt(shiftOffers.expiresAt, now), eq(shifts.status, "scheduled"), sql`${staffId}::uuid = any(${shiftOffers.offeredStaffIds})`))
    .orderBy(shifts.startAt, desc(shiftOffers.createdAt));
  const seen = new Set<string>();
  return rows.filter((r) => !seen.has(r.shift.id) && seen.add(r.shift.id)).map((r) => ({
    offerId: r.offerId, shiftId: r.shift.id,
    // First name and last initial: enough to recognise a client already on your care team.
    clientName: `${r.preferred || r.first} ${r.last.slice(0, 1)}.`,
    city: r.city, serviceCode: r.code, serviceLabel: serviceTypeLabel(r.code, r.modifiers),
    startAt: r.shift.startAt.toISOString(), endAt: r.shift.endAt.toISOString(),
    hours: Math.round(((r.shift.endAt.getTime() - r.shift.startAt.getTime()) / 3_600_000) * 100) / 100,
    expiresAt: r.expiresAt.toISOString(),
  }));
}

export async function claimShiftFor(actor: { userId: string; staffId: string }, shiftId: string, now = new Date()): Promise<ClaimResult> {
  const db = await getDb();
  const { shiftOffers } = schema;
  // The offer for this shift that names this caregiver; an already-claimed one answers "yours" or "taken".
  const [offer] = await db.select({ id: shiftOffers.id }).from(shiftOffers)
    .where(and(eq(shiftOffers.shiftId, shiftId), sql`${actor.staffId}::uuid = any(${shiftOffers.offeredStaffIds})`))
    .orderBy(sql`case ${shiftOffers.status} when 'open' then 0 when 'claimed' then 1 else 2 end`, desc(shiftOffers.createdAt)).limit(1);
  if (!offer) return { ok: false, code: "NOT_OFFERED", message: "This shift was not offered to you." };
  return claimOffer(actor, offer.id, now);
}
