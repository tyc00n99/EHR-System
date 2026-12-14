"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { ensureBatchLines, findActiveBatch, frozenLines, lockPayrollBatch, markBatchExported, markLinesPushed, voidPayrollBatch } from "@/db/payroll-batches";
import { payrollStatus } from "@/lib/payroll-catchup";
import { getPayRules } from "@/db/pay-queries";
import { getPayrollSettings, payrollForPeriod } from "@/db/payroll-queries";
import { requireAbility } from "@/lib/auth";
import { payPeriodFromParam } from "@/lib/pay-period";
import { asProvider, exportProblems, pushableLines } from "@/lib/payroll-export";
import { PayrollReconnectError } from "@/lib/payroll-oauth";
import { PayrollPhiError } from "@/lib/payroll-phi-guard";
import { assignQuickBooksEmployee, canPushPayroll, pushBatchToQuickBooks, syncQuickBooksEmployees } from "@/lib/quickbooks-payroll";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cleanIds = (ids: string[]) => [...new Set(ids.filter((x) => typeof x === "string" && UUID.test(x)))];
const hasHours = (l: { regularHours: number; overtimeHours: number }) => l.regularHours > 0 || l.overtimeHours > 0;

export type LockResult = { ok: true; batchId: string; created: boolean } | { ok: false; error: string };

/**
 * Approve, lock and export (Dec 12, 2026). Freezes the period's payroll for one provider into a batch
 * and marks it exported; the browser then downloads the file from the snapshot. Pressing it again for
 * the same period and provider returns the batch already locked.
 */
export async function lockAndExportPayroll(periodStart: string, providerRaw: string, includeHeld: boolean): Promise<LockResult> {
  const user = await requireAbility("view_pay");
  const provider = asProvider(providerRaw);
  if (!provider) return { ok: false, error: "Choose a payroll format." };
  const period = payPeriodFromParam(periodStart, await getPayRules());
  if (period.startDate !== periodStart) return { ok: false, error: "That is not the start of a pay period." };
  const settings = await getPayrollSettings();
  const lines = pushableLines((await payrollForPeriod(period, includeHeld)).lines);
  if (!lines.some((l) => l.regularHours > 0 || l.overtimeHours > 0)) return { ok: false, error: "There are no hours to export for this pay period." };
  const problems = exportProblems(provider, lines, { periodStart: period.startDate, periodEnd: period.endDate, adpCompanyCode: settings.adpCompanyCode });
  if (problems.length) return { ok: false, error: problems.map((p) => p.message).join(" ") };
  const db = await getDb();
  const { batch, created } = await lockPayrollBatch(db, user.id, {
    periodStart: period.startDate, periodEnd: period.endDate, provider, includeHeld, lines,
    companyCode: provider === "adp" ? settings.adpCompanyCode : null, providerBatchId: provider === "adp" ? settings.adpBatchId : null,
  });
  await markBatchExported(db, user.id, batch.id);
  revalidatePath("/reports/payroll");
  return { ok: true, batchId: batch.id, created };
}

/** Void & re-run: the old snapshot stays on record as void, and the period can be locked again. */
export async function voidPayrollBatchAction(batchId: string): Promise<{ ok: boolean; error?: string }> {
  const user = await requireAbility("view_pay");
  if (!user.abilities.includes("settings")) return { ok: false, error: "Voiding a payroll export needs the Settings ability." };
  await voidPayrollBatch(await getDb(), user.id, batchId);
  revalidatePath("/reports/payroll");
  return { ok: true };
}

/** Syncing a roster or pushing hours needs both Settings and View pay. */
async function pushUser() {
  const user = await requireAbility("view_pay");
  return canPushPayroll(user.abilities) ? user : null;
}
const NEEDS_BOTH = "Pushing payroll to QuickBooks needs both the Settings and View pay abilities.";

function friendly(e: unknown, fallback: string) {
  if (e instanceof PayrollReconnectError) return "QuickBooks needs to be reconnected in Settings.";
  if (e instanceof PayrollPhiError) return "Stopped: the request carried something that is not allowed to leave EVVora.";
  return e instanceof Error && e.message ? e.message : fallback;
}

export type SyncRosterResult = { ok: true; message: string } | { ok: false; error: string };

/** Sync employees: from Settings (Connected payroll accounts) and from the payroll page. */
export async function syncQuickBooksEmployeesAction(): Promise<SyncRosterResult> {
  const user = await pushUser();
  if (!user) return { ok: false, error: NEEDS_BOTH };
  try {
    const r = await syncQuickBooksEmployees(user.id);
    revalidatePath("/reports/payroll");
    revalidatePath("/settings");
    const fresh = r.matched.length ? `, ${r.matched.length} newly matched` : "";
    return { ok: true, message: `Roster synced: ${r.rosterSize} QuickBooks employees${fresh}. ${r.mapped} of ${r.caregivers} caregivers matched.` };
  } catch (e) {
    return { ok: false, error: friendly(e, "The QuickBooks roster could not be synced.") };
  }
}

/** Inline matching on the payroll page: pick the QuickBooks employee for one caregiver. */
export async function setQuickBooksEmployeeAction(staffId: string, qboId: string): Promise<{ ok: boolean; error?: string }> {
  const user = await pushUser();
  if (!user) return { ok: false, error: NEEDS_BOTH };
  if (!/^[0-9a-f-]{36}$/i.test(staffId) || !/^\d{1,20}$/.test(qboId)) return { ok: false, error: "Choose a QuickBooks employee." };
  try {
    await assignQuickBooksEmployee(user.id, staffId, qboId);
  } catch (e) {
    return { ok: false, error: friendly(e, "Could not save the match.") };
  }
  revalidatePath("/reports/payroll");
  revalidatePath("/settings");
  return { ok: true };
}

export type PushActionResult = { ok: true; message: string; complete: boolean; batchId: string } | { ok: false; error: string };

/**
 * Approve, Lock & Push to QuickBooks, and Retry failed lines. The same call: lines already in
 * QuickBooks are skipped, so pressing it twice never adds hours twice.
 */
export async function pushPayrollToQuickBooks(periodStart: string, includeHeld: boolean, staffIds?: string[]): Promise<PushActionResult> {
  const user = await pushUser();
  if (!user) return { ok: false, error: NEEDS_BOTH };
  const period = payPeriodFromParam(periodStart, await getPayRules());
  if (period.startDate !== periodStart) return { ok: false, error: "That is not the start of a pay period." };
  const only = staffIds ? cleanIds(staffIds) : null;
  if (only && !only.length) return { ok: false, error: "Tick the caregivers to push." };
  // Still clocked in never reaches payroll, even if the id was sent anyway.
  const all = pushableLines((await payrollForPeriod(period, includeHeld)).lines).filter(hasHours);
  const lines = only ? all.filter((l) => only.includes(l.staffId)) : all;
  if (only && !lines.length) return { ok: false, error: "None of those caregivers has cleared hours to push." };
  try {
    const r = await pushBatchToQuickBooks({ periodStart: period.startDate, periodEnd: period.endDate, includeHeld, actorUserId: user.id, lines, only: only ? lines.map((l) => l.staffId) : undefined });
    revalidatePath("/reports/payroll");
    revalidatePath("/settings");
    revalidatePath("/", "layout");
    if (!r.ok) return { ok: false, error: r.error };
    const message = r.complete
      ? (r.sent ? `Pushed ${r.entries} ${r.entries === 1 ? "entry" : "entries"} to QuickBooks.` : "Already in QuickBooks. Nothing was sent twice.")
      : `${r.sent} sent, ${r.failed} failed. Retry sends only the failed ${r.failed === 1 ? "line" : "lines"}.`;
    return { ok: true, message, complete: r.complete, batchId: r.batchId };
  } catch (e) {
    return { ok: false, error: friendly(e, "The push to QuickBooks did not finish.") };
  }
}

export type CloseResult = { ok: true; created: boolean; added: number; excluded: number } | { ok: false; error: string };

/**
 * Close period (Dec 14, 2026): locks the cleared payroll for the period in the agency's default
 * format, ready hours only. A caregiver still clocked in is left out of the snapshot, never clocked
 * out here: EVV needs the clock-out to happen at the client's home.
 */
export async function closePayPeriod(periodStart: string, providerRaw: string): Promise<CloseResult> {
  const user = await requireAbility("view_pay");
  const provider = asProvider(providerRaw);
  if (!provider) return { ok: false, error: "Choose a payroll format." };
  const period = payPeriodFromParam(periodStart, await getPayRules());
  if (period.startDate !== periodStart) return { ok: false, error: "That is not the start of a pay period." };
  const settings = await getPayrollSettings();
  const all = (await payrollForPeriod(period, false)).lines;
  const lines = pushableLines(all);
  if (!lines.some((l) => l.regularHours > 0 || l.overtimeHours > 0)) return { ok: false, error: "There are no cleared hours to close for this pay period." };
  const problems = exportProblems(provider, lines, { periodStart: period.startDate, periodEnd: period.endDate, adpCompanyCode: settings.adpCompanyCode });
  if (problems.length) return { ok: false, error: problems.map((p) => p.message).join(" ") };
  const { created, added } = await ensureBatchLines(await getDb(), user.id, {
    periodStart: period.startDate, periodEnd: period.endDate, provider, includeHeld: false, lines,
    companyCode: provider === "adp" ? settings.adpCompanyCode : null, providerBatchId: provider === "adp" ? settings.adpBatchId : null,
  });
  revalidatePath("/reports/payroll");
  revalidatePath("/", "layout");
  return { ok: true, created, added: added.length, excluded: all.length - lines.length };
}

export type ExportPickedResult = { ok: true; batchId: string; staff: string[]; lines: string[] } | { ok: false; error: string };

/**
 * Push to payroll without QuickBooks (Dec 14, 2026): the ticked caregivers are added to the period's
 * snapshot, marked as sent, and the browser downloads a file of just them from that snapshot. A
 * caregiver already sent this period is left out, unless more of their hours cleared since: then only
 * the new hours go, as their own line, so the catch-up file never pays anyone twice.
 */
export async function exportPayrollCaregivers(periodStart: string, providerRaw: string, staffIds: string[]): Promise<ExportPickedResult> {
  const user = await requireAbility("view_pay");
  const provider = asProvider(providerRaw);
  if (!provider) return { ok: false, error: "Choose a payroll format." };
  const period = payPeriodFromParam(periodStart, await getPayRules());
  if (period.startDate !== periodStart) return { ok: false, error: "That is not the start of a pay period." };
  const only = cleanIds(staffIds);
  const db = await getDb();
  const existing = await findActiveBatch(db, period.startDate, period.endDate, provider);
  const cleared = pushableLines((await payrollForPeriod(period, false)).lines).filter(hasHours);
  const done = new Set(existing ? payrollStatus(cleared, await frozenLines(db, existing.id)).pushed : []);
  const lines = cleared.filter((l) => only.includes(l.staffId) && !done.has(l.staffId));
  if (!lines.length) return { ok: false, error: "Everyone ticked is already in payroll for this period, or has no cleared hours." };
  const settings = await getPayrollSettings();
  const problems = exportProblems(provider, lines, { periodStart: period.startDate, periodEnd: period.endDate, adpCompanyCode: settings.adpCompanyCode });
  if (problems.length) return { ok: false, error: problems.map((p) => p.message).join(" ") };
  const { batch } = await ensureBatchLines(db, user.id, {
    periodStart: period.startDate, periodEnd: period.endDate, provider, includeHeld: false, lines,
    companyCode: provider === "adp" ? settings.adpCompanyCode : null, providerBatchId: provider === "adp" ? settings.adpBatchId : null,
  });
  const staff = lines.map((l) => l.staffId);
  const marked = await markLinesPushed(db, user.id, batch.id, staff);
  if (!marked.length) return { ok: false, error: "Everyone ticked is already in payroll for this period." };
  await markBatchExported(db, user.id, batch.id);
  revalidatePath("/reports/payroll");
  revalidatePath("/", "layout");
  return { ok: true, batchId: batch.id, staff, lines: marked };
}
