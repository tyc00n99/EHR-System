/**
 * The Payroll directory (Dec 14, 2026). Pure: one pay period's caregivers in, the rows the Payroll
 * page draws out. Every number comes from `computePay`, the engine the Pay tab and the exports use,
 * so the page, the CSV and the Pay tab cannot disagree.
 *
 * - "Ready" hours and gross pay are the notes that are not held. Held notes are counted apart.
 * - A caregiver with a note still clocked in is not pushable: they are left out of Select all,
 *   every export, Close period and the push, until the visit is clocked out at the client's home.
 *   Payroll never clocks anyone out.
 * - Weeks are the agency's workweeks inside the period, each with its shifts and an accent tone.
 */
import { computePay, rateOn, workweekStart, type HoldReason, type OvertimeRules } from "./pay";
import { addDays, type PayPeriod } from "./pay-period";
import { round2, type PayrollStaffInput } from "./payroll-export";
import { labelForCode } from "./hcpcs";
import { shortService } from "./short-service";

export type WeekTone = "ok" | "warn" | "danger" | "empty";

export interface PayrollShift {
  visitId: string;
  date: string;
  clientName: string;
  service: string;
  /** Null while still clocked in. */
  hours: number | null;
  overtimeHours: number;
  pay: number | null;
  held: HoldReason[];
}

export interface PayrollWeek {
  index: number;
  startDate: string;
  endDate: string;
  hours: number;
  overtimeHours: number;
  pay: number;
  /** Ready hours only: what this week would push. */
  readyHours: number;
  tone: WeekTone;
  shifts: PayrollShift[];
}

export interface PayrollDirectoryRow {
  staffId: string;
  name: string;
  title: string | null;
  rate: number;
  exempt: boolean;
  payrollExternalId: string | null;
  clients: { id: string; name: string }[];
  readyHours: number;
  readyOvertimeHours: number;
  readyPay: number;
  /** The overtime part of readyPay (overtime hours at the rate that day times the multiplier); the rest is regular pay. */
  readyOvertimePay: number;
  heldCount: number;
  /** Hours on held shifts that are clocked out (a still-open shift has no hours yet). */
  heldHours: number;
  heldPay: number;
  heldReasons: HoldReason[];
  open: boolean;
  /** Not clocked in and has ready hours: may be selected, exported, closed and pushed. */
  pushable: boolean;
  /** Ready hours in the busiest week against the weekly overtime line, 0–100. */
  loadPct: number;
  weeks: PayrollWeek[];
  /** The first note still waiting on the client's code, for the one-click Text link. */
  unsignedVisitId: string | null;
}

export interface PayrollDirectoryTotals {
  pushable: number;
  hours: number;
  overtimeHours: number;
  pay: number;
  holds: number;
  cleared: number;
  onHold: number;
  all: number;
}

const HOLD_PHRASE: Record<HoldReason, string> = {
  open: "still clocked in",
  caregiver_unsigned: "caregiver signature missing",
  client_unsigned: "client signature missing",
  client_reason: "client did not sign",
};

/** "client signature missing, caregiver signature missing": commas, never a middot. */
export function holdPhrase(reasons: HoldReason[]): string {
  return [...new Set(reasons)].map((r) => HOLD_PHRASE[r]).join(", ");
}

export function buildPayrollDirectory({ staff, period, rules }: { staff: PayrollStaffInput[]; period: PayPeriod; rules: OvertimeRules }): { rows: PayrollDirectoryRow[]; totals: PayrollDirectoryTotals } {
  const weekStarts: string[] = [];
  for (let w = workweekStart(period.startDate, rules.workweekStartDay); w <= period.endDate; w = addDays(w, 7)) weekStarts.push(w);

  const rows: PayrollDirectoryRow[] = [];
  for (const s of staff) {
    const rates = s.rates.length ? s.rates : [{ rate: s.fallbackRate, effectiveFrom: s.hireDate }];
    const pay = computePay({ notes: s.notes, period, rates, rules, exempt: s.exempt });
    if (!pay.lines.length) continue;
    const weeks: PayrollWeek[] = weekStarts.map((w, i) => ({
      index: i + 1,
      startDate: w < period.startDate ? period.startDate : w,
      endDate: addDays(w, 6) > period.endDate ? period.endDate : addDays(w, 6),
      hours: 0, overtimeHours: 0, pay: 0, readyHours: 0, tone: "empty", shifts: [],
    }));
    let readyHours = 0, readyOt = 0, readyPay = 0, readyOtPay = 0, heldCount = 0, heldHours = 0, heldPay = 0, open = false;
    let unsignedVisitId: string | null = null;
    const reasons: HoldReason[] = [];
    const clients = new Map<string, string>();
    for (const l of pay.lines) {
      const wi = weekStarts.findIndex((w) => l.date >= w && l.date <= addDays(w, 6));
      const week = weeks[Math.max(0, wi)];
      const held = l.held.length > 0;
      week.shifts.push({
        visitId: l.note.id, date: l.date, clientName: l.note.clientName, service: shortService(labelForCode(l.note.serviceCode, l.note.modifiers)),
        hours: l.hours == null ? null : round2(l.hours), overtimeHours: round2(l.overtimeHours), pay: l.pay, held: l.held,
      });
      week.hours += l.hours ?? 0; week.overtimeHours += l.overtimeHours; week.pay += l.pay ?? 0;
      if (l.note.clientName) clients.set(l.note.personId, l.note.clientName);
      if (held) {
        heldCount++; heldHours += l.hours ?? 0; heldPay += l.pay ?? 0; reasons.push(...l.held);
        if (l.held.includes("open")) open = true;
        if (!unsignedVisitId && (l.held.includes("client_unsigned"))) unsignedVisitId = l.note.id;
      } else {
        readyHours += l.hours ?? 0; readyOt += l.overtimeHours; readyPay += l.pay ?? 0; readyOtPay += l.overtimeHours * l.rate * rules.multiplier; week.readyHours += l.hours ?? 0;
      }
    }
    for (const w of weeks) {
      w.hours = round2(w.hours); w.overtimeHours = round2(w.overtimeHours); w.pay = round2(w.pay); w.readyHours = round2(w.readyHours);
      w.tone = !w.shifts.length ? "empty" : w.shifts.some((x) => x.held.includes("open")) ? "danger" : w.shifts.some((x) => x.held.length) ? "warn" : "ok";
    }
    const busiest = Math.max(0, ...weeks.map((w) => w.readyHours));
    const sorted = [...rates].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
    rows.push({
      staffId: s.staffId, name: `${s.firstName} ${s.lastName}`.trim(), title: s.title, rate: round2(rateOn(sorted, period.endDate)), exempt: s.exempt,
      payrollExternalId: s.payrollExternalId?.trim() || null,
      clients: [...clients].map(([id, name]) => ({ id, name })),
      readyHours: round2(readyHours), readyOvertimeHours: round2(readyOt), readyPay: round2(readyPay), readyOvertimePay: round2(readyOtPay),
      heldCount, heldHours: round2(heldHours), heldPay: round2(heldPay), heldReasons: [...new Set(reasons)], open,
      pushable: !open && readyHours > 0,
      loadPct: rules.weeklyHours > 0 ? Math.min(100, Math.round((busiest / rules.weeklyHours) * 100)) : 0,
      weeks, unsignedVisitId,
    });
  }
  rows.sort((a, b) => a.name.localeCompare(b.name));
  const push = rows.filter((r) => r.pushable);
  const onHold = rows.filter((r) => r.open || r.heldCount > 0).length;
  return {
    rows,
    totals: {
      pushable: push.length,
      hours: round2(push.reduce((n, r) => n + r.readyHours, 0)),
      overtimeHours: round2(push.reduce((n, r) => n + r.readyOvertimeHours, 0)),
      pay: round2(push.reduce((n, r) => n + r.readyPay, 0)),
      holds: onHold,
      cleared: rows.length - onHold,
      onHold,
      all: rows.length,
    },
  };
}
