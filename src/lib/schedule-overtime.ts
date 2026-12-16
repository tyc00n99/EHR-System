/**
 * Overtime on the schedule (Dec 16, 2026, Tycoon's "Straight-time cover" prompt). Pure, client-safe.
 *
 * The line is the agency's own weekly overtime setting (Settings, Pay and overtime: 48 hours by
 * default in Minnesota, 40 where the agency sets it), never a hard-coded 40, and the premium is
 * the agency's multiplier minus one. Daily overtime is left to payroll: the schedule only reasons
 * about the workweek. Overtime-exempt caregivers never carry overtime.
 *
 * Two questions, two answers:
 * - Which card shows the overtime? Chronological: hours add up through the workweek in start
 *   order, and the shift (or the part of it) that crosses the line carries the overtime hours.
 * - What does moving a shift save? Incremental: the shift's full cost with the premium on the
 *   overtime it adds for its caregiver, against the candidate's cost for the hours they would add
 *   on top of their own week. Whole week totals, so the answer does not depend on shift order.
 */

export interface OtRules { weeklyHours: number; multiplier: number }

export interface OtShift {
  id: string;
  staffId: string;
  /** Workweek start (yyyy-mm-dd) the shift belongs to. */
  week: string;
  /** Start instant in ms, for chronological order. */
  startMs: number;
  hours: number;
}

export interface OtShare { overtimeHours: number; preventableOtCost: number }

export const cents = (n: number) => Math.round(n * 100) / 100;
const hrs = (n: number) => Math.round(n * 100) / 100;

/** Premium on `overtimeHours` at `rate`: hours x rate x (multiplier - 1), in cents. */
export function otPremium(overtimeHours: number, rate: number, multiplier: number): number {
  if (overtimeHours <= 0 || rate <= 0 || multiplier <= 1) return 0;
  return cents(overtimeHours * rate * (multiplier - 1));
}

/**
 * Walks each caregiver's workweek in start order and hands the overtime to the shifts that cross
 * the line. `rateFor` gives the hourly base rate in effect for that shift; `exempt` caregivers get none.
 */
export function attributeOvertime(
  list: OtShift[],
  rules: OtRules,
  rateFor: (staffId: string, shiftId: string) => number,
  exempt: (staffId: string) => boolean = () => false,
): Map<string, OtShare> {
  const out = new Map<string, OtShare>();
  const groups = new Map<string, OtShift[]>();
  for (const s of list) {
    const k = `${s.staffId}|${s.week}`;
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(s);
  }
  for (const g of groups.values()) {
    g.sort((a, b) => a.startMs - b.startMs || a.id.localeCompare(b.id));
    let total = 0;
    for (const s of g) {
      const before = total;
      total += Math.max(0, s.hours);
      if (exempt(s.staffId)) continue;
      const ot = hrs(Math.max(0, total - Math.max(before, rules.weeklyHours)));
      if (ot <= 0) continue;
      out.set(s.id, { overtimeHours: ot, preventableOtCost: otPremium(ot, rateFor(s.staffId, s.id), rules.multiplier) });
    }
  }
  return out;
}

/** The overtime hours a shift of `hours` adds on top of `weekHoursBefore`, against the weekly line. */
export function addedOvertime(weekHoursBefore: number, hours: number, line: number): number {
  return hrs(Math.max(0, weekHoursBefore + hours - line) - Math.max(0, weekHoursBefore - line));
}

/** A shift's full labour cost for one caregiver: straight time plus the premium on the overtime it adds. */
export function shiftCost(hours: number, rate: number, weekHoursBefore: number, rules: OtRules, exempt = false): number {
  const ot = exempt ? 0 : addedOvertime(weekHoursBefore, hours, rules.weeklyHours);
  return cents(hours * rate + otPremium(ot, rate, rules.multiplier));
}

export interface CoverCost {
  /** Overtime hours this shift adds for the caregiver booked on it now. */
  sourceOtHours: number;
  /** Overtime hours it would add for the candidate. */
  candidateOtHours: number;
  /** Current cost minus the candidate's cost, in cents. Negative when the swap costs more. */
  savingsDollars: number;
  /** The candidate stays at or under the weekly line with this shift. */
  straightTime: boolean;
}

export function coverCost(input: {
  hours: number;
  rules: OtRules;
  /** The caregiver booked now: their rate and the rest of their week (this shift left out). */
  source: { rate: number; weekHoursBefore: number; exempt: boolean };
  candidate: { rate: number; weekHoursBefore: number; exempt: boolean };
}): CoverCost {
  const { hours, rules, source, candidate } = input;
  const sourceOtHours = source.exempt ? 0 : addedOvertime(source.weekHoursBefore, hours, rules.weeklyHours);
  const candidateOtHours = candidate.exempt ? 0 : addedOvertime(candidate.weekHoursBefore, hours, rules.weeklyHours);
  const now = shiftCost(hours, source.rate, source.weekHoursBefore, rules, source.exempt);
  const then = shiftCost(hours, candidate.rate, candidate.weekHoursBefore, rules, candidate.exempt);
  return { sourceOtHours, candidateOtHours, savingsDollars: cents(now - then), straightTime: candidateOtHours === 0 };
}

export interface RankInput { staffId: string; name: string; weekHours: number; tight: string | null; compliant: boolean; straightTime: boolean; savingsDollars: number }

/**
 * Cover order. When the shift is in overtime, compliant straight-time caregivers who save money
 * come first, biggest saving first. Then the old order: comfortable travel, then fewest weekly hours.
 */
export function rankCover<T extends RankInput>(list: T[], sourceInOt: boolean): T[] {
  const best = (c: T) => sourceInOt && c.compliant && c.straightTime && c.savingsDollars > 0;
  return [...list].sort((a, b) =>
    Number(best(b)) - Number(best(a))
    || (best(a) && best(b) ? b.savingsDollars - a.savingsDollars : 0)
    || Number(b.compliant) - Number(a.compliant)
    || Number(Boolean(a.tight)) - Number(Boolean(b.tight))
    || a.weekHours - b.weekHours
    || a.name.localeCompare(b.name));
}

/** The best straight-time match the popover pre-selects, or null when nobody saves. */
export function bestMatch<T extends RankInput>(ranked: T[], sourceInOt: boolean): T | null {
  const top = ranked[0];
  return top && sourceInOt && top.compliant && top.straightTime && top.savingsDollars > 0 ? top : null;
}

/** "$62.40". */
export const fmtMoney = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** "$62" for a card badge: whole dollars, rounded. */
export const fmtMoneyShort = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

export interface OtSummary { otShiftCount: number; recoverableOtDollars: number; otHours: number }

export function summarizeOvertime(shares: Iterable<OtShare>): OtSummary {
  let otShiftCount = 0, recoverable = 0, otHours = 0;
  for (const s of shares) {
    if (s.overtimeHours <= 0) continue;
    otShiftCount++;
    recoverable += s.preventableOtCost;
    otHours += s.overtimeHours;
  }
  return { otShiftCount, recoverableOtDollars: cents(recoverable), otHours: hrs(otHours) };
}
