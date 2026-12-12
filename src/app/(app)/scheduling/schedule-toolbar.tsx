"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { cx } from "@/components/kit";
import s from "./schedule.module.css";

/**
 * The schedule's header (Dec 12, 2026, Tycoon's Point & Ask reference). Top bar: Today, the
 * arrows, a round + for a new shift, Day | Week in the middle, search and the settings gear on the
 * right. Under it the date in Newsreader and two rails: Staff | Client (Day view only) and
 * All | Open N | Live N. Nothing else: no agency name, no counts, no badges.
 */

export interface HeaderState {
  view: "daily" | "weekly";
  group: "staff" | "client";
  filter: "all" | "open" | "live";
  q: string;
  title: string;
  prev: string;
  next: string;
  today: string;
  links: Record<"daily" | "weekly" | "staff" | "client" | "all" | "open" | "live", string>;
  compose: string;
  openCount: number;
  liveCount: number;
}

export function ScheduleHeader({ state, canManage }: { state: HeaderState; canManage: boolean }) {
  return (
    <div className="shrink-0">
      <div className="grid h-[52px] grid-cols-[1fr_auto_1fr] items-center gap-3 border-b border-[#181615]/[0.07] px-1">
        <div className="flex items-center gap-1.5">
          <Link href={state.today} scroll={false} className={cx(s.btn, "flex h-8 items-center rounded-lg px-3 text-[13.5px] font-semibold")}>Today</Link>
          <Link href={state.prev} scroll={false} aria-label="Previous" className={cx(s.btn, "flex size-8 items-center justify-center rounded-lg")}><Icon.chevronLeft size={15} /></Link>
          <Link href={state.next} scroll={false} aria-label="Next" className={cx(s.btn, "flex size-8 items-center justify-center rounded-lg")}><Icon.chevronRight size={15} /></Link>
          {canManage && (
            <Link href={state.compose} scroll={false} aria-label="New shift" title="New shift" className={cx(s.btnInk, "ml-1 flex size-8 items-center justify-center rounded-full")}><Icon.plus size={16} /></Link>
          )}
        </div>
        <Seg label="View" items={[{ key: "daily", label: "Day", href: state.links.daily }, { key: "weekly", label: "Week", href: state.links.weekly }]} active={state.view} />
        <div className="flex items-center justify-end gap-2">
          <Search value={state.q} />
          {canManage && (
            <Link href="/scheduling/settings" aria-label="Schedule settings" title="Schedule settings" className={cx(s.btn, "flex size-8 items-center justify-center rounded-lg")}><Icon.settings size={15} /></Link>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 px-1 py-4">
        <h1 className={cx(s.title, "mr-auto")}>{state.title}</h1>
        {state.view === "daily" && (
          <Seg label="Group by" items={[{ key: "staff", label: "Staff", href: state.links.staff }, { key: "client", label: "Client", href: state.links.client }]} active={state.group} />
        )}
        <Seg
          label="Show"
          items={[
            { key: "all", label: "All", href: state.links.all },
            { key: "open", label: <><span className={s.dot} style={{ background: "#d9594a" }} />Open {state.openCount}</>, href: state.links.open },
            { key: "live", label: <><span className={s.dot} style={{ background: "#2f8a57" }} />Live {state.liveCount}</>, href: state.links.live },
          ]}
          active={state.filter}
        />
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
          className={s.segItem}
        >
          {it.label}
        </Link>
      ))}
    </div>
  );
}

/** "Search client, DSP, service…": narrows the shifts on screen; Enter or a pause applies it, "/" focuses it. */
function Search({ value }: { value: string }) {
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
      className="own-focus flex h-8 w-[240px] max-md:w-[160px] items-center gap-2 rounded-lg bg-white px-2.5 ring-1 ring-[#181615]/10 focus-within:ring-2 focus-within:ring-[#181615]/25"
    >
      <Icon.search size={14} className="shrink-0 text-[#8C857D]" />
      <input
        ref={ref}
        value={text}
        onChange={(e) => { const v = e.target.value; setText(v); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => apply(v.trim()), 350); }}
        placeholder="Search client, DSP, service..."
        aria-label="Search client, DSP or service"
        className="min-w-0 flex-1 bg-transparent text-[13.5px] text-[#1A1816] outline-none placeholder:text-[#8C857D]"
      />
    </form>
  );
}
