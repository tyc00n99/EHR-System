import "server-only";
import { desc, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { notesById, rollingWindow } from "@/lib/audit-protection";

const { adminTasks, staff, people, visits } = schema;

export type AdminTask = typeof adminTasks.$inferSelect;

export async function listAdminTasks() {
  const db = await getDb();
  return db.select().from(adminTasks).orderBy(desc(adminTasks.updatedAt)).limit(300);
}

/** Everything the detail pane draws for one note similarity task. */
export async function similarityTaskDetail(task: AdminTask) {
  if (!task.staffId) return null;
  const db = await getDb();
  const [s] = await db.select({ id: staff.id, firstName: staff.firstName, lastName: staff.lastName, title: staff.title }).from(staff).where(eq(staff.id, task.staffId)).limit(1);
  const [p] = task.personId ? await db.select({ firstName: people.firstName, lastName: people.lastName }).from(people).where(eq(people.id, task.personId)).limit(1) : [];
  const [flaggedRow] = task.visitId ? await db.select({ id: visits.id, clockInAt: visits.clockInAt, pct: visits.maxSimilarityPct, matchedSessionId: visits.matchedSessionId, serviceCode: visits.serviceCode, modifiers: visits.modifiers, returnedAt: visits.returnedAt, lockedAt: visits.lockedAt }).from(visits).where(eq(visits.id, task.visitId)).limit(1) : [];
  const window = (await rollingWindow(db, task.staffId)).reverse();
  const texts = await notesById(db, [flaggedRow?.id, flaggedRow?.matchedSessionId].filter(Boolean) as string[]);
  const byId = new Map(texts.map((t) => [t.id, t]));
  const flagged = flaggedRow ? byId.get(flaggedRow.id) : undefined;
  const baseline = flaggedRow?.matchedSessionId ? byId.get(flaggedRow.matchedSessionId) : undefined;
  return { staff: s ?? null, person: p ?? null, flaggedRow: flaggedRow ?? null, window, flagged, baseline };
}

export async function staffNames(ids: string[]) {
  if (!ids.length) return new Map<string, string>();
  const db = await getDb();
  const rows = await db.select({ id: staff.id, firstName: staff.firstName, lastName: staff.lastName }).from(staff).where(inArray(staff.id, ids));
  return new Map(rows.map((r) => [r.id, `${r.firstName} ${r.lastName}`]));
}
