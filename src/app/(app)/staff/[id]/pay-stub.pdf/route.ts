import { requireUser } from "@/lib/auth";
import { getPayRules } from "@/db/pay-queries";
import { payPeriodFromParam } from "@/lib/pay-period";
import { mayDownloadPayroll, payStubResponse } from "@/lib/payroll-pdf-server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One caregiver's Pay Stub for a pay period (`?period=`), from their Pay tab. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  if (!mayDownloadPayroll(user)) return new Response("You do not have access to payroll.", { status: 403 });
  const { id } = await params;
  if (!UUID.test(id)) return new Response("Not found.", { status: 404 });
  const period = payPeriodFromParam(new URL(req.url).searchParams.get("period"), await getPayRules());
  return payStubResponse(user, period, [id]);
}
