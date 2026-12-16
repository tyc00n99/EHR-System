import "server-only";
import { currentOrganizationId } from "@/db";
import { cache } from "react";
import { and, asc, eq, gte, inArray, lte, ne } from "drizzle-orm";
import { getDb, schema } from "./index";
import { DEFAULT_PAY_RULES, type PayRule } from "@/lib/pay-period";
import type { OvertimeRules, PayNote, RateRow } from "@/lib/pay";

/** The agency's pay schedule, oldest rule first. Read once per request. */
export const getPayRules = cache(async (): Promise<PayRule[]> => {
  const db = await getDb();
  const rows = await db.select().from(schema.paySchedules).orderBy(asc(schema.paySchedules.effectiveFrom));
  return rows.length ? rows.map((r) => ({ effectiveFrom: r.effectiveFrom, frequency: r.frequency, anchorDate: r.anchorDate })) : DEFAULT_PAY_RULES;
});

export async function listPaySchedules() {
  const db = await getDb();
  return db.select().from(schema.paySchedules).orderBy(asc(schema.paySchedules.effectiveFrom));
}

export const getOvertimeRules = cache(async (): Promise<OvertimeRules> => {
  const db = await getDb();
  const [o] = await db.select().from(schema.organizations).where(eq(schema.organizations.id, await currentOrganizationId(db))).limit(1);
  return {
    weeklyHours: Number(o?.otWeeklyHours ?? 48),
    dailyHours: o?.otDailyHours != null ? Number(o.otDailyHours) : null,
    multiplier: Number(o?.otMultiplier ?? 1.5),
    workweekStartDay: o?.workweekStartDay ?? 0,
  };
});

/** A person's rates, oldest first. */
export async function listPayRates(staffId: string) {
  const db = await getDb();
  return db.select().from(schema.staffPayRates).where(eq(schema.staffPayRates.staffId, staffId)).orderBy(asc(schema.staffPayRates.effectiveFrom), asc(schema.staffPayRates.createdAt));
}

/**
 * Pay rates for many caregivers at once, oldest first, keyed by staff id, falling back to the staff
 * row's rate when no history exists. What the schedule prices overtime and cover savings with.
 */
export async function payRatesFor(people: { id: string; payRate: string | number | null; hireDate?: string | null }[]): Promise<Map<string, RateRow[]>> {
  const out = new Map<string, RateRow[]>();
  if (!people.length) return out;
  const db = await getDb();
  const rows = await db.select().from(schema.staffPayRates).where(inArray(schema.staffPayRates.staffId, people.map((p) => p.id)))
    .orderBy(asc(schema.staffPayRates.effectiveFrom), asc(schema.staffPayRates.createdAt));
  for (const r of rows) (out.get(r.staffId) ?? out.set(r.staffId, []).get(r.staffId)!).push({ rate: Number(r.rate), effectiveFrom: r.effectiveFrom });
  for (const p of people) if (!out.has(p.id) && p.payRate != null && Number(p.payRate) > 0) out.set(p.id, [{ rate: Number(p.payRate), effectiveFrom: "1900-01-01" }]);
  return out;
}

/** Every note this person clocked in to between two instants, void ones excluded. */
export async function listPayNotes(staffId: string, from: Date, to: Date): Promise<PayNote[]> {
  const db = await getDb();
  const v = schema.visits;
  const rows = await db
    .select({ id: v.id, personId: v.personId, first: schema.people.firstName, last: schema.people.lastName, preferred: schema.people.preferredName, serviceCode: v.serviceCode, modifiers: v.modifiers, clockInAt: v.clockInAt, clockOutAt: v.clockOutAt, status: v.status, staffSignedAt: v.staffSignedAt, clientSignedAt: v.clientSignedAt, clientUnsignedReason: v.clientUnsignedReason })
    .from(v)
    .innerJoin(schema.people, eq(v.personId, schema.people.id))
    .where(and(eq(v.staffId, staffId), ne(v.status, "void"), gte(v.clockInAt, from), lte(v.clockInAt, to)))
    .orderBy(asc(v.clockInAt));
  return rows.map((r) => ({
    id: r.id, personId: r.personId, clientName: `${r.preferred || r.first} ${r.last}`, serviceCode: r.serviceCode, modifiers: r.modifiers ?? [],
    clockInAt: r.clockInAt, clockOutAt: r.clockOutAt, open: r.status === "in_progress" || !r.clockOutAt,
    staffSigned: Boolean(r.staffSignedAt), clientSigned: Boolean(r.clientSignedAt), clientReason: r.clientUnsignedReason,
  }));
}

/** EVV status and manual flag for a caregiver's notes, in one read (My Hub's per-shift pay view). */
export async function listEvvFlagsForVisits(staffId: string, visitIds: string[]): Promise<Map<string, { status: string; manual: boolean }>> {
  const out = new Map<string, { status: string; manual: boolean }>();
  if (!visitIds.length) return out;
  const db = await getDb();
  const e = schema.evvVisits;
  const rows = await db.select({ visitId: e.visitId, status: e.status, manual: e.manualEntry }).from(e).where(and(eq(e.staffId, staffId), inArray(e.visitId, visitIds)));
  for (const r of rows) if (r.visitId) out.set(r.visitId, { status: r.status, manual: r.manual });
  return out;
}
