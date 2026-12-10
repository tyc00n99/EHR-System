import { getDb } from "@/db";
import { defaultOrganizationId } from "@/evv/context";
import { ensureBillingDefaults } from "@/billing/claims";
import { clearinghouseFromEnv } from "@/billing/clearinghouse";
import { loadBillingWorkspace } from "@/billing/workspace";
import { requireAbility } from "@/lib/auth";
import { chicagoDate, currentPayPeriod, shiftPayPeriod } from "@/lib/pay-period";
import { getPayRules } from "@/db/pay-queries";
import { resolveVisitRange } from "@/lib/visit-range";
import { BillingWorkspaceView, type BillingTab } from "./workspace-view";

export const metadata = { title: "Billing" };

const DAY = 86_400_000;
const isoAdd = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const monthEnd = (ym: string) => { const [y, m] = ym.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };

/**
 * Billing: Queue | Sent | Denials | Paid, submitted through Waystar to MN-ITS and the MN MCOs. The URL
 * carries only the tab and the dates; the open row stays in the page so no name or PMI reaches a URL.
 */
export default async function BillingPage({ searchParams }: PageProps<"/billing">) {
  const user = await requireAbility("billing");
  const sp = await searchParams;
  const tab: BillingTab = sp.tab === "sent" || sp.tab === "denials" || sp.tab === "paid" ? sp.tab : "queue";
  const rules = await getPayRules();
  const today = chicagoDate(new Date());
  const cur = currentPayPeriod(rules);
  const last = shiftPayPeriod(cur, -1, rules);
  // Old links carried ?period=<start>; they open that pay period.
  const period = typeof sp.period === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.period) ? sp.period : null;
  const range = resolveVisitRange(period ? { period } : (sp as Record<string, string | string[] | undefined>), rules, today);

  const db = await getDb();
  const orgId = await defaultOrganizationId(db);
  await ensureBillingDefaults(db, orgId, { userId: user.id }).catch(() => ensureBillingDefaults(db, orgId, { userId: user.id }));
  const ws = await loadBillingWorkspace(db, orgId, range, today);
  const adapter = clearinghouseFromEnv();
  const health = adapter.health();

  const presets = [
    { label: "Current pay period", short: "Pay period", hint: cur.label, param: `from=${cur.startDate}&to=${cur.endDate}` },
    { label: "Last pay period", short: "Last period", hint: last.label, param: `from=${last.startDate}&to=${last.endDate}` },
    { label: "This month", short: "This month", param: `from=${today.slice(0, 7)}-01&to=${monthEnd(today.slice(0, 7))}` },
    { label: "Last 30 days", short: "30d", param: `from=${isoAdd(today, -29)}&to=${today}` },
  ];

  return (
    <BillingWorkspaceView tab={tab} ws={ws}
      range={{ from: range.from, to: range.to, param: `from=${range.from}&to=${range.to}` }}
      presets={presets}
      waystar={{ ok: health.ok, mock: adapter.key === "mock", problem: health.problems[0] ?? null }} />
  );
}
