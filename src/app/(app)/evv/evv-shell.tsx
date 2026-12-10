"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition, type ReactNode } from "react";
import { toast } from "sonner";
import { RefreshCw, Settings } from "lucide-react";
import { DateRangePill, type DatePreset } from "@/components/filter-pill";
import { cx } from "@/components/kit";
import { reconcileAction } from "./actions";
import { CANVAS } from "./ui";

export type EvvTab = "compliance" | "queue" | "log";

/**
 * The EVV frame (Dec 10, 2026, the user's approved spec): no sidebar, a warm-stone canvas, "EVV" on
 * the left and on the right a Compliance | Review Queue | HHAX Log switcher, the one date pill, Poll
 * HHAX and EVV Settings. When a visit is open the content splits into the page and a 416px drawer.
 */
export function EvvShell({ tab, range, presets, queueCount, canPoll, drawer, children }: {
  tab: EvvTab;
  range: { from: string; to: string; param: string };
  presets: DatePreset[];
  queueCount: number;
  canPoll: boolean;
  drawer?: ReactNode;
  children: ReactNode;
}) {
  const router = useRouter();
  const [polling, start] = useTransition();
  const dates = `from=${range.from}&to=${range.to}`;
  const tabs: [EvvTab, string][] = [["compliance", "Compliance"], ["queue", `Review Queue (${queueCount})`], ["log", "HHAX Log"]];
  const chip = "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-[9px] bg-white px-3 text-[13.5px] font-medium text-[#111827] shadow-[0_1px_2px_rgba(15,23,42,0.04)] hover:bg-[#fbfaf8] disabled:opacity-50";
  return (
    <div data-full-bleed className={cx("-mx-4 -mb-28 -mt-5 flex min-h-full flex-1 flex-col px-4 pb-28 pt-5 md:-mx-8 md:-mt-6 md:px-8 md:pt-6", CANVAS)}>
      <header className="mb-[18px] flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-[26px] font-semibold tracking-[-0.02em] text-[#111827]">EVV</h1>
        <nav aria-label="EVV views" className="flex max-w-full gap-0.5 overflow-x-auto rounded-[10px] bg-[#eae8e2] p-[3px]">
          {tabs.map(([key, label]) => (
            <Link key={key} href={`/evv?tab=${key}&${dates}`} aria-current={tab === key ? "page" : undefined}
              className={cx("whitespace-nowrap rounded-[8px] px-3 py-1.5 text-[13px] transition-colors", tab === key ? "bg-white font-semibold text-[#111827] shadow-[0_1px_3px_rgba(15,23,42,0.08)]" : "font-medium text-[#6b7280] hover:text-[#111827]")}>
              {label}
            </Link>
          ))}
        </nav>
        <DateRangePill label="Dates" align="end" presets={presets} current={range}
          onApply={(param) => { const q = new URLSearchParams(param); router.push(`/evv?tab=${tab}&from=${q.get("from") ?? range.from}&to=${q.get("to") ?? range.to}`); }} />
        {canPoll && (
          <button type="button" disabled={polling} className={chip}
            onClick={() => start(async () => { const r = await reconcileAction(); if (r.ok) toast.success(r.message ?? "Polled."); else toast.error(r.message ?? "Could not poll HHAX."); router.refresh(); })}>
            <RefreshCw size={14} aria-hidden className={polling ? "animate-spin" : ""} />Poll HHAX
          </button>
        )}
        <Link href="/settings?tab=evv" className={chip}><Settings size={14} aria-hidden />EVV Settings</Link>
      </header>
      <div className={cx("grid min-h-0 flex-1 items-start gap-[18px]", drawer ? "grid-cols-1 xl:grid-cols-[minmax(0,1fr)_416px]" : "grid-cols-1")}>
        <div className="min-w-0">{children}</div>
        {drawer}
      </div>
    </div>
  );
}
