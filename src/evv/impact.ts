/**
 * Pre-edit DHS impact simulator (Dec 14, 2026). Before an office user changes a visit's clock times
 * by hand, the drawer shows what that edit does to the month's real-time EVV rate: a manually
 * entered or adjusted visit is confirmed but never compliant, so editing a compliant visit moves it
 * from the numerator while it stays in the denominator. DHS grades by calendar month against an
 * 80% floor (Minn. Stat. 256B.073), so the inputs are one calendar month's totals.
 *
 * Pure and deterministic. The rounding is exactly `pct` in `reporting.ts`, so what the drawer
 * predicts is what the Compliance tab will show after the save.
 */

export const DHS_FLOOR_PERCENT = 80;

export interface ImpactInput {
  /** COMPLIANT visits among the month's completed EVV-required visits. */
  currentCompliant: number;
  /** EXEMPT_LIVE_IN visits among them; they count toward the rate like compliant ones. */
  currentExemptLiveIn: number;
  /** Completed EVV-required visits in the month: the denominator. */
  currentComplete: number;
  /** The visit being edited is COMPLIANT (or EXEMPT_LIVE_IN) today. */
  visitCurrentlyCountsAsCompliant: boolean;
  /** The visit is EXEMPT_LIVE_IN: a documented live-in caregiver, so an edit does not cost the rate. */
  visitIsLiveInExempt: boolean;
  dhsMinPercent?: number;
}

export interface ImpactResult {
  currentPercent: number | null;
  projectedPercent: number | null;
  /** projected minus current, one decimal. 0 when nothing changes or there is no rate. */
  deltaPoints: number;
  alreadyNoncompliant: boolean;
  exempt: boolean;
  /** More compliant visits that could still become manual, after this edit, with the rate at or above the floor. */
  manualEditsLeftBeforeFloor: number;
  /** The same count before this edit. */
  manualEditsLeftNow: number;
  /** Live visits the month still needs to reach the floor, after this edit. 0 when at or above it. */
  liveVisitsToReachFloor: number;
  crossesBelowFloor: boolean;
  alreadyBelowFloor: boolean;
  floor: number;
}

/** Identical to `pct` in reporting.ts. */
export const pct = (n: number, d: number) => (d === 0 ? null : Math.round((n / d) * 1000) / 10);
const round1 = (n: number) => Math.round(n * 10) / 10;

/** How many of `verified` can drop out before the rounded rate falls below `min`. */
export function editsLeft(verified: number, complete: number, min: number): number {
  if (complete === 0 || verified <= 0) return 0;
  // Start from the unrounded bound and correct for rounding in either direction.
  let k = Math.max(0, Math.min(verified, Math.floor(verified - (min / 100) * complete) + 1));
  while (k > 0 && (pct(verified - k, complete) ?? 0) < min) k--;
  while (k < verified && (pct(verified - k - 1, complete) ?? 0) >= min) k++;
  return (pct(verified - k, complete) ?? 0) < min ? 0 : k;
}

/** How many more live (compliant) visits lift the rounded rate to `min`. */
export function liveVisitsToReach(verified: number, complete: number, min: number): number {
  if (complete === 0 || (pct(verified, complete) ?? 0) >= min) return 0;
  if (min >= 100) {
    // Only rounding gets a missing visit to 100.0%: (gap)/(complete+n) must be under 0.05%.
    const gap = complete - verified;
    return Math.max(0, Math.ceil(gap / 0.0005) - complete);
  }
  const f = min / 100;
  let n = Math.max(0, Math.ceil((f * complete - verified) / (1 - f)) - 1);
  while (n > 0 && (pct(verified + n - 1, complete + n - 1) ?? 0) >= min) n--;
  while ((pct(verified + n, complete + n) ?? 0) < min) n++;
  return n;
}

export function simulateManualEditImpact(input: ImpactInput): ImpactResult {
  const floor = input.dhsMinPercent ?? DHS_FLOOR_PERCENT;
  const complete = Math.max(0, input.currentComplete);
  const verified = Math.max(0, input.currentCompliant + input.currentExemptLiveIn);
  const costs = input.visitCurrentlyCountsAsCompliant && !input.visitIsLiveInExempt && verified > 0;
  const after = costs ? verified - 1 : verified;
  const currentPercent = pct(verified, complete);
  const projectedPercent = costs ? pct(after, complete) : currentPercent;
  const alreadyBelowFloor = currentPercent != null && currentPercent < floor;
  return {
    currentPercent,
    projectedPercent,
    deltaPoints: currentPercent == null || projectedPercent == null ? 0 : round1(projectedPercent - currentPercent),
    alreadyNoncompliant: !input.visitCurrentlyCountsAsCompliant,
    exempt: input.visitIsLiveInExempt,
    manualEditsLeftBeforeFloor: editsLeft(after, complete, floor),
    manualEditsLeftNow: editsLeft(verified, complete, floor),
    liveVisitsToReachFloor: liveVisitsToReach(after, complete, floor),
    crossesBelowFloor: currentPercent != null && projectedPercent != null && currentPercent >= floor && projectedPercent < floor,
    alreadyBelowFloor,
    floor,
  };
}
