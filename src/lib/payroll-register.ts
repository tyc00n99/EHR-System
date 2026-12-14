/**
 * Payroll Register and Pay Stub model (Dec 14, 2026). Pure: the Payroll directory rows plus what has
 * reached payroll for the period in, the figures both PDFs print out. Three states decide what prints:
 *
 * - open: nothing closed or pushed. Every cleared caregiver is listed, the title says "(Open)" and
 *   there is no signature.
 * - partial: some caregivers pushed, others cleared and still waiting. Only the pushed ones are in the
 *   register and its totals; the waiting ones move to Exceptions & Exclusions as "Not yet pushed".
 * - pushed / closed: every cleared caregiver pushed, or the period locked without a push. The register
 *   carries the authorization stamp of whoever pushed or closed it, and when.
 *
 * A caregiver still clocked in is never in the register: their open shift is an exception ("Open
 * clock-in", EVV excluded) and any cleared shifts of theirs wait with it, as the Payroll page does.
 */
import type { PayrollDirectoryRow } from "./payroll-directory";
import { round2 } from "./payroll-export";

export type RegisterState = "open" | "partial" | "pushed" | "closed";
export type ExceptionKind = "unpushed" | "unsigned" | "open";

export interface PushRecord { staffId: string; pushedAt: Date; pushedBy: string | null }
/** The newest non-void snapshot for the period, if the period was closed or pushed. */
export interface BatchInfo { provider: string; lockedAt: Date; lockedBy: string | null; staffIds: string[] }

export interface EarningsRow {
  staffId: string; name: string; exempt: boolean; rate: number;
  weeks: number[]; regHours: number; otHours: number; regAmt: number; otAmt: number; gross: number;
}
export interface ExceptionRow { staffId: string; name: string; kind: ExceptionKind; detail: string; hours: number | null; amount: number | null }
export interface StampInfo { runId: string; label: string; userId: string | null; at: Date }

export interface RegisterModel {
  state: RegisterState;
  runId: string;
  open: boolean;
  weekCount: number;
  earnings: EarningsRow[];
  totalsLabel: string;
  totals: Omit<EarningsRow, "staffId" | "name" | "exempt" | "rate">;
  exceptions: ExceptionRow[];
  exceptionTotals: { hours: number; amount: number };
  stamp: StampInfo | null;
}

export const EXCEPTION_LABEL: Record<ExceptionKind, string> = { unpushed: "Not yet pushed", unsigned: "Unsigned shift", open: "Open clock-in" };
const KIND_ORDER: Record<ExceptionKind, number> = { unpushed: 0, unsigned: 1, open: 2 };

/** "PR-2026-1206": the run is named by the period's first day. */
export const runIdFor = (periodStart: string) => `PR-${periodStart.slice(0, 4)}-${periodStart.slice(5, 7)}${periodStart.slice(8, 10)}`;

const DAY = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
export const shiftDay = (iso: string) => DAY.format(new Date(`${iso}T00:00:00Z`)).replace(",", "");

export function earningsOf(r: PayrollDirectoryRow): EarningsRow {
  return {
    staffId: r.staffId, name: r.name, exempt: r.exempt, rate: r.rate,
    weeks: r.weeks.map((w) => w.readyHours),
    regHours: round2(r.readyHours - r.readyOvertimeHours), otHours: r.readyOvertimeHours,
    regAmt: round2(r.readyPay - r.readyOvertimePay), otAmt: r.readyOvertimePay, gross: r.readyPay,
  };
}

/**
 * A caregiver's held shifts as exceptions. `detail` names the client on the agency register and the
 * service on a caregiver's own stub. Cleared shifts of a caregiver who is still clocked in wait too.
 */
export function heldExceptions(r: PayrollDirectoryRow, detail: "client" | "service" = "client"): ExceptionRow[] {
  const out: ExceptionRow[] = [];
  for (const w of r.weeks) for (const s of w.shifts) {
    if (!s.held.length) continue;
    const open = s.held.includes("open");
    const what = detail === "client" ? s.clientName || s.service : s.service;
    out.push({
      staffId: r.staffId, name: r.name, kind: open ? "open" : "unsigned",
      detail: `${shiftDay(s.date)}, ${what}${open ? " (EVV excluded)" : ""}`,
      hours: s.hours, amount: s.pay,
    });
  }
  if (r.open && r.readyHours > 0) {
    out.push({ staffId: r.staffId, name: r.name, kind: "open", detail: "Cleared shifts held until clock-out", hours: r.readyHours, amount: r.readyPay });
  }
  return out;
}

const unpushedRow = (r: PayrollDirectoryRow): ExceptionRow => ({ staffId: r.staffId, name: r.name, kind: "unpushed", detail: "Cleared shifts awaiting payroll push", hours: r.readyHours, amount: r.readyPay });

function sortExceptions(rows: ExceptionRow[]) {
  return rows.sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.name.localeCompare(b.name) || a.detail.localeCompare(b.detail));
}

const sum = (xs: (number | null)[]) => round2(xs.reduce<number>((n, x) => n + (x ?? 0), 0));

function totalsOf(rows: EarningsRow[], weekCount: number) {
  return {
    weeks: Array.from({ length: weekCount }, (_, i) => sum(rows.map((r) => r.weeks[i] ?? 0))),
    regHours: sum(rows.map((r) => r.regHours)), otHours: sum(rows.map((r) => r.otHours)),
    regAmt: sum(rows.map((r) => r.regAmt)), otAmt: sum(rows.map((r) => r.otAmt)), gross: sum(rows.map((r) => r.gross)),
  };
}

const pushLabel = (provider: string) => (provider === "quickbooks" ? "Pushed to QuickBooks" : "Period closed");

function latest(pushes: PushRecord[]) {
  return pushes.reduce<PushRecord | null>((a, b) => (!a || b.pushedAt > a.pushedAt ? b : a), null);
}

export function buildRegister({ rows, periodStart, batch, pushes }: { rows: PayrollDirectoryRow[]; periodStart: string; batch: BatchInfo | null; pushes: PushRecord[] }): RegisterModel {
  const runId = runIdFor(periodStart);
  const weekCount = Math.max(0, ...rows.map((r) => r.weeks.length));
  const pushed = new Set(pushes.map((p) => p.staffId));
  const inBatch = new Set(batch?.staffIds ?? []);
  const cleared = rows.filter((r) => r.pushable);
  // Waiting: cleared and not in payroll. Once anyone is pushed that is everyone not pushed; on a
  // period closed without a push it is whoever cleared after the snapshot was taken.
  const pending = batch || pushed.size ? cleared.filter((r) => !pushed.has(r.staffId) && (pushed.size > 0 || !inBatch.has(r.staffId))) : [];

  let state: RegisterState;
  let listed: PayrollDirectoryRow[];
  if (pushed.size && pending.length) { state = "partial"; listed = rows.filter((r) => pushed.has(r.staffId)); }
  else if (pushed.size) { state = "pushed"; listed = rows.filter((r) => pushed.has(r.staffId)); }
  else if (batch) { state = "closed"; listed = cleared.filter((r) => inBatch.has(r.staffId)); }
  else { state = "open"; listed = cleared; }

  const earnings = listed.map(earningsOf);
  const exceptions = sortExceptions([...pending.map(unpushedRow), ...rows.flatMap((r) => heldExceptions(r))]);
  const last = latest(pushes);
  const provider = batch?.provider ?? "standard";
  const stamp: StampInfo | null =
    state === "partial" && last ? { runId, label: `Partial push (${pushed.size} of ${pushed.size + pending.length})`, userId: last.pushedBy, at: last.pushedAt }
    : state === "pushed" && last ? { runId, label: pushLabel(provider), userId: last.pushedBy, at: last.pushedAt }
    : state === "closed" && batch ? { runId, label: "Period closed", userId: batch.lockedBy, at: batch.lockedAt }
    : null;

  const noun = state === "open" ? "Cleared" : state === "partial" ? "Pushed" : state === "pushed" ? "Paid" : "Closed";
  return {
    state, runId, open: state === "open", weekCount, earnings,
    totalsLabel: `Company Totals (${earnings.length} ${noun})`,
    totals: totalsOf(earnings, weekCount),
    exceptions,
    exceptionTotals: { hours: sum(exceptions.map((e) => e.hours)), amount: sum(exceptions.map((e) => e.amount)) },
    stamp,
  };
}

/** One caregiver's stub: their own earnings, their own exceptions, and the stamp only once their hours reached payroll or the period was closed. */
export function buildStub({ row, periodStart, batch, pushes }: { row: PayrollDirectoryRow; periodStart: string; batch: BatchInfo | null; pushes: PushRecord[] }): RegisterModel {
  const runId = runIdFor(periodStart);
  const mine = pushes.find((p) => p.staffId === row.staffId) ?? null;
  const anyPush = pushes.length > 0;
  const waiting = row.pushable && !mine && (anyPush || (batch != null && !batch.staffIds.includes(row.staffId)));
  const closedWithMe = !mine && batch != null && batch.staffIds.includes(row.staffId) && !anyPush;
  const state: RegisterState = mine ? "pushed" : closedWithMe ? "closed" : batch || anyPush ? "partial" : "open";
  const provider = batch?.provider ?? "standard";
  const stamp: StampInfo | null = mine ? { runId, label: pushLabel(provider), userId: mine.pushedBy, at: mine.pushedAt }
    : closedWithMe && batch ? { runId, label: "Period closed", userId: batch.lockedBy, at: batch.lockedAt }
    : null;
  // A stub always shows the caregiver's cleared earnings, pushed or not: the exception line says which.
  const earnings = row.readyHours > 0 && !row.open ? [earningsOf(row)] : [];
  const exceptions = sortExceptions([...(waiting ? [unpushedRow(row)] : []), ...heldExceptions(row, "service")]);
  return {
    state, runId, open: !batch && !anyPush, weekCount: row.weeks.length, earnings,
    totalsLabel: "Total",
    totals: totalsOf(earnings, row.weeks.length),
    exceptions,
    exceptionTotals: { hours: sum(exceptions.map((e) => e.hours)), amount: sum(exceptions.map((e) => e.amount)) },
    stamp,
  };
}
