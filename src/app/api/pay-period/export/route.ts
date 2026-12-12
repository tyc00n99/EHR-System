import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/db";
import { billingEvent } from "@/billing/events";
import { defaultOrganizationId } from "@/evv/context";
import { getCurrentUser } from "@/lib/auth";
import { getPayRules } from "@/db/pay-queries";
import { payPeriodFromParam } from "@/lib/pay-period";
import { bridgeCsv, buildPayBridge } from "@/lib/pay-bridge";

/** Payroll CSV for one pay period, the same rows the Payroll-to-Billing Bridge shows. */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return new NextResponse("Sign in first.", { status: 401 });
  if (!user.abilities.includes("billing")) return new NextResponse("Not allowed.", { status: 403 });
  const period = payPeriodFromParam(req.nextUrl.searchParams.get("period"), await getPayRules());
  const { rows, totals } = await buildPayBridge(period);
  const db = await getDb();
  await billingEvent(db, { userId: user.id }, { orgId: await defaultOrganizationId(db), action: "export.payroll", after: { period: period.startDate, caregivers: rows.length, hours: Math.round(totals.paidHours * 100) / 100 } });
  return new NextResponse(bridgeCsv(rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="evvora-payroll-${period.startDate}-to-${period.endDate}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
}
