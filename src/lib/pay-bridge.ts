import "server-only";
import { getDb } from "@/db";
import { listStaff } from "@/db/queries";
import { getOvertimeRules, listPayNotes, listPayRates } from "@/db/pay-queries";
import { billableLines } from "@/billing/claims";
import { defaultOrganizationId } from "@/evv/context";
import { computePay, workweekStart } from "@/lib/pay";
import { addDays, type PayPeriod } from "@/lib/pay-period";
import { fromLocalInput } from "@/lib/format";

/**
 * The Payroll-to-Billing Bridge (Dec 12, 2026): for one pay period, what each caregiver is paid
 * (the same `computePay` the staff Pay tab uses) against what their notes can bill (the same
 * `billableLines` the Billing screen uses). The gap is paid hours with no billable line behind
 * them yet, and the money those held lines would bring in once they clear.
 */

export type BridgeAction = { label: string; href: string; strong: boolean };

export interface BridgeRow {
  staffId: string;
  name: string;
  role: string;
  regularHours: number;
  overtimeHours: number;
  paidHours: number;
  grossPay: number;
  billedHours: number;
  billedCents: number;
  gapHours: number;
  /** Billable amount waiting behind holds, in cents. */
  gapCents: number;
  reason: string;
  action: BridgeAction;
}

export interface BridgeDay { date: string; hold: boolean; unsigned: boolean }

export interface Bridge {
  rows: BridgeRow[];
  days: BridgeDay[];
  totals: { paidHours: number; grossPay: number; staff: number; billedHours: number; billedCents: number; gapHours: number; gapCents: number; holds: number };
}

const r1 = (n: number) => Math.round(n * 10) / 10;

export async function buildPayBridge(period: PayPeriod): Promise<Bridge> {
  const db = await getDb();
  const orgId = await defaultOrganizationId(db);
  const [team, ot, lines] = await Promise.all([listStaff(true), getOvertimeRules(), billableLines(db, orgId, period.start, period.end)]);
  const from = fromLocalInput(`${workweekStart(period.startDate, ot.workweekStartDay)}T00:00`);
  const byVisit = new Map(lines.map((l) => [l.visitId, l]));
  const holdDays = new Set<string>(), unsignedDays = new Set<string>();
  for (const l of lines) if (l.state === "hold") holdDays.add(l.date);

  const rows: BridgeRow[] = [];
  await Promise.all(team.map(async (s) => {
    const [rateRows, notes] = await Promise.all([listPayRates(s.id), listPayNotes(s.id, from, period.end)]);
    if (!notes.length) return;
    const rates = rateRows.length ? rateRows.map((r) => ({ rate: Number(r.rate), effectiveFrom: r.effectiveFrom })) : [{ rate: Number(s.payRate ?? 0), effectiveFrom: s.hireDate }];
    const pay = computePay({ notes, period, rates, rules: ot, exempt: s.overtimeExempt });
    if (!pay.lines.length) return;

    let billedHours = 0, billedCents = 0, gapCents = 0, holds = 0;
    const holdClients: string[] = [];
    let unsignedNote: string | null = null;
    for (const pl of pay.lines) {
      if (pl.held.includes("caregiver_unsigned") || pl.held.includes("client_unsigned")) { unsignedDays.add(pl.date); unsignedNote ??= pl.note.id; }
      const bl = byVisit.get(pl.note.id);
      if (!bl) continue;
      if (bl.state === "hold") { gapCents += bl.amountCents; holds++; if (!holdClients.includes(bl.personName)) holdClients.push(bl.personName); }
      else { billedHours += bl.units / 4; billedCents += bl.amountCents; }
    }
    const paidHours = pay.total.hours;
    const gapHours = Math.max(0, paidHours - billedHours);
    const shownGap = r1(gapHours) > 0;

    let reason: string, action: BridgeAction;
    const pay$ = `/staff/${s.id}?tab=pay`;
    if (holds > 0) {
      reason = `${holdClients.join(" and ")} ${holds === 1 ? "line held" : `${holds} lines held`} from billing`;
      action = { label: "Review holds", href: "/billing?tab=queue", strong: true };
    } else if (unsignedNote && shownGap) {
      reason = "Note waiting on a signature";
      action = { label: "Open note", href: `/visits?open=${unsignedNote}`, strong: true };
    } else if (shownGap) {
      reason = "Hours with no billable line";
      action = { label: "Timecard", href: pay$, strong: true };
    } else if (pay.total.overtimeHours > 0) {
      reason = "All shifts EVV verified, OT logged";
      action = { label: "Approve OT", href: pay$, strong: false };
    } else {
      reason = "All shifts ready for Waystar";
      action = { label: "Timecard", href: pay$, strong: false };
    }

    rows.push({
      staffId: s.id, name: `${s.firstName} ${s.lastName}`, role: s.title ?? "",
      regularHours: pay.total.regularHours, overtimeHours: pay.total.overtimeHours, paidHours, grossPay: pay.total.pay,
      billedHours, billedCents, gapHours, gapCents, reason, action,
    });
  }));

  rows.sort((a, b) => b.gapHours - a.gapHours || a.name.localeCompare(b.name));
  const days: BridgeDay[] = [];
  for (let d = period.startDate; d <= period.endDate; d = addDays(d, 1)) days.push({ date: d, hold: holdDays.has(d), unsigned: unsignedDays.has(d) });
  const sum = (f: (r: BridgeRow) => number) => rows.reduce((n, r) => n + f(r), 0);
  return {
    rows,
    days,
    totals: {
      paidHours: sum((r) => r.paidHours), grossPay: Math.round(sum((r) => r.grossPay) * 100) / 100, staff: rows.length,
      billedHours: sum((r) => r.billedHours), billedCents: sum((r) => r.billedCents),
      gapHours: sum((r) => r.gapHours), gapCents: sum((r) => r.gapCents),
      holds: lines.filter((l) => l.state === "hold").length,
    },
  };
}

/** RFC 4180: quote every field that needs it, CRLF line ends. */
export function bridgeCsv(rows: BridgeRow[]): string {
  const q = (v: string | number) => { const s = String(v); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const h = (n: number) => n.toFixed(2);
  const out = [["Staff", "Role", "RegularHrs", "OvertimeHrs", "TotalPaidHrs", "BilledHrs", "GapHrs", "EstGrossPay"].join(",")];
  for (const r of rows) out.push([r.name, r.role, h(r.regularHours), h(r.overtimeHours), h(r.paidHours), h(r.billedHours), h(r.gapHours), r.grossPay.toFixed(2)].map(q).join(","));
  return out.join("\r\n") + "\r\n";
}
