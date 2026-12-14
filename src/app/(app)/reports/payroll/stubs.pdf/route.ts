import { requireUser } from "@/lib/auth";
import { getPayRules } from "@/db/pay-queries";
import { payPeriodFromParam } from "@/lib/pay-period";
import { mayDownloadPayroll, payStubResponse } from "@/lib/payroll-pdf-server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Pay Stubs for the caregivers ticked on the Payroll page (`?period=&staff=id,id`), or one (`?staff=id`). */
export async function GET(req: Request) {
  const user = await requireUser();
  if (!mayDownloadPayroll(user)) return new Response("You do not have access to payroll.", { status: 403 });
  const sp = new URL(req.url).searchParams;
  const period = payPeriodFromParam(sp.get("period"), await getPayRules());
  return payStubResponse(user, period, (sp.get("staff") ?? "").split(",").filter((x) => UUID.test(x)));
}
