"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { GROUP_LABELS, SERVICE_TYPES, WAIVER_NAMES, planningLabel, type ServiceCategory, type ServiceGroup, type Waiver } from "@/lib/services";
import { Pill, cx } from "../ui";

const CATEGORIES: { key: ServiceCategory; id: string; title: string; blurb: string }[] = [
  { key: "basic", id: "services-basic", title: "Basic support services", blurb: "Assistance, supervision and care needed for health and welfare. Not directed toward training, treatment, habilitation or rehabilitation." },
  { key: "intensive", id: "services-intensive", title: "Intensive support services", blurb: "Assistance, supervision and care, plus services directed toward training, habilitation or rehabilitation." },
];

const GROUP_ORDER: ServiceGroup[] = ["respite", "in-home", "supervision", "community", "intervention", "residential", "day", "employment"];
const WAIVERS: Waiver[] = ["BI", "CAC", "CADI", "DD", "EW"];
type Track = "all" | ServiceCategory;
const TRACKS: { key: Track; label: string }[] = [{ key: "all", label: "All 245D" }, { key: "basic", label: "Basic" }, { key: "intensive", label: "Intensive" }];

/**
 * Settings, 245D services (Dec 14, 2026, Tycoon's screenshot 4): the license's service catalog with a
 * sliding Basic / Intensive control, waiver chips, a "/" filter and the services this agency runs.
 * Read only: programs are added under Sites & programs.
 */
export function ServicesPane({ offered, orgName }: { offered: string[]; orgName: string }) {
  const [track, setTrack] = useState<Track>("all");
  const [waiver, setWaiver] = useState<Waiver | null>(null);
  const [q, setQ] = useState("");
  const [mine, setMine] = useState(false);
  const own = new Set(offered);
  const short = orgName.split(/\s+/)[0] || orgName;
  const needle = q.trim().toLowerCase();
  const match = (s: (typeof SERVICE_TYPES)[number]) =>
    (track === "all" || s.category === track) &&
    (!waiver || s.waivers.includes(waiver)) &&
    (!mine || own.has(s.id)) &&
    (!needle || `${s.name} ${s.code} ${GROUP_LABELS[s.group]} ${s.note ?? ""}`.toLowerCase().includes(needle));
  const shown = SERVICE_TYPES.filter(match);
  const ownCount = SERVICE_TYPES.filter((s) => own.has(s.id)).length;

  return (
    <div id="services-list" className="scroll-mt-24">
      <div className="flex flex-wrap items-center gap-3 border-b border-[var(--st-line)] py-5">
        <Segmented value={track} onChange={setTrack} />
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Waiver">
          <Chip on={!waiver} onClick={() => setWaiver(null)}>All waivers</Chip>
          {WAIVERS.map((w) => <Chip key={w} on={waiver === w} onClick={() => setWaiver(waiver === w ? null : w)} title={WAIVER_NAMES[w]} mono>{w}</Chip>)}
        </div>
        <div className="flex w-full flex-wrap items-center gap-3 md:ml-auto md:w-auto">
          <label className="relative w-full min-w-0 md:w-[220px]">
            <span className="sr-only">Filter services</span>
            <input data-st-slash value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") { setQ(""); e.currentTarget.blur(); } }} placeholder="Filter services" className="own-focus h-9 w-full rounded-lg border border-[var(--st-line2)] bg-[var(--st-sheet)] pl-3 pr-8 text-[16px] text-[var(--st-ink)] placeholder:text-[var(--st-hint)] focus:border-[var(--st-green)] focus:outline-none focus:ring-2 focus:ring-[var(--st-green-soft)] sm:text-[14px]" />
            <kbd className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 rounded border border-[var(--st-line2)] px-1.5 text-[12px] text-[var(--st-hint)]">/</kbd>
          </label>
          {ownCount > 0 && (
            <button type="button" role="switch" aria-checked={mine} onClick={() => setMine(!mine)} className="st-press st-hov-line inline-flex h-9 items-center gap-2 rounded-lg px-3 text-[14px] text-[var(--st-ink)] ring-1 ring-inset ring-[var(--st-line2)]">
              <span className={cx("relative h-4 w-7 rounded-full transition-colors duration-150", mine ? "bg-[var(--st-green)]" : "bg-[var(--st-line2)]")}>
                <span className={cx("absolute top-0.5 size-3 rounded-full bg-white transition-transform duration-150", mine ? "translate-x-3.5" : "translate-x-0.5")} />
              </span>
              Active at {short} only <span className="st-mono text-[var(--st-ink2)]">({ownCount})</span>
            </button>
          )}
        </div>
      </div>
      {shown.length === 0 && <p className="py-8 text-center text-[14px] text-[var(--st-ink2)]">No services match these filters.</p>}
      {CATEGORIES.map((cat) => {
        const items = shown.filter((s) => s.category === cat.key);
        if (!items.length) return null;
        return (
          <section key={cat.key} id={cat.id} className="grid scroll-mt-24 gap-4 border-b border-[var(--st-line)] py-6 last:border-b-0 md:grid-cols-[220px_minmax(0,1fr)] md:gap-8">
            <div>
              <div className="text-[16px] font-semibold text-[var(--st-ink)]">{cat.title} <span className="st-mono font-normal text-[var(--st-ink2)]">({items.length})</span></div>
              <p className="mt-1 max-w-[65ch] text-[14px] leading-[1.5] text-[var(--st-ink2)]">{cat.blurb}</p>
            </div>
            <div className="min-w-0 overflow-hidden rounded-xl ring-1 ring-inset ring-[var(--st-line)]">
              {GROUP_ORDER.map((g) => {
                const rows = items.filter((s) => s.group === g);
                if (!rows.length) return null;
                return (
                  <div key={g} className="border-t border-[var(--st-line)] first:border-t-0">
                    <div className="bg-[var(--st-canvas)] px-4 py-2 text-[12px] font-semibold uppercase tracking-[0.06em] text-[var(--st-hint)]">{GROUP_LABELS[g]}</div>
                    {rows.map((s) => (
                      <div key={s.id} className="flex flex-col gap-2 border-t border-[var(--st-line)] px-4 py-3 md:flex-row md:items-start md:justify-between md:gap-4">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[15px] font-medium text-[var(--st-ink)]">{s.name}</span>
                            {own.has(s.id) && <Pill tone="ok" dot>Active at {short}</Pill>}
                          </div>
                          {s.note && <p className="mt-0.5 max-w-[65ch] text-[13.5px] leading-[1.45] text-[var(--st-ink2)]">{s.note}</p>}
                        </div>
                        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                          {s.waivers.length === 0 ? <span className="text-[13px] text-[var(--st-ink2)]">Non-waiver</span> : s.waivers.map((w) => (
                            <span key={w} title={WAIVER_NAMES[w]} className="st-mono rounded-md bg-[var(--st-canvas)] px-1.5 py-0.5 text-[12.5px] text-[var(--st-ink)] ring-1 ring-inset ring-[var(--st-line)]">{w}</span>
                          ))}
                          <Pill tone={s.planningTrack === "245D.071" ? "ok" : "neutral"}>{planningLabel(s.planningTrack)}</Pill>
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function Chip({ on, children, mono, ...p }: { on: boolean; mono?: boolean; children: React.ReactNode } & Omit<React.ComponentProps<"button">, "children">) {
  return (
    <button type="button" aria-pressed={on} {...p} className={cx("st-press h-8 rounded-full px-3 text-[13.5px] ring-1 ring-inset transition-colors duration-150", mono && "st-mono", on ? "bg-[var(--st-green-soft)] text-[var(--st-green)] ring-[var(--st-ok-ring)]" : "st-hov-line text-[var(--st-ink2)] ring-[var(--st-line2)]")}>{children}</button>
  );
}

/** All / Basic / Intensive with a white thumb that slides under the chosen option. Arrow keys move it at once. */
function Segmented({ value, onChange }: { value: Track; onChange: (t: Track) => void }) {
  const wrap = useRef<HTMLDivElement>(null);
  const thumb = useRef<HTMLSpanElement>(null);
  const [instant, setInstant] = useState(false);
  useLayoutEffect(() => {
    const el = wrap.current?.querySelector<HTMLElement>(`[data-key="${value}"]`);
    if (el && thumb.current) { thumb.current.style.width = `${el.offsetWidth}px`; thumb.current.style.transform = `translateX(${el.offsetLeft - 3}px)`; }
  }, [value]);
  const pick = (t: Track, keyboard: boolean) => { setInstant(keyboard); onChange(t); };
  const onKey = (e: React.KeyboardEvent) => {
    const i = TRACKS.findIndex((t) => t.key === value);
    const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const next = TRACKS[(i + d + TRACKS.length) % TRACKS.length];
    pick(next.key, true);
    wrap.current?.querySelector<HTMLElement>(`[data-key="${next.key}"]`)?.focus();
  };
  return (
    <div ref={wrap} role="radiogroup" aria-label="Planning track" onKeyDown={onKey} data-instant={instant || undefined} className="relative inline-flex h-9 items-center rounded-full bg-[var(--st-canvas)] p-[3px] ring-1 ring-inset ring-[var(--st-line)]">
      <span ref={thumb} aria-hidden className="st-seg-thumb absolute left-[3px] top-[3px] h-[calc(100%-6px)] rounded-full bg-[var(--st-sheet)] shadow-[0_1px_2px_rgba(26,24,22,0.1)] ring-1 ring-[var(--st-line)]" />
      {TRACKS.map((t) => (
        <button key={t.key} data-key={t.key} type="button" role="radio" aria-checked={value === t.key} tabIndex={value === t.key ? 0 : -1} onClick={() => pick(t.key, false)} className={cx("relative z-[1] h-full rounded-full px-3.5 text-[14px] font-medium transition-colors duration-150", value === t.key ? "text-[var(--st-ink)]" : "text-[var(--st-ink2)]")}>{t.label}</button>
      ))}
    </div>
  );
}
