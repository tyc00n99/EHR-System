import { requireUser } from "@/lib/auth";
import { getPayRules } from "@/db/pay-queries";
import { payPeriodFromParam } from "@/lib/pay-period";
import { mayDownloadPayroll, payrollRegisterResponse } from "@/lib/payroll-pdf-server";

/** The agency Payroll Register for one pay period (Dec 14, 2026). Dollar columns only with `view_pay`. */
export async function GET(req: Request) {
  const user = await requireUser();
  if (!mayDownloadPayroll(user)) return new Response("You do not have access to payroll.", { status: 403 });
  const period = payPeriodFromParam(new URL(req.url).searchParams.get("period"), await getPayRules());
  return payrollRegisterResponse(user, period);
}
