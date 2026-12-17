"use client";

import { useState, type ReactElement } from "react";
import { cx } from "@/components/kit";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

/**
 * The shared stay-open multi-select (Dec 17, 2026, the Schedule and Notes mockup). A trigger opens
 * a portaled list of checkboxes; ticking one applies at once and the list stays open, so several
 * can be chosen in a row. Clear empties this list, Done (or Esc, or a click outside) closes it.
 * Portaled to the body, so a table's horizontal scroll never clips it.
 */

export interface MultiOption { value: string; label: string; meta?: string; count?: number }

export function MultiSelectPopover({ trigger, heading, options, value, onChange, align = "start", width = 300, search }: {
  /** The button that opens the list; it receives aria-expanded from the popover. */
  trigger: ReactElement;
  heading: string;
  options: MultiOption[];
  value: string[];
  onChange: (next: string[]) => void;
  align?: "start" | "end";
  width?: number;
  /** Show a filter box above a long list. */
  search?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const shown = needle ? options.filter((o) => `${o.label} ${o.meta ?? ""}`.toLowerCase().includes(needle)) : options;
  const toggle = (v: string) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (o) setQ(""); }}>
      <PopoverTrigger render={trigger} />
      <PopoverContent align={align} sideOffset={6} style={{ width }} className="ms-pop gap-0 rounded-2xl border border-[#ECEBE9] bg-white p-2 text-[#1A1816] shadow-[0_18px_42px_-12px_rgba(26,24,22,0.16),0_4px_12px_-4px_rgba(26,24,22,0.06)] ring-0 [color-scheme:light]">
        <div className="px-2 pb-1.5 pt-1 text-[12px] font-medium normal-case tracking-normal text-[#8C857D]">{heading}</div>
        {search && (
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Filter"
            aria-label={`Filter ${heading.toLowerCase()}`}
            className="own-focus mx-1 mb-1.5 h-8 rounded-lg border border-[#ECEBE9] bg-white px-2.5 text-[13px] normal-case tracking-normal text-[#1A1816] outline-none [color-scheme:light] placeholder:text-[#8C857D] focus:border-[#1A1816]"
          />
        )}
        <div role="listbox" aria-multiselectable="true" aria-label={heading} className="max-h-72 overflow-y-auto">
          {shown.length === 0 && <p className="px-2 py-2 text-[13px] font-normal normal-case tracking-normal text-[#68625A]">Nothing matches.</p>}
          {shown.map((o) => {
            const on = value.includes(o.value);
            return (
              <button
                key={o.value}
                type="button"
                role="option"
                aria-selected={on}
                onClick={() => toggle(o.value)}
                className="ms-row flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-[13.5px] font-normal normal-case tracking-normal text-[#1A1816]"
              >
                <CheckBox on={on} />
                <span className="min-w-0 flex-1 truncate">{o.label}</span>
                {o.meta && <span className="shrink-0 text-[12px] text-[#8C857D] [font-variant-numeric:tabular-nums]">{o.meta}</span>}
                {o.count != null && <span className="w-6 shrink-0 text-right text-[12px] text-[#8C857D] [font-variant-numeric:tabular-nums]">{o.count}</span>}
              </button>
            );
          })}
        </div>
        <div className="mt-1.5 flex items-center justify-between border-t border-[#F2F1F0] px-1 pt-2">
          <button type="button" disabled={!value.length} onClick={() => onChange([])} className="ms-btn h-8 rounded-lg px-2.5 text-[13px] font-medium normal-case tracking-normal text-[#68625A] disabled:opacity-40">Clear</button>
          <button type="button" onClick={() => setOpen(false)} className="ms-btn h-8 rounded-lg bg-[#231F1D] px-3.5 text-[13px] font-semibold normal-case tracking-normal text-white">Done</button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** A 16px sage checkbox drawn in SVG, so no platform checkbox or text glyph ever shows. */
export function CheckBox({ on }: { on: boolean }) {
  return (
    <span aria-hidden className={cx("flex size-4 shrink-0 items-center justify-center rounded-[5px] border", on ? "border-[#2F6B4F] bg-[#2F6B4F]" : "border-[#D6D3CE] bg-white")}>
      {on && (
        <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M2.5 6.5 5 9l4.5-6" /></svg>
      )}
    </span>
  );
}
