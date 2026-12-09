/**
 * Whether an authorization's units are being used at a pace that lasts to its end date.
 *
 * Pure: dates are ISO day strings, so the same call gives the same answer in a test, on the server
 * and in the browser. Everything is counted in units (15 minutes each), as the authorization is.
 */

export type PaceTone = "ok" | "hot" | "low" | "neutral";

export interface Pace {
  tone: PaceTone;
  /** Short label for the row: "On pace", "Runs out ~May 12", "~440 units unused". */
  label: string;
  /** Share of the authorization's days that have passed, 0–1. */
  elapsed: number;
  /** Share of the units used, 0–1 (can exceed 1 when overbilled). */
  used: number;
  unitsLeft: number;
  /** ISO day the units run out at this pace, when that is before the end date. */
  runsOutOn: string | null;
}

const DAY = 86_400_000;
const toMs = (iso: string) => Date.parse(`${iso}T12:00:00Z`);
const fmt = (ms: number) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(ms));

export function authorizationPace(a: { startDate: string; endDate: string; authorizedUnits: number; unitsUsed: number }, today: string): Pace {
  const start = toMs(a.startDate), end = toMs(a.endDate), now = toMs(today);
  const totalDays = Math.max(1, Math.round((end - start) / DAY) + 1);
  const daysIn = Math.min(totalDays, Math.max(0, Math.round((now - start) / DAY) + 1));
  const elapsed = daysIn / totalDays;
  const total = Math.max(1, a.authorizedUnits);
  const used = a.unitsUsed / total;
  const unitsLeft = Math.max(0, a.authorizedUnits - a.unitsUsed);
  const base = { elapsed, used, unitsLeft, runsOutOn: null };

  if (now < start) return { ...base, tone: "neutral", label: `Starts ${fmt(start)}` };
  if (now > end) return { ...base, tone: "neutral", label: "Ended" };
  if (a.unitsUsed >= a.authorizedUnits) return { ...base, tone: "hot", label: "All units used" };
  // Two weeks of use says too little about a year-long authorization to project from.
  if (daysIn < 14) return { ...base, tone: "neutral", label: "Just started" };

  const perDay = a.unitsUsed / daysIn;
  const projected = perDay * totalDays;
  if (projected > total * 1.05 && perDay > 0) {
    const outMs = start + Math.ceil(total / perDay) * DAY;
    if (outMs < end) return { ...base, tone: "hot", label: `Runs out ~${fmt(outMs)}`, runsOutOn: new Date(outMs).toISOString().slice(0, 10) };
  }
  if (projected < total * 0.8) {
    const unused = Math.round(total - projected);
    return { ...base, tone: "low", label: `~${unused.toLocaleString()} units unused` };
  }
  return { ...base, tone: "ok", label: "On pace" };
}
