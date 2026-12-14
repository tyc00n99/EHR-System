"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLayoutEffect, useRef, useTransition, type ReactNode } from "react";
import { toast } from "sonner";
import { RefreshCw, Settings } from "lucide-react";
import { DateRangePill, fmtDateRange, type DatePreset } from "@/components/filter-pill";
import { cx } from "@/components/kit";
import { reconcileAction } from "./actions";
import { CANVAS, PRESS } from "./ui";
import "./evv.css";

export type EvvTab = "compliance" | "queue" | "log";

/**
 * The EVV frame (Dec 14, 2026, Option 2 Operational Triage): "EVV" over the statute and the active
 * range, then a Compliance, Review Queue and HHAX Log switcher whose white thumb glides between
 * views, the date pill showing the real range, Poll HHAX and EVV Settings. When a drawer is open
 * the content splits into the page and a 424px column.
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
  const label = fmtDateRange(range.from, range.to);
  const tabs: [EvvTab, string][] = [["compliance", "Compliance"], ["queue", `Review Queue (${queueCount})`], ["log", "HHAX Log"]];
  const nav = useRef<HTMLElement>(null);
  const thumb = useRef<HTMLSpanElement>(null);
  const placed = useRef(false);

  // The thumb is positioned from refs, never state: the first placement is instant, every move after glides.
  useLayoutEffect(() => {
    const place = () => {
      const el = nav.current?.querySelector<HTMLElement>('[aria-current="page"]');
      const t = thumb.current;
      if (!el || !t) return;
      t.dataset.instant = placed.current ? "false" : "true";
      t.style.width = `${el.offsetWidth}px`;
      t.style.transform = `translateX(${el.offsetLeft}px)`;
      placed.current = true;
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [tab, queueCount]);

  const chip = cx("inline-flex h-9 shrink-0 items-center gap-1.5 rounded-[9px] border border-line bg-card px-3 text-[13.5px] font-medium text-text hover:bg-well disabled:opacity-50", PRESS);
  return (
    <div data-full-bleed className={cx("-mx-4 -mb-28 -mt-5 flex min-h-full flex-1 flex-col px-4 pb-28 pt-5 md:-mx-8 md:-mt-6 md:px-8 md:pt-6", CANVAS)}>
      <header className="mb-[18px] flex flex-wrap items-center gap-3">
        <div className="mr-auto min-w-0">
          <h1 className="text-[26px] font-semibold leading-tight tracking-[-0.02em] text-text">EVV</h1>
          <p className="mt-0.5 text-[13px] text-muted-foreground tabular-nums">MN Stat. 256B.073 compliance monitor, {label}</p>
        </div>
        <nav ref={nav} aria-label="EVV views" className="relative flex max-w-full gap-0.5 overflow-x-auto rounded-[10px] border border-line bg-panel p-[3px]">
          <span ref={thumb} aria-hidden className="evv-seg-thumb" data-instant="true" />
          {tabs.map(([key, text]) => (
            <Link key={key} href={`/evv?tab=${key}&${dates}`} aria-current={tab === key ? "page" : undefined}
              className={cx("relative z-[1] whitespace-nowrap rounded-[8px] px-3 py-1.5 text-[13.5px] tabular-nums transition-colors duration-150", tab === key ? "font-semibold text-text" : "font-medium text-muted-foreground hover:text-text")}>
              {text}
            </Link>
          ))}
        </nav>
        <DateRangePill label={label || "Dates"} align="end" presets={presets} current={range}
          onApply={(param) => { const q = new URLSearchParams(param); router.push(`/evv?tab=${tab}&from=${q.get("from") ?? range.from}&to=${q.get("to") ?? range.to}`); }} />
        {canPoll && (
          <button type="button" disabled={polling} className={chip}
            onClick={() => start(async () => { const r = await reconcileAction(); if (r.ok) toast.success(r.message ?? "Polled."); else toast.error(r.message ?? "Could not poll HHAX."); router.refresh(); })}>
            <RefreshCw size={14} aria-hidden className={polling ? "animate-spin" : ""} />Poll HHAX
          </button>
        )}
        <Link href="/settings?tab=evv" className={chip}><Settings size={14} aria-hidden />EVV Settings</Link>
      </header>
      <div className={cx("grid min-h-0 flex-1 items-start gap-[18px]", drawer ? "grid-cols-1 xl:grid-cols-[minmax(0,1fr)_424px]" : "grid-cols-1")}>
        <div className="min-w-0">{children}</div>
        {drawer}
      </div>
    </div>
  );
}
