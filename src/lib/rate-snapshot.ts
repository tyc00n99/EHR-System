/**
 * Pricing a completed visit from the rates frozen on it (Dec 14, 2026). Pure, client-safe.
 *
 * Every completed visit carries `unit_rate_snapshot` (the agreement's billable rate per unit) and
 * `pay_rate_snapshot` (the caregiver's hourly rate on the visit date), set once by the database when
 * the visit completed. Revenue, labor and margin on /owner are computed from those alone, so a raise
 * or a new agreement rate never rewrites a past pay period. The current catalog rates ride along only
 * so the inspector can show what the same visit would read at today's rates.
 */
export interface RateLine {
  units: number;
  minutes: number;
  /** The frozen rates; the current ones when a visit somehow has no snapshot yet (`locked` false). */
  unitRate: number;
  payRate: number;
  currentUnitRate: number;
  currentPayRate: number;
  locked: boolean;
}

const cents = (n: number) => Math.round(n * 100) / 100;

export function lineRevenue(l: Pick<RateLine, "units" | "unitRate">): number { return cents(l.units * l.unitRate); }
export function lineLabor(l: Pick<RateLine, "minutes" | "payRate">): number { return cents((l.minutes / 60) * l.payRate); }

export interface Totals { revenue: number; labor: number; margin: number }

/** Totals at the rates locked on each visit: the only numbers /owner reports. */
export function lockedTotals(lines: RateLine[]): Totals & { lockedCount: number; unlockedCount: number } {
  let revenue = 0, labor = 0, lockedCount = 0;
  for (const l of lines) { revenue += lineRevenue(l); labor += lineLabor(l); if (l.locked) lockedCount++; }
  return { revenue: cents(revenue), labor: cents(labor), margin: cents(revenue - labor), lockedCount, unlockedCount: lines.length - lockedCount };
}

/** The same visits priced at today's catalog rates: what /owner would have drifted to without snapshots. */
export function currentRateTotals(lines: RateLine[]): Totals {
  let revenue = 0, labor = 0;
  for (const l of lines) { revenue += cents(l.units * l.currentUnitRate); labor += cents((l.minutes / 60) * l.currentPayRate); }
  return { revenue: cents(revenue), labor: cents(labor), margin: cents(revenue - labor) };
}

export interface VisitComparison {
  locked: { unitRate: number; payRate: number; margin: number };
  current: { unitRate: number; payRate: number; margin: number };
  /** current margin minus locked margin: how far today's rates would have moved this visit. */
  difference: number;
}

export function compareVisit(l: RateLine): VisitComparison {
  const lockedMargin = cents(lineRevenue(l) - lineLabor(l));
  const currentMargin = cents(cents(l.units * l.currentUnitRate) - cents((l.minutes / 60) * l.currentPayRate));
  return {
    locked: { unitRate: l.unitRate, payRate: l.payRate, margin: lockedMargin },
    current: { unitRate: l.currentUnitRate, payRate: l.currentPayRate, margin: currentMargin },
    difference: cents(currentMargin - lockedMargin),
  };
}
