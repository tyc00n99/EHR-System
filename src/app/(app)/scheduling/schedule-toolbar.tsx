"use client";

import { fmtMoney } from "@/lib/schedule-overtime";
import { useOtSaved } from "./ot-saved";
import type { OtHeader } from "./schedule-types";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { cx } from "@/components/kit";
import { FilterMenu } from "@/components/filter-menu";
import s from "./schedule.module.css";

/**
 * The schedule's header (Dec 14, 2026, Tycoon's "10 of 10" references, on top of the Dec 12 Point
 * & Ask header). Row one: the title, an amber "N attention items" shortcut, Settings and Schedule
 * visit. Row two: Clients | Team, the date group (arrows, Today, the range), Day | Week, then the
 * Service and Status menus and the filter box. Everything is the URL; ← → and T move the dates at
 * once (no transition on keyboard navigation), "/" focuses the filter.
 */

export interface HeaderState {
  view: "daily" | "weekly";
  group: "staff" | "client";
  filter: "all" | "open" | "live" | "attention";
  svc: "" | "ihs" | "hm" | "respite" | "other";
  q: string;
  title: string;
  prev: string;
  next: string;
  today: string;
  links: Record<"daily" | "weekly" | "staff" | "client" | "all" | "open" | "live" | "attention", string>;
  svcLinks: Record<"" | "ihs" | "hm" | "respite" | "other", string>;
  compose: string;
  openCount: number;
  liveCount: number;
  attentionCount: number;
  /** The workweek's overtime, for people who manage the schedule. */
  ot: OtHeader | null;
  /** yyyy-mm-dd the workweek on screen starts. */
  week: string;
}

export function ScheduleHeader({ state, canManage }: { state: HeaderState; canManage: boolean }) {
  const router = useRouter();
  // High-frequency navigation: ← → and T jump straight to the new dates, never animated.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      if (document.querySelector("[role=dialog], [role=menu]")) return;
      const to = e.key === "ArrowLeft" ? state.prev : e.key === "ArrowRight" ? state.next : e.key === "t" || e.key === "T" ? state.today : null;
      if (!to) return;
      e.preventDefault();
      router.push(to, { scroll: false });
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [router, state.prev, state.next, state.today]);

  const statusOptions = [
    { value: "all", label: "All visits" },
    { value: "attention", label: "Needs attention", hint: String(state.attentionCount) },
    { value: "open", label: "Open shifts", hint: String(state.openCount) },
    { value: "live", label: "Live now", hint: String(state.liveCount) },
  ];
  const svcOptions = [
    { value: "", label: "All services" },
    { value: "ihs", label: "IHS" },
    { value: "hm", label: "Homemaker" },
    { value: "respite", label: "Respite and ICLS" },
    { value: "other", label: "Other services" },
  ];

  return (
    <div className="shrink-0 px-1 pb-4 pt-1">
      <div className="flex flex-wrap items-center gap-2.5 pb-5">
        <h1 className={cx(s.title, "mr-auto")}>Schedule</h1>
        {state.attentionCount > 0 && (
          <Link href={state.filter === "attention" ? state.links.all : state.links.attention} scroll={false} aria-pressed={state.filter === "attention"} className={cx(s.press, s.attention)}>
            <span className={s.attentionDot} aria-hidden />
            {state.attentionCount} attention item{state.attentionCount === 1 ? "" : "s"}
          </Link>
        )}
        {canManage && <Link href="/scheduling/settings" className={cx(s.press, s.btnLine)}>Settings</Link>}
        {canManage && (
          <Link href={state.compose} scroll={false} className={cx(s.press, s.btnGreen)}><Icon.plus size={16} />Schedule visit</Link>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        <Seg label="Rows" items={[{ key: "client", label: "Clients", href: state.links.client }, { key: "staff", label: "Team", href: state.links.staff }]} active={state.group} />
        <div className={s.dateGroup} role="group" aria-label="Dates">
          <Link href={state.prev} scroll={false} aria-label="Previous (Left arrow)" className={cx(s.press, s.dateArrow)}><Icon.chevronLeft size={15} /></Link>
          <Link href={state.today} scroll={false} aria-label="Today (T)" className={cx(s.press, s.todayChip)}>Today</Link>
          <span className={s.dateLabel} aria-live="polite">{state.title}</span>
          <Link href={state.next} scroll={false} aria-label="Next (Right arrow)" className={cx(s.press, s.dateArrow)}><Icon.chevronRight size={15} /></Link>
        </div>
        <Seg label="View" items={[{ key: "daily", label: "Day", href: state.links.daily }, { key: "weekly", label: "Week", href: state.links.weekly }]} active={state.view} />
        {state.ot && <OtStatus ot={state.ot} week={state.week} />}
        <div className="ml-auto flex flex-wrap items-center gap-2.5">
          <FilterMenu aria-label="Service" value={state.svc} options={svcOptions} align="end" onChange={(v) => router.push(state.svcLinks[v as HeaderState["svc"]], { scroll: false })} className={cx(s.press, s.menuBtn)} />
          <FilterMenu aria-label="Status" value={state.filter} options={statusOptions} align="end" onChange={(v) => router.push(state.links[v as HeaderState["filter"]], { scroll: false })} className={cx(s.press, s.menuBtn)} />
          <Search value={state.q} placeholder={state.group === "client" ? "Filter clients..." : "Filter team..."} />
        </div>
      </div>
    </div>
  );
}

/**
 * A segmented rail whose white thumb glides to the chosen segment: `transform` and `width` only,
 * 210ms on the house curve. The thumb is positioned straight on its DOM node from a layout effect,
 * so no render waits on a measurement. A click moves it at once; the page catches up behind it.
 */
function Seg({ label, items, active }: { label: string; items: { key: string; label: React.ReactNode; href: string }[]; active: string }) {
  const [pending, setPending] = useState<{ from: string; to: string } | null>(null);
  const current = pending && pending.from === active ? pending.to : active;
  const rail = useRef<HTMLDivElement>(null);
  const thumb = useRef<HTMLSpanElement>(null);
  const first = useRef(true);

  useLayoutEffect(() => {
    const r = rail.current, t = thumb.current;
    if (!r || !t) return;
    const place = () => {
      const el = r.querySelector<HTMLElement>(`[data-key="${current}"]`);
      if (!el) return;
      if (first.current) { t.style.transition = "none"; first.current = false; requestAnimationFrame(() => { t.style.transition = ""; }); }
      t.style.width = `${el.offsetWidth}px`;
      t.style.transform = `translateX(${el.offsetLeft}px)`;
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(r);
    return () => ro.disconnect();
  }, [current, items.length]);

  return (
    <div ref={rail} role="group" aria-label={label} className={s.seg}>
      <span ref={thumb} className={s.segThumb} aria-hidden />
      {items.map((it) => (
        <Link
          key={it.key}
          data-key={it.key}
          href={it.href}
          scroll={false}
          aria-current={current === it.key ? "true" : undefined}
          onClick={() => setPending({ from: active, to: it.key })}
          className={cx(s.press, s.segItem)}
        >
          {it.label}
        </Link>
      ))}
    </div>
  );
}

/** The filter box: narrows the shifts on screen; Enter or a pause applies it, "/" focuses it (no keycap drawn). */
function Search({ value, placeholder }: { value: string; placeholder: string }) {
  const router = useRouter();
  const [text, setText] = useState(value);
  const ref = useRef<HTMLInputElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const apply = (q: string) => {
    const u = new URL(window.location.href);
    if (q) u.searchParams.set("q", q); else u.searchParams.delete("q");
    router.replace(`${u.pathname}${u.search}`, { scroll: false });
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      e.preventDefault();
      ref.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("keydown", onKey); window.clearTimeout(timer.current); };
  }, []);
  return (
    <form
      role="search"
      onSubmit={(e) => { e.preventDefault(); window.clearTimeout(timer.current); apply(text.trim()); }}
      className={cx("own-focus", s.search)}
    >
      <Icon.search size={15} className={s.searchIcon} />
      <input
        ref={ref}
        value={text}
        onChange={(e) => { const v = e.target.value; setText(v); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => apply(v.trim()), 350); }}
        placeholder={placeholder}
        aria-label={`${placeholder.replace("...", "")}, press / to focus`}
        className={s.searchInput}
      />
    </form>
  );
}

/**
 * The workweek's overtime beside the dates: "1 preventable OT shift, $62.40 recoverable" in amber,
 * or "0 OT shifts" quietly, in sage with what a swap saved in this tab.
 */
function OtStatus({ ot, week }: { ot: OtHeader; week: string }) {
  const saved = useOtSaved(week);
  if (ot.otShiftCount > 0) {
    const what = ot.recoverableOtDollars != null ? `${fmtMoney(ot.recoverableOtDollars)} recoverable` : `${ot.otHours.toFixed(1)}h over ${ot.weeklyLine}h`;
    return <span className={s.otStatus} role="status" title={`Shifts past the ${ot.weeklyLine}-hour weekly line. Open one to find straight-time cover.`}>{ot.otShiftCount} preventable OT shift{ot.otShiftCount === 1 ? "" : "s"}, {what}</span>;
  }
  return saved > 0
    ? <span className={s.otStatus} data-tone="ok" role="status">0 OT shifts, {fmtMoney(saved)} saved</span>
    : <span className={s.otStatus} data-tone="quiet" role="status">0 OT shifts</span>;
}
