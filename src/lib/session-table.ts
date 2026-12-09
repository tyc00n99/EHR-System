import "server-only";
import { buildVisitTable } from "./visit-table";
import { addDays, chicagoDate, currentPayPeriod, payPeriodContaining, shiftPayPeriod } from "./pay-period";
import { getPayRules } from "@/db/pay-queries";

type Params = Record<string, string | string[] | undefined>;

export interface SessionPeriod { key: string; label: string; tag: string }

/**
 * The client Sessions tab (Dec 9, 2026): the notes table's rows plus what the inspection sheet
 * reads, grouped by pay period. Defaults to the last two pay periods; the "Pay periods" menu offers
 * this one, the last one, both, or the last 90 days.
 */
export async function buildSessionTable(sp: Params, personId: string) {
  const rules = await getPayRules();
  const cur = currentPayPeriod(rules), prev = shiftPayPeriod(cur, -1, rules);
  const today = chicagoDate(new Date());
  const prev2 = shiftPayPeriod(cur, -2, rules);
  const short = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  const withYear = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  const d = (iso: string) => new Date(`${iso}T12:00:00Z`);
  const span = (a: string, b: string) => a.slice(0, 4) === b.slice(0, 4) ? `${short.format(d(a))} – ${withYear.format(d(b))}` : `${withYear.format(d(a))} – ${withYear.format(d(b))}`;
  const monthStart = (n: number) => { const x = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1 + n, 1)); return x.toISOString().slice(0, 10); };
  const lastMonthEnd = addDays(monthStart(0), -1);
  const range = (key: string, label: string, from: string, to: string, group: string) => ({ key, label, group, hint: span(from, to), param: `from=${from}&to=${to}` });
  // No ceiling on how far back (user, Dec 9: "don't limit me"): the rail runs from one pay period to
  // every note on file, and the calendar takes any two dates.
  const presets = [
    range("last2", "Last 2 pay periods", prev.startDate, cur.endDate, "pay"),
    { key: "this", label: "This pay period", group: "pay", hint: span(cur.startDate, cur.endDate), param: `period=${cur.startDate}` },
    { key: "last", label: "Last pay period", group: "pay", hint: span(prev.startDate, prev.endDate), param: `period=${prev.startDate}` },
    range("last3", "Last 3 pay periods", prev2.startDate, cur.endDate, "pay"),
    range("30", "Last 30 days", addDays(today, -29), today, "days"),
    range("90", "Last 90 days", addDays(today, -89), today, "days"),
    range("month", "This month", monthStart(0), today, "months"),
    range("lastmonth", "Last month", monthStart(-1), lastMonthEnd, "months"),
    range("6m", "Last 6 months", addDays(today, -182), today, "months"),
    range("ytd", "This year", `${today.slice(0, 4)}-01-01`, today, "months"),
    range("12m", "Last 12 months", addDays(today, -364), today, "months"),
    { key: "all", label: "All time", group: "all", hint: "Every note on file", param: `from=2000-01-01&to=${today}` },
  ];
  const vt = await buildVisitTable({ sp, personId, defaultParam: presets[0].param, detail: true, limit: 5000 });
  const preset = presets.find((p) => p.param === vt.range.param)?.key ?? null;

  const periodOf: Record<string, SessionPeriod> = {};
  for (const r of vt.rows) {
    const p = payPeriodContaining(new Date(r.clockInIso), rules);
    const tag = p.startDate === cur.startDate ? "Current pay period" : p.startDate === prev.startDate ? "Previous pay period" : "Pay period";
    const label = span(p.startDate, p.endDate);
    periodOf[r.id] = { key: p.startDate, label, tag };
  }
  return { ...vt, presets, preset, periodOf };
}
