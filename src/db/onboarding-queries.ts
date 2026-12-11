import "server-only";
import { and, count, eq, ne } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { CurrentUser } from "@/lib/auth";

/** Whether this login still has the first-run onboarding to see. */
export async function needsOnboarding(userId: string): Promise<boolean> {
  const db = await getDb();
  const [row] = await db.select({ at: schema.users.onboardedAt }).from(schema.users).where(eq(schema.users.id, userId)).limit(1);
  return !!row && row.at === null;
}

export interface OnboardingCounts {
  clients: number | null;
  team: number | null;
  notes: number | null;
  claims: number | null;
  myClients: number | null;
}

/**
 * The real numbers the "found" screen counts up to. Each one is only read when the login may see
 * that area, so the screen never shows a number its menu would not open.
 */
export async function onboardingCounts(user: CurrentUser): Promise<OnboardingCounts> {
  const db = await getDb();
  const has = (a: string) => user.abilities.includes(a as never);
  const n = (rows: { n: number }[]) => Number(rows[0]?.n ?? 0);
  const [clients, team, notes, claims, myClients] = await Promise.all([
    has("all_clients") ? db.select({ n: count() }).from(schema.people).where(ne(schema.people.status, "discharged")).then(n) : null,
    has("view_team") ? db.select({ n: count() }).from(schema.staff).where(eq(schema.staff.active, true)).then(n) : null,
    has("edit_visits") ? db.select({ n: count() }).from(schema.visits).where(ne(schema.visits.status, "void")).then(n) : null,
    has("billing") ? db.select({ n: count() }).from(schema.claims).then(n) : null,
    user.staffId
      ? db.select({ n: count() }).from(schema.assignments).where(and(eq(schema.assignments.staffId, user.staffId), eq(schema.assignments.active, true))).then(n)
      : null,
  ]);
  return { clients, team, notes, claims, myClients };
}
