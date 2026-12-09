import "server-only";
import { buildVisitTable } from "./visit-table";
import { currentPayPeriod, payPeriodContaining, shiftPayPeriod } from "./pay-period";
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
  const short = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  const withYear = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  const d = (iso: string) => new Date(`${iso}T12:00:00Z`);
  const span = (a: string, b: string) => a.slice(0, 4) === b.slice(0, 4) ? `${short.format(d(a))} – ${withYear.format(d(b))}` : `${withYear.format(d(a))} – ${withYear.format(d(b))}`;
  // Two presets and a calendar (user, Dec 9: "just custom with a calendar, last or current pay period").
  const presets = [
    { key: "this", label: "Current pay period", short: "Current period", hint: span(cur.startDate, cur.endDate), param: `period=${cur.startDate}` },
    { key: "last", label: "Last pay period", short: "Last period", hint: span(prev.startDate, prev.endDate), param: `period=${prev.startDate}` },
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

/**
 * The staff record's Notes tab (Dec 9, 2026): the same rows and inspection details as the client
 * Sessions tab, scoped to one caregiver. Defaults to the last two pay periods; the date menu also
 * offers the last 30 days and the current pay period, or any custom range.
 */
export async function buildStaffNotesTable(sp: Params, staffId: string) {
  const rules = await getPayRules();
  const cur = currentPayPeriod(rules), prev = shiftPayPeriod(cur, -1, rules);
  const short = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  const withYear = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  const d = (iso: string) => new Date(`${iso}T12:00:00Z`);
  const span = (a: string, b: string) => a.slice(0, 4) === b.slice(0, 4) ? `${short.format(d(a))} – ${withYear.format(d(b))}` : `${withYear.format(d(a))} – ${withYear.format(d(b))}`;
  const today = chicagoToday();
  const monthAgo = new Date(Date.parse(`${today}T12:00:00Z`) - 29 * 86_400_000).toISOString().slice(0, 10);
  const presets = [
    { key: "last2", label: "Last 2 pay periods", short: "Last 2 periods", hint: span(prev.startDate, cur.endDate), param: `from=${prev.startDate}&to=${cur.endDate}` },
    { key: "this", label: "Current pay period", short: "This period", hint: span(cur.startDate, cur.endDate), param: `period=${cur.startDate}` },
    { key: "30", label: "Last 30 days", short: "30 days", hint: span(monthAgo, today), param: `from=${monthAgo}&to=${today}` },
  ];
  const vt = await buildVisitTable({ sp, staffId, defaultParam: presets[0].param, detail: true, limit: 5000 });
  const preset = presets.find((p) => p.param === vt.range.param)?.key ?? null;

  const periodOf: Record<string, SessionPeriod> = {};
  for (const r of vt.rows) {
    const p = payPeriodContaining(new Date(r.clockInIso), rules);
    const tag = p.startDate === cur.startDate ? "Current pay period" : p.startDate === prev.startDate ? "Previous pay period" : "Pay period";
    periodOf[r.id] = { key: p.startDate, label: span(p.startDate, p.endDate), tag };
  }
  return { ...vt, presets, preset, periodOf };
}

function chicagoToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date());
}
