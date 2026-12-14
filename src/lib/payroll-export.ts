/**
 * Payroll close and provider exports (Dec 12, 2026). Pure: caregivers' notes, rates and the agency's
 * overtime rules in, one line per caregiver and a provider file out. Every number comes from
 * `computePay`, the same engine as the staff Pay tab, so the export and the tab cannot disagree.
 *
 * - Ready only by default: a note still clocked in, or missing either signature, is held and not paid
 *   unless the reviewer opts in with `includeHeld`.
 * - Zero PHI: a line carries the caregiver, their payroll ID, hours, rate and pay. Never a client name,
 *   PMI, diagnosis, address or note text. The notes passed in may carry a client name (the Pay tab's
 *   query does); nothing here reads it.
 * - CSV is RFC 4180 with CRLF line ends, and any text field that starts with = + - @ (or a tab or CR) is
 *   prefixed with an apostrophe so a spreadsheet does not run it as a formula.
 */
import { computePay, rateOn, type OvertimeRules, type PayNote, type RateRow } from "./pay";
import type { PayPeriod } from "./pay-period";

export type PayrollProvider = "adp" | "gusto" | "quickbooks" | "standard";
export const PAYROLL_PROVIDERS: PayrollProvider[] = ["adp", "gusto", "quickbooks", "standard"];
export const PROVIDER_LABEL: Record<PayrollProvider, string> = { adp: "ADP", gusto: "Gusto", quickbooks: "QuickBooks Payroll", standard: "Other / Standard CSV" };
export const PROVIDER_FILE_LABEL: Record<PayrollProvider, string> = { adp: "ADP EPI", gusto: "Gusto", quickbooks: "QuickBooks", standard: "Standard CSV" };
/** What the payroll system calls the caregiver's ID, for labels. */
export const PAYROLL_ID_LABEL: Record<PayrollProvider, string> = { adp: "ADP File #", gusto: "Gusto Employee ID", quickbooks: "QuickBooks Employee ID", standard: "Payroll ID" };

export function asProvider(v: unknown): PayrollProvider | null {
  return typeof v === "string" && (PAYROLL_PROVIDERS as string[]).includes(v) ? (v as PayrollProvider) : null;
}

export interface PayrollStaffInput {
  staffId: string;
  firstName: string;
  lastName: string;
  title: string | null;
  payrollExternalId: string | null;
  exempt: boolean;
  /** Rate history; when empty, `fallbackRate` from the hire date (as the Pay tab does). */
  rates: RateRow[];
  fallbackRate: number;
  hireDate: string;
  /** From the start of the workweek holding the period's first day, so overtime across the boundary is exact. */
  notes: PayNote[];
}

export interface PayrollLine {
  staffId: string;
  staffName: string;
  firstName: string;
  lastName: string;
  title: string | null;
  payrollExternalId: string | null;
  regularHours: number;
  overtimeHours: number;
  /** The rate in effect on the period's last day. Gross pay already prices each day at its own rate. */
  hourlyRate: number;
  grossPay: number;
  readyVisitCount: number;
  heldVisitCount: number;
  /** Hours and pay sitting on held notes, whether or not they are included. */
  heldHours: number;
  heldPay: number;
  /** Notes still clocked in. A caregiver with one is not pushable: no export, close or push carries them (Dec 14, 2026). */
  openVisitCount?: number;
  /** The notes counted in these hours (Dec 14, 2026), so a catch-up line can say which notes are new. */
  visitIds?: string[];
}

export interface PayrollTotals { regularHours: number; overtimeHours: number; grossPay: number; heldVisitCount: number; heldHours: number; heldPay: number; staff: number }

/**
 * EVV protection: a caregiver who is still clocked in is left out of every export, close and push
 * until the visit is clocked out at the client's home. Payroll never closes a visit for them.
 */
export function pushableLines<T extends { openVisitCount?: number }>(lines: T[]): T[] {
  return lines.filter((l) => !l.openVisitCount);
}

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function aggregatePayroll({ staff, period, rules, includeHeld = false }: { staff: PayrollStaffInput[]; period: PayPeriod; rules: OvertimeRules; includeHeld?: boolean }): { lines: PayrollLine[]; totals: PayrollTotals } {
  const lines: PayrollLine[] = [];
  for (const s of staff) {
    const rates = s.rates.length ? s.rates : [{ rate: s.fallbackRate, effectiveFrom: s.hireDate }];
    const pay = computePay({ notes: s.notes, period, rates, rules, exempt: s.exempt });
    if (!pay.lines.length) continue;
    let regular = 0, overtime = 0, gross = 0, heldHours = 0, heldPay = 0, ready = 0, held = 0, open = 0;
    const visitIds: string[] = [];
    for (const l of pay.lines) {
      const isHeld = l.held.length > 0;
      if (l.held.includes("open")) open++;
      if (isHeld) { held++; heldHours += l.hours ?? 0; heldPay += l.pay ?? 0; } else ready++;
      if (isHeld && !includeHeld) continue;
      regular += l.regularHours; overtime += l.overtimeHours; gross += l.pay ?? 0;
      visitIds.push(l.note.id);
    }
    const sorted = [...rates].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
    lines.push({
      staffId: s.staffId, staffName: `${s.firstName} ${s.lastName}`.trim(), firstName: s.firstName, lastName: s.lastName, title: s.title,
      payrollExternalId: s.payrollExternalId?.trim() || null,
      regularHours: round2(regular), overtimeHours: round2(overtime), hourlyRate: round2(rateOn(sorted, period.endDate)), grossPay: round2(gross),
      readyVisitCount: ready, heldVisitCount: held, heldHours: round2(heldHours), heldPay: round2(heldPay), openVisitCount: open, visitIds,
    });
  }
  lines.sort((a, b) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName));
  return { lines, totals: totalsOf(lines) };
}

export function totalsOf(lines: Pick<PayrollLine, "regularHours" | "overtimeHours" | "grossPay" | "heldVisitCount" | "heldHours" | "heldPay">[]): PayrollTotals {
  const t = { regularHours: 0, overtimeHours: 0, grossPay: 0, heldVisitCount: 0, heldHours: 0, heldPay: 0, staff: lines.length };
  for (const l of lines) { t.regularHours += l.regularHours; t.overtimeHours += l.overtimeHours; t.grossPay += l.grossPay; t.heldVisitCount += l.heldVisitCount; t.heldHours += l.heldHours; t.heldPay += l.heldPay; }
  return { ...t, regularHours: round2(t.regularHours), overtimeHours: round2(t.overtimeHours), grossPay: round2(t.grossPay), heldHours: round2(t.heldHours), heldPay: round2(t.heldPay) };
}

const hasHours = (l: Pick<PayrollLine, "regularHours" | "overtimeHours">) => l.regularHours > 0 || l.overtimeHours > 0;

/** One CSV field: neutralise a formula, then quote when needed. Numbers pass through as written. */
export function csvField(v: string | number | null | undefined): string {
  if (v == null) return "";
  let s = typeof v === "number" ? String(v) : v;
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
const row = (cells: (string | number | null | undefined)[]) => cells.map(csvField).join(",");
const h2 = (n: number) => n.toFixed(2);

export interface ExportContext { periodStart: string; periodEnd: string; adpCompanyCode?: string | null; adpBatchId?: string | null }
export interface ExportProblem { kind: "company_code" | "payroll_id"; message: string; staffId?: string; staffName?: string }

/** What stops a provider file from being made. Only ADP has hard requirements. */
export function exportProblems(provider: PayrollProvider, lines: PayrollLine[], ctx: ExportContext): ExportProblem[] {
  if (provider !== "adp") return [];
  const out: ExportProblem[] = [];
  if (!ctx.adpCompanyCode?.trim()) out.push({ kind: "company_code", message: "ADP Company Code is not set. Add it under Settings, Pay." });
  for (const l of lines) if (hasHours(l) && !l.payrollExternalId) out.push({ kind: "payroll_id", staffId: l.staffId, staffName: l.staffName, message: `${l.staffName} has no ADP File #.` });
  return out;
}

const ymd = (iso: string) => iso.replace(/-/g, "");

export function exportFilename(provider: PayrollProvider, ctx: ExportContext): string {
  switch (provider) {
    case "adp": return `EPI${(ctx.adpCompanyCode ?? "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "")}${ymd(ctx.periodEnd)}.csv`;
    case "gusto": return `gusto-hours-${ctx.periodStart}-to-${ctx.periodEnd}.csv`;
    case "quickbooks": return `quickbooks-payroll-${ctx.periodStart}-to-${ctx.periodEnd}.csv`;
    default: return `payroll-${ctx.periodStart}.csv`;
  }
}

/**
 * The provider's import file. ADP is refused (`ok: false`) while its company code or any paid caregiver's
 * File # is missing, because ADP rejects the whole batch for one blank file number.
 */
export function formatPayroll(provider: PayrollProvider, lines: PayrollLine[], ctx: ExportContext): { ok: true; filename: string; csv: string } | { ok: false; problems: ExportProblem[] } {
  const problems = exportProblems(provider, lines, ctx);
  if (problems.length) return { ok: false, problems };
  const out: string[] = [];
  if (provider === "adp") {
    const co = (ctx.adpCompanyCode ?? "").trim().toUpperCase();
    const batch = (ctx.adpBatchId ?? "").trim() || "EVV";
    out.push("Co Code,Batch ID,File #,Reg Hours,O/T Hours");
    for (const l of lines) if (hasHours(l)) out.push(row([co, batch, l.payrollExternalId, h2(l.regularHours), h2(l.overtimeHours)]));
  } else if (provider === "gusto") {
    out.push("first_name,last_name,title,payroll_id,regular_hours,overtime_hours,double_overtime_hours");
    for (const l of lines) if (hasHours(l)) out.push(row([l.firstName, l.lastName, l.title, l.payrollExternalId, h2(l.regularHours), h2(l.overtimeHours), h2(0)]));
  } else if (provider === "quickbooks") {
    out.push("Employee Name,Employee ID,Period Start,Period End,Regular Hours,Overtime Hours,Hourly Rate");
    for (const l of lines) if (hasHours(l)) out.push(row([l.staffName, l.payrollExternalId, ctx.periodStart, ctx.periodEnd, h2(l.regularHours), h2(l.overtimeHours), h2(l.hourlyRate)]));
  } else {
    out.push("caregiver,payroll_id,ready_visits,held_visits,regular_hours,overtime_hours,total_hours,gross_pay");
    for (const l of lines) out.push(row([l.staffName, l.payrollExternalId, l.readyVisitCount, l.heldVisitCount, h2(l.regularHours), h2(l.overtimeHours), h2(l.regularHours + l.overtimeHours), h2(l.grossPay)]));
  }
  return { ok: true, filename: exportFilename(provider, ctx), csv: out.join("\r\n") + "\r\n" };
}
