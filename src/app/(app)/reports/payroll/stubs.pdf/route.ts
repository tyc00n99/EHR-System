import { renderToBuffer } from "@react-pdf/renderer";
import { getOrganization } from "@/db/queries";
import { getOvertimeRules, getPayRules } from "@/db/pay-queries";
import { loadPayrollInputs } from "@/db/payroll-queries";
import { requireAbility } from "@/lib/auth";
import { payPeriodFromParam } from "@/lib/pay-period";
import { buildPayrollDirectory } from "@/lib/payroll-directory";
import { registerPdfFonts } from "@/lib/pdf-fonts";
import { logPhiAccess } from "@/lib/phi-log";
import { StubPdf } from "./stub-pdf";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Pay stub estimates for the caregivers ticked on the Payroll page (`?period=&staff=id,id`), or one (`?staff=id`). */
export async function GET(req: Request) {
  const user = await requireAbility("view_pay");
  const sp = new URL(req.url).searchParams;
  const period = payPeriodFromParam(sp.get("period"), await getPayRules());
  const only = new Set((sp.get("staff") ?? "").split(",").filter((x) => UUID.test(x)));
  const [staff, rules, org] = await Promise.all([loadPayrollInputs(period), getOvertimeRules(), getOrganization()]);
  const rows = buildPayrollDirectory({ staff: only.size ? staff.filter((s) => only.has(s.staffId)) : staff, period, rules }).rows;
  if (!rows.length) return new Response("No shifts for those caregivers in this pay period.", { status: 404 });
  registerPdfFonts();
  const buffer = await renderToBuffer(StubPdf({ org: org.name, periodLabel: period.label, rows }));
  await logPhiAccess(user.id, "export", "payroll", null, { report: "pay_stubs", format: "pdf", from: period.startDate, caregivers: rows.length });
  const name = rows.length === 1 ? `pay-stub-${period.startDate}-${rows[0].name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.pdf` : `pay-stubs-${period.startDate}.pdf`;
  return new Response(new Uint8Array(buffer), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "private, no-store" } });
}
