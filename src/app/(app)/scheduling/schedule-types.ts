/**
 * Shapes and small time helpers the schedule's server page and its client components share
 * (Dec 12, 2026 redesign). Client-safe: no database, no server-only imports.
 */

import type { ServiceCategory, ServiceTone } from "@/lib/hcpcs";

export type ShiftStatus = "scheduled" | "in_progress" | "completed" | "cancelled" | "missed";

/**
 * What a card shows (Dec 17, 2026, the 4-state mockup): Completed (a past visit with EVV), Missed
 * (past with no clock-in, or marked missed), Live (clocked in now) and Upcoming (still to come).
 * Only the first three carry a corner badge; an upcoming shift carries none. Cancelled stays struck.
 */
export type CardState = "completed" | "missed" | "live" | "upcoming" | "cancelled";

/** Derives the card state from the stored status, the linked visit and the clock. */
export function cardState(s: { status: ShiftStatus; visitId: string | null; endIso: string }, nowMs: number): CardState {
  if (s.status === "cancelled") return "cancelled";
  if (s.status === "in_progress") return "live";
  if (s.status === "completed") return "completed";
  if (s.status === "missed") return s.visitId ? "completed" : "missed";
  if (Date.parse(s.endIso) <= nowMs) return s.visitId ? "completed" : "missed";
  return "upcoming";
}

export interface SchedShift {
  id: string;
  /** yyyy-mm-dd in Chicago, the day the shift starts. */
  date: string;
  /** Minutes past Chicago midnight of `date`. `endMin` can pass 1440 for an overnight shift. */
  startMin: number;
  endMin: number;
  startIso: string;
  endIso: string;
  personId: string;
  personName: string;
  staffId: string;
  staffName: string;
  /** "IHS w/o training", "IHS w/ training", "Homemaker"… never the claim line. */
  service: string;
  category: ServiceCategory;
  /** Service type key from hcpcs.ts: what the Services filter and the card tint follow. */
  typeId: string;
  tone: ServiceTone;
  /** Completed, Missed, Live, Upcoming or Cancelled, as the card draws it. */
  state: CardState;
  /** Code and modifiers, kept for billing and the Quick Edit drawer. */
  code: string;
  agreementId: string;
  status: ShiftStatus;
  visitId: string | null;
  /** A caregiver is clocked in on this shift right now. */
  live: boolean;
  /** Needs a DSP: the booked caregiver is inactive or no longer on this client's care team. */
  open: boolean;
  /** Part of a weekly series: a move or client swap asks "this visit only" or "all following". */
  seriesId: string | null;
  /** Units left on the authorization, set only when fewer than 4 remain (the burn pill). */
  unitsLeft: number | null;
  /** An open first-to-claim offer: how many caregivers it went to. */
  offered: number | null;
  /**
   * Estimated drive from this caregiver's previous visit that day (another client). `tight` when the
   * drive is longer than the gap: the Day timeline draws only those; the Team week draws every one.
   */
  driveIn: { mins: number; gapMins: number; tight: boolean } | null;
  /** Units left on the authorization behind this shift, whatever the level (the tooltip shows it). */
  authLeft: number | null;
  /** Chicago minutes past midnight of the clock-in, for a live shift's running time. */
  liveSinceMin: number | null;
  /** Hours of this shift past the agency's weekly overtime line, counted through the workweek in start order. */
  overtimeHours: number;
  /**
   * The overtime premium on those hours (hours x rate x (multiplier - 1)), in dollars. Null when the
   * viewer may not see pay rates or no rate is on file; the card then says the hours instead.
   */
  preventableOtCost: number | null;
}

/** The week's overtime for the header: shifts carrying overtime and the premium they cost. */
export interface OtHeader { otShiftCount: number; recoverableOtDollars: number | null; otHours: number; weeklyLine: number }

export interface SchedRow {
  id: string;
  name: string;
  initials: string;
  href: string;
  todayHours: number;
  weekHours: number;
  /** Clients only: the active authorization with the fewest units left, for the rail's meter. */
  auth?: { left: number; total: number } | null;
  /** Weekdays (0 = Sunday) with an availability window; null when none is configured. */
  availDays?: number[] | null;
}

export interface Suggestion { personId: string; name: string }

export const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");

/** "8 AM", "8:30", "Noon": one end of a range. */
function clock(min: number, withMeridiem: boolean) {
  const m = ((min % 1440) + 1440) % 1440;
  if (m === 720) return "Noon";
  if (m === 0) return "Midnight";
  const h = Math.floor(m / 60), mm = m % 60;
  const base = `${h % 12 === 0 ? 12 : h % 12}${mm ? `:${String(mm).padStart(2, "0")}` : ""}`;
  return withMeridiem ? `${base} ${h < 12 ? "AM" : "PM"}` : base;
}

/** "8:30–10:30 AM", "11:30 AM–1:30 PM", "10–Noon", "Noon–2 PM". */
export function fmtRange(startMin: number, endMin: number) {
  const a = ((startMin % 1440) + 1440) % 1440, b = ((endMin % 1440) + 1440) % 1440;
  const special = (m: number) => m === 0 || m === 720;
  if (special(a) || special(b)) return `${clock(a, !special(a) && !(b === 720 && a < 720))}–${clock(b, !special(b))}`;
  return (a < 720) === (b < 720) && b > a ? `${clock(a, false)}–${clock(b, true)}` : `${clock(a, true)}–${clock(b, true)}`;
}

export const fmtTime = (min: number) => clock(min, true);

/** One end of a card's range, never "Noon": "9 AM", "12:30". */
function plain(min: number, withMeridiem: boolean) {
  const m = ((min % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60), mm = m % 60;
  const base = `${h % 12 === 0 ? 12 : h % 12}${mm ? `:${String(mm).padStart(2, "0")}` : ""}`;
  return withMeridiem ? `${base} ${h < 12 ? "AM" : "PM"}` : base;
}

/** A shift card's single line: "9 AM–12 PM", "12:30–3:30 PM", "3–6 PM". The end is always whole. */
export function fmtSpan(startMin: number, endMin: number) {
  const a = ((startMin % 1440) + 1440) % 1440, b = ((endMin % 1440) + 1440) % 1440;
  const same = (a < 720) === (b < 720) && b > a;
  return same ? `${plain(a, false)}–${plain(b, true)}` : `${plain(a, true)}–${plain(b, true)}`;
}

/** "1h 42m", "38m": how long a live visit has run. */
export const fmtElapsed = (mins: number) => { const m = Math.max(0, Math.round(mins)); return m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m` : `${m}m`; };

/** Hour labels down the timeline: "8 AM", "Noon", "1 PM". */
export const hourLabel = (h: number) => (h % 24 === 12 ? "Noon" : h % 24 === 0 ? "12 AM" : `${h % 12 === 0 ? 12 : h % 12} ${h % 24 < 12 ? "AM" : "PM"}`);

export const hours1 = (h: number) => (Math.round(h * 10) / 10).toFixed(1);

/** The weekly line the hour meter and DSP cover measure against. */
export const WEEK_CAP = 40;
export const NEAR_CAP = 38;

/** Under this many units left on an authorization, cards and Point & Ask show a renewal notice. */
export const LOW_UNITS = 4;

/** "Saturdays" for a yyyy-mm-dd date: the recurring-series prompt's "All following Saturdays". */
export const weekdayPlural = (date: string) => new Date(date + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" }) + "s";
