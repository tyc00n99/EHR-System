import "server-only";
import { and, desc, eq, gt, lt, ne } from "drizzle-orm";
import { getDb, schema, currentOrganizationId } from "@/db";
import { chicagoDate } from "@/lib/pay-period";
import { fromLocalInput } from "@/lib/format";
import { evaluateGuardrail, type GuardrailResult } from "@/lib/shift-guardrail";

/**
 * Loads the facts `evaluateGuardrail` needs for one caregiver, client and window, and finds a
 * cleared replacement from the client's care team. Used by the Schedule drawer (through a server
 * action) and by `createShifts`, so both read the same rule.
 */

const { staff, staffCredentials, medications, assignments, people, shifts, organizations } = schema;

const minutesOfDay = (d: Date) => {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(d);
  return Number(parts.find((p) => p.type === "hour")?.value ?? 0) * 60 + Number(parts.find((p) => p.type === "minute")?.value ?? 0);
};

export interface GuardrailOutcome extends GuardrailResult { staffName: string; staffTitle: string }

export async function guardrailFor(staffId: string, personId: string, startAt: Date, endAt: Date): Promise<GuardrailOutcome | null> {
  const db = await getDb();
  const [[s], [p], creds, meds, [a], [org]] = await Promise.all([
    db.select().from(staff).where(eq(staff.id, staffId)).limit(1),
    db.select({ firstName: people.firstName, preferredName: people.preferredName }).from(people).where(eq(people.id, personId)).limit(1),
    db.select().from(staffCredentials).where(eq(staffCredentials.staffId, staffId)).orderBy(desc(staffCredentials.completedOn)),
    db.select().from(medications).where(and(eq(medications.personId, personId), eq(medications.active, true))),
    db.select().from(assignments).where(and(eq(assignments.staffId, staffId), eq(assignments.personId, personId), eq(assignments.active, true))).limit(1),
    db.select({ orientationBlocksScheduling: organizations.orientationBlocksScheduling }).from(organizations).where(eq(organizations.id, await currentOrganizationId(db))).limit(1),
  ]);
  if (!s || !p) return null;
  const latest = (t: string) => creds.find((c) => c.type === t) ?? null;
  const startMin = minutesOfDay(startAt);
  const med = latest("medication_admin");
  const r = evaluateGuardrail({
    staffFirst: s.firstName,
    clientFirst: p.preferredName || p.firstName,
    shiftDate: chicagoDate(startAt),
    startMin,
    endMin: startMin + Math.round((endAt.getTime() - startAt.getTime()) / 60000),
    background: { submittedOn: latest("background_study")?.completedOn ?? null, resultsOn: latest("background_study_results")?.completedOn ?? null },
    annualTrainingOn: latest("annual_training")?.completedOn ?? null,
    hireDate: s.hireDate,
    medCert: med ? { completedOn: med.completedOn, expiresOn: med.expiresOn } : null,
    meds: meds.map((m) => ({ name: m.name, times: m.times, startDate: m.startDate, endDate: m.endDate })),
    assigned: Boolean(a),
    orientedOn: a?.orientedOn ?? null,
    orientationBlocks: org?.orientationBlocksScheduling ?? true,
  });
  return { ...r, staffName: `${s.firstName} ${s.lastName}`, staffTitle: s.title };
}

/** Hours already scheduled for this caregiver in the workweek holding `day`. */
export async function weekHours(staffId: string, day: string, weekStartDay: number, except?: string): Promise<number> {
  const d = new Date(day + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() - weekStartDay + 7) % 7));
  const from = fromLocalInput(`${d.toISOString().slice(0, 10)}T00:00`);
  d.setUTCDate(d.getUTCDate() + 7);
  const to = fromLocalInput(`${d.toISOString().slice(0, 10)}T00:00`);
  const db = await getDb();
  const rows = await db.select({ id: shifts.id, startAt: shifts.startAt, endAt: shifts.endAt }).from(shifts)
    .where(and(eq(shifts.staffId, staffId), ne(shifts.status, "cancelled"), lt(shifts.startAt, to), gt(shifts.endAt, from)));
  return rows.filter((r) => r.id !== except).reduce((n, r) => n + (r.endAt.getTime() - r.startAt.getTime()) / 3_600_000, 0);
}

async function clashes(staffId: string, startAt: Date, endAt: Date): Promise<boolean> {
  const db = await getDb();
  const rows = await db.select({ id: shifts.id }).from(shifts).where(and(eq(shifts.staffId, staffId), ne(shifts.status, "cancelled"), lt(shifts.startAt, endAt), gt(shifts.endAt, startAt))).limit(1);
  return rows.length > 0;
}

/**
 * The best cleared caregiver on the client's care team for this window: no blocker, not already
 * booked, fewest hours this week. `cap` is the agency's weekly overtime line.
 */
export async function suggestReplacement(personId: string, startAt: Date, endAt: Date, exceptStaffId?: string): Promise<{ staffId: string; name: string; hours: number; cap: number } | null> {
  const db = await getDb();
  const [org] = await db.select({ otWeeklyHours: organizations.otWeeklyHours, workweekStartDay: organizations.workweekStartDay }).from(organizations).where(eq(organizations.id, await currentOrganizationId(db))).limit(1);
  const team = await db.select({ staffId: assignments.staffId }).from(assignments).innerJoin(staff, eq(staff.id, assignments.staffId))
    .where(and(eq(assignments.personId, personId), eq(assignments.active, true), eq(staff.active, true)));
  const day = chicagoDate(startAt);
  const candidates: { staffId: string; name: string; hours: number }[] = [];
  for (const t of team) {
    if (t.staffId === exceptStaffId) continue;
    const g = await guardrailFor(t.staffId, personId, startAt, endAt);
    if (!g || g.blocked || g.pending) continue;
    if (await clashes(t.staffId, startAt, endAt)) continue;
    candidates.push({ staffId: t.staffId, name: g.staffName, hours: await weekHours(t.staffId, day, org?.workweekStartDay ?? 0) });
  }
  candidates.sort((a, b) => a.hours - b.hours || a.name.localeCompare(b.name));
  const best = candidates[0];
  return best ? { ...best, hours: Math.round(best.hours), cap: Math.round(Number(org?.otWeeklyHours ?? 40)) } : null;
}
