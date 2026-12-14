/**
 * The monthly submission cutoff (Dec 14, 2026). Minnesota DHS wants a month's EVV data at the
 * aggregator by a set day of the following month (the 14th by default, `evv_policies`). Pure and
 * client-safe: given today and the policy day it names the month that is closing, its deadline, and
 * whether the Compliance tab should warn, confirm, or stay quiet.
 */
import { submissionDeadlineFor } from "./time";

const shiftMonth = (ym: string, n: number) => { const [y, m] = ym.split("-").map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); };
const lastDay = (ym: string) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).toISOString().slice(0, 10);
const DAY = 86_400_000;

/** The month whose deadline has not passed yet: last month until its deadline day, then this month. */
export function closingMonthFor(today: string, deadlineDay: number): { month: string; from: string; to: string; deadline: string; daysLeft: number } {
  const prev = shiftMonth(today.slice(0, 7), -1);
  const prevDeadline = submissionDeadlineFor(lastDay(prev), deadlineDay);
  const month = prevDeadline >= today ? prev : today.slice(0, 7);
  const deadline = month === prev ? prevDeadline : submissionDeadlineFor(lastDay(month), deadlineDay);
  const daysLeft = Math.round((Date.parse(`${deadline}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / DAY);
  return { month, from: `${month}-01`, to: lastDay(month), deadline, daysLeft };
}

export const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;

export type CutoffMode = "warn" | "clear" | "quiet";

/**
 * Warn when visits are already flagged as near or past a deadline, or when the closing month is
 * within `windowDays` of its cutoff with anything unsent or rejected. Confirm when every completed
 * EVV visit of the closing month is accepted. Otherwise stay quiet.
 */
export function cutoffMode(input: { approaching: number; daysLeft: number; unsubmitted: number; rejected: number; awaitingPoll: number; complete: number; accepted: number; windowDays?: number }): CutoffMode {
  const open = input.unsubmitted + input.rejected;
  if (input.approaching > 0 || (input.daysLeft <= (input.windowDays ?? 5) && open > 0)) return "warn";
  if (input.complete > 0 && open === 0 && input.awaitingPoll === 0 && input.accepted >= input.complete) return "clear";
  return "quiet";
}
