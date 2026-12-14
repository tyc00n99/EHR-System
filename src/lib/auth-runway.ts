/**
 * Authorization runway (Dec 14, 2026): how many units an authorization has left once everything
 * already worked and everything already booked is counted, and what a proposed shift or series
 * would do to it. `authorizationPace` looks back at the burn rate; this looks forward at the
 * calendar, so the schedule can refuse to book care the county has not authorized.
 *
 * Pure: dates are ISO day strings, units come from `computeUnits`, the same rounding the EVV visit
 * (`src/evv/units.ts`) and the 245D note use, so a booked shift and the visit it becomes never
 * disagree about how many units it is worth.
 */
import { computeUnits } from "@/lib/units";

export type RunwayTone = "ok" | "warn" | "danger";

export interface RunwayInput {
  agreement: { authorizedUnits: number; priorUnitsUsed: number; startDate: string; endDate: string; unitMinutes: number };
  /** Units on completed, non-voided visits against this agreement. */
  completedUnits: number;
  /** Units on shifts already booked and not yet worked (scheduled or in progress). */
  scheduledUnits: number;
  /** Units the new shift or series would add; 0 for a read-only check. */
  proposedUnits: number;
  /** Today in Chicago, YYYY-MM-DD. */
  today: string;
}

export interface Runway {
  authorizedUnits: number;
  usedUnits: number;
  scheduledUnits: number;
  proposedUnits: number;
  committedUnits: number;
  remainingBeforeProposed: number;
  remainingAfterProposed: number;
  exceedsUnits: boolean;
  shortfallUnits: number;
  utilizationPct: number;
  daysUntilExpiry: number;
  endDate: string;
  unitMinutes: number;
  tone: RunwayTone;
}

const DAY = 86_400_000;
const dayMs = (iso: string) => Date.parse(`${iso}T12:00:00Z`);

/** Units a booked window is worth, by the same rule as a clocked visit. */
export function shiftUnits(startAt: Date, endAt: Date, unitMinutes = 15): number {
  return computeUnits(startAt, endAt, unitMinutes);
}

/** Hours for a unit count, for labels: 142 units at 15 minutes is 35.5 hours. */
export function unitsToHours(units: number, unitMinutes = 15): number {
  return Math.round(((units * unitMinutes) / 60) * 100) / 100;
}

export function evaluateAgreementRunway(input: RunwayInput): Runway {
  const { agreement: a, today } = input;
  const usedUnits = Math.max(0, a.priorUnitsUsed) + Math.max(0, input.completedUnits);
  const scheduledUnits = Math.max(0, input.scheduledUnits);
  const proposedUnits = Math.max(0, input.proposedUnits);
  const committedUnits = usedUnits + scheduledUnits;
  const remainingBeforeProposed = a.authorizedUnits - committedUnits;
  const remainingAfterProposed = remainingBeforeProposed - proposedUnits;
  const exceedsUnits = remainingAfterProposed < 0;
  const shortfallUnits = Math.max(0, -remainingAfterProposed);
  const utilizationPct = a.authorizedUnits > 0
    ? Math.round(((committedUnits + proposedUnits) / a.authorizedUnits) * 1000) / 10
    : (committedUnits + proposedUnits > 0 ? 100 : 0);
  const daysUntilExpiry = Math.round((dayMs(a.endDate) - dayMs(today)) / DAY);
  const tone: RunwayTone =
    exceedsUnits || remainingBeforeProposed <= 0 || daysUntilExpiry <= 7 ? "danger"
    : utilizationPct >= 85 || daysUntilExpiry <= 30 ? "warn"
    : "ok";
  return {
    authorizedUnits: a.authorizedUnits, usedUnits, scheduledUnits, proposedUnits, committedUnits,
    remainingBeforeProposed, remainingAfterProposed, exceedsUnits, shortfallUnits, utilizationPct,
    daysUntilExpiry, endDate: a.endDate, unitMinutes: a.unitMinutes, tone,
  };
}

/**
 * The dates a new shift or weekly series lands on: the chosen weekdays (or the start date's own
 * weekday when none are ticked) for `repeatWeeks` weeks from the week of `date`, never before
 * `date` and never past the agreement's end. `createShifts` books exactly these dates.
 */
export function seriesDates(opts: { date: string; weekdays: number[]; repeatWeeks: number; endDate: string }): string[] {
  const first = new Date(`${opts.date}T12:00:00Z`);
  const days = opts.weekdays.length ? [...new Set(opts.weekdays)].sort((x, y) => x - y) : [first.getUTCDay()];
  const weekStart = new Date(first); weekStart.setUTCDate(weekStart.getUTCDate() - first.getUTCDay());
  const out: string[] = [];
  for (let week = 0; week < Math.max(1, opts.repeatWeeks); week++) {
    for (const wd of days) {
      const day = new Date(weekStart); day.setUTCDate(weekStart.getUTCDate() + week * 7 + wd);
      const iso = day.toISOString().slice(0, 10);
      if (iso < opts.date || iso > opts.endDate) continue;
      out.push(iso);
    }
  }
  return out;
}

const hrs = (units: number, unitMinutes: number) => {
  const h = unitsToHours(units, unitMinutes);
  return `${h.toLocaleString("en-US")} ${h === 1 ? "hr" : "hrs"}`;
};

/** "142 units (35.5 hrs)". */
export function unitsAndHours(units: number, unitMinutes = 15): string {
  return `${units.toLocaleString("en-US")} ${units === 1 ? "unit" : "units"} (${hrs(units, unitMinutes)})`;
}

/** The refusal `createShifts` returns when a booking would run past the authorization. */
export function overrunMessage(r: Runway, series: boolean): string {
  return `This ${series ? "series" : "shift"} adds ${unitsAndHours(r.proposedUnits, r.unitMinutes)}, exceeding this authorization by ${unitsAndHours(r.shortfallUnits, r.unitMinutes)}. Reduce weeks or hours, or confirm the override to schedule unbillable care.`;
}

/**
 * Units to ask the county for at renewal: the actual daily burn rate over a period as long as the
 * current one, plus a 10% buffer, rounded up to a whole hour of units. Null when there is no
 * history to project from.
 */
export function recommendedRenewalUnits(a: { startDate: string; endDate: string; usedUnits: number; unitMinutes?: number }, today: string): number | null {
  const start = dayMs(a.startDate), end = dayMs(a.endDate), now = Math.min(dayMs(today), end);
  const periodDays = Math.max(1, Math.round((end - start) / DAY) + 1);
  const daysIn = Math.round((now - start) / DAY) + 1;
  if (daysIn < 1 || a.usedUnits <= 0) return null;
  const perDay = a.usedUnits / daysIn;
  const perHour = Math.max(1, Math.round(60 / (a.unitMinutes ?? 15)));
  return Math.ceil((perDay * periodDays * 1.1) / perHour) * perHour;
}
