"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { lockPayrollBatch, markBatchExported, voidPayrollBatch } from "@/db/payroll-batches";
import { getPayRules } from "@/db/pay-queries";
import { getPayrollSettings, payrollForPeriod } from "@/db/payroll-queries";
import { requireAbility } from "@/lib/auth";
import { payPeriodFromParam } from "@/lib/pay-period";
import { asProvider, exportProblems } from "@/lib/payroll-export";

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
  const { lines } = await payrollForPeriod(period, includeHeld);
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
