import { getDb } from "@/db";
import { batchLines, getBatch } from "@/db/payroll-batches";
import { getPayRules } from "@/db/pay-queries";
import { getPayrollSettings, payrollForPeriod } from "@/db/payroll-queries";
import { audited } from "@/db/audited";
import { requireAbility } from "@/lib/auth";
import { payPeriodFromParam } from "@/lib/pay-period";
import { asProvider, formatPayroll, pushableLines } from "@/lib/payroll-export";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Payroll export (Dec 12, 2026). `?batchId=` serves a locked snapshot verbatim, so a re-download is the
 * file that was approved. Otherwise `?period=&provider=&includeHeld=` builds a live preview from
 * `computePay`, ready hours only unless includeHeld=1. No client names or PMIs are in any file.
 * `?format=quickbooks|gusto|adp|standard` names the file (alias of `provider`), and `?staff=id,id` narrows
 * a live preview to the caregivers ticked on the Payroll page. A caregiver still clocked in is never
 * in a live file (Dec 14, 2026): the visit has to be clocked out at the client's home first.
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
    // `&lines=` is exactly the lines a push just sent (the catch-up file); `&staff=` narrows to caregivers.
    const pick = (sp.get("staff") ?? "").split(",").filter((x) => UUID.test(x));
    const lineIds = (sp.get("lines") ?? "").split(",").filter((x) => UUID.test(x));
    out = formatPayroll(provider, await batchLines(db, batch.id, pick, lineIds), { periodStart: batch.periodStart, periodEnd: batch.periodEnd, adpCompanyCode: batch.companyCode, adpBatchId: batch.providerBatchId });
    logged = { batchId: batch.id, provider, periodStart: batch.periodStart, snapshot: true, caregivers: pick.length, lines: lineIds.length };
  } else {
    const period = payPeriodFromParam(sp.get("period"), await getPayRules());
    const settings = await getPayrollSettings();
    const provider = asProvider(sp.get("format")) ?? asProvider(sp.get("provider")) ?? "standard";
    const only = new Set((sp.get("staff") ?? "").split(",").filter((x) => UUID.test(x)));
    const all = pushableLines((await payrollForPeriod(period, sp.get("includeHeld") === "1")).lines);
    const lines = only.size ? all.filter((l) => only.has(l.staffId)) : all;
    out = formatPayroll(provider, lines, { periodStart: period.startDate, periodEnd: period.endDate, adpCompanyCode: settings.adpCompanyCode, adpBatchId: settings.adpBatchId });
    logged = { provider, periodStart: period.startDate, snapshot: false, caregivers: lines.length };
  }
  if (!out.ok) return new Response(out.problems.map((p) => p.message).join("\n"), { status: 422, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  await audited(await getDb(), { userId: user.id }).phiAccess({ action: "export", resource: "payroll_batches", recordId: (logged.batchId as string) ?? null, meta: { ...(logged as Record<string, string | boolean>), report: "payroll", format: "csv" } });
  return new Response(out.csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${out.filename}"`, "Cache-Control": "private, no-store" } });
}
