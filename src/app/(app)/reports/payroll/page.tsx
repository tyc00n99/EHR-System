import { asc, eq } from "drizzle-orm";
import { getDb, schema, withTenantRead } from "@/db";
import { listPeriodBatches } from "@/db/payroll-batches";
import { getPayRules } from "@/db/pay-queries";
import { batchStatus, clearedOf, getPayrollSettings, payrollConnectionCards, payrollDirectory, userNames } from "@/db/payroll-queries";
import { requireAbility } from "@/lib/auth";
import { chicagoDate, currentPayPeriod, payPeriodFromParam, shiftPayPeriod } from "@/lib/pay-period";
import { PAYROLL_ID_LABEL, asProvider, type PayrollProvider } from "@/lib/payroll-export";
import { batchLabel } from "@/lib/payroll-phi-guard";
import { QBO_APPROVE_TIME_URL, canPushPayroll, quickBooksRosterCoverage } from "@/lib/quickbooks-payroll";
import { PayrollWorkspace, type PayrollBatchView, type PayrollPeriodView } from "./payroll-workspace";

export const metadata = { title: "Payroll" };

const DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "America/Chicago" });

/**
 * Payroll (Dec 14, 2026), rebuilt on the Clients and Team directory kit to Tycoon's three references:
 * one row per caregiver for the pay period, ready hours and gross pay from `computePay`, holds named,
 * workweeks folded under each row. A caregiver still clocked in is locked out of selection, exports,
 * Close period and the push until the visit is clocked out at the client's home.
 */
export default async function PayrollPage({ searchParams }: PageProps<"/reports/payroll">) {
  const user = await requireAbility("view_pay");
  const sp = await searchParams;
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : null);
  // Every read on this page runs in one scoped transaction (Dec 16, 2026), not one per query.
  return withTenantRead(user.organizationId, () => payrollBody(user, sp, str));
}

async function payrollBody(user: Awaited<ReturnType<typeof requireAbility>>, sp: Awaited<PageProps<"/reports/payroll">["searchParams"]>, str: (k: string) => string | null) {
  const rules = await getPayRules();
  const period = payPeriodFromParam(str("period"), rules);
  const current = currentPayPeriod(rules);
  const [settings, cards, dir] = await Promise.all([getPayrollSettings(), payrollConnectionCards(), payrollDirectory(period)]);
  const qboConnected = cards.some((c) => c.provider === "quickbooks" && c.status === "connected");
  const provider: PayrollProvider = qboConnected ? "quickbooks" : settings.provider ?? "quickbooks";

  const db = await getDb();
  const history = await listPeriodBatches(db, period.startDate, period.endDate);
  const live = history.filter((b) => b.status !== "void").sort((a, b) => b.lockedAt.getTime() - a.lockedAt.getTime());
  const closed = live[0] ?? null;
  const names = await userNames(live.flatMap((b) => [b.lockedBy, b.exportedBy]));
  const coverage = qboConnected ? await quickBooksRosterCoverage() : null;
  const roster = coverage?.roster ?? [];
  const rosterIds = new Set(roster.map((r) => r.id));

  // Who already reached payroll this period, from the snapshot in the format being pushed (Dec 14, 2026).
  // A caregiver pushed earlier with hours cleared since is waiting again, for just the new hours.
  const pushBatch = live.find((b) => b.provider === provider) ?? closed;
  const status = pushBatch ? await batchStatus(pushBatch.id, dir.rows.filter((r) => r.pushable).map(clearedOf)) : null;
  const pushed = status?.pushed ?? [];
  // A locked period with caregivers cleared since and not yet in payroll: the catch-up notice.
  const pending = status?.pending ?? [];
  const extras = Object.fromEntries((status?.extras ?? []).map((e) => [e.staffId, { hours: Math.round((e.regularHours + e.overtimeHours) * 100) / 100, pay: e.grossPay }]));

  // QuickBooks push progress on the closed snapshot, kept from the old close screen.
  const qboBatch = live.find((b) => b.provider === "quickbooks") ?? null;
  const syncRows = qboBatch ? await db.select().from(schema.payrollBatchLines).where(eq(schema.payrollBatchLines.batchId, qboBatch.id)).orderBy(asc(schema.payrollBatchLines.lastName)) : [];
  const sentParts = syncRows.reduce((n, r) => n + (r.externalLineId ? 1 : 0) + (r.externalOvertimeLineId ? 1 : 0), 0);
  const remainingLines = syncRows.filter((r) => (Number(r.regularHours) > 0 && !r.externalLineId) || (Number(r.overtimeHours) > 0 && !r.externalOvertimeLineId)).length;

  const total = Math.round((Date.parse(`${period.endDate}T00:00:00Z`) - Date.parse(`${period.startDate}T00:00:00Z`)) / 86_400_000) + 1;
  const today = chicagoDate(new Date());
  const dayOf = Math.min(total, Math.max(1, Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${period.startDate}T00:00:00Z`)) / 86_400_000) + 1));
  const state: PayrollPeriodView["state"] = closed ? "closed" : period.startDate > current.startDate ? "upcoming" : period.startDate === current.startDate ? "open" : "ended";
  const view: PayrollPeriodView = {
    startDate: period.startDate,
    label: period.label,
    state,
    badge: closed
      ? `Closed ${DAY.format(closed.lockedAt)}${closed.lockedBy && names.get(closed.lockedBy) ? ` by ${names.get(closed.lockedBy)}` : ""}`
      : state === "open" ? `Open, Day ${dayOf} of ${total}` : state === "upcoming" ? "Not started" : "Open, not closed",
    prev: shiftPayPeriod(period, -1, rules).startDate,
    next: period.startDate < current.startDate ? shiftPayPeriod(period, 1, rules).startDate : null,
  };
  const batch: PayrollBatchView | null = closed ? {
    id: closed.id,
    provider: asProvider(closed.provider) ?? "standard",
    status: closed.status,
    label: batchLabel(closed.periodStart),
    sentParts,
    remainingLines,
    pushedBy: closed.exportedBy ? names.get(closed.exportedBy) ?? null : null,
  } : null;

  return (
    <PayrollWorkspace
      period={view}
      rows={dir.rows}
      totals={dir.totals}
      weeklyHours={dir.rules.weeklyHours}
      provider={provider}
      qboConnected={qboConnected}
      roster={roster}
      matched={dir.rows.filter((r) => rosterIds.has(r.payrollExternalId ?? "")).map((r) => r.staffId)}
      idLabel={PAYROLL_ID_LABEL[provider]}
      batch={batch}
      pushed={pushed}
      pending={pending}
      extras={extras}
      canPush={canPushPayroll(user.abilities)}
      canVoid={user.abilities.includes("settings")}
      canEditIds={user.abilities.includes("manage_staff")}
      approveTimeUrl={QBO_APPROVE_TIME_URL}
    />
  );
}
