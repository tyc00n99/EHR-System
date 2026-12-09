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
  const presets = [
    { key: "last2", label: "Last 2", param: `from=${prev.startDate}&to=${cur.endDate}` },
    { key: "this", label: "This pay period", param: `period=${cur.startDate}` },
    { key: "last", label: "Last pay period", param: `period=${prev.startDate}` },
    { key: "90", label: "Last 90 days", param: `from=${addDays(today, -89)}&to=${today}` },
  ];
  const vt = await buildVisitTable({ sp, personId, defaultParam: presets[0].param, detail: true });
  const preset = presets.find((p) => p.param === vt.range.param)?.key ?? null;

  const short = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  const withYear = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  const d = (iso: string) => new Date(`${iso}T12:00:00Z`);
  const periodOf: Record<string, SessionPeriod> = {};
  for (const r of vt.rows) {
    const p = payPeriodContaining(new Date(r.clockInIso), rules);
    const tag = p.startDate === cur.startDate ? "Current pay period" : p.startDate === prev.startDate ? "Previous pay period" : "Pay period";
    const label = p.startDate.slice(0, 4) === p.endDate.slice(0, 4) ? `${short.format(d(p.startDate))} – ${withYear.format(d(p.endDate))}` : `${withYear.format(d(p.startDate))} – ${withYear.format(d(p.endDate))}`;
    periodOf[r.id] = { key: p.startDate, label, tag };
  }
  return { ...vt, presets: presets.map(({ key, label, param }) => ({ key, label, param })), preset, periodOf };
}
