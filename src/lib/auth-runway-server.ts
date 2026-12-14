import "server-only";
import { and, eq, gte, inArray, notInArray, or, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Executor } from "@/db/audited";
import { chicagoDate } from "@/lib/pay-period";
import { evaluateAgreementRunway, shiftUnits, type Runway } from "@/lib/auth-runway";

const { shifts, visits, serviceAgreements } = schema;

/** Completed (non-void) visit units against an agreement. */
export async function completedUnitsFor(db: Executor, agreementId: string): Promise<number> {
  const [r] = await db.select({ used: sql<number>`coalesce(sum(${visits.units}), 0)::int` }).from(visits)
    .where(and(eq(visits.serviceAgreementId, agreementId), eq(visits.status, "completed")));
  return Number(r?.used ?? 0);
}

/**
 * Units on shifts booked against an agreement and not yet worked: scheduled shifts that have not
 * ended, and shifts in progress. A scheduled shift whose end has passed is a missed visit, not a
 * future commitment, so it is left out. `exclude` drops shifts being moved or replaced.
 */
export async function scheduledUnitsFor(db: Executor, agreementId: string, unitMinutes: number, now = new Date(), exclude: string[] = []): Promise<number> {
  const rows = await db.select({ startAt: shifts.startAt, endAt: shifts.endAt }).from(shifts).where(and(
    eq(shifts.serviceAgreementId, agreementId),
    or(and(eq(shifts.status, "scheduled"), gte(shifts.endAt, now)), eq(shifts.status, "in_progress")),
    exclude.length ? notInArray(shifts.id, exclude) : undefined,
  ));
  return rows.reduce((n, r) => n + shiftUnits(r.startAt, r.endAt, unitMinutes), 0);
}

/** The runway of one agreement with `proposed` windows added. Null when the agreement is gone. */
export async function agreementRunway(agreementId: string, proposed: { startAt: Date; endAt: Date }[] = [], opts: { exclude?: string[]; db?: Executor; now?: Date } = {}): Promise<Runway | null> {
  const db = opts.db ?? (await getDb());
  const now = opts.now ?? new Date();
  const [a] = await db.select().from(serviceAgreements).where(eq(serviceAgreements.id, agreementId)).limit(1);
  if (!a) return null;
  const [completedUnits, scheduledUnits] = await Promise.all([
    completedUnitsFor(db, a.id),
    scheduledUnitsFor(db, a.id, a.unitMinutes, now, opts.exclude),
  ]);
  const proposedUnits = proposed.reduce((n, p) => n + shiftUnits(p.startAt, p.endAt, a.unitMinutes), 0);
  return evaluateAgreementRunway({
    agreement: { authorizedUnits: a.authorizedUnits, priorUnitsUsed: a.priorUnitsUsed, startDate: a.startDate, endDate: a.endDate, unitMinutes: a.unitMinutes },
    completedUnits, scheduledUnits, proposedUnits, today: chicagoDate(now),
  });
}

/** Booked units per agreement, for lists (the client Overview's renewal draft). */
export async function scheduledUnitsByAgreement(agreementIds: string[], now = new Date()): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!agreementIds.length) return out;
  const db = await getDb();
  const rows = await db.select({ id: shifts.serviceAgreementId, startAt: shifts.startAt, endAt: shifts.endAt, unitMinutes: serviceAgreements.unitMinutes })
    .from(shifts).innerJoin(serviceAgreements, eq(serviceAgreements.id, shifts.serviceAgreementId))
    .where(and(inArray(shifts.serviceAgreementId, agreementIds), or(and(eq(shifts.status, "scheduled"), gte(shifts.endAt, now)), eq(shifts.status, "in_progress"))));
  for (const r of rows) out.set(r.id, (out.get(r.id) ?? 0) + shiftUnits(r.startAt, r.endAt, r.unitMinutes));
  return out;
}
