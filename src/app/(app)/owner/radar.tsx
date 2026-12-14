"use client";

/**
 * "Money left on the table" (Dec 14, 2026): unused authorization units about to expire and
 * overtime that moving a shift would avoid. The filter is a segmented capsule whose thumb glides
 * between segments; rows link straight to the scheduler, prefilled for that client and service.
 */
import Link from "next/link";
import { useMemo, useState } from "react";
import { InlineFilters } from "@/components/directory/directory-ui";
import { cx } from "@/components/kit";
import { fmtMoney } from "@/lib/format";
import type { RadarKind, RadarRow } from "@/lib/revenue-radar";

type Filter = "all" | RadarKind;

export function RevenueRadar({ rows, totals, weeklyHours }: { rows: RadarRow[]; totals: Record<Filter, number>; weeklyHours: number }) {
  const [filter, setFilter] = useState<Filter>("all");
  const shown = useMemo(() => rows.filter((r) => filter === "all" || r.kind === filter), [rows, filter]);
  const options = [
    { key: "all" as const, label: "All", count: rows.length, display: fmtMoney(totals.all) },
    { key: "unused_units" as const, label: "Unused units", count: rows.filter((r) => r.kind === "unused_units").length, display: fmtMoney(totals.unused_units) },
    { key: "preventable_ot" as const, label: "Preventable OT", count: rows.filter((r) => r.kind === "preventable_ot").length, display: fmtMoney(totals.preventable_ot) },
  ];
  return (
    <section className="overflow-hidden rounded-[16px] bg-card shadow-card ring-1 ring-[color-mix(in_srgb,var(--accent-clay)_22%,transparent)]">
      <div className="flex flex-wrap items-end justify-between gap-4 bg-[color-mix(in_srgb,var(--primary-soft)_55%,white)] px-5 pb-4 pt-4">
        <div>
          <span className="inline-flex h-6 items-center rounded-full bg-primary-soft px-2.5 text-[13px] font-medium text-clay-text">Money left on the table</span>
          <div className="mt-1.5 font-display text-[28px] leading-[1.1] text-text-strong tabular-nums">{fmtMoney(totals.all)} recoverable</div>
        </div>
        <InlineFilters label="Show opportunities" options={options} value={filter} onChange={setFilter} />
      </div>
      {shown.length === 0 ? (
        <p className="px-5 py-8 text-[14px] text-muted-foreground">
          {filter === "preventable_ot" ? `Nobody is booked past the ${weeklyHours}h weekly overtime line this week.` : filter === "unused_units" ? "No authorization ends in the next 30 days with units left to schedule." : "Nothing to recover right now. Authorizations ending soon are fully booked, and nobody is heading into overtime."}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-[14px]">
            <thead>
              <tr className="bg-panel text-left text-[12px] font-semibold uppercase tracking-[0.05em] text-muted-foreground">
                <th className="px-5 py-2.5 font-semibold">Opportunity</th>
                <th className="px-3 py-2.5 font-semibold">Type</th>
                <th className="px-3 py-2.5 text-right font-semibold">Recoverable</th>
                <th className="px-5 py-2.5 text-right font-semibold">Action</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.key} className="border-t border-line-soft">
                  <td className="px-5 py-3">
                    <div className="font-medium text-text-strong">{r.name}</div>
                    <div className="text-[13px] text-muted-foreground tabular-nums">{r.detail}</div>
                  </td>
                  <td className="px-3 py-3">
                    <span className={cx("inline-flex h-6 items-center whitespace-nowrap rounded-full px-2.5 text-[13px] font-medium", r.kind === "preventable_ot" ? "bg-danger-soft text-danger" : "bg-primary-soft text-clay-text")}>
                      {r.kind === "preventable_ot" ? "Preventable OT" : "Expiring SA"}
                    </span>
                  </td>
                  <td className={cx("px-3 py-3 text-right font-medium tabular-nums", r.kind === "preventable_ot" ? "text-danger" : "text-text-strong")}>{fmtMoney(r.recoverable)}</td>
                  <td className="px-5 py-3 text-right">
                    <Link href={r.href} className="tap-press inline-flex h-8 items-center rounded-[9px] bg-card px-3 text-[13.5px] font-medium text-text-strong shadow-card hover:bg-hover">{r.action}</Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
