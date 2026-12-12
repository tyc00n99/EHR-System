import "server-only";
import { and, asc, eq, gte, inArray, lte, ne } from "drizzle-orm";
import { getDb, schema } from "./index";
import { getOrganization } from "./queries";
import { getOvertimeRules } from "./pay-queries";
import { aggregatePayroll, asProvider, type PayrollStaffInput, type PayrollProvider } from "@/lib/payroll-export";
import { workweekStart, type PayNote } from "@/lib/pay";
import type { PayPeriod } from "@/lib/pay-period";
import { fromLocalInput } from "@/lib/format";

/** The agency's payroll provider settings. */
export async function getPayrollSettings(): Promise<{ provider: PayrollProvider | null; adpCompanyCode: string | null; adpBatchId: string }> {
  const org = await getOrganization();
  return { provider: asProvider(org.payrollProvider), adpCompanyCode: org.adpCompanyCode, adpBatchId: org.adpBatchId?.trim() || "EVV" };
}

/**
 * Every caregiver's notes and rates for one pay period, read in three queries. Notes start at the
 * workweek holding the period's first day, as the Pay tab reads them. Deliberately no join to
 * `people`: payroll never needs a client's name, so it never reads one.
 */
export async function loadPayrollInputs(period: PayPeriod): Promise<PayrollStaffInput[]> {
  const db = await getDb();
  const ot = await getOvertimeRules();
  const from = fromLocalInput(`${workweekStart(period.startDate, ot.workweekStartDay)}T00:00`);
  const v = schema.visits;
  const notes = await db
    .select({ id: v.id, staffId: v.staffId, personId: v.personId, serviceCode: v.serviceCode, modifiers: v.modifiers, clockInAt: v.clockInAt, clockOutAt: v.clockOutAt, status: v.status, staffSignedAt: v.staffSignedAt, clientSignedAt: v.clientSignedAt, clientUnsignedReason: v.clientUnsignedReason })
    .from(v)
    .where(and(ne(v.status, "void"), gte(v.clockInAt, from), lte(v.clockInAt, period.end)))
    .orderBy(asc(v.clockInAt));
  const staffIds = [...new Set(notes.map((n) => n.staffId))];
  if (!staffIds.length) return [];
  const [team, rates] = await Promise.all([
    db.select().from(schema.staff).where(inArray(schema.staff.id, staffIds)),
    db.select().from(schema.staffPayRates).where(inArray(schema.staffPayRates.staffId, staffIds)).orderBy(asc(schema.staffPayRates.effectiveFrom), asc(schema.staffPayRates.createdAt)),
  ]);
  return team.map((s) => ({
    staffId: s.id, firstName: s.firstName, lastName: s.lastName, title: s.title, payrollExternalId: s.payrollExternalId, exempt: s.overtimeExempt,
    rates: rates.filter((r) => r.staffId === s.id).map((r) => ({ rate: Number(r.rate), effectiveFrom: r.effectiveFrom })),
    fallbackRate: Number(s.payRate ?? 0), hireDate: s.hireDate,
    notes: notes.filter((n) => n.staffId === s.id).map((r): PayNote => ({
      id: r.id, personId: r.personId, clientName: "", serviceCode: r.serviceCode, modifiers: r.modifiers ?? [],
      clockInAt: r.clockInAt, clockOutAt: r.clockOutAt, open: r.status === "in_progress" || !r.clockOutAt,
      staffSigned: Boolean(r.staffSignedAt), clientSigned: Boolean(r.clientSignedAt), clientReason: r.clientUnsignedReason,
    })),
  }));
}

export async function payrollForPeriod(period: PayPeriod, includeHeld: boolean) {
  const [staff, rules] = await Promise.all([loadPayrollInputs(period), getOvertimeRules()]);
  return aggregatePayroll({ staff, period, rules, includeHeld });
}

export async function userNames(ids: (string | null)[]) {
  const want = [...new Set(ids.filter((x): x is string => Boolean(x)))];
  if (!want.length) return new Map<string, string>();
  const db = await getDb();
  const rows = await db.select({ id: schema.users.id, email: schema.users.email, first: schema.staff.firstName, last: schema.staff.lastName })
    .from(schema.users).leftJoin(schema.staff, eq(schema.users.staffId, schema.staff.id)).where(inArray(schema.users.id, want));
  return new Map(rows.map((r) => [r.id, r.first ? `${r.first} ${r.last}` : r.email]));
}
