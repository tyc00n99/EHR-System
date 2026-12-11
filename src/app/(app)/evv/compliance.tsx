import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { cx } from "@/components/kit";
import type { ComplianceSummary } from "@/evv/reporting";
import { EvvTable } from "./evv-table";
import { AMBER, CARD, KICKER, MONO, IDENT, RED, WELL, type EvvRow } from "./ui";

const DHS_MIN = 80;
const fmtPct = (v: number | null) => (v == null ? "—" : `${v}%`);
const monthName = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" });
const dueFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

export interface ComplianceExtras {
  trend: { month: string; percent: number | null }[];
  manualByStaff: Record<string, number>;
  editCodes: { code: string; label: string; count: number }[];
  /** ISO date the range's data is due to the aggregator. */
  due: string;
}

/**
 * The EVV front page (Dec 10, 2026, the approved spec): the MN DHS real-time score and the
 * caregiver / edit-code card side by side, then only the visits that need someone. Everything is
 * EVVora's own estimate from `complianceSummary`; nothing here recomputes it.
 */
export function ComplianceTab({ s, x, exceptions, total, allHref, openId }: { s: ComplianceSummary; x: ComplianceExtras; exceptions: EvvRow[]; total: number; allHref: string; openId: string | null }) {
  const p = s.estimatedCompliancePercent;
  const verified = s.totals.compliant + s.totals.exemptLiveIn;
  const good = p != null && p >= DHS_MIN;
  const tone = p == null ? "text-[#68625A]" : good ? "text-[#2e7d32]" : p >= 70 ? "text-[#9A5B13]" : "text-[#A62B2B]";
  const delta = p == null ? null : Math.round((p - DHS_MIN) * 10) / 10;
  return (
    <div className="grid gap-[18px]">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.12fr_1fr]">
        <section className={cx(CARD, "p-5")}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className={KICKER}>MN DHS real-time EVV</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className={cx("text-[34px] font-semibold leading-none tracking-[-0.02em] tabular-nums", tone)}>{fmtPct(p)}</span>
                <span className={cx("text-[13px] text-[#68625A]", MONO)}>{verified} / {s.totals.complete}</span>
              </div>
            </div>
            {delta != null && <span className={cx("text-[13px] font-semibold", delta >= 0 ? "text-[#2e7d32]" : "text-[#A62B2B]")}>{Math.abs(delta)} pts {delta >= 0 ? "above" : "below"} 80%</span>}
          </div>
          <div className="relative mt-4 h-2 rounded-full bg-[#F6F6F7]">
            <div className={cx("h-2 rounded-full", good ? "bg-[#2e7d32]" : p != null && p >= 70 ? "bg-[#9A5B13]" : "bg-[#A62B2B]")} style={{ width: `${Math.min(100, Math.max(0, p ?? 0))}%` }} />
            <span aria-hidden className="absolute -top-1 h-4 w-[2px] rounded-full bg-[#1A1816]" style={{ left: `${DHS_MIN}%` }} />
          </div>
          <div className={cx("relative mt-1.5 flex h-4 justify-between text-[11px] text-[#68625A]", MONO)}>
            <span>0%</span><span className="absolute -translate-x-1/2 font-semibold text-[#1A1816]" style={{ left: `${DHS_MIN}%` }}>80% DHS Min</span><span>100%</span>
          </div>
          <div className="mt-4 grid grid-cols-6 items-end gap-3">
            {x.trend.map((t, i) => {
              const last = i === x.trend.length - 1;
              return (
                <div key={t.month} className="flex flex-col items-center gap-1">
                  <span className={cx("text-[11px]", last ? "font-semibold text-[#2e7d32]" : "text-[#68625A]", MONO)}>{t.percent == null ? "—" : `${Math.round(t.percent)}%`}</span>
                  <div className="flex h-12 w-full max-w-[34px] items-end rounded-[6px] bg-[#F6F6F7]">
                    <div className={cx("w-full rounded-[6px]", last ? (t.percent != null && t.percent >= DHS_MIN ? "bg-[#2e7d32]" : "bg-[#9A5B13]") : "bg-[#d9d7d0]")} style={{ height: `${Math.max(t.percent ?? 0, 4)}%` }} />
                  </div>
                  <span className={cx("text-[12px]", last ? "font-semibold text-[#1A1816]" : "text-[#68625A]")}>{monthName.format(new Date(`${t.month}-15T12:00:00Z`))}</span>
                </div>
              );
            })}
          </div>
          <div className="mt-5 flex items-center justify-between text-[13px] text-[#68625A]">
            <span>Manual: <b className="font-semibold text-[#1A1816]">{s.totals.manualOrCorrected}</b></span>
            <span>Exempt: <b className="font-semibold text-[#1A1816]">{s.totals.exemptLiveIn}</b></span>
            <span>Due: <b className="font-semibold text-[#1A1816]">{dueFmt.format(new Date(`${x.due}T12:00:00Z`))}</b></span>
          </div>
        </section>

        <section className={cx(CARD, "p-5")}>
          <div className={KICKER}>By caregiver</div>
          <table className="mt-2 w-full border-separate border-spacing-y-[2px] text-[13.5px]">
            <thead>
              <tr className="bg-[#F6F6F7] text-[11px] font-semibold uppercase tracking-[0.08em] text-[#68625A]">
                <th className="rounded-l-[9px] px-2.5 py-2 text-left">Caregiver</th>
                <th className="px-2.5 py-2 text-right">Visits</th>
                <th className="px-2.5 py-2 text-right">Manual</th>
                <th className="rounded-r-[9px] px-2.5 py-2 text-right">Rate</th>
              </tr>
            </thead>
            <tbody>
              {s.byCaregiver.length === 0 ? <tr><td colSpan={4} className="px-2.5 py-4 text-[#68625A]">No completed EVV visits in these dates.</td></tr>
                : [...s.byCaregiver].sort((a, b) => (a.percent ?? 0) - (b.percent ?? 0)).map((r) => {
                  const pc = r.percent ?? 0;
                  return (
                    <tr key={r.staffId}>
                      <td className="px-2.5 py-1.5 font-semibold text-[#1A1816]">{r.name}</td>
                      <td className={cx("px-2.5 py-1.5 text-right text-[#46413C]", MONO)}>{r.required}</td>
                      <td className={cx("px-2.5 py-1.5 text-right text-[#46413C]", MONO)}>{x.manualByStaff[r.staffId] ?? 0}</td>
                      <td className="px-2.5 py-1.5 text-right">
                        {pc >= DHS_MIN ? <span className={cx("text-[#68625A]", MONO)}>{fmtPct(r.percent)}</span>
                          : <span className={cx("rounded-full px-2 py-0.5 text-[12.5px] font-semibold", pc >= 70 ? AMBER : RED, MONO)}>{fmtPct(r.percent)}</span>}
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
          <div className={cx(KICKER, "mt-4")}>Top edit codes</div>
          <div className={cx(WELL, "mt-2 grid gap-1.5 px-3 py-2.5")}>
            {x.editCodes.map((c) => (
              <div key={c.code} className="flex items-baseline justify-between gap-3 text-[13px]">
                <span className="min-w-0 truncate text-[#46413C]"><b className={cx("font-semibold text-[#1A1816]", IDENT)}>{c.code}</b> {c.label}</span>
                <span className={cx("font-semibold text-[#1A1816]", MONO)}>{c.count}</span>
              </div>
            ))}
          </div>
        </section>
      </div>

      <section className={cx(CARD, "p-5")}>
        <div className="mb-3 flex items-center justify-between gap-3">
          <h3 className="text-[16px] font-semibold text-[#1A1816]">Exceptions ({exceptions.length})</h3>
          <Link href={allHref} className="inline-flex h-8 items-center gap-1.5 rounded-[9px] bg-[#F6F6F7] px-3 text-[13px] font-medium text-[#1A1816] hover:bg-[#EEEEEF]">All {total} visits <ArrowRight size={13} aria-hidden /></Link>
        </div>
        <EvvTable rows={exceptions} openId={openId} empty="Nothing needs you in these dates." />
      </section>
    </div>
  );
}
