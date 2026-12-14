import Link from "next/link";
import { ChevronLeft, ChevronRight, Download } from "lucide-react";
import { cx } from "@/components/kit";
import { AskAiPill, Crumbs, PageTopBar } from "@/components/page-top-bar";
import { getPayRules } from "@/db/pay-queries";
import { requireAbility } from "@/lib/auth";
import { fmtMoney } from "@/lib/format";
import { chicagoDate, payPeriodFromParam, shiftPayPeriod } from "@/lib/pay-period";
import { buildPayBridge } from "@/lib/pay-bridge";

export const metadata = { title: "Pay period" };

const NUM = "[font-variant-numeric:tabular-nums]";
const SERIF = { fontFamily: "var(--font-display)", fontOpticalSizing: "auto" } as const;
const hrs = (n: number) => `${(Math.round(n * 10) / 10).toFixed(1)} hrs`;
const weekday = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" });

/**
 * The Payroll-to-Billing Bridge (Dec 12, 2026, Tycoon's mockup): one pay period, what payroll owes
 * each caregiver against what their notes can bill, and why the two differ. Export Payroll CSV is
 * the only action here; claims go out from Billing.
 */
export default async function PayPeriodPage({ searchParams }: PageProps<"/pay-period">) {
  await requireAbility("billing");
  const sp = await searchParams;
  const rules = await getPayRules();
  const period = payPeriodFromParam(typeof sp.period === "string" ? sp.period : null, rules);
  const prev = shiftPayPeriod(period, -1, rules), next = shiftPayPeriod(period, 1, rules);
  const today = chicagoDate(new Date());
  const { rows, days, totals } = await buildPayBridge(period);

  const arrow = "flex size-8 items-center justify-center rounded-full text-[#68625A] transition-colors hover:bg-[#F6F6F7] hover:text-[#1A1816]";
  return (
    <>
      <PageTopBar right={<AskAiPill label="Ask Vora to reconcile hours" question={`Reconcile DSP hours paid against hours billed for the ${period.label} pay period. Which notes or holds explain the gap?`} />}>
        <Crumbs items={[{ label: "Pay period", href: "/pay-period" }, { label: period.label }]} />
        <span className="ml-1 flex items-center">
          <Link href={`/pay-period?period=${prev.startDate}`} aria-label="Previous pay period" className={arrow}><ChevronLeft className="size-4" /></Link>
          <Link href={`/pay-period?period=${next.startDate}`} aria-label="Next pay period" className={arrow}><ChevronRight className="size-4" /></Link>
        </span>
      </PageTopBar>

      <div className="mx-auto w-full max-w-[1240px] pt-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h1 className="text-[32px]">Payroll-to-Billing Bridge</h1>
          <a href={`/api/pay-period/export?period=${period.startDate}`} download className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[#231F1D] px-5 text-[14px] font-medium text-white transition-[background-color,transform] duration-150 hover:bg-[#352F2C] active:scale-[0.97]">
            <Download className="size-4" />Export Payroll CSV
          </a>
        </div>

        {/* The fourteen days, today outlined; a dot only where a hold or an unsigned note sits. */}
        <div className="mt-7 grid gap-1.5 overflow-x-auto pb-1" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(44px, 1fr))` }}>
          {days.map((d) => {
            const isToday = d.date === today, future = d.date > today;
            return (
              <div key={d.date} className={cx("flex h-[66px] flex-col items-center justify-center rounded-[12px]", isToday ? "bg-white ring-[1.5px] ring-[#B85A3F]" : future ? "bg-white ring-1 ring-[#181615]/5" : "bg-[#FAFAFA]")}>
                <span className={cx("text-[11.5px]", isToday ? "font-semibold text-[#8F3F29]" : "text-[#8C857D]")}>{weekday.format(new Date(`${d.date}T12:00:00Z`))}</span>
                <span className={cx(NUM, "text-[15px] font-semibold", isToday ? "text-[#8F3F29]" : future ? "text-[#8C857D]" : "text-[#1A1816]")}>{Number(d.date.slice(8))}</span>
                <span aria-hidden className={cx("mt-1 size-[5px] rounded-full", d.hold ? "bg-[#A62B2B]" : d.unsigned ? "bg-[#9A5B13]" : "bg-transparent")} />
                {(d.hold || d.unsigned) && <span className="sr-only">{d.hold ? "Billing hold" : "Unsigned note"}</span>}
              </div>
            );
          })}
        </div>

        <div className="mt-7 grid gap-6 border-b border-[#F0EEEA] pb-7 sm:grid-cols-3">
          <Metric label="DSP hours paid (payroll)" value={fmtMoney(totals.grossPay)} sub={`${hrs(totals.paidHours)} worked across ${totals.staff} DSP${totals.staff === 1 ? "" : "s"}`} />
          <Metric label="Medicaid claims billable" value={fmtMoney(totals.billedCents / 100)} tone="text-[#24573F]" sub={`${hrs(totals.billedHours)} EVV verified and ready`} />
          <Metric label="Unbilled payroll gap" value={hrs(totals.gapHours)} tone={totals.gapHours >= 0.05 ? "text-[#A62B2B]" : undefined}
            sub={totals.gapCents > 0 ? `${fmtMoney(totals.gapCents / 100)} unrecovered until ${totals.holds} hold${totals.holds === 1 ? "" : "s"} clear` : "Every paid hour has a billable line"} />
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] border-collapse text-left">
            <thead>
              <tr className="border-b border-[#F0EEEA] text-[11.5px] font-semibold uppercase tracking-[0.06em] text-[#8C857D]">
                <th className="py-3 pr-4 font-semibold">Staff</th>
                <th className="py-3 pr-4 font-semibold">Paid hrs</th>
                <th className="py-3 pr-4 font-semibold">Billed hrs</th>
                <th className="py-3 pr-4 font-semibold">Unbilled gap</th>
                <th className="py-3 pr-4 font-semibold">Reason</th>
                <th className="py-3 text-right font-semibold">Action</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const gap = Math.round(r.gapHours * 10) / 10 > 0;
                return (
                  <tr key={r.staffId} className="border-b border-[#F0EEEA]">
                    <td className="py-3.5 pr-4"><Link href={`/staff/${r.staffId}`} className="text-[14px] font-semibold text-[#1A1816] hover:underline">{r.name}</Link></td>
                    <td className={cx(NUM, "py-3.5 pr-4 text-[13.5px] text-[#1A1816]")}>{hrs(r.paidHours)}</td>
                    <td className={cx(NUM, "py-3.5 pr-4 text-[13.5px] text-[#1A1816]")}>{hrs(r.billedHours)}</td>
                    <td className="py-3.5 pr-4 text-[13.5px]">
                      {gap
                        ? <span className={cx(NUM, "inline-flex items-center gap-1.5 font-medium", r.gapCents > 0 ? "text-[#A62B2B]" : "text-[#9A5B13]")}><span className={cx("size-1.5 rounded-full", r.gapCents > 0 ? "bg-[#A62B2B]" : "bg-[#9A5B13]")} />-{hrs(r.gapHours)}{r.gapCents > 0 && ` (${fmtMoney(r.gapCents / 100)})`}</span>
                        : <span className="text-[#8C857D]">Matched{r.overtimeHours > 0 && <span className={NUM}> ({(Math.round(r.overtimeHours * 10) / 10).toFixed(1)}h OT)</span>}</span>}
                    </td>
                    <td className="py-3.5 pr-4 text-[13.5px] text-[#46413C]">{r.reason}</td>
                    <td className="py-3.5 text-right">
                      <Link href={r.action.href} className={cx("whitespace-nowrap text-[13.5px]", r.action.strong ? "font-medium text-[#8F3F29] underline decoration-[#8F3F29]/35 underline-offset-[3px] hover:decoration-[#8F3F29]" : "text-[#8C857D] hover:text-[#1A1816]")}>{r.action.label} ›</Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {rows.length === 0 && <p className="py-10 text-center text-[14px] text-[#68625A]">Nobody has clocked a visit in this pay period yet.</p>}
        </div>
      </div>
    </>
  );
}

function Metric({ label, value, sub, tone }: { label: string; value: string; sub: string; tone?: string }) {
  return (
    <div>
      <div className="text-[13px] text-[#68625A]">{label}</div>
      <div className={cx(NUM, "mt-1.5 text-[32px] font-medium leading-[1.1] tracking-[-0.02em]", tone ?? "text-[#1A1816]")} style={SERIF}>{value}</div>
      <div className="mt-1.5 text-[13px] text-[#68625A]">{sub}</div>
    </div>
  );
}
