import { getDb } from "@/db";
import { batchLines, getBatch } from "@/db/payroll-batches";
import { getPayRules } from "@/db/pay-queries";
import { getPayrollSettings, payrollForPeriod } from "@/db/payroll-queries";
import { audited } from "@/db/audited";
import { requireAbility } from "@/lib/auth";
import { payPeriodFromParam } from "@/lib/pay-period";
import { asProvider, formatPayroll } from "@/lib/payroll-export";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Payroll export (Dec 12, 2026). `?batchId=` serves a locked snapshot verbatim, so a re-download is the
 * file that was approved. Otherwise `?period=&provider=&includeHeld=` builds a live preview from
 * `computePay`, ready hours only unless includeHeld=1. No client names or PMIs are in any file.
 */
export async function GET(req: Request) {
  const user = await requireAbility("view_pay");
  const sp = new URL(req.url).searchParams;
  const batchId = sp.get("batchId");
  let out: ReturnType<typeof formatPayroll>;
  let logged: Record<string, unknown>;
  if (batchId) {
    if (!UUID.test(batchId)) return new Response("Not found", { status: 404 });
    const db = await getDb();
    const batch = await getBatch(db, batchId);
    const provider = asProvider(batch?.provider);
    if (!batch || !provider) return new Response("Not found", { status: 404 });
    out = formatPayroll(provider, await batchLines(db, batch.id), { periodStart: batch.periodStart, periodEnd: batch.periodEnd, adpCompanyCode: batch.companyCode, adpBatchId: batch.providerBatchId });
    logged = { batchId: batch.id, provider, periodStart: batch.periodStart, snapshot: true };
  } else {
    const period = payPeriodFromParam(sp.get("period"), await getPayRules());
    const settings = await getPayrollSettings();
    const provider = asProvider(sp.get("provider")) ?? "standard";
    const { lines } = await payrollForPeriod(period, sp.get("includeHeld") === "1");
    out = formatPayroll(provider, lines, { periodStart: period.startDate, periodEnd: period.endDate, adpCompanyCode: settings.adpCompanyCode, adpBatchId: settings.adpBatchId });
    logged = { provider, periodStart: period.startDate, snapshot: false };
  }
  if (!out.ok) return new Response(out.problems.map((p) => p.message).join("\n"), { status: 422, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  await audited(await getDb(), { userId: user.id }).phiAccess({ action: "export", resource: "payroll_batches", recordId: (logged.batchId as string) ?? null, meta: { ...(logged as Record<string, string | boolean>), report: "payroll", format: "csv" } });
  return new Response(out.csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${out.filename}"`, "Cache-Control": "private, no-store" } });
}
