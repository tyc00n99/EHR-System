import "server-only";
import { cache } from "react";
import { and, eq, gte, isNull, lt, ne, sql } from "drizzle-orm";
import { getDb, schema } from "./index";

/**
 * The few counts the office spine shows that nothing else on the page already loads (Dec 12,
 * 2026). One round trip, counted in the database, cached for the request.
 */
export const pipelineCounts = cache(async (dayStart: Date, dayEnd: Date) => {
  const db = await getDb();
  const n = sql<number>`count(*)::int`;
  const [[clients], [team], [live], [today]] = await Promise.all([
    db.select({ n }).from(schema.people).where(eq(schema.people.status, "active")),
    db.select({ n }).from(schema.staff).where(eq(schema.staff.active, true)),
    db.select({ n }).from(schema.visits).where(eq(schema.visits.status, "in_progress")),
    db.select({ n }).from(schema.shifts).where(and(gte(schema.shifts.startAt, dayStart), lt(schema.shifts.startAt, dayEnd), ne(schema.shifts.status, "cancelled"))),
  ]);
  return { clients: clients?.n ?? 0, team: team?.n ?? 0, live: live?.n ?? 0, scheduledToday: today?.n ?? 0 };
});

/** Per client: visits clocked in now, and completed notes still without the client's signature. */
export async function clientNoteFacts() {
  const db = await getDb();
  const v = schema.visits;
  const n = sql<number>`count(*)::int`;
  const [live, unsigned] = await Promise.all([
    db.select({ personId: v.personId, n }).from(v).where(eq(v.status, "in_progress")).groupBy(v.personId),
    db.select({ personId: v.personId, n }).from(v).where(and(eq(v.status, "completed"), isNull(v.clientSignedAt), isNull(v.clientUnsignedReason))).groupBy(v.personId),
  ]);
  return { live: new Map(live.map((r) => [r.personId, r.n])), unsigned: new Map(unsigned.map((r) => [r.personId, r.n])) };
}
