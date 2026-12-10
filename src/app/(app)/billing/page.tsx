import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { payers } from "@/db/schema";
import { defaultOrganizationId } from "@/evv/context";
import { billingSetup, ensureBillingDefaults } from "@/billing/claims";
import { clearinghouseFromEnv } from "@/billing/clearinghouse";
import { loadWorkbench } from "@/billing/workbench";
import { requireAbility } from "@/lib/auth";
import { chicagoDate, currentPayPeriod, payPeriodFromParam, recentPayPeriods } from "@/lib/pay-period";
import { getPayRules } from "@/db/pay-queries";
import { BillingHeader, type StepSummary } from "./header";
import { StepBlockers } from "./step-blockers";
import { StepClaims } from "./step-claims";
import { StepRemittances } from "./step-remittances";

export const metadata = { title: "Billing" };

/**
 * Billing & Pre-Claim Scrubbing, in three steps: resolve what the 6-point scrubber holds, review the
 * clean claims, then work remittances and denials. The URL carries only the period and the step;
 * filters, selections and searches stay in the page so no name or PMI ever lands in a URL.
 */
export default async function BillingPage({ searchParams }: PageProps<"/billing">) {
  const user = await requireAbility("billing");
  const sp = await searchParams;
  const rules = await getPayRules();
  const period = payPeriodFromParam(typeof sp.period === "string" ? sp.period : undefined, rules);
  const step = sp.step === "2" ? 2 : sp.step === "3" ? 3 : 1;
  const db = await getDb();
  const orgId = await defaultOrganizationId(db);
  await ensureBillingDefaults(db, orgId, { userId: user.id }).catch(() => ensureBillingDefaults(db, orgId, { userId: user.id }));
  const [wb, setup, payerRows] = await Promise.all([
    loadWorkbench(db, orgId, user.id, period),
    billingSetup(db, orgId),
    db.select({ id: payers.id, name: payers.name }).from(payers).where(and(eq(payers.organizationId, orgId), eq(payers.active, true))),
  ]);
  const adapter = clearinghouseFromEnv();
  const health = adapter.health();

  // Notes on a denied claim are worked in Step 3, not billed again as new claims.
  const deniedVisits = new Set(wb.claims.filter((c) => c.status === "denied").flatMap((c) => c.visitIds));
  const lines = wb.lines.filter((l) => !(l.state !== "claimed" && deniedVisits.has(l.visitId)));
  const ready = lines.filter((l) => l.state === "ready");
  const held = lines.filter((l) => l.state === "hold");
  const sum = (ls: typeof lines) => ls.reduce((n, l) => n + l.amountCents, 0);
  const actionable = wb.claims.filter((c) => c.status === "denied" && !c.workup);
  const paid = wb.claims.filter((c) => c.status === "paid");
  const steps: StepSummary[] = [
    { n: 1, title: "Resolve Blockers", line: `${held.length} line${held.length === 1 ? "" : "s"} held from export`, chip: `${money(sum(held))} held`, tone: held.length ? "danger" : "ok" },
    { n: 2, title: "Review Clean Claims", line: `${ready.length} verified line${ready.length === 1 ? "" : "s"} (table view)`, chip: `${money(sum(ready))} ready`, tone: "ok" },
    { n: 3, title: "Remittances & Denials", line: `${paid.length} paid, ${actionable.length} actionable 835 denial${actionable.length === 1 ? "" : "s"}`, chip: actionable.length ? `${money(actionable.reduce((n, c) => n + c.totalCents, 0))} rebill` : "No denials", tone: actionable.length ? "warn" : "neutral" },
  ];
  const periods = recentPayPeriods(8, rules, currentPayPeriod(rules)).reverse().map((p) => ({ value: p.startDate, end: p.endDate, label: p.label }));
  if (!periods.some((p) => p.value === period.startDate)) periods.push({ value: period.startDate, end: period.endDate, label: period.label });
  const reviewer = user.staffName ?? user.email;
  const payerName = Object.fromEntries(payerRows.map((p) => [p.id, p.name]));

  return (
    <div className="mx-auto w-full max-w-[1440px] pb-24">
      <BillingHeader step={step} steps={steps} period={{ value: period.startDate, end: period.endDate, label: period.label }} periods={periods} />
      {step === 1 && (
        <StepBlockers
          lines={lines} setup={setup.filter((c) => c.severity === "block")} claims={wb.claims} evv={wb.evv} payroll={wb.payroll} agreements={wb.agreements}
          periodStart={period.startDate} periodLabel={period.label} reviewer={reviewer} canTrim={user.role === "admin" || user.role === "supervisor"}
          clearinghouse={{ key: adapter.key, connected: health.ok }}
        />
      )}
      {step === 2 && <StepClaims lines={lines} claims={wb.claims} payerName={payerName} periodLabel={period.label} reviewer={reviewer} />}
      {step === 3 && <StepRemittances lines={wb.lines} claims={wb.claims} agreements={wb.agreements} evidence={wb.evidence} payroll={wb.payroll} readyCents={sum(ready)} readyCount={ready.length} heldCents={sum(held)} heldCount={held.length} reviewer={reviewer} focus={typeof sp.claim === "string" ? sp.claim : null} today={chicagoDate(new Date())} />}
    </div>
  );
}

const money = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
