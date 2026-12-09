import { getDb } from "@/db";
import { periodLines } from "@/db/queries";
import { getPayRules } from "@/db/pay-queries";
import { billingEvent } from "@/billing/events";
import { defaultOrganizationId } from "@/evv/context";
import { requireAbility } from "@/lib/auth";
import { payPeriodFromParam } from "@/lib/pay-period";

/**
 * Payroll for the billing period from verified clock times: hours worked, never the units a claim
 * was capped to. One row per caregiver. The export is recorded in the billing trail.
 */
export async function GET(req: Request) {
  const user = await requireAbility("billing");
  const period = payPeriodFromParam(new URL(req.url).searchParams.get("period"), await getPayRules());
  const lines = await periodLines(period.start, period.end);
  const by = new Map<string, { name: string; visits: number; minutes: number; rate: number; grossCents: number }>();
  for (const l of lines) {
    const r = by.get(l.staffId) ?? by.set(l.staffId, { name: l.staffName, visits: 0, minutes: 0, rate: l.payRate, grossCents: 0 }).get(l.staffId)!;
    r.visits += 1;
    r.minutes += l.minutes;
    r.grossCents += Math.round((l.minutes / 60) * l.payRate * 100);
  }
  const esc = (s: string) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const rows = [...by.values()].map((r) => [esc(r.name), r.visits, (r.minutes / 60).toFixed(2), r.rate.toFixed(2), (r.grossCents / 100).toFixed(2)].join(","));
  const db = await getDb();
  await billingEvent(db, { userId: user.id }, { orgId: await defaultOrganizationId(db), action: "export.payroll", after: { period: period.startDate, caregivers: by.size, hours: [...by.values()].reduce((n, r) => n + r.minutes, 0) / 60 } });
  const csv = ["caregiver,visits,hours,hourly_rate,gross_pay", ...rows].join("\r\n");
  return new Response(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="payroll-${period.startDate}.csv"`, "Cache-Control": "private, no-store" } });
}
