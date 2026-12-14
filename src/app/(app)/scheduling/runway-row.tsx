"use client";

import { useEffect, useState, useTransition } from "react";
import { cx } from "@/components/kit";
import { unitsAndHours, type Runway } from "@/lib/auth-runway";
import { checkAgreementRunway, type RunwayResult } from "./actions";

/**
 * Authorization Runway (Dec 14, 2026): one calm line under the service picker saying how much of
 * the authorization is left once this shift or series is booked. Amber when it is running hot or
 * ending within 30 days; a red callout with an explicit override box when the booking would run
 * past the authorized units, so nobody schedules unbillable care by accident. `createShifts`
 * refuses the same overrun without the box.
 */

const endLabel = (iso: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));

export function RunwayRow({ agreementId, date, start, end, repeatWeeks = 1, weekdays = [], override, onOverrideChange, onRunway, className }: {
  agreementId: string; date: string; start: string; end: string; repeatWeeks?: number; weekdays?: number[];
  /** Controlled override box; when absent the row keeps its own state. */
  override?: boolean; onOverrideChange?: (on: boolean) => void;
  /** Tells the form whether submit must wait for the override. */
  onRunway?: (r: Runway | null) => void;
  className?: string;
}) {
  const [result, setResult] = useState<{ key: string; r: RunwayResult | null } | null>(null);
  const [own, setOwn] = useState(false);
  const [, start$] = useTransition();
  const days = [...weekdays].sort((a, b) => a - b).join(",");
  const key = [agreementId, date, start, end, repeatWeeks, days].join("|");

  useEffect(() => {
    if (!agreementId || !date || !start || !end) return;
    const t = setTimeout(() => start$(async () => {
      const r = await checkAgreementRunway({ serviceAgreementId: agreementId, date, start, end, repeatWeeks, weekdays: days ? days.split(",").map(Number) : [] });
      setResult({ key, r });
      // A pending renewal needs no override, so it never holds the form's submit.
      onRunway?.(r && !r.renewal ? r.runway : null);
    }), 200);
    return () => clearTimeout(t);
  }, [key, agreementId, date, start, end, repeatWeeks, days, onRunway]);

  const r = result && result.key === key ? result.r : null;
  if (!agreementId || !r) return null;
  const { runway } = r;
  const series = r.dates > 1;
  const ends = `ends ${endLabel(runway.endDate)}`;
  const checked = override ?? own;
  const setChecked = (on: boolean) => { if (onOverrideChange) onOverrideChange(on); else setOwn(on); };

  if (r.renewal && (runway.exceedsUnits || runway.daysUntilExpiry < 0 || date > runway.endDate)) {
    const past = runway.exceedsUnits ? `${unitsAndHours(runway.shortfallUnits, runway.unitMinutes)} past the authorized units` : `past the ${endLabel(runway.endDate)} end date`;
    return (
      <div className={cx("rounded-[10px] border border-warn/40 bg-warn-soft px-3 py-2.5 text-[13.5px] text-warn", className)} role="status">
        <div className="font-medium">Renewal pending since {endLabel(r.renewal.requestedOn)}</div>
        <p className="mt-0.5 text-text">
          This {series ? `series (${r.dates} shifts)` : "shift"} runs {past}. It can be booked through {endLabel(r.renewal.bridgeEnd)}; the notes wait at billing until the county&apos;s renewal is entered.
        </p>
      </div>
    );
  }

  if (runway.exceedsUnits) {
    return (
      <div className={cx("rounded-[10px] border border-danger/40 bg-danger-soft px-3 py-2.5 text-[13.5px] text-danger", className)} role="alert">
        <div className="font-medium">Over this authorization by <span className="tabular-nums">{unitsAndHours(runway.shortfallUnits, runway.unitMinutes)}</span></div>
        <p className="mt-0.5 text-text">
          This {series ? `series (${r.dates} shifts)` : "shift"} adds <span className="tabular-nums">{unitsAndHours(runway.proposedUnits, runway.unitMinutes)}</span>; <span className="tabular-nums">{unitsAndHours(Math.max(0, runway.remainingBeforeProposed), runway.unitMinutes)}</span> are left, {ends}. Reduce weeks or hours, or ask the county to renew.
        </p>
        <label className="mt-2 flex cursor-pointer items-start gap-2 text-text-strong">
          <input type="checkbox" name="allowUnitOverrun" value="1" checked={checked} onChange={(e) => setChecked(e.target.checked)} className="mt-0.5 size-4 accent-[var(--danger)]" />
          <span>Allow unbillable overrun (admin override). The extra care is scheduled but cannot be billed.</span>
        </label>
      </div>
    );
  }

  const left = `${unitsAndHours(Math.max(0, runway.remainingAfterProposed), runway.unitMinutes)} left after this ${series ? "series" : "shift"}, ${ends}`;
  if (runway.tone === "ok") return <p className={cx("text-[13px] text-muted-foreground tabular-nums", className)}>{left}</p>;
  return (
    <p className={cx("text-[13px]", className)}>
      <span className={cx("inline-flex items-center rounded-full px-2.5 py-0.5 font-medium tabular-nums", runway.tone === "danger" ? "bg-danger-soft text-danger" : "bg-warn-soft text-warn")}>{left}</span>
    </p>
  );
}
