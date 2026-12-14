import "server-only";
import { and, eq, gte, inArray, lt } from "drizzle-orm";
import { getDb, schema } from "./index";
import { addDays, chicagoDate } from "@/lib/pay-period";
import { fromLocalInput } from "@/lib/format";
import { workweekStart } from "@/lib/pay";
import type { CaregiverWeekInput } from "@/lib/revenue-radar";

/**
 * Hours each active, non-exempt caregiver has worked or is booked for in the current workweek, for
 * the preventable-overtime radar (Dec 14, 2026). Worked = completed visits; a visit still open counts
 * to now; booked = scheduled shifts that have not started yet. Three reads for the whole roster.
 */
export async function caregiverWeekHours(workweekStartDay: number, now = new Date()): Promise<{ weekStart: string; rows: CaregiverWeekInput[] }> {
  const db = await getDb();
  const weekStart = workweekStart(chicagoDate(now), workweekStartDay);
  const from = fromLocalInput(`${weekStart}T00:00`);
  const to = fromLocalInput(`${addDays(weekStart, 7)}T00:00`);
  const [people, worked, booked] = await Promise.all([
    db.select({ id: schema.staff.id, first: schema.staff.firstName, last: schema.staff.lastName, payRate: schema.staff.payRate, exempt: schema.staff.overtimeExempt })
      .from(schema.staff).where(eq(schema.staff.active, true)),
    db.select({ staffId: schema.visits.staffId, in: schema.visits.clockInAt, out: schema.visits.clockOutAt, status: schema.visits.status })
      .from(schema.visits).where(and(gte(schema.visits.clockInAt, from), lt(schema.visits.clockInAt, to), inArray(schema.visits.status, ["completed", "in_progress"]))),
    db.select({ staffId: schema.shifts.staffId, start: schema.shifts.startAt, end: schema.shifts.endAt })
      .from(schema.shifts).where(and(eq(schema.shifts.status, "scheduled"), gte(schema.shifts.startAt, now), lt(schema.shifts.startAt, to))),
  ]);
  const minutes = new Map<string, number>();
  const add = (id: string | null, m: number) => { if (id && m > 0) minutes.set(id, (minutes.get(id) ?? 0) + m); };
  for (const v of worked) add(v.staffId, ((v.out ?? now).getTime() - v.in.getTime()) / 60_000);
  for (const s of booked) add(s.staffId, (s.end.getTime() - s.start.getTime()) / 60_000);
  return {
    weekStart,
    rows: people.map((p) => ({ staffId: p.id, name: `${p.first} ${p.last}`, payRate: Number(p.payRate), exempt: p.exempt, hours: Math.round(((minutes.get(p.id) ?? 0) / 60) * 100) / 100 })),
  };
}
