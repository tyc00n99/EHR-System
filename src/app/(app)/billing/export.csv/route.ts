import { getDb } from "@/db";
import { getPayRules } from "@/db/pay-queries";
import { ensureBillingDefaults } from "@/billing/claims";
import { loadBillingWorkspace } from "@/billing/workspace";
import { defaultOrganizationId } from "@/evv/context";
import { requireAbility } from "@/lib/auth";
import { chicagoDate } from "@/lib/pay-period";
import { resolveVisitRange } from "@/lib/visit-range";

const esc = (s: string | number) => { const v = String(s); return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };

/** The claim queue for the chosen dates as CSV: every line with its EVV and billing status. PHI: billing only, never cached. */
export async function GET(req: Request) {
  const user = await requireAbility("billing");
  const range = resolveVisitRange(new URL(req.url).searchParams, await getPayRules());
  const db = await getDb();
  const orgId = await defaultOrganizationId(db);
  await ensureBillingDefaults(db, orgId, { userId: user.id });
  const ws = await loadBillingWorkspace(db, orgId, range, chicagoDate(new Date()));
  const rows = ws.queue.map((q) => [q.date, q.personName, q.pmi, q.service, q.code, q.units, (q.amountCents / 100).toFixed(2), q.evv.label, q.status.label, q.staffName].map(esc).join(","));
  const csv = ["date,client,pmi,service,code,units,amount,evv,status,caregiver", ...rows].join("\r\n");
  return new Response(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="billing-queue-${range.slug}.csv"`, "Cache-Control": "private, no-store" } });
}
