/** Pure date rules for the client Programming tab's review rail (Dec 17, 2026). */

/** What the rail needs to place the next semi-annual progress review. */
export interface ProgressReviewTiming { lastFinalEnd: string | null; serviceStart: string | null }

export const addMonthsIso = (iso: string, n: number) => { const [y, m, d] = iso.split("-").map(Number); const t = new Date(Date.UTC(y, m - 1 + n, 1)); const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate(); return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`; };
export const chicagoIso = (ms: number) => new Date(ms).toLocaleDateString("en-CA", { timeZone: "America/Chicago" });

/**
 * When the next semi-annual progress review falls. After a finalized review it is six months past
 * that review's period end, and can be overdue. With none on file it is the next six-month mark
 * from the client's service start, which is a cadence, not a deadline missed.
 */
export function nextProgressReview(t: ProgressReviewTiming, todayIso: string): { due: string; overdue: boolean } | null {
  if (t.lastFinalEnd) { const due = addMonthsIso(t.lastFinalEnd, 6); return { due, overdue: due < todayIso }; }
  if (!t.serviceStart) return null;
  let due = addMonthsIso(t.serviceStart, 6);
  for (let k = 2; due < todayIso && k < 400; k++) due = addMonthsIso(t.serviceStart, 6 * k);
  return { due, overdue: false };
}

