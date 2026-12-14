"use client";

import { Download } from "lucide-react";
import type { PayrollConnectionCard } from "@/db/payroll-queries";
import type { OvertimeRules } from "@/lib/pay";
import { ConnStrip } from "../conn-strip";
import { ConnectedPayrollAccounts } from "../connected-payroll";
import { PayrollProviderForm, type PayrollProviderSettings } from "../pay-settings";
import type { ServiceStatus } from "../service-status";
import { Fact, Pill, SplitRow } from "../ui";

/**
 * QuickBooks Payroll (Dec 14, 2026). The export format and the OAuth accounts save through the
 * existing audited pay actions. The hour mapping is read from the agency's own overtime rules and
 * the payroll engine, so the page states what a push does rather than offering switches with no
 * effect behind them.
 */
export function QuickBooksPane({ status, settings, overtime, period, cards, canViewPay }: { status: ServiceStatus; settings: PayrollProviderSettings; overtime: OvertimeRules; period: { start: string; label: string }; cards: PayrollConnectionCard[] | null; canViewPay: boolean }) {
  const csv = `/reports/payroll.csv?period=${period.start}&format=${settings.provider ?? "standard"}`;
  return (
    <>
      <SplitRow id="qb-connection" title="Payroll Connection" description="Push cleared hours to QuickBooks as time activities, or download a file for any payroll system.">
        <ConnStrip service="quickbooks" title="QuickBooks Online Payroll" initial={status}
          description={status.tone === "ok" ? "Connected. The payroll page pushes one entry per caregiver for regular hours and one for overtime." : "Not connected. Payroll still closes and exports as a file in the format chosen below."}
          meta={<span>Current period <span className="st-mono font-medium text-[var(--st-ink)]">{period.label}</span></span>}
          actions={canViewPay ? (
            <a href={csv} className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--st-sheet)] px-3.5 text-[13.5px] font-medium text-[var(--st-ink)] ring-1 ring-inset ring-[var(--st-line2)] transition-[background-color,transform] duration-150 hover:bg-[var(--st-canvas)] active:scale-[0.97]"><Download size={14} /> Download CSV</a>
          ) : null} />
      </SplitRow>

      <SplitRow id="qb-mapping" title="Export & Hour Mapping" description="How EVVora hours land in payroll. Rates come from each caregiver's pay history.">
        <PayrollProviderForm settings={settings} />
        <div className="mt-5 border-t border-[var(--st-line)] pt-5">
          <Fact title="Regular hours" right={<Pill>Hourly rate</Pill>}>Cleared visit hours up to the weekly line, priced at the rate in effect on each day.</Fact>
          <Fact title="Overtime hours" right={<Pill><span className="st-mono">{overtime.multiplier}×</span></Pill>}>
            After <span className="st-mono">{overtime.weeklyHours}</span> hours in a workweek{overtime.dailyHours != null ? <>, or <span className="st-mono">{overtime.dailyHours}</span> in a day</> : ""}, sent as its own entry. Change the line under Pay & Overtime.
          </Fact>
          <Fact title="Overnight shifts" right={<Pill>No differential</Pill>}>Counted on the clock-in day at the regular rate. EVVora has no shift differential yet.</Fact>
          <Fact title="Unsigned visits" right={<Pill tone="warn">Always held</Pill>}>A visit missing the caregiver&apos;s or client&apos;s signature, or still clocked in, never leaves in a push or a file.</Fact>
          <Fact title="Staging" right={<Pill>Manual close</Pill>}>Nothing is sent on its own. A person closes the period and pushes the ticked caregivers from Payroll.</Fact>
        </div>
      </SplitRow>

      <SplitRow id="qb-accounts" title="Connected Accounts" description="OAuth connections to QuickBooks Online and Gusto. Tokens are encrypted and never shown." last>
        {cards ? <ConnectedPayrollAccounts cards={cards} /> : <p className="max-w-[65ch] text-[13.5px] text-[var(--st-ink2)]">Connecting a payroll account needs the pay-rate permission. Ask an administrator.</p>}
      </SplitRow>
    </>
  );
}
