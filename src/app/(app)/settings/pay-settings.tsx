"use client";

import { useActionState, useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { DateInput } from "@/components/date-input";
import { fmtDate } from "@/lib/format";
import { FREQUENCY_LABEL, describePayRule, payPeriodContaining, shiftPayPeriod, type PayFrequency, type PayRule } from "@/lib/pay-period";
import type { OvertimeRules } from "@/lib/pay";
import type { ActionState } from "@/lib/validation";
import { deletePaySchedule, saveOvertimeRules, savePayrollProvider, savePaySchedule } from "./pay-actions";
import { PROVIDER_LABEL, type PayrollProvider } from "@/lib/payroll-export";
import { useFormDirty } from "./dirty";
import { F, FIELD, FormNote, GreenButton, Pill, QuietButton, SelectInput, SplitRow, TextInput, cx } from "./ui";

export interface ScheduleRow extends PayRule { id: string }

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function useResult(state: ActionState, onOk?: () => void) {
  useEffect(() => {
    if (state.ok) { toast.success(state.message ?? "Saved."); onOk?.(); }
    else if (state.error) toast.error(state.error);
  }, [state, onOk]);
}

/**
 * The agency's pay schedule (Sept 29, 2026; split-sheet look Dec 14, 2026). A new schedule takes
 * effect on the date chosen; the old one's last period ends the day before. The preview shows the
 * periods it will produce, so the choice is checked against dates rather than trusted.
 */
export function PayScheduleEditor({ schedules, currentLabel }: { schedules: ScheduleRow[]; currentLabel: string }) {
  const [state, action, pending] = useActionState(savePaySchedule, {});
  const [frequency, setFrequency] = useState<PayFrequency>("biweekly");
  const [from, setFrom] = useState("");
  const [removing, startRemove] = useTransition();
  const { ref, formKey, markClean } = useFormDirty("pay-schedule", "Pay & Overtime");
  useResult(state, markClean);
  const e = state.errors ?? {};
  const rules: PayRule[] = schedules.map(({ effectiveFrom, frequency, anchorDate }) => ({ effectiveFrom, frequency, anchorDate }));
  const preview = from ? (() => {
    const next = [...rules.filter((r) => r.effectiveFrom !== from), { effectiveFrom: from, frequency, anchorDate: from }];
    const before = payPeriodContaining(from, next).startDate === from ? shiftPayPeriod(payPeriodContaining(from, next), -1, next) : null;
    const first = payPeriodContaining(from, next);
    return { before, periods: [first, shiftPayPeriod(first, 1, next), shiftPayPeriod(first, 2, next)] };
  })() : null;
  const current = [...schedules].sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));

  return (
    <SplitRow id="pay-schedule" title="Pay Schedule" description="Drives period selectors across Notes, Billing, Reports, and Caregiver Pay tabs.">
      <ul className="space-y-2">
        {current.map((s, i) => (
          <li key={s.id} className="flex items-center gap-3 rounded-xl px-4 py-3 ring-1 ring-inset ring-[var(--st-line)]">
            <div className="min-w-0 flex-1">
              <div className="text-[14.5px] font-medium text-[var(--st-ink)]">{describePayRule(s)}</div>
              <div className="text-[13px] text-[var(--st-ink2)]">{s.effectiveFrom <= "2000-01-01" ? "From the start" : <>Effective <span className="st-mono">{fmtDate(s.effectiveFrom)}</span></>}{i === 0 ? <>, current period <span className="st-mono">{currentLabel}</span></> : ""}</div>
            </div>
            {i === 0 && <Pill tone="ok">Active</Pill>}
            {schedules.length > 1 && (
              <button type="button" disabled={removing} onClick={() => { if (confirm("Remove this schedule? The one before it will run on in its place.")) startRemove(async () => { const r = await deletePaySchedule(s.id); if (r.error) toast.error(r.error); else toast.success(r.message ?? "Removed."); }); }} className="text-[13px] font-medium text-[var(--st-danger)] hover:underline disabled:opacity-50">Remove</button>
            )}
          </li>
        ))}
      </ul>
      <form ref={ref} key={formKey} action={action} className="mt-3 rounded-xl bg-[var(--st-canvas)] p-4 ring-1 ring-inset ring-[var(--st-line)]">
        <div className="text-[14.5px] font-semibold text-[var(--st-ink)]">Schedule a pay cadence change</div>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          <F label="Frequency" error={e.frequency}>
            <SelectInput name="frequency" value={frequency} onChange={(ev) => setFrequency(ev.target.value as PayFrequency)}>
              {(Object.keys(FREQUENCY_LABEL) as PayFrequency[]).map((f) => <option key={f} value={f}>{FREQUENCY_LABEL[f]}</option>)}
            </SelectInput>
          </F>
          <F label="First period starts" error={e.effectiveFrom} hint={frequency === "weekly" || frequency === "biweekly" ? "Periods count from this day" : "Periods follow the calendar from here"}>
            <DateInput name="effectiveFrom" value={from} onChange={(ev) => setFrom(ev.target.value)} required />
          </F>
        </div>
        {preview && (
          <div className="mt-3 rounded-lg bg-[var(--st-sheet)] px-3.5 py-2.5 text-[13.5px] text-[var(--st-ink)] ring-1 ring-inset ring-[var(--st-line)]">
            {preview.before && <div className="text-[var(--st-ink2)]">Prior schedule closes on <span className="st-mono font-medium text-[var(--st-ink)]">{fmtDate(preview.before.endDate)}</span>.</div>}
            <div className="mt-0.5">Next periods: <span className="st-mono">{preview.periods.map((p) => p.label).join(", ")}</span></div>
          </div>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <QuietButton type="submit" disabled={pending || !from}>{pending ? "Saving…" : "Add schedule change"}</QuietButton>
          <FormNote state={state} />
        </div>
      </form>
    </SplitRow>
  );
}

/** Overtime rules. The agency decides; Minnesota's own law is the default. */
export function OvertimeForm({ rules }: { rules: OvertimeRules }) {
  const [state, action, pending] = useActionState(saveOvertimeRules, {});
  const { ref, formKey, markClean } = useFormDirty("overtime", "Pay & Overtime");
  useResult(state, markClean);
  const e = state.errors ?? {};
  return (
    <SplitRow id="pay-overtime" title="Overtime Rules" description="Controls estimated overtime pay in payroll exports and team member pay tabs." last>
      <form ref={ref} key={formKey} action={action}>
        <div className="grid gap-4 sm:grid-cols-2">
          <F label="Weekly overtime threshold (hours)" error={e.weeklyHours} hint="Hours worked in one workweek"><TextInput name="weeklyHours" inputMode="decimal" defaultValue={String(rules.weeklyHours)} required className="st-mono" /></F>
          <F label="Daily overtime threshold (hours)" error={e.dailyHours} hint="Optional, leave blank for none"><TextInput name="dailyHours" inputMode="decimal" defaultValue={rules.dailyHours == null ? "" : String(rules.dailyHours)} placeholder="None" className="st-mono" /></F>
          <F label="Overtime multiplier" error={e.multiplier} hint="Times regular hourly rate"><TextInput name="multiplier" inputMode="decimal" defaultValue={String(rules.multiplier)} required className="st-mono" /></F>
          <F label="Workweek starts on" error={e.workweekStartDay}>
            <SelectInput name="workweekStartDay" defaultValue={String(rules.workweekStartDay)}>{WEEKDAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</SelectInput>
          </F>
        </div>
        <p className="mt-4 max-w-[65ch] rounded-xl bg-[var(--st-canvas)] px-3.5 py-3 text-[13.5px] leading-[1.5] text-[var(--st-ink2)] ring-1 ring-inset ring-[var(--st-line)]">
          Minnesota&apos;s own rule is overtime after <span className="st-mono font-medium text-[var(--st-ink)]">48</span> hours in a week, whereas federal law sets <span className="st-mono font-medium text-[var(--st-ink)]">40</span> hours for most agency-employed home care workers. Confirm with your accountant. Anyone marked exempt on their Pay tab gets no overtime.
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-3"><GreenButton type="submit" disabled={pending}>{pending ? "Saving…" : "Save pay & overtime"}</GreenButton><FormNote state={state} /></div>
      </form>
    </SplitRow>
  );
}

export interface PayrollProviderSettings { provider: PayrollProvider | null; adpCompanyCode: string | null; adpBatchId: string }

/** Which payroll system the pay-period close exports for (Dec 12, 2026). */
export function PayrollProviderForm({ settings }: { settings: PayrollProviderSettings }) {
  const [state, action, pending] = useActionState(savePayrollProvider, {});
  const [provider, setProvider] = useState<PayrollProvider>(settings.provider ?? "standard");
  const { ref, formKey, markClean } = useFormDirty("payroll-provider", "QuickBooks Payroll");
  useResult(state, markClean);
  const e = state.errors ?? {};
  return (
    <form ref={ref} key={formKey} action={action}>
      <div className="grid gap-4 sm:grid-cols-2">
        <F label="Payroll export format" error={e.provider}>
          <SelectInput name="provider" value={provider} onChange={(ev) => setProvider(ev.target.value as PayrollProvider)}>
            {(["adp", "gusto", "quickbooks", "standard"] as PayrollProvider[]).map((p) => <option key={p} value={p}>{PROVIDER_LABEL[p]}</option>)}
          </SelectInput>
        </F>
        {provider === "adp" && (
          <>
            <F label="ADP company code" error={e.adpCompanyCode} hint="Co Code, usually 3 characters"><TextInput name="adpCompanyCode" defaultValue={settings.adpCompanyCode ?? ""} maxLength={4} placeholder="ABC" className="st-mono uppercase" /></F>
            <F label="Default batch ID" error={e.adpBatchId} hint="Shown on the EPI import in ADP"><TextInput name="adpBatchId" defaultValue={settings.adpBatchId || "EVV"} maxLength={8} className={cx("st-mono uppercase")} /></F>
          </>
        )}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3"><GreenButton type="submit" disabled={pending}>{pending ? "Saving…" : "Save payroll format"}</GreenButton><FormNote state={state} /></div>
    </form>
  );
}

export { FIELD };
