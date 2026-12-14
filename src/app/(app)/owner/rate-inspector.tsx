"use client";

/**
 * Historical rate snapshot (Dec 14, 2026). Each completed visit froze its billable rate per unit and
 * the caregiver's pay rate the moment it was completed. Pick a visit to compare those locked rates
 * with today's catalog rates; the period's totals above use only the locked ones.
 */
import { useState } from "react";
import { cx } from "@/components/kit";
import { fmtMoney } from "@/lib/format";
import { compareVisit, type RateLine } from "@/lib/rate-snapshot";

export interface InspectVisit extends RateLine {
  id: string;
  day: string;
  client: string;
  clientFirst: string;
  caregiver: string;
  code: string;
}

export function RateInspector({ visits, drift, atCurrent }: { visits: InspectVisit[]; drift: number; atCurrent: number }) {
  const [id, setId] = useState(visits[0]?.id ?? "");
  const v = visits.find((x) => x.id === id) ?? visits[0];
  const c = v ? compareVisit(v) : null;
  return (
    <section className="rounded-[16px] bg-card p-5 shadow-card">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-[16px] font-semibold text-text-strong">Historical rate snapshot</h3>
        <span className="inline-flex h-6 items-center rounded-full bg-ok-soft px-2.5 text-[13px] font-medium text-ok tabular-nums">{drift >= 0 ? "+" : "-"}{fmtMoney(Math.abs(drift))} drift</span>
      </div>
      <p className="mt-1.5 text-[14px] leading-[1.45] text-muted-foreground">
        Each visit freezes its billing and pay rate at completion. A raise or a new agreement rate never rewrites past margin.
        {visits.length > 0 && Math.abs(atCurrent) >= 0.01 && <> At today&apos;s rates this period would read <span className="font-medium text-text-strong tabular-nums">{atCurrent > 0 ? "+" : "-"}{fmtMoney(Math.abs(atCurrent))}</span> different.</>}
      </p>
      {!v || !c ? (
        <p className="mt-4 rounded-[12px] bg-panel px-4 py-3 text-[14px] text-muted-foreground">No completed visits in this period yet.</p>
      ) : (
        <>
          <div className="mt-4 rounded-[12px] bg-panel px-4 py-3">
            <div className="text-[14px] font-semibold text-text-strong">{v.day} visit, {v.client}</div>
            <div className="text-[13px] text-muted-foreground tabular-nums">{v.code}, {v.units} units ({(v.minutes / 60).toFixed(1)} hrs), {v.caregiver}</div>
          </div>
          <table className="mt-3 w-full text-[14px]">
            <thead>
              <tr className="text-[12px] font-semibold uppercase tracking-[0.05em] text-muted-foreground">
                <th className="py-2 text-left font-semibold">Metric</th>
                <th className="py-2 text-right font-semibold text-ok">At visit (locked)</th>
                <th className="py-2 text-right font-semibold">Current rate</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              <tr className="border-t border-line-soft"><td className="py-2">Bill rate per unit</td><td className="py-2 text-right font-semibold text-text-strong">{fmtMoney(c.locked.unitRate)}</td><td className="py-2 text-right text-muted-foreground">{fmtMoney(c.current.unitRate)}</td></tr>
              <tr className="border-t border-line-soft"><td className="py-2">Staff pay per hour</td><td className="py-2 text-right font-semibold text-text-strong">{fmtMoney(c.locked.payRate)}</td><td className="py-2 text-right text-muted-foreground">{fmtMoney(c.current.payRate)}</td></tr>
              <tr className="border-t border-line-soft"><td className="py-2 font-semibold text-text-strong">Visit margin</td><td className="py-2 text-right font-semibold text-text-strong">{fmtMoney(c.locked.margin)}</td><td className={cx("py-2 text-right text-muted-foreground", c.difference !== 0 && "line-through")}>{fmtMoney(c.current.margin)}</td></tr>
            </tbody>
          </table>
          {!v.locked && <p className="mt-2 text-[13px] text-warn">This visit has no locked rates yet, so it shows today&apos;s.</p>}
          {visits.length > 1 && (
            <>
              <div className="mt-4 text-[12px] font-semibold uppercase tracking-[0.05em] text-muted-foreground">Inspect other locked visits</div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {visits.map((x) => (
                  <button key={x.id} type="button" onClick={() => setId(x.id)} aria-pressed={x.id === v.id}
                    className={cx("tap-press h-8 rounded-[9px] px-3 text-[13.5px] font-medium tabular-nums", x.id === v.id ? "bg-ok text-white" : "bg-panel text-text hover:bg-hover")}>
                    {x.day} {x.clientFirst}
                  </button>
                ))}
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
