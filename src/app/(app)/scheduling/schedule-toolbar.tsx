"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { FilterMenu } from "@/components/filter-menu";
import { DateRangePill } from "@/components/filter-pill";
import { Icon } from "@/components/icons";
import { cx } from "@/components/kit";
import { AttentionMenu } from "./action-items";
import type { ActionGroup } from "./action-items";

/**
 * The schedule's header and filter bar (Dec 9, 2026, the user's "clean grid" mockup). One row: the
 * title, then the attention dropdown, Settings and "+ Schedule visit". Under it one quiet bar: the
 * Clients | Team toggle, the week navigator, Day | Week | Month, Service, Status and a "/" filter
 * over the rows. Everything writes to the query string, so a schedule can be linked to.
 */

export interface ToolbarState {
  mode: "clients" | "team";
  view: "daily" | "weekly" | "monthly";
  date: string;
  rangeLabel: string;
  /** First and last day on screen (ISO), for the date pill. */
  from: string;
  to: string;
  prev: string;
  next: string;
  today: string;
  dept: string;
  q: string;
  code: string;
  status: string;
  staff: string;
}

const VIEWS = [["daily", "Day"], ["weekly", "Week"], ["monthly", "Month"]] as const;
const STATUSES = [
  ["", "Status"],
  ["scheduled", "Booked"],
  ["in_progress", "Live"],
  ["completed", "Done"],
  ["missed", "Missed"],
  ["cancelled", "Cancelled"],
] as const;

const SOFT = "bg-[#F6F6F7]";
const SEG_WRAP = cx("flex h-10 items-center rounded-lg p-1", SOFT);
const seg = (on: boolean) => cx("flex h-8 items-center rounded-md px-3.5 text-[14.5px] font-medium transition-colors", on ? "bg-card text-text-strong shadow-sm" : "text-muted-foreground hover:text-text-strong");

export function ScheduleToolbar({ state, services, canManage, groups, periodLabel }: {
  state: ToolbarState;
  services: { code: string; label: string }[];
  canManage: boolean;
  groups: ActionGroup[];
  periodLabel: string;
}) {
  const sp = useSearchParams();
  const composeLink = (() => { const n = new URLSearchParams(sp.toString()); n.set("compose", "1"); n.set("date", state.date); n.delete("row"); n.delete("shift"); return `/scheduling?${n}`; })();
  const router = useRouter();
  const go = (patch: Record<string, string>) => {
    const p = new URLSearchParams({ mode: state.mode, view: state.view, date: state.date, q: state.q, code: state.code, status: state.status, staff: state.staff, ...patch });
    for (const [k, v] of [...p.entries()]) if (!v) p.delete(k);
    router.push(`/scheduling?${p}`);
  };
  const link = (patch: Record<string, string>) => {
    const p = new URLSearchParams({ mode: state.mode, view: state.view, date: state.date, q: state.q, code: state.code, status: state.status, staff: state.staff, ...patch });
    for (const [k, v] of [...p.entries()]) if (!v) p.delete(k);
    return `/scheduling?${p}`;
  };

  return (
    <div className="shrink-0 px-6 pt-5">
      <div className="flex flex-wrap items-center gap-2.5">
        <h1 className="mr-auto text-[28px] leading-none">Schedule</h1>
        <AttentionMenu groups={groups} label={periodLabel} />
        {canManage && (
          <Link href="/scheduling/settings" className={cx("flex h-10 items-center rounded-lg px-4 text-[14.5px] font-medium text-text-strong hover:bg-hover", SOFT)}>Settings</Link>
        )}
        {canManage && (
          <Link href={composeLink} scroll={false} className="flex h-10 items-center gap-1.5 rounded-lg bg-primary px-4 text-[14.5px] font-medium text-primary-foreground hover:bg-primary-hover">
            <Icon.plus size={15} />Schedule visit
          </Link>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2.5 pb-3">
        <div className={SEG_WRAP} role="group" aria-label="Rows">
          {(["clients", "team"] as const).map((m) => (
            <Link key={m} href={link({ mode: m, q: "" })} aria-pressed={state.mode === m} className={seg(state.mode === m)}>{m === "team" ? "Team" : "Clients"}</Link>
          ))}
        </div>

        <div className={SEG_WRAP} role="group" aria-label="Dates">
          <Link href={state.prev} aria-label="Previous" className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-card hover:text-text-strong"><Icon.chevronLeft size={16} /></Link>
          <Link href={state.today} className="flex h-8 items-center rounded-md bg-card px-3 text-[14.5px] font-medium text-primary shadow-sm">Today</Link>
          <DateRangePill label={state.rangeLabel} presets={[{ label: "This week", short: "Week", param: "view=weekly" }, { label: "This month", short: "Month", param: "view=monthly" }, { label: "Today", short: "Today", param: "view=daily" }]}
            current={{ param: `view=${state.view}`, from: state.from, to: state.to }}
            onApply={(param) => { const p = new URLSearchParams(param); const v = p.get("view"); router.push(link(v ? { view: v, date: state.today.match(/date=([\d-]+)/)?.[1] ?? state.date } : { date: p.get("from") ?? state.date })); }} />
          <Link href={state.next} aria-label="Next" className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-card hover:text-text-strong"><Icon.chevronRight size={16} /></Link>
        </div>

        <div className={SEG_WRAP} role="group" aria-label="View">
          {VIEWS.map(([v, label]) => (
            <Link key={v} href={link({ view: v })} aria-pressed={state.view === v} className={seg(state.view === v)}>{label}</Link>
          ))}
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-2.5">
          <FilterMenu
            aria-label="Service"
            value={state.code}
            onChange={(code) => go({ code })}
            align="end"
            className={cx("h-10 border-transparent", SOFT)}
            options={[{ value: "", label: "Service" }, ...services.map((s) => ({ value: s.code, label: s.label }))]}
          />
          <FilterMenu
            aria-label="Status"
            value={state.status}
            onChange={(status) => go({ status })}
            align="end"
            className={cx("h-10 border-transparent", SOFT)}
            options={STATUSES.map(([value, label]) => ({ value, label }))}
          />
          <RowFilter value={state.q} placeholder={state.mode === "team" ? "Filter team" : "Filter clients"} onApply={(q) => go({ q })} />
        </div>
      </div>
    </div>
  );
}

/** A plain filter over the row names. "/" anywhere on the page jumps to it, as the hint says. */
function RowFilter({ value, placeholder, onApply }: { value: string; placeholder: string; onApply: (q: string) => void }) {
  const [text, setText] = useState(value);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      e.preventDefault();
      ref.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  return (
    <form onSubmit={(e) => { e.preventDefault(); onApply(text.trim()); }} className={cx("own-focus flex h-10 w-[240px] items-center gap-2 rounded-lg px-3 focus-within:ring-2 focus-within:ring-primary/30", SOFT)}>
      <kbd className="text-[13px] text-muted-foreground">/</kbd>
      <input
        ref={ref}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => { if (text.trim() !== value) onApply(text.trim()); }}
        placeholder={`${placeholder}...`}
        aria-label={placeholder}
        className="min-w-0 flex-1 bg-transparent text-[14.5px] text-text outline-none placeholder:text-hint"
      />
      {text && <button type="button" onClick={() => { setText(""); onApply(""); }} aria-label="Clear filter" className="text-[13px] text-muted-foreground hover:text-text-strong">✕</button>}
    </form>
  );
}
