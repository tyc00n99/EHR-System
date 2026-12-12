import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { CheckCircle2, ChevronLeft, ChevronRight, ExternalLink } from "lucide-react";
import { cx } from "@/components/kit";
import { Crumbs, PageTopBar } from "@/components/page-top-bar";
import { PayrollIdField } from "@/components/payroll-id-field";
import { getDb, schema } from "@/db";
import { findActiveBatch, listPeriodBatches } from "@/db/payroll-batches";
import { getPayRules } from "@/db/pay-queries";
import { getPayrollSettings, payrollConnectionCards, payrollForPeriod, userNames } from "@/db/payroll-queries";
import { requireAbility } from "@/lib/auth";
import { fmtMoney } from "@/lib/format";
import { currentPayPeriod, payPeriodFromParam, shiftPayPeriod } from "@/lib/pay-period";
import { PAYROLL_ID_LABEL, PAYROLL_PROVIDERS, PROVIDER_FILE_LABEL, asProvider, exportProblems } from "@/lib/payroll-export";
import { batchLabel } from "@/lib/payroll-phi-guard";
import { QBO_APPROVE_TIME_URL, canPushPayroll, quickBooksRosterCoverage } from "@/lib/quickbooks-payroll";
import { ApproveButton, PushButton, QboEmployeeSelect, RedownloadLink, SyncRosterButton, VoidButton } from "./close-controls";

export const metadata = { title: "Payroll close" };

const NUM = "[font-variant-numeric:tabular-nums]";
const hrs = (n: number) => n.toFixed(2);
const when = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" });

/**
 * Pay Period Close (Dec 12, 2026). Review one pay period's payroll in the shape of the agency's payroll
 * system, then Approve, Lock & Export: the numbers are frozen into a batch and the file is served from
 * it. Ready hours only unless the reviewer opts in to held visits. No client appears on this page.
 */
export default async function PayrollClosePage({ searchParams }: PageProps<"/reports/payroll">) {
  const user = await requireAbility("view_pay");
  const sp = await searchParams;
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : null);
  const rules = await getPayRules();
  const period = payPeriodFromParam(str("period"), rules);
  const current = currentPayPeriod(rules);
  const [settings, cards] = await Promise.all([getPayrollSettings(), payrollConnectionCards()]);
  const qboConnected = cards.some((c) => c.provider === "quickbooks" && c.status === "connected");
  // QuickBooks Online is the default format once it is connected.
  const provider = asProvider(str("provider")) ?? (qboConnected ? "quickbooks" : settings.provider ?? "standard");
  const qbo = provider === "quickbooks" && qboConnected;
  const includeHeld = str("includeHeld") === "1";
  const db = await getDb();
  const [{ lines, totals }, active, history] = await Promise.all([
    payrollForPeriod(period, includeHeld),
    findActiveBatch(db, period.startDate, period.endDate, provider),
    listPeriodBatches(db, period.startDate, period.endDate),
  ]);
  const names = await userNames([active?.lockedBy ?? null, active?.exportedBy ?? null]);
  const coverage = qbo ? await quickBooksRosterCoverage() : null;
  const rosterIds = new Set((coverage?.roster ?? []).map((r) => r.id));
  const syncRows = qbo && active ? await db.select().from(schema.payrollBatchLines).where(eq(schema.payrollBatchLines.batchId, active.id)).orderBy(asc(schema.payrollBatchLines.lastName)) : [];
  const syncByStaff = new Map(syncRows.map((r) => [r.staffId, r]));
  const needsPart = (r: (typeof syncRows)[number]) => (Number(r.regularHours) > 0 && !r.externalLineId ? 1 : 0) + (Number(r.overtimeHours) > 0 && !r.externalOvertimeLineId ? 1 : 0);
  const sentParts = syncRows.reduce((n, r) => n + (r.externalLineId ? 1 : 0) + (r.externalOvertimeLineId ? 1 : 0), 0);
  const remainingParts = syncRows.reduce((n, r) => n + needsPart(r), 0);
  const remainingLines = syncRows.filter((r) => needsPart(r) > 0).length;
  const pushed = qbo && active?.status === "pushed";
  const partial = qbo && !!active && !pushed && (sentParts > 0 || syncRows.some((r) => r.syncError));
  const canPush = canPushPayroll(user.abilities);
  const canEditIds = user.abilities.includes("manage_staff");
  const canVoid = user.abilities.includes("settings");
  const idLabel = PAYROLL_ID_LABEL[provider];
  const problems = exportProblems(provider, lines, { periodStart: period.startDate, periodEnd: period.endDate, adpCompanyCode: settings.adpCompanyCode });
  const missingIds = new Set(problems.filter((p) => p.kind === "payroll_id").map((p) => p.staffId));
  const noCoCode = problems.some((p) => p.kind === "company_code");
  const heldStaff = lines.filter((l) => l.heldVisitCount > 0);
  const anyHours = lines.some((l) => l.regularHours > 0 || l.overtimeHours > 0);
  const unmatched = qbo ? lines.filter((l) => (l.regularHours > 0 || l.overtimeHours > 0) && !rosterIds.has(l.payrollExternalId ?? "")) : [];
  const withHours = lines.filter((l) => l.regularHours > 0 || l.overtimeHours > 0).length;

  const href = (over: Record<string, string | null>) => {
    const q = new URLSearchParams({ period: period.startDate, provider, ...(includeHeld ? { includeHeld: "1" } : {}) });
    for (const [k, v] of Object.entries(over)) { if (v == null) q.delete(k); else q.set(k, v); }
    return `/reports/payroll?${q}`;
  };
  const prev = shiftPayPeriod(period, -1, rules), next = shiftPayPeriod(period, 1, rules);
  const arrow = "flex size-8 items-center justify-center rounded-full text-[#68625A] transition-colors hover:bg-[#F6F6F7] hover:text-[#1A1816]";
  const kpi = "rounded-[14px] bg-white px-5 py-4 shadow-[0_1px_2px_rgba(24,22,21,0.04),0_0_0_1px_rgba(24,22,21,0.06)]";
  const status = period.startDate === current.startDate ? "Current pay period" : period.startDate > current.startDate ? "Upcoming pay period" : "Earlier pay period";

  return (
    <>
      <PageTopBar>
        <Crumbs items={[{ label: "Reports", href: "/reports" }, { label: "Payroll", href: "/reports/payroll" }, { label: period.label }]} />
        <span className="ml-1 flex items-center">
          <Link href={href({ period: prev.startDate })} aria-label="Previous pay period" className={arrow}><ChevronLeft className="size-4" /></Link>
          <Link href={href({ period: next.startDate })} aria-label="Next pay period" className={arrow}><ChevronRight className="size-4" /></Link>
        </span>
      </PageTopBar>

      <div className="mx-auto w-full max-w-[1240px] pt-4 pb-16">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-[32px]">Payroll close</h1>
            <div className="mt-1 text-[14px] text-[#68625A]">{period.label}, {status.toLowerCase()}</div>
          </div>
          <div role="tablist" aria-label="Payroll format" className="flex flex-wrap gap-1 rounded-full bg-[#F6F6F7] p-1">
            {PAYROLL_PROVIDERS.map((p) => (
              <Link key={p} role="tab" aria-selected={p === provider} href={href({ provider: p })} className={cx("rounded-full px-3.5 py-1.5 text-[13.5px] font-medium transition-colors", p === provider ? "bg-white text-[#1A1816] shadow-[0_1px_2px_rgba(24,22,21,0.08)]" : "text-[#68625A] hover:text-[#1A1816]")}>{p === "quickbooks" && qboConnected ? <span className="inline-flex items-center gap-1.5"><span className="size-1.5 rounded-full bg-[#2F6B4F]" aria-hidden />QuickBooks Online</span> : PROVIDER_FILE_LABEL[p]}</Link>
            ))}
          </div>
        </div>

        <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className={kpi}><div className="text-[13px] font-medium text-[#68625A]">{includeHeld ? "Regular hours" : "Ready regular hours"}</div><div className={cx("mt-2 text-[28px] leading-none text-[#1A1816]", NUM)}>{hrs(totals.regularHours)}</div></div>
          <div className={kpi}><div className="text-[13px] font-medium text-[#68625A]">{includeHeld ? "Overtime hours" : "Ready overtime hours"}</div><div className={cx("mt-2 text-[28px] leading-none text-[#1A1816]", NUM)}>{hrs(totals.overtimeHours)}</div></div>
          <div className={kpi}><div className="text-[13px] font-medium text-[#68625A]">{includeHeld ? "Estimated pay" : "Estimated ready pay"}</div><div className={cx("mt-2 text-[28px] leading-none text-[#1A1816]", NUM)}>{fmtMoney(totals.grossPay)}</div><div className="mt-2 text-[13px] text-[#68625A]">Gross, before taxes</div></div>
          <div className={cx(kpi, totals.heldVisitCount > 0 && "bg-[#FCF6EC] shadow-none")}><div className={cx("text-[13px] font-medium", totals.heldVisitCount > 0 ? "text-[#9A5B13]" : "text-[#68625A]")}>Held visits</div><div className={cx("mt-2 text-[28px] leading-none", NUM, totals.heldVisitCount > 0 ? "text-[#9A5B13]" : "text-[#1A1816]")}>{totals.heldVisitCount}</div>{totals.heldVisitCount > 0 && <div className="mt-2 text-[13px] text-[#9A5B13]">{hrs(totals.heldHours)} h, {fmtMoney(totals.heldPay)} {includeHeld ? "included" : "not paid"}</div>}</div>
        </div>

        {pushed && active && (
          <div className="mt-5 rounded-[14px] bg-[#EEF5F0] px-5 py-4 shadow-[0_0_0_1px_rgba(47,107,79,0.18)]">
            <div className="flex items-center gap-2 text-[16px] font-semibold text-[#24573F]"><CheckCircle2 className="size-5" />Pushed to QuickBooks Online</div>
            <div className={cx("mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13.5px] text-[#1A1816]", NUM)}>
              <span>{sentParts} TimeActivity {sentParts === 1 ? "entry" : "entries"} synced for {syncRows.filter((r) => r.externalLineId || r.externalOvertimeLineId).length} caregivers ({hrs(Number(active.totalRegularHours))} h regular, {hrs(Number(active.totalOvertimeHours))} h overtime)</span>
              <span className="text-[#8C857D]">|</span>
              <span>Batch <code className="rounded bg-white px-1.5 py-0.5 font-[family-name:var(--font-plex-mono)] text-[12.5px]">{batchLabel(active.periodStart)}</code></span>
              {active.externalBatchId && <><span className="text-[#8C857D]">|</span><code className="rounded bg-white px-1.5 py-0.5 font-[family-name:var(--font-plex-mono)] text-[12.5px]">intuit_tid: {active.externalBatchId}</code></>}
            </div>
            <div className="mt-1 text-[13px] text-[#68625A]">{active.exportedAt ? <>Pushed {when.format(active.exportedAt)}{active.exportedBy && names.get(active.exportedBy) ? ` by ${names.get(active.exportedBy)}` : ""}</> : null}</div>
            <div className="mt-3 flex flex-wrap gap-2">
              <a href={QBO_APPROVE_TIME_URL} target="_blank" rel="noopener noreferrer" className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#231F1D] px-4 text-[14px] font-medium text-white transition-[background-color,transform] duration-150 hover:bg-[#352F2C] active:scale-[0.97]">Open Approve Time in QuickBooks<ExternalLink className="size-3.5" /></a>
              <RedownloadLink batchId={active.id} label="Re-download Snapshot CSV" />
              {canVoid && <VoidButton batchId={active.id} pushed />}
            </div>
          </div>
        )}

        {partial && active && (
          <div className="mt-5 flex flex-wrap items-center gap-3 rounded-[14px] bg-[#FCF6EC] px-5 py-4 text-[14px]">
            <div>
              <div className="font-semibold text-[#9A5B13]">{sentParts} of {sentParts + remainingParts} entries are in QuickBooks</div>
              <div className="mt-0.5 text-[13.5px] text-[#1A1816]">Entries already sent are kept and never sent again. Retry sends only what is missing.</div>
            </div>
            <span className="ml-auto flex flex-wrap gap-2">
              {canPush && <PushButton periodStart={period.startDate} includeHeld={active.includeHeld} retry={remainingLines} />}
              {canVoid && <VoidButton batchId={active.id} pushed />}
            </span>
          </div>
        )}

        {active && !pushed && !partial && (
          <div className="mt-5 flex flex-wrap items-center gap-3 rounded-[12px] bg-[#F6F6F7] px-4 py-3 text-[14px]">
            <span className="size-1.5 rounded-full bg-[#2F6B4F]" aria-hidden />
            <span className="text-[#1A1816]">{active.exportedAt ? <>Exported {when.format(active.exportedAt)} by {names.get(active.exportedBy ?? "") ?? "someone"}</> : <>Locked {when.format(active.lockedAt)} by {names.get(active.lockedBy ?? "") ?? "someone"}</>}</span>
            <span className={cx("text-[#68625A]", NUM)}>{hrs(Number(active.totalRegularHours))} reg, {hrs(Number(active.totalOvertimeHours))} OT, {fmtMoney(Number(active.totalGrossPay))}{active.includeHeld ? ", held visits included" : ""}</span>
            <span className="ml-auto flex flex-wrap gap-2"><RedownloadLink batchId={active.id} />{canVoid && <VoidButton batchId={active.id} />}</span>
          </div>
        )}

        {totals.heldVisitCount > 0 && (
          <div className="mt-5 rounded-[12px] bg-[#FCF6EC] px-4 py-3 text-[14px]">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <span className="font-medium text-[#9A5B13]">{totals.heldVisitCount} {totals.heldVisitCount === 1 ? "visit is" : "visits are"} unsigned or still clocked in{includeHeld ? " and included in this export" : " and left out by default"}.</span>
              {!qbo && <Link href={href({ includeHeld: includeHeld ? null : "1" })} role="switch" aria-checked={includeHeld} className="ml-auto inline-flex items-center gap-2 text-[13.5px] font-medium text-[#1A1816]">
                <span className={cx("relative h-5 w-9 rounded-full transition-colors", includeHeld ? "bg-[#231F1D]" : "bg-[#D9D6D2]")}><span className={cx("absolute top-0.5 size-4 rounded-full bg-white transition-transform", includeHeld ? "translate-x-[18px]" : "translate-x-0.5")} /></span>
                Include held visits
              </Link>}
            </div>
            <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13.5px]">
              {heldStaff.map((l) => <li key={l.staffId}><Link href={`/staff/${l.staffId}?tab=pay&period=${period.startDate}`} className="font-medium text-clay-text hover:underline">{l.staffName} ({l.heldVisitCount})</Link></li>)}
            </ul>
          </div>
        )}

        {provider === "adp" && (noCoCode || missingIds.size > 0) && (
          <div className="mt-3 rounded-[12px] bg-[#FBF1F1] px-4 py-3 text-[14px] text-[#A62B2B]">
            ADP will not accept this file yet.
            {noCoCode && <> The ADP Company Code is not set: <Link href="/settings?tab=pay" className="font-medium underline">add it in Settings</Link>.</>}
            {missingIds.size > 0 && <> {missingIds.size} {missingIds.size === 1 ? "caregiver needs" : "caregivers need"} an ADP File #{canEditIds ? ", which you can fill in below." : "; someone who can edit staff has to add it."}</>}
          </div>
        )}

        {qbo && !pushed && !partial && (
          <div className="mt-5 flex flex-wrap items-center gap-3 rounded-[14px] bg-white px-4 py-3 shadow-[0_1px_2px_rgba(24,22,21,0.04),0_0_0_1px_rgba(24,22,21,0.06)]">
            <Link href={href({ includeHeld: includeHeld ? null : "1" })} role="switch" aria-checked={!includeHeld} className="inline-flex items-center gap-2 text-[14px] font-medium text-[#1A1816]">
              <span className={cx("relative h-5 w-9 rounded-full transition-colors", !includeHeld ? "bg-[#231F1D]" : "bg-[#D9D6D2]")}><span className={cx("absolute top-0.5 size-4 rounded-full bg-white transition-transform", !includeHeld ? "translate-x-[18px]" : "translate-x-0.5")} /></span>
              Ready visits only (recommended)
            </Link>
            <span className="rounded-full bg-[#EEF5F0] px-3 py-1 text-[13px] font-medium text-[#24573F] shadow-[0_0_0_1px_rgba(47,107,79,0.2)]">Zero PHI verified (hours &amp; IDs only)</span>
            <span className={cx("rounded-full px-3 py-1 text-[13px] font-medium", NUM, unmatched.length ? "bg-[#FCF6EC] text-[#9A5B13] shadow-[0_0_0_1px_rgba(154,91,19,0.25)]" : "bg-[#EEF5F0] text-[#24573F] shadow-[0_0_0_1px_rgba(47,107,79,0.2)]")}>
              {withHours - unmatched.length} of {withHours} caregivers matched to QuickBooks
            </span>
            {canPush && <span className="ml-auto"><SyncRosterButton /></span>}
          </div>
        )}

        <div className="mt-6 overflow-x-auto">
          {lines.length === 0 ? (
            <div className="rounded-[12px] bg-[#F6F6F7] px-4 py-6 text-[14px] text-[#68625A]">No shifts in this pay period.</div>
          ) : (
            <table className="w-full min-w-[820px] border-separate border-spacing-0 text-left text-[14px]">
              <thead>
                <tr className="text-[12px] font-semibold uppercase tracking-[0.05em] text-[#68625A]">
                  <th className="py-2 pr-3 font-semibold">Caregiver</th>
                  <th className="px-3 py-2 font-semibold">{qbo ? (pushed || partial ? "QuickBooks sync status" : "QuickBooks employee") : idLabel}</th>
                  <th className="px-3 py-2 text-right font-semibold">Ready visits</th>
                  <th className="px-3 py-2 text-right font-semibold">Held</th>
                  <th className="px-3 py-2 text-right font-semibold">Regular hours</th>
                  <th className="px-3 py-2 text-right font-semibold">Overtime hours</th>
                  <th className="px-3 py-2 text-right font-semibold">Rate</th>
                  <th className="py-2 pl-3 text-right font-semibold">{includeHeld ? "Pay" : "Ready pay"}</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.staffId} className="align-middle">
                    <td className="border-t border-[#F0EEEA] py-2.5 pr-3"><Link href={`/staff/${l.staffId}?tab=pay&period=${period.startDate}`} className="font-medium text-[#1A1816] hover:underline">{l.staffName}</Link></td>
                    <td className="border-t border-[#F0EEEA] px-3 py-2">{qbo ? <QboCell line={l} sync={syncByStaff.get(l.staffId)} rosterIds={rosterIds} roster={coverage?.roster ?? []} canPush={canPush} /> : <PayrollIdField staffId={l.staffId} value={l.payrollExternalId} label={idLabel} canEdit={canEditIds} inline={missingIds.has(l.staffId)} />}</td>
                    <td className={cx("border-t border-[#F0EEEA] px-3 py-2.5 text-right", NUM)}>{l.readyVisitCount}</td>
                    <td className={cx("border-t border-[#F0EEEA] px-3 py-2.5 text-right", NUM, l.heldVisitCount > 0 ? "text-[#9A5B13]" : "text-[#8C857D]")}>{l.heldVisitCount}</td>
                    <td className={cx("border-t border-[#F0EEEA] px-3 py-2.5 text-right", NUM)}>{hrs(l.regularHours)}</td>
                    <td className={cx("border-t border-[#F0EEEA] px-3 py-2.5 text-right", NUM, l.overtimeHours > 0 ? "text-clay-text" : "text-[#8C857D]")}>{hrs(l.overtimeHours)}</td>
                    <td className={cx("border-t border-[#F0EEEA] px-3 py-2.5 text-right", NUM)}>{fmtMoney(l.hourlyRate)}</td>
                    <td className={cx("border-t border-[#F0EEEA] py-2.5 pl-3 text-right font-medium", NUM)}>{fmtMoney(l.grossPay)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {qbo && !pushed && !partial && (
          <div className="mt-6 flex flex-wrap items-center gap-4 rounded-[14px] bg-white px-5 py-4 shadow-[0_1px_2px_rgba(24,22,21,0.04),0_0_0_1px_rgba(24,22,21,0.06)]">
            <div className="min-w-[240px] flex-1 text-[13.5px] text-[#68625A]">
              {unmatched.length
                ? <span className="font-medium text-[#9A5B13]">Select QuickBooks employee... for {unmatched.map((l) => l.staffName).join(", ")} before pushing.</span>
                : <>Approving locks this pay period snapshot and creates idempotent QuickBooks <span className="font-medium text-[#1A1816]">TimeActivity</span> entries. Client names and clinical notes are never sent.</>}
              {!canPush && <div className="mt-1">Pushing needs both the Settings and View pay abilities.</div>}
            </div>
            <a href={active ? `/reports/payroll.csv?batchId=${active.id}` : `/reports/payroll.csv?period=${period.startDate}&provider=quickbooks&includeHeld=${includeHeld ? 1 : 0}`} className="inline-flex h-10 items-center rounded-full bg-white px-5 text-[14px] font-medium text-[#1A1816] shadow-[0_0_0_1px_rgba(15,23,42,0.1)] transition-[background-color,transform] duration-150 hover:bg-[#F6F6F7] active:scale-[0.97]">Download CSV</a>
            <PushButton periodStart={period.startDate} includeHeld={active?.includeHeld ?? includeHeld} disabled={!canPush || !anyHours || unmatched.length > 0} reason={!anyHours ? "No hours to push" : unmatched.length ? "Match every caregiver first" : "Needs Settings and View pay"} />
          </div>
        )}

        {!active && !qbo && (
          <div className="mt-6 flex flex-wrap items-center gap-4">
            <ApproveButton periodStart={period.startDate} provider={provider} includeHeld={includeHeld} disabled={!anyHours || problems.length > 0} reason={!anyHours ? "No hours to export" : "Fix the items above first"} />
            <a href={`/reports/payroll.csv?period=${period.startDate}&provider=${provider}&includeHeld=${includeHeld ? 1 : 0}`} className="text-[13.5px] font-medium text-clay-text hover:underline">Download a preview without locking</a>
          </div>
        )}

        {history.some((b) => b.status === "void") && (
          <div className="mt-8">
            <div className="text-[12px] font-semibold uppercase tracking-[0.05em] text-[#68625A]">Voided exports</div>
            <ul className="mt-2 space-y-1 text-[13.5px] text-[#68625A]">
              {history.filter((b) => b.status === "void").map((b) => <li key={b.id} className={NUM}>{PROVIDER_FILE_LABEL[asProvider(b.provider) ?? "standard"]}, locked {when.format(b.lockedAt)}, {fmtMoney(Number(b.totalGrossPay))} <a href={`/reports/payroll.csv?batchId=${b.id}`} className="ml-2 font-medium text-clay-text hover:underline">Download</a></li>)}
            </ul>
          </div>
        )}
      </div>
    </>
  );
}

type SyncRow = typeof schema.payrollBatchLines.$inferSelect;
const PILL = "inline-flex items-center rounded-md px-2 py-0.5 text-[13px] font-medium [font-variant-numeric:tabular-nums]";

/** The QuickBooks cell: sync status once pushed, the match before, or the matching menu. */
function QboCell({ line, sync, rosterIds, roster, canPush }: { line: { staffId: string; payrollExternalId: string | null; regularHours: number; overtimeHours: number }; sync?: SyncRow; rosterIds: Set<string>; roster: { id: string; name: string }[]; canPush: boolean }) {
  if (sync && (sync.externalLineId || sync.externalOvertimeLineId || sync.syncError)) {
    const ids = [sync.externalLineId, sync.externalOvertimeLineId].filter(Boolean).map((x) => `TA-${x}`).join(", ");
    return (
      <div className="flex flex-col items-start gap-1">
        {ids && <span className={cx(PILL, "bg-[#EEF5F0] text-[#24573F] shadow-[0_0_0_1px_rgba(47,107,79,0.2)]")}>Synced {ids} (QBO #{sync.payrollExternalId})</span>}
        {sync.syncError && <span className={cx(PILL, "bg-[#FBF1F1] text-[#A62B2B]")}>{sync.syncError}</span>}
      </div>
    );
  }
  const id = sync?.payrollExternalId ?? line.payrollExternalId;
  if (id && rosterIds.has(id)) return <span className={cx(PILL, "bg-[#EEF5F0] text-[#24573F] shadow-[0_0_0_1px_rgba(47,107,79,0.2)]")}>QBO #{id} Matched</span>;
  if (line.regularHours <= 0 && line.overtimeHours <= 0) return <span className="text-[13px] text-[#8C857D]">No hours</span>;
  return canPush ? <QboEmployeeSelect staffId={line.staffId} roster={roster} /> : <span className={cx(PILL, "bg-[#FCF6EC] text-[#9A5B13]")}>Not matched</span>;
}
