/**
 * Payroll catch-up for hours that clear after a caregiver was pushed (Dec 14, 2026, Tycoon's pick).
 * Pure: what a caregiver has cleared now, against the lines already frozen for them in the period's
 * snapshot, decides whether there is anything left to send.
 *
 * - A caregiver with no line that reached payroll is waiting as a whole (the original catch-up).
 * - A caregiver whose every line reached payroll, and who has cleared more since, gets a supplemental
 *   line holding only the difference: regular hours, overtime hours and pay. Hours already sent are
 *   never sent again.
 * - A caregiver with a line that has not reached payroll yet (a failed push, or a period closed without
 *   a push) is waiting on that line. Nothing new is added on top of it.
 * - A drop in hours since the push (a note corrected down) is not a catch-up: nothing negative is ever
 *   sent. That correction is made in the payroll system by hand.
 */
import { round2 } from "./payroll-export";

export interface ClearedNow { staffId: string; regularHours: number; overtimeHours: number; grossPay: number; visitIds?: string[] }
export interface FrozenLine { staffId: string; regularHours: number; overtimeHours: number; grossPay: number; pushedAt: Date | null; visitIds: string[] | null }
export interface CatchUpExtra { staffId: string; regularHours: number; overtimeHours: number; grossPay: number; visitIds: string[] }

const EPS = 0.005;
const hasHours = (l: { regularHours: number; overtimeHours: number }) => l.regularHours > EPS || l.overtimeHours > EPS;

/** The hours this caregiver cleared after their last push, or null when there is nothing new to send. */
export function catchUpOf(now: ClearedNow, frozen: FrozenLine[]): CatchUpExtra | null {
  const mine = frozen.filter((f) => f.staffId === now.staffId);
  if (!mine.length || mine.some((f) => !f.pushedAt)) return null;
  const sum = (k: "regularHours" | "overtimeHours" | "grossPay") => mine.reduce((n, f) => n + f[k], 0);
  const regularHours = round2(now.regularHours - sum("regularHours"));
  const overtimeHours = round2(now.overtimeHours - sum("overtimeHours"));
  const grossPay = round2(now.grossPay - sum("grossPay"));
  if (regularHours < -EPS || overtimeHours < -EPS || grossPay <= EPS) return null;
  const extra = { staffId: now.staffId, regularHours: Math.max(0, regularHours), overtimeHours: Math.max(0, overtimeHours), grossPay };
  if (!hasHours(extra)) return null;
  // Old lines (before Dec 14, 2026) did not record their notes; without them the new notes cannot be named.
  const known = mine.every((f) => f.visitIds);
  const sent = new Set(mine.flatMap((f) => f.visitIds ?? []));
  return { ...extra, visitIds: known ? (now.visitIds ?? []).filter((id) => !sent.has(id)) : [] };
}

export interface PayrollStatus {
  /** Every line reached payroll and nothing new has cleared since: "In payroll". */
  pushed: string[];
  /** Cleared and not fully in payroll: never pushed, a line still unsent, or hours cleared after the push. */
  pending: string[];
  /** Of the pending, those who were pushed and have cleared more since, with the difference. */
  extras: CatchUpExtra[];
}

/** Sorts the cleared caregivers of a period against its snapshot. `cleared` holds only caregivers who may be pushed. */
export function payrollStatus(cleared: ClearedNow[], frozen: FrozenLine[]): PayrollStatus {
  const out: PayrollStatus = { pushed: [], pending: [], extras: [] };
  const staffWithLines = new Set(frozen.map((f) => f.staffId));
  for (const now of cleared) {
    const mine = frozen.filter((f) => f.staffId === now.staffId);
    const allSent = mine.length > 0 && mine.every((f) => f.pushedAt);
    if (!allSent) {
      if (!hasHours(now)) continue;
      out.pending.push(now.staffId);
      // Pushed once already, with a catch-up line not sent yet (a failed push, or closed since): that line is the extra.
      const unsent = mine.filter((f) => !f.pushedAt);
      if (unsent.length < mine.length) out.extras.push({
        staffId: now.staffId,
        regularHours: round2(unsent.reduce((n, f) => n + f.regularHours, 0)), overtimeHours: round2(unsent.reduce((n, f) => n + f.overtimeHours, 0)),
        grossPay: round2(unsent.reduce((n, f) => n + f.grossPay, 0)), visitIds: unsent.flatMap((f) => f.visitIds ?? []),
      });
      continue;
    }
    const extra = catchUpOf(now, mine);
    if (extra) { out.pending.push(now.staffId); out.extras.push(extra); } else out.pushed.push(now.staffId);
  }
  // Someone pushed earlier whose hours are all held again today still reached payroll.
  for (const id of staffWithLines) {
    if (cleared.some((c) => c.staffId === id)) continue;
    if (frozen.filter((f) => f.staffId === id).every((f) => f.pushedAt)) out.pushed.push(id);
  }
  return out;
}
