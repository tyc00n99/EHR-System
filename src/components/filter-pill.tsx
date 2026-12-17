"use client";

import { fmtDateRange } from "@/lib/date-range";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Search } from "lucide-react";
import { useState, type ReactNode } from "react";
import { cx } from "@/components/kit";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export interface PillOption { value: string; label: string; hint?: string; count?: number }

/**
 * A filter pill in the tool row. Clicking it opens a panel listing every option as a checkbox with
 * its count, a search box when the list is long, and Clear / Apply at the bottom. Nothing changes
 * until Apply (Sept 18, 2026, modelled on DocuSign at the user's request).
 */
export function FilterPill({ label, value, options, onApply, single, search, summary }: {
  label: string;
  value: string[];
  options: PillOption[];
  onApply: (values: string[]) => void;
  /** Radio behaviour: one choice; choosing it again clears it. */
  single?: boolean;
  /** Show a search box above the list. */
  search?: boolean;
  /** Text on the pill while something is chosen; defaults to the chosen labels. */
  summary?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const active = value.length > 0;
  const chosen = options.filter((o) => value.includes(o.value)).map((o) => o.label);
  const text = active ? (summary ?? (chosen.length <= 2 ? chosen.join(", ") : `${chosen.length} ${label.toLowerCase()}s`)) : label;
  const shown = options.filter((o) => !q.trim() || o.label.toLowerCase().includes(q.trim().toLowerCase()));
  // Every tick applies at once (user, Sept 21: "why do I have to apply when I already clicked?");
  // the page re-renders with the new filter, which closes the panel.
  const toggle = (v: string) => {
    if (single) { onApply(value.includes(v) ? [] : [v]); setOpen(false); return; }
    onApply(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);
  };
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (o) setQ(""); }}>
      <PopoverTrigger render={<button type="button" aria-label={`${label}: ${active ? chosen.join(", ") : "any"}`} className={cx("inline-flex h-9 max-w-[260px] items-center gap-1.5 rounded-lg border px-3 text-[14px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30", active || open ? "border-primary bg-primary-soft text-primary" : "border-line bg-card text-text hover:bg-tab-hover")} />}>
        <span className="truncate">{text}</span><ChevronDown size={14} aria-hidden className="shrink-0 opacity-70" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[300px] gap-0 p-0">
        {search && (
          <div className="relative m-2">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-gray-400" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label={`Search ${label.toLowerCase()}`} className="h-8 w-full rounded-md border border-line bg-card pl-8 pr-2 text-[13.5px] outline-none focus:border-primary" />
          </div>
        )}
        <div className="max-h-72 overflow-y-auto py-1">
          {shown.length === 0 && <p className="px-3.5 py-2 text-[13.5px] text-muted-foreground">Nothing matches.</p>}
          {shown.map((o) => {
            const on = value.includes(o.value);
            return (
              <label key={o.value} className={cx("flex cursor-pointer items-center gap-2.5 px-3.5 py-2 text-[14px] hover:bg-tab-hover", on && "bg-tab-hover")}>
                <input type={single ? "radio" : "checkbox"} checked={on} onClick={single ? () => toggle(o.value) : undefined} onChange={single ? () => {} : () => toggle(o.value)} className="size-4 accent-[var(--primary)]" />
                <span className="min-w-0 flex-1 truncate">{o.label}{o.hint && <span className="ml-1.5 text-muted-foreground">{o.hint}</span>}</span>
                {o.count != null && <span className="shrink-0 text-[13px] tabular-nums text-muted-foreground">{o.count}</span>}
              </label>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export interface DatePreset { label: string; param: string; hint?: string; group?: string; short?: string }

const DAY = 86_400_000;
const utc = (iso: string) => Date.parse(iso + "T00:00:00Z");
const toIso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const addDays = (iso: string, n: number) => toIso(utc(iso) + n * DAY);
const monthKey = (iso: string) => iso.slice(0, 7);
const shiftMonth = (ym: string, n: number) => { const [y, m] = ym.split("-").map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); };
const longMonth = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const shortDay = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const monthDay = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const chicagoToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const DOW = ["S", "M", "T", "W", "T", "F", "S"];
const ISO = /^\d{4}-\d{2}-\d{2}$/;

export { fmtDateRange };

/**
 * One month of a calendar (Calendar Design #1, Dec 10, 2026). Start and end are solid charcoal
 * circles, the days between sit in one warm-stone capsule that rounds off at the week's and the
 * month's edges, and today carries a small sky-blue dot. `hideOutside` leaves the neighbouring
 * months' days blank, so two months side by side never show a date twice.
 */
export function Month({ ym, from, to, today, onPick, onPrev, onNext, hideOutside, prevClassName, maxDate }: {
  ym: string; from: string; to: string; today: string; onPick: (iso: string) => void; onPrev?: () => void; onNext?: () => void;
  hideOutside?: boolean;
  /** Days after this (yyyy-mm-dd) cannot be picked, and the next-month arrow stops at its month. */
  maxDate?: string;
  /** Classes on the previous-month button, e.g. to show it only where the left month is hidden. */
  prevClassName?: string;
}) {
  const first = `${ym}-01`;
  const gridStart = addDays(first, -new Date(utc(first)).getUTCDay());
  const last = addDays(`${shiftMonth(ym, 1)}-01`, -1);
  const rows = Math.floor((utc(last) - utc(gridStart)) / DAY / 7) + 1;
  const cells = Array.from({ length: (hideOutside ? rows : 6) * 7 }, (_, i) => addDays(gridStart, i));
  const nav = "flex size-[26px] items-center justify-center rounded-[8px] bg-[#f5f4f0] text-[#46413C] transition-colors hover:bg-[#EEEEEF] hover:text-[#1A1816]";
  const ranged = Boolean(from && to && from !== to);
  return (
    <div className="w-full min-w-[238px]">
      <div className="mb-2 grid h-[26px] grid-cols-[26px_1fr_26px] items-center text-[14px] font-semibold text-[#1A1816]">
        {onPrev ? <button type="button" onClick={onPrev} aria-label="Previous month" className={cx(nav, prevClassName)}><ChevronLeft size={14} /></button> : <span />}
        <span className="text-center">{longMonth.format(new Date(utc(first)))}</span>
        {onNext ? (() => {
          const stop = Boolean(maxDate && ym >= monthKey(maxDate));
          return <button type="button" onClick={stop ? undefined : onNext} disabled={stop} aria-disabled={stop || undefined} aria-label="Next month" className={cx(nav, stop && "cursor-not-allowed opacity-30 hover:bg-[#f5f4f0]")}><ChevronRight size={14} /></button>;
        })() : <span />}
      </div>
      <div className="grid grid-cols-7">
        {DOW.map((d, i) => <div key={i} className="flex h-6 items-center justify-center text-[10px] font-semibold tracking-wider text-[#8C857D]">{d}</div>)}
        {cells.map((d, i) => {
          const out = monthKey(d) !== ym;
          if (out && hideOutside) return <div key={d} aria-hidden className="h-[34px]" />;
          const col = i % 7;
          const isStart = d === from, isEnd = d === to, end = isStart || isEnd;
          const mid = ranged && !out && d > from && d < to;
          const rowStart = col === 0 || d === first, rowEnd = col === 6 || d === last;
          const isToday = d === today;
          const future = Boolean(maxDate && d > maxDate);
          return (
            <div key={d} className="relative flex h-[34px] items-center justify-center">
              {mid && <span aria-hidden className={cx("absolute inset-x-0 inset-y-[2px] bg-[#f1f0ec]", rowStart && "left-[2px] rounded-l-full", rowEnd && "right-[2px] rounded-r-full")} />}
              {ranged && !out && isStart && !rowEnd && <span aria-hidden className="absolute inset-y-[2px] left-1/2 right-0 bg-[#f1f0ec]" />}
              {ranged && !out && isEnd && !rowStart && <span aria-hidden className="absolute inset-y-[2px] left-0 right-1/2 bg-[#f1f0ec]" />}
              <button
                type="button"
                onClick={future ? undefined : () => onPick(d)}
                disabled={future}
                aria-disabled={future || undefined}
                aria-label={`${shortDay.format(new Date(utc(d)))}${future ? ", not available" : ""}`}
                aria-pressed={!out && end}
                className={cx(
                  "relative z-[1] flex size-[30px] items-center justify-center rounded-full text-[13px] tabular-nums transition-colors",
                  future ? "cursor-not-allowed text-[#1A1816] opacity-30" : !out && end ? "bg-[#1A1816] font-semibold text-white shadow-[0_2px_6px_rgba(15,23,42,0.22)]" : out ? "text-[#c4c4c4] hover:bg-[#f5f4f0]" : "text-[#1A1816] hover:bg-[#EEEEEF]",
                )}
              >
                {Number(d.slice(8))}
                {isToday && <span aria-hidden className={cx("absolute bottom-[3px] left-1/2 size-[3.5px] -translate-x-1/2 rounded-full", !out && end ? "bg-white" : "bg-[#B85A3F]")} />}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * The one date-range picker (Calendar Design #1, "Dual-Month Horizon", Dec 10, 2026). A tonal chip
 * opens a floating sheet: compact presets in a segmented strip with the live range and day count
 * beside them, two months side by side (one below 640px), and Clear / Apply. A preset applies at
 * once; two clicks on the calendar pick a start and an end, then Apply emits `from=…&to=…`. Presets
 * carry whatever query fragment the page understands, so the pill knows nothing about pay periods.
 * No backdrop, no native date input, no OS calendar.
 */
export function DateRangePill({ label, presets, current, onApply, align = "start", maxDate, variant = "chip" }: {
  label: string;
  /** "outline" draws the trigger as a bordered 36px button (the Notes title row). */
  variant?: "chip" | "outline";
  /** No day after this can be picked (Notes: today). */
  maxDate?: string;
  presets: DatePreset[];
  current: { param: string; from: string; to: string };
  onApply: (param: string) => void;
  align?: "start" | "end";
  /** Older callers passed their own trigger; the pill draws one look everywhere now. */
  trigger?: ReactNode;
  triggerClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(current.from);
  const [to, setTo] = useState(current.to);
  const [pending, setPending] = useState(false);
  const [picked, setPicked] = useState(false);
  const today = chicagoToday();
  // The right-hand month holds the range's end, never a month past the last pickable day.
  const anchor = (iso: string) => { const end = ISO.test(iso) ? iso : today; return shiftMonth(monthKey(maxDate && end > maxDate ? maxDate : end), -1); };
  const [left, setLeft] = useState(anchor(current.to));
  const reset = () => { setFrom(current.from); setTo(current.to); setPending(false); setPicked(false); setLeft(anchor(current.to)); };
  const pick = (d: string) => {
    setPicked(true);
    if (!pending) { setFrom(d); setTo(d); setPending(true); return; }
    const a = d < from ? d : from, b = d < from ? from : d;
    setFrom(a); setTo(b); setPending(false);
  };
  const active = !picked ? presets.find((p) => p.param === current.param) : undefined;
  const days = from && to && !pending ? Math.round((utc(to) - utc(from)) / DAY) + 1 : 0;
  const text = fmtDateRange(current.from, current.to) || label.replace(/\s*·\s*/g, " ");
  const summary = pending ? `${monthDay.format(new Date(utc(from)))} – …` : from && to ? `${monthDay.format(new Date(utc(from)))} – ${monthDay.format(new Date(utc(to)))}` : "Pick a start day";
  const seg = (on: boolean) => cx("h-[26px] whitespace-nowrap rounded-[8px] px-2.5 text-[12.5px] transition-colors", on ? "bg-white font-semibold text-[#1A1816] shadow-[0_1px_3px_rgba(15,23,42,0.08)]" : "font-medium text-[#68625A] hover:text-[#1A1816]");
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (o) reset(); }}>
      <PopoverTrigger render={<button type="button" aria-label={`Dates: ${text}`} className={cx(
        "inline-flex h-9 shrink-0 items-center gap-2 rounded-[9px] px-3 text-[13.5px] font-medium transition-colors focus-visible:outline-none",
        variant === "outline"
          ? cx("border bg-white", open ? "border-[#1A1816] text-[#1A1816]" : "border-[rgba(25,25,22,0.14)] text-[#1A1816] hover:bg-[#fbfaf8]")
          : open ? "bg-[#FDF2EE] text-[#8F3F29] ring-2 ring-[#B85A3F]/15" : "bg-white text-[#1A1816] shadow-[0_1px_2px_rgba(15,23,42,0.04)] hover:bg-[#fbfaf8]",
      )} />}>
        <CalendarDays size={15} aria-hidden className={cx("shrink-0", open && variant !== "outline" ? "text-[#8F3F29]" : "text-[#68625A]")} />
        <span className="truncate tabular-nums">{text}</span>
        <ChevronDown size={14} aria-hidden className="shrink-0 opacity-60" />
      </PopoverTrigger>
      <PopoverContent align={align} sideOffset={8} className="[color-scheme:light] text-[#1A1816] w-[584px] max-w-[calc(100vw-24px)] gap-0 rounded-[20px] border-0 bg-white p-5 shadow-[0_28px_64px_-12px_rgba(15,23,42,0.16),0_6px_18px_-4px_rgba(15,23,42,0.06),0_0_0_1px_rgba(15,23,42,0.03)] ring-0">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          {presets.length > 0 ? (
            <div role="group" aria-label="Presets" className="flex max-w-full gap-0.5 overflow-x-auto rounded-[10px] bg-[#f5f4f0] p-[3px]">
              {presets.map((p) => (
                <button key={p.param} type="button" aria-pressed={active?.param === p.param} title={p.hint ? `${p.label}, ${p.hint}` : p.label} onClick={() => { onApply(p.param); setOpen(false); }} className={seg(active?.param === p.param)}>{p.short ?? p.label}</button>
              ))}
              {picked && <span className={seg(true)}>Custom</span>}
            </div>
          ) : <span />}
          <div className="text-[13px] font-semibold tabular-nums text-[#1A1816]">{summary}{days > 0 && <span className="ml-2 font-medium text-[#8C857D]">{days}d</span>}</div>
        </div>
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
          <div className="hidden sm:block"><Month ym={left} from={from} to={pending ? from : to} today={today} onPick={pick} onPrev={() => setLeft(shiftMonth(left, -1))} hideOutside maxDate={maxDate} /></div>
          <Month ym={shiftMonth(left, 1)} from={from} to={pending ? from : to} today={today} onPick={pick} onPrev={() => setLeft(shiftMonth(left, -1))} prevClassName="sm:invisible" onNext={() => { if (!maxDate || shiftMonth(left, 1) < monthKey(maxDate)) setLeft(shiftMonth(left, 1)); }} hideOutside maxDate={maxDate} />
        </div>
        <div className="mt-4 flex items-center justify-between">
          <button type="button" onClick={() => { setFrom(""); setTo(""); setPending(false); setPicked(true); }} className="rounded-[8px] px-2 py-1 text-[13px] font-medium text-[#68625A] hover:text-[#1A1816]">Clear</button>
          <button type="button" disabled={pending || !from || !to} onClick={() => { onApply(`from=${from}&to=${to}`); setOpen(false); }} className="rounded-[9px] bg-[#1A1816] px-4 py-1.5 text-[13px] font-semibold text-white hover:bg-black disabled:opacity-40">Apply</button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** Kept for older imports: every range picker is the one `DateRangePill` now. */
export const CompactDateRange = DateRangePill;
