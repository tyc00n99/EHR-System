"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Search, X } from "lucide-react";
import { PersonAvatar } from "@/components/directory/directory-ui";
import { cx } from "@/components/kit";
import { useDrawerMotion } from "./motion";
import { DHS_MIN, KICKER, MONO, PRESS, fmtPct } from "./ui";

export interface RosterRow { staffId: string; name: string; title: string; visits: number; manual: number; open: number; percent: number | null }

type Chip = "all" | "below" | "open";

/**
 * The Caregiver Roster drawer (Dec 14, 2026): every caregiver with EVV visits in the range, worst
 * real-time rate first, so a compliance risk is the first thing read. Filter by name, or to those
 * under 80% or with a shift still open. A row opens that caregiver's visits in the Review Queue.
 */
export function RosterDrawer({ rows, closeHref, dates }: { rows: RosterRow[]; closeHref: string; dates: string }) {
  const { drawerRef, instant, close } = useDrawerMotion(closeHref);
  const [q, setQ] = useState("");
  const [chip, setChip] = useState<Chip>("all");
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key === "Escape" && !(t && t.tagName === "INPUT" && (t as HTMLInputElement).value)) { e.preventDefault(); close(true); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);
  const needle = q.trim().toLowerCase();
  const below = rows.filter((r) => r.percent != null && r.percent < DHS_MIN);
  const withOpen = rows.filter((r) => r.open > 0);
  const base = chip === "below" ? below : chip === "open" ? withOpen : rows;
  const shown = needle ? base.filter((r) => `${r.name} ${r.title}`.toLowerCase().includes(needle)) : base;
  const chipCls = (on: boolean) => cx("inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-[12.5px] font-medium transition-colors duration-150", PRESS, on ? "bg-text text-card" : "border border-line bg-card text-muted-foreground hover:text-text");
  const th = "px-2 pb-2 text-[12px] font-semibold text-muted-foreground";
  return (
    <aside ref={drawerRef} data-state="enter" data-instant={instant ? "true" : "false"} aria-label="Caregiver roster" className="evv-drawer fixed inset-0 z-40 overflow-y-auto bg-well p-3 xl:sticky xl:inset-auto xl:top-4 xl:z-auto xl:bg-transparent xl:p-0">
      <div className="flex min-h-full flex-col rounded-[14px] border border-line bg-card xl:max-h-[calc(100vh-9rem)] xl:min-h-[420px] xl:overflow-y-auto">
        <div className="flex-1 p-5">
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <div className={cx(KICKER, "text-ok")}>Caregiver roster</div>
              <h2 className={cx("mt-0.5 text-[19px] font-semibold text-text", MONO)}>All Caregivers ({rows.length})</h2>
              <p className="mt-0.5 text-[13px] text-muted-foreground">Click any caregiver to open their visits in Review Queue.</p>
            </div>
            <button type="button" aria-label="Close" onClick={() => close()} className={cx("inline-flex size-8 items-center justify-center rounded-[8px] text-muted-foreground hover:bg-well hover:text-text", PRESS)}><X size={15} /></button>
          </div>
          <label className="mt-4 flex h-9 items-center gap-2 rounded-[9px] border border-line bg-card px-3">
            <Search size={14} aria-hidden className="text-hint" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter caregivers…" aria-label="Filter caregivers" className="own-focus h-full min-w-0 flex-1 bg-transparent text-[13.5px] text-text outline-none placeholder:text-hint" />
          </label>
          <div className="mt-3 flex flex-wrap gap-1.5">
            <button type="button" aria-pressed={chip === "all"} onClick={() => setChip("all")} className={chipCls(chip === "all")}>All <span className={MONO}>{rows.length}</span></button>
            <button type="button" aria-pressed={chip === "below"} onClick={() => setChip("below")} className={chipCls(chip === "below")}>Below 80% <span className={MONO}>{below.length}</span></button>
            <button type="button" aria-pressed={chip === "open"} onClick={() => setChip("open")} className={chipCls(chip === "open")}>Has open shifts <span className={MONO}>{withOpen.length}</span></button>
          </div>
          <table className="mt-4 w-full border-collapse text-[13.5px]">
            <thead><tr className="border-b border-line text-left"><th className={th}>Caregiver</th><th className={cx(th, "text-right")}>Visits</th><th className={cx(th, "text-right")}>Manual</th><th className={cx(th, "text-right")}>Open</th><th className={cx(th, "text-right")}>Rate</th></tr></thead>
            <tbody>
              {shown.length === 0 && <tr><td colSpan={5} className="px-2 py-8 text-center text-muted-foreground">No caregivers match.</td></tr>}
              {shown.map((r) => {
                const href = `/evv?tab=queue&staffId=${r.staffId}&${dates}`;
                const low = r.percent != null && r.percent < DHS_MIN;
                return (
                  <tr key={r.staffId} className="border-b border-line transition-colors duration-150 hover:bg-well">
                    <td className="px-2 py-2.5">
                      <Link href={href} className="flex items-center gap-2.5">
                        <PersonAvatar name={r.name} toneKey={r.staffId} size={30} />
                        <span className="min-w-0"><span className="block truncate font-semibold text-text">{r.name}</span>{r.title && <span className="block truncate text-[12.5px] text-muted-foreground">{r.title}</span>}</span>
                      </Link>
                    </td>
                    <td className={cx("px-2 py-2.5 text-right text-text", MONO)}>{r.visits}</td>
                    <td className={cx("px-2 py-2.5 text-right text-text", MONO)}>{r.manual}</td>
                    <td className={cx("px-2 py-2.5 text-right", r.open ? "font-semibold text-warn" : "text-text", MONO)}>{r.open}</td>
                    <td className="px-2 py-2.5 text-right"><span className={cx("rounded-full px-2 py-0.5 text-[12.5px] font-semibold", MONO, r.percent == null ? "text-muted-foreground" : low ? "bg-warn-soft text-warn" : "bg-ok-soft text-ok")}>{fmtPct(r.percent)}</span></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="border-t border-line bg-well px-5 py-3 text-[12.5px] text-muted-foreground">Sorted by real-time EVV rate, lowest first, so compliance risks surface first.</p>
      </div>
    </aside>
  );
}
