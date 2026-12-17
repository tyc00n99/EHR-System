"use client";

import "./visits-table.css";
import { useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronDown, ChevronRight, Download, Search, X } from "lucide-react";
import { toast } from "sonner";
import { cx } from "@/components/kit";
import { DateRangePill, type DatePreset } from "@/components/filter-pill";
import { MultiSelectPopover, type MultiOption } from "@/components/multi-select-popover";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { prefetchNoteBytes } from "@/components/note-bytes";
import { manualReasonCode } from "@/lib/manual-note";
import { shortService } from "@/lib/short-service";
import { initialsOf, personTone } from "@/lib/person-palette";
import { returnNote } from "./record-actions";

export interface VisitRow {
  id: string; clockIn: string; day: string; time: string; clockInIso: string; minutes: number | null;
  client: string; personId: string; staff: string; staffId: string;
  serviceLabel: string; serviceKey: string; serviceCode: string; units: number;
  status: "in_progress" | "completed" | "void"; manual: boolean; returned: boolean; edits: number; signed: boolean;
  evv: "pending" | "exported" | "accepted" | "rejected";
  /** Filled by buildVisitTable for the Notes table (Dec 10, 2026). */
  pmi?: string; clockOutIso?: string | null; preview?: string; manualReason?: string | null; gps?: "ok" | "missing";
}

export interface VisitFilters { client: string[]; staff: string[]; service: string[]; state: string; rangeParam: string; rangeLabel: string; from: string; to: string }

/** A pay period a row falls in; rows are grouped under one bar per period. */
export interface NotesPeriod { key: string; label: string; tag: string }

export type NotesSegment = "all" | "returned" | "unsigned";

/** A server-side column filter: the header opens the shared stay-open checklist. */
export interface HeaderFilter { options: MultiOption[]; value: string[]; onChange: (next: string[]) => void }

/**
 * The one Notes table (Dec 17, 2026, Tycoon's "Notes table 10 of 10" kit), drawn on both the client
 * record's Notes tab and the agency-wide /visits page. A single /team-style title row (heading,
 * All | Returned | Unsigned pill, dates, "/" search, Export PDF), then a bordered table whose column
 * headers are the filters and sorts. No note text column: the body stays searchable through "/"
 * but is never printed in a list (minimum necessary). Ticking rows raises a frosted dock at the
 * bottom of the screen instead of pushing a bar into the page.
 */

const TZ = "America/Chicago";
const NB = " ";
const IDENT = "font-[family-name:var(--font-plex-mono)] [font-variant-numeric:tabular-nums]";
const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: TZ, ...o });
const DAY = fmt({ weekday: "short", month: "short", day: "numeric" });
const CLOCK = fmt({ hour: "numeric", minute: "2-digit" });
const clockParts = (iso: string) => {
  const p = CLOCK.formatToParts(new Date(iso));
  const t = p.filter((x) => x.type === "hour" || x.type === "literal" || x.type === "minute").map((x) => x.value).join("").trim();
  return { t, ap: p.find((x) => x.type === "dayPeriod")?.value ?? "" };
};

/** "Tue, Dec 8" */
export const noteDay = (iso: string) => DAY.format(new Date(iso));
/** "3:00–6:00 PM" when both ends share AM/PM, "10:00 AM – 1:30 PM" when they do not. */
export function noteSpan(inIso: string, outIso: string | null | undefined) {
  const a = clockParts(inIso);
  if (!outIso) return `${a.t}${NB}${a.ap} – open`;
  const b = clockParts(outIso);
  return a.ap === b.ap ? `${a.t}–${b.t}${NB}${b.ap}` : `${a.t}${NB}${a.ap} – ${b.t}${NB}${b.ap}`;
}
const hrs = (min: number) => `${(min / 60).toFixed(1)}h`;

type StatusKey = "returned" | "signed" | "unsigned" | "in_progress" | "void";
export const statusOf = (r: VisitRow): StatusKey => (r.status === "void" ? "void" : r.returned ? "returned" : r.status === "in_progress" ? "in_progress" : r.signed ? "signed" : "unsigned");
const STATUS_LABEL: Record<StatusKey, string> = { returned: "Returned", signed: "Signed", unsigned: "Unsigned", in_progress: "In progress", void: "Void" };
type EvvKey = "accepted" | "pending" | "exported" | "rejected" | "void";
const evvOf = (r: VisitRow): EvvKey => (r.status === "void" ? "void" : r.evv);
const EVV_LABEL: Record<EvvKey, string> = { accepted: "Synced", pending: "Pending", exported: "Sent", rejected: "Rejected", void: "Void" };

function StatusCell({ r }: { r: VisitRow }) {
  const s = statusOf(r);
  if (s === "returned") return <span className="vt-pill vt-pill-warn">Returned</span>;
  if (s === "signed") return <span className="vt-sig vt-ok"><i aria-hidden className="vt-dot vt-dot-ok" />Signed</span>;
  if (s === "unsigned") return <span className="vt-sig vt-warn"><i aria-hidden className="vt-dot vt-dot-warn" />Unsigned</span>;
  return <span className="vt-quiet">{STATUS_LABEL[s]}</span>;
}

function EvvCell({ r }: { r: VisitRow }) {
  const e = evvOf(r);
  const code = r.manual ? manualReasonCode(r.manualReason) : null;
  return (
    <div className="flex min-w-0 flex-col items-start gap-0.5">
      {e === "accepted" ? (
        <span className="vt-sig vt-ok">Synced<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M3.5 8.5 6.5 11.5 12.5 4.5" /></svg></span>
      ) : e === "rejected" ? <span className="vt-pill vt-pill-bad" title="The aggregator rejected this visit">Rejected</span>
        : <span className="vt-quiet">{e === "void" ? "—" : EVV_LABEL[e]}</span>}
      {r.manual && r.status !== "void" && <span className="vt-sub vt-warn" title={r.manualReason ?? undefined}>{code ? `Manual (${code})` : "Manual entry"}</span>}
      {!r.manual && r.gps === "missing" && r.status === "completed" && <span className="vt-sub vt-bad">No clock-out GPS</span>}
    </div>
  );
}

function Avatar({ id, name }: { id: string; name: string }) {
  const t = personTone(id, name);
  return <span aria-hidden className="vt-av" style={{ background: t.bg, color: t.ink }}>{initialsOf(name)}</span>;
}

/** 16px rounded checkbox: neutral border, soft sage when ticked. The real input stays for keyboards and readers. */
function SageCheck({ checked, mixed, onChange, label }: { checked: boolean; mixed?: boolean; onChange: () => void; label: string }) {
  return (
    <label className="vt-chk" onClick={(e) => e.stopPropagation()}>
      <input type="checkbox" className="vt-chk-input" aria-label={label} checked={checked} ref={(el) => { if (el) el.indeterminate = Boolean(mixed) && !checked; }} onChange={onChange} />
      <span aria-hidden className="vt-chk-box">
        {checked ? <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M2.5 6.5 5 9l4.5-6" /></svg>
          : mixed ? <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M3 6h6" /></svg> : null}
      </span>
    </label>
  );
}

function FilterHead({ label, heading, filter, align = "start" }: { label: string; heading: string; filter: HeaderFilter; align?: "start" | "end" }) {
  const on = filter.value.length > 0;
  return (
    <MultiSelectPopover heading={heading} options={filter.options} value={filter.value} onChange={filter.onChange} search={filter.options.length > 8} width={300} align={align}
      trigger={
        <button type="button" aria-label={`${label} filter${on ? `, ${filter.value.length} selected` : ""}`} className={cx("vt-th-btn", on && "vt-th-on")}>
          <span className="truncate">{label}</span>
          {on && <span className="vt-th-count">{filter.value.length}</span>}
          <ChevronDown aria-hidden className="size-3 shrink-0" />
        </button>
      } />
  );
}

type Sort = { key: "date" | "hours"; dir: "asc" | "desc" };

export interface VisitsTableProps {
  /** The title row's heading ("Notes", or the page's own title on /visits). */
  heading: ReactNode;
  rows: VisitRow[];
  /** Pay period per row id: rows group under a bar per period. */
  periodOf?: Record<string, NotesPeriod>;
  showClient?: boolean;
  segment: NotesSegment;
  counts: { all: number; returned: number; unsigned: number };
  onSegment: (s: NotesSegment) => void;
  /** Extra filter chips beside the pill (e.g. "Needs attention" from a saved link). */
  chips?: ReactNode;
  date: { label: string; presets: DatePreset[]; current: { param: string; from: string; to: string }; maxDate?: string; onApply: (param: string) => void };
  q: string;
  onQ: (q: string) => void;
  /** Text "/" also reads on a row, such as the full note body. Never shown. */
  searchText?: (r: VisitRow) => string;
  match: (r: VisitRow, q: string) => boolean;
  filters: { clients?: HeaderFilter; caregivers?: HeaderFilter; services?: HeaderFilter };
  /** Href for Export PDF, given the completed notes on screen and whether browser-only filters narrowed them. */
  exportPdf?: (doneIds: string[], narrowed: boolean) => string | null;
  /** Hrefs for the selection dock. */
  selectionPdf?: (ids: string[]) => string;
  selectionCsv?: ((ids: string[]) => string) | null;
  canReturn?: boolean;
  onChanged?: () => void;
  /** Buttons after Export PDF (e.g. + Manual note). */
  actions?: ReactNode;
  openId: string | null;
  onOpen: (id: string) => void;
  pending?: boolean;
  error?: { message: string; retry: () => void } | null;
  /** True on /visits: the table fills the page and scrolls inside, under a sticky header. */
  fill?: boolean;
  emptyLabel: string;
  onClearAll: () => void;
  serverFiltered: boolean;
  /** The reader, given the rows on screen in their order. */
  reader?: (shown: VisitRow[]) => ReactNode;
}

export function VisitsTable(p: VisitsTableProps) {
  const { rows, periodOf, showClient = false, filters, openId } = p;
  const [status, setStatus] = useState<string[]>([]);
  const [evv, setEvv] = useState<string[]>([]);
  const [sort, setSort] = useState<Sort>({ key: "date", dir: "desc" });
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const search = useRef<HTMLInputElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const dock = useRef<HTMLDivElement>(null);

  const statusOptions: MultiOption[] = useMemo(() => {
    const n = new Map<StatusKey, number>();
    for (const r of rows) n.set(statusOf(r), (n.get(statusOf(r)) ?? 0) + 1);
    return (Object.keys(STATUS_LABEL) as StatusKey[]).filter((k) => n.has(k) || status.includes(k)).map((k) => ({ value: k, label: STATUS_LABEL[k], count: n.get(k) ?? 0 }));
  }, [rows, status]);
  const evvOptions: MultiOption[] = useMemo(() => {
    const n = new Map<EvvKey, number>();
    for (const r of rows) n.set(evvOf(r), (n.get(evvOf(r)) ?? 0) + 1);
    return (Object.keys(EVV_LABEL) as EvvKey[]).filter((k) => n.has(k) || evv.includes(k)).map((k) => ({ value: k, label: EVV_LABEL[k], count: n.get(k) ?? 0 }));
  }, [rows, evv]);

  const { match, searchText, q } = p;
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = rows.filter((r) => (!status.length || status.includes(statusOf(r))) && (!evv.length || evv.includes(evvOf(r)))
      && (!needle || match(r, q) || (searchText ? searchText(r).toLowerCase().includes(needle) : false)));
    const sign = sort.dir === "desc" ? -1 : 1;
    const byDate = (a: VisitRow, b: VisitRow) => sign * a.clockInIso.localeCompare(b.clockInIso);
    const cmp = sort.key === "hours" ? (a: VisitRow, b: VisitRow) => sign * ((a.minutes ?? -1) - (b.minutes ?? -1)) || -a.clockInIso.localeCompare(b.clockInIso) : byDate;
    if (!periodOf) return [...list].sort(cmp);
    // Periods keep date order (newest first unless the date sort is flipped); rows sort inside them.
    const pdir = sort.key === "date" ? sign : -1;
    return [...list].sort((a, b) => pdir * (periodOf[a.id]?.key ?? "").localeCompare(periodOf[b.id]?.key ?? "") || cmp(a, b));
  }, [rows, status, evv, q, match, searchText, sort, periodOf]);

  const groups = useMemo(() => {
    if (!periodOf) return [{ period: null as NotesPeriod | null, rows: shown }];
    const out: { period: NotesPeriod | null; rows: VisitRow[] }[] = [];
    for (const r of shown) {
      const per = periodOf[r.id] ?? null;
      const last = out[out.length - 1];
      if (last && last.period?.key === per?.key) last.rows.push(r); else out.push({ period: per, rows: [r] });
    }
    return out;
  }, [shown, periodOf]);

  // "/" focuses the search; Esc clears a selection when nothing else is open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      const typing = t && ((t.tagName === "INPUT" && !["checkbox", "radio", "button"].includes((t as HTMLInputElement).type)) || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
      if (e.key === "/" && !typing) { e.preventDefault(); search.current?.focus(); return; }
      if (typing) { if (e.key === "Escape" && t === search.current) search.current?.blur(); return; }
      if (e.key === "Escape" && !openId && !document.querySelector("[data-open][role=dialog], [role=dialog][data-open]")) setPicked(new Set());
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openId]);

  // The dock centres on the table, not the window, so it sits over the work beside the sidebar.
  useEffect(() => {
    const place = () => {
      const c = card.current, d = dock.current;
      if (!c || !d) return;
      const r = c.getBoundingClientRect();
      d.style.left = `${Math.round(r.left + r.width / 2)}px`;
    };
    place();
    const ro = new ResizeObserver(place);
    if (card.current) ro.observe(card.current);
    window.addEventListener("resize", place);
    return () => { ro.disconnect(); window.removeEventListener("resize", place); };
  }, []);

  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const sel = shown.filter((r) => picked.has(r.id));
  const allOn = shown.length > 0 && sel.length === shown.length;
  const selIds = sel.map((r) => r.id);
  const localFiltered = status.length > 0 || evv.length > 0;
  const doneIds = shown.filter((r) => r.status === "completed").map((r) => r.id);
  const exportHref = p.exportPdf?.(doneIds, localFiltered || Boolean(q.trim())) ?? null;
  const anyFilter = p.serverFiltered || localFiltered || Boolean(q.trim());
  const clearAll = () => { setStatus([]); setEvv([]); p.onClearAll(); };
  const cols = 8 + (showClient ? 1 : 0);
  const sortDate = () => setSort((s) => (s.key === "date" ? { key: "date", dir: s.dir === "desc" ? "asc" : "desc" } : { key: "date", dir: "desc" }));
  const sortHours = () => setSort((s) => (s.key !== "hours" ? { key: "hours", dir: "desc" } : s.dir === "desc" ? { key: "hours", dir: "asc" } : { key: "date", dir: "desc" }));

  const seg = (key: NotesSegment, label: string, n: number, dot?: boolean) => (
    <button type="button" aria-pressed={p.segment === key} onClick={() => p.onSegment(key)} className={cx("vt-seg-btn", p.segment === key && "vt-seg-on")}>
      {dot && <i aria-hidden className={cx("vt-dot", n > 0 ? "vt-dot-amber" : "vt-dot-idle")} />}
      {label} <span className="vt-num">{n}</span>
    </button>
  );

  return (
    <div className={cx("vt-root", p.fill && "flex min-h-0 flex-1 flex-col")}>
      {/* One title row, like /team: heading and the pill on the left; dates, search and export on the right. */}
      <div className="vt-title-row">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          {p.heading}
          <div role="group" aria-label="Show" className="vt-seg">
            {seg("all", "All", p.counts.all)}
            {seg("returned", "Returned", p.counts.returned, true)}
            {seg("unsigned", "Unsigned", p.counts.unsigned)}
          </div>
          {p.chips}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <DateRangePill variant="outline" label={p.date.label} presets={p.date.presets} current={p.date.current} maxDate={p.date.maxDate} onApply={p.date.onApply} align="end" />
          <label className="vt-search">
            <Search aria-hidden className="size-3.5 shrink-0 text-[#7A7871]" />
            <input ref={search} value={q} onChange={(e) => p.onQ(e.target.value)} placeholder="Filter notes…" aria-label="Filter notes" className="own-focus" />
            {q ? <button type="button" onClick={() => p.onQ("")} aria-label="Clear filter" className="vt-icon-btn"><X className="size-3.5" /></button>
              : <kbd className="vt-kbd">/</kbd>}
          </label>
          {p.exportPdf && (exportHref && doneIds.length > 0
            ? <a href={exportHref} className="vt-btn">Export PDF</a>
            : <span aria-disabled className="vt-btn vt-btn-off">Export PDF</span>)}
          {p.actions}
        </div>
      </div>

      <div ref={card} className={cx("vt-card", p.fill && "flex min-h-[420px] min-w-0 flex-1 flex-col")}>
        <div className={cx("overflow-x-auto", p.fill && "min-h-0 flex-1 overflow-y-auto")}>
          <table className="vt-table">
            <colgroup>
              <col style={{ width: 48 }} />
              <col style={{ width: 150 }} />
              {showClient && <col style={{ width: "17%" }} />}
              <col style={{ width: showClient ? "15%" : "22%" }} />
              <col />
              <col style={{ width: 84 }} />
              <col style={{ width: 116 }} />
              <col style={{ width: 124 }} />
              <col style={{ width: 40 }} />
            </colgroup>
            <thead className={cx(p.fill && "sticky top-0 z-[1]")}>
              <tr>
                <th className="vt-th-chk"><SageCheck label="Select all shown" checked={allOn} mixed={sel.length > 0} onChange={() => setPicked(allOn ? new Set() : new Set(shown.map((r) => r.id)))} /></th>
                <th aria-sort={sort.key === "date" ? (sort.dir === "desc" ? "descending" : "ascending") : "none"}>
                  <button type="button" onClick={sortDate} className={cx("vt-th-btn", sort.key === "date" && "vt-th-sorted")}>Date &amp; time{sort.key === "date" && sort.dir === "asc" ? <ArrowUp aria-hidden className="size-3" /> : <ArrowDown aria-hidden className={cx("size-3", sort.key !== "date" && "opacity-40")} />}</button>
                </th>
                {showClient && <th>{filters.clients ? <FilterHead label="Client" heading="Clients" filter={filters.clients} /> : <span className="vt-th-btn">Client</span>}</th>}
                <th>{filters.caregivers ? <FilterHead label="Caregiver" heading="Caregivers" filter={filters.caregivers} /> : <span className="vt-th-btn">Caregiver</span>}</th>
                <th>{filters.services ? <FilterHead label="Service" heading="Services" filter={filters.services} /> : <span className="vt-th-btn">Service</span>}</th>
                <th className="text-right" aria-sort={sort.key === "hours" ? (sort.dir === "desc" ? "descending" : "ascending") : "none"}>
                  <button type="button" onClick={sortHours} className={cx("vt-th-btn ml-auto", sort.key === "hours" && "vt-th-sorted")}>Hours{sort.key !== "hours" ? <ArrowUpDown aria-hidden className="size-3" /> : sort.dir === "desc" ? <ArrowDown aria-hidden className="size-3" /> : <ArrowUp aria-hidden className="size-3" />}</button>
                </th>
                <th><FilterHead label="Status" heading="Status" filter={{ options: statusOptions, value: status, onChange: setStatus }} /></th>
                <th><FilterHead label="EVV" heading="EVV" filter={{ options: evvOptions, value: evv, onChange: setEvv }} align="end" /></th>
                <th><span className="sr-only">Open</span></th>
              </tr>
            </thead>
            <tbody>
              {p.error ? (
                <tr><td colSpan={cols} className="vt-empty">
                  <div className="vt-empty-title">Notes could not load</div>
                  <div className="vt-empty-sub">{p.error.message}</div>
                  <button type="button" onClick={p.error.retry} className="vt-btn mt-3">Try again</button>
                </td></tr>
              ) : p.pending ? Array.from({ length: 6 }, (_, i) => (
                <tr key={i} className="vt-row">{Array.from({ length: cols }, (_, j) => <td key={j}><div className={cx("vt-skel", j === 0 ? "w-4" : j % 3 ? "w-24" : "w-16")} /></td>)}</tr>
              )) : shown.length === 0 ? (
                <tr><td colSpan={cols} className="vt-empty">
                  {anyFilter ? (<>
                    <div className="vt-empty-title">No notes match these filters</div>
                    <button type="button" onClick={clearAll} className="vt-btn mt-3">Clear all filters</button>
                  </>) : <div className="vt-empty-title">No notes in {p.emptyLabel}</div>}
                </td></tr>
              ) : groups.map((g) => {
                const done = g.rows.filter((r) => r.status === "completed");
                const min = done.reduce((n, r) => n + (r.minutes ?? 0), 0), units = done.reduce((n, r) => n + r.units, 0);
                const returned = g.rows.filter((r) => r.returned).length, unsigned = done.filter((r) => !r.signed && !r.returned).length;
                return [
                  g.period && (
                    <tr key={`p-${g.period.key}`} className="vt-period">
                      <td colSpan={cols}>
                        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-0.5">
                          <span><span className="vt-period-dates">{g.period.label}</span><span className="vt-period-tag">{g.period.tag}</span></span>
                          <span className="vt-period-sum">
                            {g.rows.length} {g.rows.length === 1 ? "note" : "notes"} · {hrs(min)} · {units} units
                            {returned > 0 && <> · <span className="vt-warn">{returned} returned</span></>}
                            {unsigned > 0 && <> · <span className="vt-warn">{unsigned} unsigned</span></>}
                          </span>
                        </div>
                      </td>
                    </tr>
                  ),
                  ...g.rows.map((r) => {
                    const on = picked.has(r.id);
                    return (
                      <tr key={r.id} id={`note-row-${r.id}`} aria-selected={on} data-open={r.id === openId || undefined}
                        onClick={() => p.onOpen(r.id)} onMouseEnter={() => { if (r.status === "completed") prefetchNoteBytes(r.id); }}
                        className={cx("vt-row", on ? "vt-row-picked" : r.returned && "vt-row-returned")}>
                        <td className="vt-td-chk"><SageCheck label={`Select ${showClient ? `${r.client}, ` : ""}${noteDay(r.clockInIso)}`} checked={on} onChange={() => toggle(r.id)} /></td>
                        <td>
                          <button type="button" onClick={(e) => { e.stopPropagation(); p.onOpen(r.id); }} className="vt-primary vt-open">{noteDay(r.clockInIso)}</button>
                          <div className="vt-sub tabular-nums">{noteSpan(r.clockInIso, r.clockOutIso)}</div>
                        </td>
                        {showClient && (
                          <td>
                            <div className="flex min-w-0 items-center gap-2">
                              <Avatar id={r.personId} name={r.client} />
                              <div className="min-w-0">
                                <div className="vt-name truncate" title={r.client}>{r.client}</div>
                                {r.pmi && <div className={cx("vt-sub truncate", IDENT)}>PMI {r.pmi}</div>}
                              </div>
                            </div>
                          </td>
                        )}
                        <td>
                          <div className="flex min-w-0 items-center gap-2">
                            <Avatar id={r.staffId} name={r.staff} />
                            <span className="vt-name truncate" title={r.staff}>{r.staff}</span>
                          </div>
                        </td>
                        <td>
                          <div className="vt-primary truncate" title={r.serviceLabel}>{shortService(r.serviceLabel)}</div>
                          <div className={cx("vt-sub truncate", IDENT)}>{r.serviceKey}</div>
                        </td>
                        <td className="text-right tabular-nums">
                          {r.minutes == null ? <span className="vt-sub">open</span> : (<><div className="vt-primary">{hrs(r.minutes)}</div><div className="vt-sub">{r.units} units</div></>)}
                        </td>
                        <td><StatusCell r={r} /></td>
                        <td><EvvCell r={r} /></td>
                        <td className="vt-td-chev"><ChevronRight aria-hidden className="vt-chev size-4" /></td>
                      </tr>
                    );
                  }),
                ];
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* The selection dock: fixed, so ticking a row never moves the table. */}
      <div ref={dock} role="toolbar" aria-label="Selected notes" aria-hidden={sel.length === 0} inert={sel.length === 0} className={cx("vt-dock", sel.length > 0 && "vt-dock-open")}>
        <span className="vt-dock-count">{sel.length} {sel.length === 1 ? "note" : "notes"} selected</span>
        <span aria-hidden className="vt-dock-div" />
        {p.selectionPdf && <a href={sel.length ? p.selectionPdf(selIds) : undefined} className="vt-dock-btn"><Download aria-hidden className="size-3.5" />Export PDF</a>}
        {p.selectionCsv && <a href={sel.length ? p.selectionCsv(selIds) : undefined} className="vt-dock-btn">Export CSV</a>}
        {p.canReturn && <ReturnForm ids={sel.filter((r) => r.status === "completed" && !r.returned).map((r) => r.id)} onDone={() => { setPicked(new Set()); p.onChanged?.(); }} />}
        <button type="button" onClick={() => setPicked(new Set())} aria-label="Clear selection" className="vt-dock-clear"><X className="size-4" /></button>
      </div>

      {p.reader?.(shown)}
    </div>
  );
}

function ReturnForm({ ids, onDone }: { ids: string[]; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, start] = useTransition();
  const send = () => start(async () => {
    let ok = 0; let last = "";
    for (const id of ids) { const r = await returnNote(id, reason); if (r.message === "Returned to the caregiver.") ok++; else last = r.message ?? "Could not return the note."; }
    if (ok) toast.success(ok === 1 ? "Returned to the caregiver." : `${ok} notes returned to their caregivers.`);
    if (last) toast.error(last);
    if (ok) { setOpen(false); setReason(""); onDone(); }
  });
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<button type="button" disabled={!ids.length} title={ids.length ? undefined : "Only signed, completed notes can be returned"} className="vt-dock-btn" />}>Return</PopoverTrigger>
      <PopoverContent side="top" align="center" sideOffset={10} className="w-[320px] p-3">
        <label className="grid gap-1.5 text-[13.5px] font-medium text-[#1A1816]">
          What needs fixing?
          <textarea autoFocus value={reason} onChange={(e) => setReason(e.target.value)} rows={3} className="own-focus rounded-lg border border-[#ECEBE9] bg-white px-3 py-2 text-[13.5px] font-normal outline-none focus:border-ring" placeholder="The caregiver sees this when they reopen the note" />
        </label>
        <button type="button" disabled={busy || reason.trim().length < 3} onClick={send} className="mt-2.5 h-9 w-full rounded-lg bg-[#1A1816] text-[13.5px] font-medium text-white disabled:opacity-40">
          {busy ? "Returning" : ids.length > 1 ? `Return ${ids.length} notes` : "Return to caregiver"}
        </button>
      </PopoverContent>
    </Popover>
  );
}
