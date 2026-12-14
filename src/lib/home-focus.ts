import "server-only";
import { and, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { attentionItems } from "@/lib/attention";
import { chicagoDate, currentPayPeriod } from "@/lib/pay-period";
import { getPayRules } from "@/db/pay-queries";
import { payrollDirectory } from "@/db/payroll-queries";
import { serviceTypeLabel } from "@/lib/hcpcs";
import { fromLocalInput } from "@/lib/format";
import type { Ability } from "@/lib/abilities";
import { findDspCover } from "@/app/(app)/scheduling/actions";

/**
 * Office Home's one urgent action and its quiet micro-pills (2A-3, Dec 14, 2026, Tycoon's kit).
 *
 * The focus item is the soonest shift today that needs a person to act: the booked caregiver is
 * gone (inactive or off the care team), or the shift has started with nobody clocked in. Its second
 * line is the cover Vora's scheduler already ranks (`findDspCover`): oriented, eligible, no clash,
 * comfortable travel, fewest weekly hours. Nothing here writes; Assign goes through
 * `assignDspCover`, the same audited action the Schedule uses.
 */

export interface FocusCandidate { staffId: string; name: string; first: string; weekHours: number; away: number | null }
export interface HomeFocus {
  shiftId: string;
  when: string;
  client: string;
  /** "4h IHS w/ training" */
  shift: string;
  reason: "needs_cover" | "late";
  candidate: FocusCandidate | null;
  optionsHref: string;
}
export interface HomePill { key: "offline" | "payroll" | "late"; label: string; href: string; tone: "warn" | "ok" | "danger" }
export interface HomeBrief { live: number; focus: HomeFocus | null; pills: HomePill[] }

const TZ = "America/Chicago";
const time = (d: Date) => new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ }).format(d);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export async function homeBrief(abilities: readonly Ability[], now = new Date()): Promise<HomeBrief> {
  const can = (a: Ability) => abilities.includes(a);
  const db = await getDb();
  const today = chicagoDate(now);
  const dayStart = fromLocalInput(`${today}T00:00`), dayEnd = new Date(dayStart.getTime() + 24 * 3_600_000);

  const [[live], offline, items, cleared, focus] = await Promise.all([
    db.select({ n: sql<number>`count(*)::int` }).from(schema.visits).where(eq(schema.visits.status, "in_progress")),
    can("review")
      ? db.select({ n: sql<number>`count(*)::int` }).from(schema.adminTasks).where(and(eq(schema.adminTasks.kind, "mobile_sync_conflict"), eq(schema.adminTasks.status, "open")))
      : Promise.resolve([{ n: 0 }]),
    can("review") ? attentionItems().catch(() => []) : Promise.resolve([]),
    can("view_pay") ? clearedPayrollShifts().catch(() => 0) : Promise.resolve(0),
    can("schedule") ? focusShift(dayStart, dayEnd, now).catch(() => null) : Promise.resolve(null),
  ]);

  const late = items.filter((i) => i.kind === "compliance" && i.severity === "danger").length;
  const pills: HomePill[] = [];
  const off = offline[0]?.n ?? 0;
  if (off) pills.push({ key: "offline", label: `${plural(off, "offline note diff")}`, href: "/compliance?view=notes", tone: "warn" });
  if (cleared) pills.push({ key: "payroll", label: `${plural(cleared, "payroll shift")} cleared`, href: "/reports/payroll", tone: "ok" });
  if (late) pills.push({ key: "late", label: `${late} late compliance`, href: "/compliance?filter=late", tone: "danger" });
  return { live: live?.n ?? 0, focus, pills };
}

/** Shifts this pay period that payroll can take: clocked out, signed both ways, nothing held. */
async function clearedPayrollShifts() {
  const dir = await payrollDirectory(currentPayPeriod(await getPayRules()));
  let n = 0;
  for (const r of dir.rows) for (const w of r.weeks) for (const s of w.shifts) if (!s.held.length && s.hours != null) n++;
  return n;
}

async function focusShift(dayStart: Date, dayEnd: Date, now: Date): Promise<HomeFocus | null> {
  const db = await getDb();
  const { shifts, people, staff, assignments, serviceAgreements, visits } = schema;
  const rows = await db.select({
    id: shifts.id, startAt: shifts.startAt, endAt: shifts.endAt, staffId: shifts.staffId, personId: shifts.personId,
    first: people.firstName, last: people.lastName, preferred: people.preferredName, staffActive: staff.active,
    code: serviceAgreements.serviceCode, modifiers: serviceAgreements.modifiers,
  }).from(shifts)
    .innerJoin(people, eq(shifts.personId, people.id))
    .innerJoin(staff, eq(shifts.staffId, staff.id))
    .innerJoin(serviceAgreements, eq(shifts.serviceAgreementId, serviceAgreements.id))
    .where(and(eq(shifts.status, "scheduled"), gte(shifts.endAt, now), gte(shifts.startAt, dayStart), lt(shifts.startAt, dayEnd)))
    .orderBy(shifts.startAt);
  if (!rows.length) return null;

  const [pairs, started] = await Promise.all([
    db.select({ staffId: assignments.staffId, personId: assignments.personId }).from(assignments)
      .where(and(eq(assignments.active, true), inArray(assignments.personId, rows.map((r) => r.personId)))),
    db.select({ shiftId: visits.shiftId }).from(visits).where(and(inArray(visits.shiftId, rows.map((r) => r.id)))),
  ]);
  const onTeam = new Set(pairs.map((p) => `${p.staffId}|${p.personId}`));
  const clocked = new Set(started.map((v) => v.shiftId));
  const pick = rows.map((r) => {
    const gone = !r.staffActive || !onTeam.has(`${r.staffId}|${r.personId}`);
    const late = !gone && r.startAt.getTime() + 10 * 60_000 < now.getTime() && !clocked.has(r.id);
    return { r, reason: gone ? "needs_cover" as const : late ? "late" as const : null };
  }).find((x) => x.reason);
  if (!pick) return null;

  const { r, reason } = pick;
  const hours = Math.round(((r.endAt.getTime() - r.startAt.getTime()) / 3_600_000) * 10) / 10;
  const day = chicagoDate(r.startAt);
  let candidate: FocusCandidate | null = null;
  const cover = await findDspCover(r.id).catch(() => null);
  if (cover && !("error" in cover) && cover.candidates[0]) {
    const c = cover.candidates[0];
    candidate = { staffId: c.staffId, name: c.name, first: c.name.split(" ")[0] ?? c.name, weekHours: c.weekHours, away: c.away };
  }
  return {
    shiftId: r.id,
    when: `${time(r.startAt)} Today`,
    client: `${r.preferred || r.first} ${r.last}`,
    shift: `${hours}h ${serviceTypeLabel(r.code, r.modifiers)}`,
    reason: reason!,
    candidate,
    optionsHref: `/scheduling?date=${day}&shift=${r.id}`,
  };
}
