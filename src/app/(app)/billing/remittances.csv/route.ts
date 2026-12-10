import { getDb } from "@/db";
import { getPayRules } from "@/db/pay-queries";
import { loadBillingWorkspace } from "@/billing/workspace";
import { defaultOrganizationId } from "@/evv/context";
import { requireAbility } from "@/lib/auth";
import { chicagoDate } from "@/lib/pay-period";
import { resolveVisitRange } from "@/lib/visit-range";

const esc = (s: string | number | null) => { const v = String(s ?? ""); return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };

/** 835 payments in the chosen dates, one row per claim, for matching deposits. PHI: billing only, never cached. */
export async function GET(req: Request) {
  await requireAbility("billing");
  const range = resolveVisitRange(new URL(req.url).searchParams, await getPayRules());
  const db = await getDb();
  const ws = await loadBillingWorkspace(db, await defaultOrganizationId(db), range, chicagoDate(new Date()));
  const rows = ws.paid.flatMap((r) => r.claims.map((c) => [r.paidDate, r.eft, r.payer, c.personName, c.pcn, (c.billedCents / 100).toFixed(2), (c.paidCents / 100).toFixed(2)].map(esc).join(",")));
  const csv = ["paid_date,eft_or_check,payer,client,claim_control_number,billed,paid", ...rows].join("\r\n");
  return new Response(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="remittances-${range.slug}.csv"`, "Cache-Control": "private, no-store" } });
}
