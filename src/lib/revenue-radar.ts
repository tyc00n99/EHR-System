/**
 * "Money left on the table" (Dec 14, 2026): two kinds of revenue an agency can still act on. Pure,
 * client-safe, tested.
 *
 * Expiring unused units: an active service agreement that ends within 30 days with authorized units
 * nobody has used or booked yet. Those units are worth `unitRate` each and disappear at the end date.
 *
 * Preventable overtime: a caregiver whose worked plus booked hours this workweek run past the agency's
 * weekly overtime line. The premium (overtime hours x rate x (multiplier - 1)) is what moving a shift
 * to someone else saves. The line is the agency's own setting, never a hard-coded 40.
 */
export type RadarKind = "unused_units" | "preventable_ot";

export interface RadarRow {
  kind: RadarKind;
  key: string;
  name: string;
  detail: string;
  recoverable: number;
  href: string;
  action: "Schedule" | "Reassign";
  /** Days to the agreement end, or overtime hours, for sorting and the line under the name. */
  sortValue: number;
}

export interface AgreementInput {
  id: string;
  personId: string;
  personName: string;
  serviceCode: string;
  modifiers: string[];
  endDate: string;
  authorizedUnits: number;
  /** Completed units, including units carried over from a previous system. */
  usedUnits: number;
  /** Units on scheduled or in-progress shifts not yet completed. */
  bookedUnits: number;
  unitRate: number;
}

const DAY = 86_400_000;
const days = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / DAY);
const cents = (n: number) => Math.round(n * 100) / 100;
const code = (c: string, mods: string[]) => [c, ...mods].join(" ");

export function expiringUnusedUnits(list: AgreementInput[], today: string, windowDays = 30): RadarRow[] {
  const out: RadarRow[] = [];
  for (const a of list) {
    const left = days(today, a.endDate);
    if (left < 0 || left > windowDays) continue;
    const unused = a.authorizedUnits - a.usedUnits - a.bookedUnits;
    if (unused <= 0 || a.unitRate <= 0) continue;
    const q = new URLSearchParams({ personId: a.personId, agreementId: a.id });
    out.push({
      kind: "unused_units",
      key: `sa:${a.id}`,
      name: a.personName,
      detail: `${code(a.serviceCode, a.modifiers)}, ${unused.toLocaleString("en-US")} unused units expire in ${left} ${left === 1 ? "day" : "days"}`,
      recoverable: cents(unused * a.unitRate),
      href: `/scheduling/new?${q.toString()}`,
      action: "Schedule",
      sortValue: left,
    });
  }
  return out;
}

export interface CaregiverWeekInput {
  staffId: string;
  name: string;
  payRate: number;
  exempt: boolean;
  /** Worked hours this workweek plus hours still booked. */
  hours: number;
}

export function preventableOvertime(list: CaregiverWeekInput[], rules: { weeklyHours: number; multiplier: number }, weekStart: string): RadarRow[] {
  const out: RadarRow[] = [];
  for (const c of list) {
    if (c.exempt || c.payRate <= 0) continue;
    const ot = Math.round((c.hours - rules.weeklyHours) * 100) / 100;
    if (ot <= 0) continue;
    const premium = cents(ot * c.payRate * (rules.multiplier - 1));
    if (premium <= 0) continue;
    out.push({
      kind: "preventable_ot",
      key: `ot:${c.staffId}`,
      name: c.name,
      detail: `${ot.toFixed(1)}h over the ${rules.weeklyHours}h weekly line, ${c.hours.toFixed(1)}h booked this week`,
      recoverable: premium,
      href: `/scheduling?view=weekly&group=staff&date=${weekStart}&q=${encodeURIComponent(c.name)}`,
      action: "Reassign",
      sortValue: ot,
    });
  }
  return out;
}

/** Largest first, then the most urgent. */
export function rankRadar(rows: RadarRow[]): RadarRow[] {
  return [...rows].sort((a, b) => b.recoverable - a.recoverable || a.sortValue - b.sortValue);
}

export function radarTotals(rows: RadarRow[]) {
  const sum = (k?: RadarKind) => cents(rows.filter((r) => !k || r.kind === k).reduce((n, r) => n + r.recoverable, 0));
  return { all: sum(), unused_units: sum("unused_units"), preventable_ot: sum("preventable_ot") };
}
