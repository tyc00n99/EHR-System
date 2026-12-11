import "server-only";
import { and, desc, eq, inArray, isNotNull, lt, ne } from "drizzle-orm";
import { schema } from "@/db";
import { audited, type Executor } from "@/db/audited";
import { bestMatch, fingerprint, HIT_PCT, ruleHits, RULE_HITS, WINDOW, type Fingerprint } from "@/lib/note-similarity";

/**
 * Audit Protection on the server (Dec 9, 2026). The baselines a narrative is compared with, the
 * score stored when a note is signed, and the rolling rule that opens an admin task. The scoring
 * itself is `src/lib/note-similarity.ts`, shared with the browser.
 */

const { visits, staff, people, adminTasks } = schema;

export interface BaselineNote { id: string; clockInAt: Date; personId: string; staffId: string; text: string }

/**
 * The same caregiver's last seven completed notes for this client written before this visit; when
 * there are fewer than seven, their most recent notes for other clients fill the window.
 */
export async function baselinesFor(db: Executor, v: { id: string; staffId: string; personId: string; clockInAt: Date }): Promise<BaselineNote[]> {
  const cols = { id: visits.id, clockInAt: visits.clockInAt, personId: visits.personId, staffId: visits.staffId, text: visits.shiftNote };
  const base = and(eq(visits.staffId, v.staffId), ne(visits.id, v.id), eq(visits.status, "completed"), isNotNull(visits.shiftNote), lt(visits.clockInAt, v.clockInAt));
  const same = await db.select(cols).from(visits).where(and(base, eq(visits.personId, v.personId))).orderBy(desc(visits.clockInAt)).limit(WINDOW);
  let rows = same;
  if (same.length < WINDOW) {
    const others = await db.select(cols).from(visits).where(and(base, ne(visits.personId, v.personId))).orderBy(desc(visits.clockInAt)).limit(WINDOW - same.length);
    rows = [...same, ...others];
  }
  return rows.filter((r) => (r.text ?? "").trim()).map((r) => ({ ...r, text: r.text! }));
}

/** Fingerprints only: what the browser receives to score as the caregiver types. */
export function fingerprints(rows: BaselineNote[]): { id: string; fp: Fingerprint }[] {
  return rows.map((r) => ({ id: r.id, fp: fingerprint(r.text) }));
}

export function scoreNarrative(text: string, rows: BaselineNote[]): { pct: number; match: BaselineNote | null } {
  const best = bestMatch(text, rows.map((r) => ({ ...r, fp: fingerprint(r.text) })));
  return best ? { pct: best.pct, match: best.match } : { pct: 0, match: null };
}

/**
 * The caregiver's last seven signed, completed notes, newest first, with their stored scores. With
 * `personId` (the shift companion, Dec 11, 2026) it is their last seven submitted sessions for that
 * client: a note scored at clock-out counts before the caregiver signs the full record.
 */
export async function rollingWindow(db: Executor, staffId: string, personId?: string) {
  return db
    .select({ id: visits.id, clockInAt: visits.clockInAt, personId: visits.personId, pct: visits.maxSimilarityPct, matchedSessionId: visits.matchedSessionId, text: visits.shiftNote, serviceCode: visits.serviceCode, modifiers: visits.modifiers })
    .from(visits)
    .where(personId
      ? and(eq(visits.staffId, staffId), eq(visits.personId, personId), eq(visits.status, "completed"), isNotNull(visits.shiftNote))
      : and(eq(visits.staffId, staffId), eq(visits.status, "completed"), isNotNull(visits.staffSignedAt)))
    .orderBy(desc(visits.clockInAt))
    .limit(WINDOW);
}

/**
 * The escalation rule: 2 or more of the caregiver's last 7 notes at 80% or higher opens an admin
 * task. An open task for that caregiver is updated in place, never repeated. Returns the task id.
 */
export async function applyRollingRule(db: Executor, actor: { userId: string | null }, staffId: string, personId?: string): Promise<string | null> {
  const win = await rollingWindow(db, staffId, personId);
  const hits = ruleHits(win.map((w) => w.pct));
  if (hits < RULE_HITS) return null;
  const flagged = win.find((w) => (w.pct ?? 0) >= HIT_PCT)!;
  const [s] = await db.select({ firstName: staff.firstName, lastName: staff.lastName }).from(staff).where(eq(staff.id, staffId)).limit(1);
  const [p] = await db.select({ firstName: people.firstName, lastName: people.lastName }).from(people).where(eq(people.id, flagged.personId)).limit(1);
  const name = s ? `${s.firstName} ${s.lastName}` : "caregiver";
  const values = {
    kind: "note_similarity",
    severity: "needs_review",
    dedupeKey: `note_similarity:${staffId}`,
    title: `Note similarity alert — ${name}`,
    summary: `${hits} of last ${win.length} visits hit ${HIT_PCT}%+ similarity${p ? ` (${p.firstName} ${p.lastName})` : ""}`,
    staffId,
    personId: flagged.personId,
    visitId: flagged.id,
    hits,
  };
  const w = audited(db, actor);
  const [open] = await db.select({ id: adminTasks.id }).from(adminTasks).where(and(eq(adminTasks.dedupeKey, values.dedupeKey), eq(adminTasks.status, "open"))).limit(1);
  if (open) { await w.update(adminTasks, open.id, values); return open.id; }
  return (await w.insert(adminTasks, values)).id;
}

/** Notes by id, for the admin task's side-by-side view. */
export async function notesById(db: Executor, ids: string[]) {
  if (!ids.length) return [];
  return db.select({ id: visits.id, clockInAt: visits.clockInAt, text: visits.shiftNote, staffId: visits.staffId }).from(visits).where(inArray(visits.id, ids));
}
