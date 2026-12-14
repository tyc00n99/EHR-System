import Link from "next/link";
import { cx } from "@/components/kit";
import { getOvertimeRules, getPayRules, listPayNotes, listPayRates } from "@/db/pay-queries";
import type { Staff } from "@/db/schema";
import { fmtMoney, fromLocalInput } from "@/lib/format";
import { labelForCode } from "@/lib/hcpcs";
import { HOLD_DETAIL, HOLD_LABEL, computePay, workweekStart, type PayLine, type PaySummary } from "@/lib/pay";
import { addDays, chicagoDate, currentPayPeriod, payPeriodFromParam, periodFromDates, shiftPayPeriod } from "@/lib/pay-period";
import { shortService } from "@/lib/short-service";
import { getPayrollSettings } from "@/db/payroll-queries";
import { PAYROLL_ID_LABEL } from "@/lib/payroll-export";
import { PayrollIdField } from "@/components/payroll-id-field";
import { ExemptSwitch, NoteLink, PayNotesWarmup, PayRangePicker, RateHistory } from "./pay-controls";
import { CHIP_ROW, EmptyLine, LINK, MONO, Rail, RailRow, RailSection, dayIso } from "./ui";

/**
 * The Pay tab (Dec 9, 2026, Tycoon's spec): the shifts of a pay period on the left, grouped under a
 * divider per workweek so the shift that crossed into overtime is obvious, and a 340px rail on the
 * right with what is ready for payroll, the pay rules and the earlier periods. An estimate only:
 * gross, before taxes and deductions, computed by `computePay` exactly as before.
 */
type Params = Record<string, string | string[] | undefined>;
const str = (sp: Params, k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const hrs = (n: number) => (Math.round(n * 10) / 10).toFixed(1);
const short = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const sd = (iso: string) => short.format(new Date(`${iso}T12:00:00Z`));

/** The current pay period's ready-to-pay estimate, for the Overview's quick action. */
export async function payEstimate(staff: Staff) {
  const [rules, ot, rateRows] = await Promise.all([getPayRules(), getOvertimeRules(), listPayRates(staff.id)]);
  const period = currentPayPeriod(rules);
  const rates = rateRows.length ? rateRows.map((r) => ({ rate: Number(r.rate), effectiveFrom: r.effectiveFrom })) : [{ rate: Number(staff.payRate), effectiveFrom: staff.hireDate }];
  const notes = await listPayNotes(staff.id, fromLocalInput(`${workweekStart(period.startDate, ot.workweekStartDay)}T00:00`), period.end);
  return computePay({ notes, period, rates, rules: ot, exempt: staff.overtimeExempt }).ready.pay;
}

export async function PayTab({ staff, sp, canEditPay }: { staff: Staff; sp: Params; canEditPay: boolean }) {
  const [rules, ot, rateRows, payroll] = await Promise.all([getPayRules(), getOvertimeRules(), listPayRates(staff.id), getPayrollSettings()]);
  const payrollIdLabel = PAYROLL_ID_LABEL[payroll.provider ?? "standard"];
  const payFrom = str(sp, "payFrom"), payTo = str(sp, "payTo");
  const custom = payFrom && payTo && ISO.test(payFrom) && ISO.test(payTo) && payFrom <= payTo ? { from: payFrom, to: payTo } : null;
  const period = custom ? periodFromDates(custom.from, custom.to) : payPeriodFromParam(str(sp, "period"), rules);
  const current = currentPayPeriod(rules);
  const today = chicagoDate(new Date());
  // No history yet (a record written straight to the database): price at the rate on the staff record.
  const rates = rateRows.length ? rateRows.map((r) => ({ rate: Number(r.rate), effectiveFrom: r.effectiveFrom })) : [{ rate: Number(staff.payRate), effectiveFrom: staff.hireDate }];

  // Overtime counts whole workweeks, so notes are read from the start of the workweek holding the earliest day shown.
  const earlier = custom ? [] : [shiftPayPeriod(period, -1, rules), shiftPayPeriod(period, -2, rules), shiftPayPeriod(period, -3, rules)];
  const firstDay = earlier.length ? earlier[earlier.length - 1].startDate : period.startDate;
  const notes = await listPayNotes(staff.id, fromLocalInput(`${workweekStart(firstDay, ot.workweekStartDay)}T00:00`), period.end);
  const pay = (p: typeof period): PaySummary => computePay({ notes: notes.filter((n) => n.clockInAt <= p.end), period: p, rates, rules: ot, exempt: staff.overtimeExempt });
  const summary = pay(period);
  const history = earlier.map((p) => ({ p, s: pay(p) }));

  const base = `/staff/${staff.id}?tab=pay`;
  const q = (p: typeof period) => `period=${p.startDate}`;
  const last = shiftPayPeriod(current, -1, rules);
  const monthStart = today.slice(0, 8) + "01";
  const prevMonthEnd = addDays(monthStart, -1);
  const presets = [
    { label: "This pay period", short: "Pay period", hint: current.label, param: q(current) },
    { label: "Last pay period", short: "Last period", hint: last.label, param: q(last) },
    { label: "This month", short: "This month", hint: periodFromDates(monthStart, today).label, param: `from=${monthStart}&to=${today}` },
    { label: "Last month", short: "Last month", hint: periodFromDates(prevMonthEnd.slice(0, 8) + "01", prevMonthEnd).label, param: `from=${prevMonthEnd.slice(0, 8)}01&to=${prevMonthEnd}` },
  ];
  // The arrows step by the range itself: a whole pay period, or the same number of days for picked dates.
  const span = custom ? Math.round((Date.parse(custom.to) - Date.parse(custom.from)) / 86_400_000) + 1 : 0;
  const prevParam = custom ? `from=${addDays(custom.from, -span)}&to=${addDays(custom.from, -1)}` : q(shiftPayPeriod(period, -1, rules));
  const nextParam = custom ? `from=${addDays(custom.to, 1)}&to=${addDays(custom.to, span)}` : q(shiftPayPeriod(period, 1, rules));
  const held = summary.lines.filter((l) => l.held.length);
  const status = custom ? "Custom dates" : period.startDate === current.startDate ? "Current pay period" : period.startDate > current.startDate ? "Upcoming pay period" : "Earlier pay period";
  const fixHref = (id: string) => `${base}&${custom ? `payFrom=${custom.from}&payTo=${custom.to}` : q(period)}&visit=${id}`;
  const otRule = staff.overtimeExempt ? "None (exempt)" : `Over ${ot.weeklyHours} h / wk${ot.dailyHours != null ? `, ${ot.dailyHours} h / day` : ""}`;
  const rateText = summary.ratesUsed.length > 1 ? summary.ratesUsed.map((r) => fmtMoney(r)).join(", ") + " / hr" : `${fmtMoney(summary.ratesUsed[0] ?? Number(staff.payRate))} / hr`;

  // Workweek dividers, newest week first, only when the range spans more than one workweek.
  const lines = [...summary.lines].sort((a, b) => b.note.clockInAt.getTime() - a.note.clockInAt.getTime());
  const weeks = summary.weeks.length > 1
    ? summary.weeks.map((w, i) => ({ ...w, n: i + 1, lines: lines.filter((l) => l.date >= w.startDate && l.date <= w.endDate) })).filter((w) => w.lines.length).reverse()
    : null;
  const clip = (w: { startDate: string; endDate: string }) => `${sd(w.startDate < period.startDate ? period.startDate : w.startDate)} – ${sd(w.endDate > period.endDate ? period.endDate : w.endDate)}`;

  const row = (l: PayLine) => {
    const isHeld = l.held.length > 0;
    return (
      <tr key={l.note.id} className={cx("align-top", isHeld && "bg-[#FCF6EC]")}>
        <td className="whitespace-nowrap rounded-l-[8px] py-2.5 pl-3 pr-3"><NoteLink id={l.note.id} className="text-left text-[14px] text-[#46413C] hover:underline">{dayIso(l.date)}</NoteLink></td>
        <td className="px-3 py-2.5 text-[14px] font-medium text-[#1A1816]">{l.note.clientName}</td>
        <td className="px-3 py-2.5 text-[14px] text-[#46413C]">
          {shortService(labelForCode(l.note.serviceCode, l.note.modifiers))}
          {isHeld && <div className="text-[13px] text-[#9A5B13]" title={l.held.map((h) => (h === "client_reason" && l.note.clientReason ? `Reason recorded: ${l.note.clientReason}` : HOLD_DETAIL[h])).join(". ")}>{l.held.map((h) => HOLD_LABEL[h]).join(", ")}</div>}
        </td>
        <td className={cx("px-3 py-2.5 text-right text-[14px] text-[#46413C]", MONO)}>{l.hours == null ? "open" : hrs(l.hours)}</td>
        <td className={cx("px-3 py-2.5 text-right text-[14px]", MONO, l.overtimeHours > 0 ? "text-clay-text" : "text-[#D9D6D2]")}>{l.overtimeHours > 0 ? hrs(l.overtimeHours) : "–"}</td>
        <td className={cx("rounded-r-[8px] py-2.5 pl-3 pr-3 text-right text-[14px]", MONO, isHeld ? "text-[#9A5B13]" : "text-[#1A1816]")}>{l.pay == null ? "–" : fmtMoney(l.pay)}</td>
      </tr>
    );
  };

  return (
    <div className="grid items-start gap-7 lg:grid-cols-[minmax(0,1fr)_340px]">
      {/* Warms the PDFs so a note opens at once; no filmstrip here (user, Sept 29, 2026). */}
      <PayNotesWarmup ids={summary.lines.filter((l) => !l.note.open).map((l) => l.note.id)} />
      <div className="min-w-0">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <PayRangePicker base={base} label={period.label} prev={prevParam} next={nextParam} presets={presets} current={{ from: period.startDate, to: period.endDate, param: custom ? `from=${custom.from}&to=${custom.to}` : q(period) }} />
          <span className="flex items-center gap-3">
            <span className="text-[14px] text-[#68625A]">{status}</span>
            {!custom && summary.lines.length > 0 && (
              <a href={`/staff/${staff.id}/pay-stub.pdf?period=${period.startDate}`} download className="rounded-[8px] bg-white px-3 py-1.5 text-[13.5px] font-medium text-[#1A1816] shadow-card hover:bg-[#F6F6F7]">Pay stub PDF</a>
            )}
          </span>
        </div>

        {held.length === 1 && (
          <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[10px] bg-[#FCF6EC] px-4 py-3 text-[14px]">
            <span className="font-medium text-[#9A5B13]">1 note on hold (<span className={MONO}>{fmtMoney(summary.held.pay)}</span>)</span>
            <span className="text-[#46413C]">{dayIso(held[0].date)} w/ {held[0].note.clientName}</span>
            <span className="ml-auto">{held[0].held.includes("open") ? <Link href={fixHref(held[0].note.id)} className={LINK}>Fix times ›</Link> : <NoteLink id={held[0].note.id} className={LINK}>Open note ›</NoteLink>}</span>
          </div>
        )}
        {held.length > 1 && (
          <details className="group mb-4 rounded-[10px] bg-[#FCF6EC] text-[14px]">
            <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
              <span className="font-medium text-[#9A5B13]">{held.length} notes on hold (<span className={MONO}>{fmtMoney(summary.held.pay)}</span>)</span>
              <span className="text-[#68625A]">Paid once both signatures are in{summary.held.open > 0 ? `; ${summary.held.open} still clocked in` : ""}</span>
              <span className="ml-auto text-[13.5px] font-medium text-clay-text"><span className="group-open:hidden">Show</span><span className="hidden group-open:inline">Hide</span></span>
            </summary>
            <ul className="px-4 pb-3">
              {held.map((l) => (
                <li key={l.note.id} className="flex flex-wrap items-center gap-x-3 py-1.5">
                  <span className={cx("w-24 text-[#46413C]", MONO)}>{sd(l.date)}</span>
                  <span className="font-medium text-[#1A1816]">{l.note.clientName}</span>
                  <span className="text-[#9A5B13]">{l.held.map((h) => HOLD_LABEL[h]).join(", ")}</span>
                  <span className={cx("ml-auto text-[#9A5B13]", MONO)}>{l.pay == null ? "" : fmtMoney(l.pay)}</span>
                  {l.held.includes("open") ? <Link href={fixHref(l.note.id)} className={LINK}>Fix times ›</Link> : <NoteLink id={l.note.id} className={LINK}>Open note ›</NoteLink>}
                </li>
              ))}
            </ul>
          </details>
        )}

        {summary.lines.length === 0 ? (
          <EmptyLine>No shifts in {custom ? "these dates" : "this pay period"}.</EmptyLine>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[620px] border-separate border-spacing-0 text-left">
              <thead>
                <tr className="text-[13px] text-[#68625A]">
                  <th className="py-2 pl-3 pr-3 font-normal">Date</th>
                  <th className="px-3 py-2 font-normal">Client</th>
                  <th className="px-3 py-2 font-normal">Service</th>
                  <th className="px-3 py-2 text-right font-normal">Hrs</th>
                  <th className="px-3 py-2 text-right font-normal">OT</th>
                  <th className="py-2 pl-3 pr-3 text-right font-normal">Pay</th>
                </tr>
              </thead>
              <tbody>
                {weeks ? weeks.flatMap((w) => {
                  const regular = w.hours - w.overtimeHours;
                  const subtotal = w.lines.reduce((n, l) => n + (l.pay ?? 0), 0);
                  return [
                    <tr key={`w-${w.startDate}`}>
                      <td colSpan={6} className="pb-1 pt-3">
                        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-0.5 rounded-[8px] bg-[#F6F6F7] px-3 py-2 text-[13.5px]">
                          <span><span className="font-medium text-[#1A1816]">Week {w.n}</span><span className="ml-2 text-[#68625A]">{clip(w)}</span></span>
                          <span className={cx("flex gap-4 text-[13px] text-[#68625A]", MONO)}>
                            <span>{hrs(regular)} h reg</span>
                            <span className={w.overtimeHours > 0 ? "text-clay-text" : undefined}>{hrs(w.overtimeHours)} h OT</span>
                            <span className="text-[#1A1816]">{fmtMoney(subtotal)}</span>
                          </span>
                        </div>
                      </td>
                    </tr>,
                    ...w.lines.map(row),
                  ];
                }) : lines.map(row)}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Rail label="Payroll summary">
        <RailSection title="Ready for payroll" action={<span className="text-[13px] font-medium text-[#2F6B4F]">Gross est.</span>}>
          <div className={cx("mb-2 text-[34px] font-semibold leading-tight tracking-tight text-[#1A1816]", MONO)}>{fmtMoney(summary.ready.pay)}</div>
          <dl>
            <RailRow label="Regular hours" mono>{hrs(summary.ready.hours - summary.ready.overtimeHours)} h</RailRow>
            <RailRow label={`Overtime hours (${ot.multiplier}×)`} mono>{hrs(summary.ready.overtimeHours)} h</RailRow>
            {summary.held.count > 0 && <RailRow label="Held (pending sig.)" mono><span className="text-[#9A5B13]">{hrs(summary.held.hours)} h ({fmtMoney(summary.held.pay)})</span></RailRow>}
          </dl>
        </RailSection>

        <RailSection title="Pay rules">
          <dl>
            <RailRow label={summary.ratesUsed.length > 1 ? "Hourly rates" : "Hourly rate"} mono>{rateText}</RailRow>
            <RailRow label="Overtime rule">{otRule}</RailRow>
            <RailRow label={payrollIdLabel}><PayrollIdField staffId={staff.id} value={staff.payrollExternalId} label={payrollIdLabel} canEdit={canEditPay} /></RailRow>
          </dl>
          <div className="mt-2 text-[14px] text-[#46413C]"><ExemptSwitch staffId={staff.id} exempt={staff.overtimeExempt} canEdit={canEditPay} /></div>
          <details className="group mt-3">
            <summary className="cursor-pointer list-none text-[13.5px] font-medium text-clay-text [&::-webkit-details-marker]:hidden"><span className="group-open:hidden">{canEditPay ? "Rate history & change rate" : "Rate history"}</span><span className="hidden group-open:inline">Hide rate history</span></summary>
            <div className="mt-2"><RateHistory staffId={staff.id} canEdit={canEditPay} today={today} rates={rateRows.map((r) => ({ id: r.id, rate: r.rate, effectiveFrom: r.effectiveFrom, note: r.note }))} /></div>
          </details>
        </RailSection>

        {history.length > 0 && (
          <RailSection title="Earlier pay periods">
            <ul className="space-y-1.5">
              {history.map(({ p, s }) => (
                <li key={p.startDate}>
                  <Link href={`${base}&${q(p)}`} className={cx(CHIP_ROW, "flex items-center gap-3 px-3 py-2.5 text-[14px] hover:bg-[#F2F1F0]")}>
                    <span className="min-w-0 flex-1 truncate text-[#1A1816]">{sd(p.startDate)} – {sd(p.endDate)}</span>
                    <span className={cx("text-[#68625A]", MONO)}>{hrs(s.total.hours)} h</span>
                    <span className={cx("w-[84px] text-right text-[#1A1816]", MONO)}>{fmtMoney(s.total.pay)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </RailSection>
        )}
      </Rail>
    </div>
  );
}
