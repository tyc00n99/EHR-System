"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ChevronDown, X } from "lucide-react";
import { toast } from "sonner";
import { DateRangePill, type PillOption } from "@/components/filter-pill";
import { MultiSelectPopover, type MultiOption } from "@/components/multi-select-popover";
import { matchesNoteQuery, writeNotesFilters, type NotesUrlFilters } from "@/lib/notes-filter";
import { cx } from "@/components/kit";
import { prefetchNoteBytes } from "@/components/note-bytes";
import { FullScreenNoteReader } from "@/components/fullscreen-note-reader";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { manualReasonCode } from "@/lib/manual-note";
import { shortService } from "@/lib/short-service";
import { returnNote } from "./record-actions";
import type { VisitRow } from "./visits-table";

/**
 * The office Notes table (Dec 10, 2026, the user's two mockups). The client Sessions tab's audit
 * table at agency scale: one toolbar, a full-width table, and a right-hand sheet that shows the real
 * Daily Service Note PDF for the row you click. Exceptions are the only colour on the page: a clean
 * row reads "Signed" and "GPS" in quiet grey, and only unsigned, manual, returned, rejected or
 * missing-GPS notes get an orange or red pill. "/" focuses the filter, ↑ ↓ step through the rows
 * while the sheet is open, and Esc closes it.
 */

export interface NotesPreset { key: string; label: string; short?: string; hint: string; param: string }

const TZ = "America/Chicago";
const MONO = "tabular-nums";
// Identifiers (PMI, Auth ID, HCPCS code, CARC/RARC) keep IBM Plex Mono; figures and dates read in Geist tabular.
const IDENT = "font-[family-name:var(--font-plex-mono)] [font-variant-numeric:tabular-nums]";
const LINE = "border-[#e7e5df]";
const WARM = "bg-[#F6F6F7]";
const QUIET = "text-[#8C857D]";
const part = (iso: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: TZ, ...o }).format(new Date(iso));
const clock = (iso: string) => part(iso, { hour: "numeric", minute: "2-digit" });
const day = (iso: string) => part(iso, { weekday: "short", month: "short", day: "numeric" });
const hrs = (min: number) => `${(min / 60).toFixed(1)} h`;

type Flag = { tone: "quiet" | "warn" | "err"; label: string; title?: string };

function signatureFlag(r: VisitRow): Flag {
  if (r.status === "void") return { tone: "quiet", label: "Void" };
  if (r.returned) return { tone: "err", label: "Returned" };
  if (r.status === "in_progress") return { tone: "quiet", label: "In progress" };
  return r.signed ? { tone: "quiet", label: "Signed" } : { tone: "warn", label: "Unsigned" };
}

function evvFlag(r: VisitRow): Flag {
  if (r.status === "void") return { tone: "quiet", label: "Void" };
  if (r.evv === "rejected") return { tone: "err", label: "Rejected", title: "The aggregator rejected this visit" };
  if (r.manual) {
    const code = manualReasonCode(r.manualReason);
    return { tone: "warn", label: code ? `Manual (${code})` : "Manual", title: r.manualReason ?? undefined };
  }
  if (r.status === "in_progress") return { tone: "quiet", label: "Open" };
  if (r.gps === "missing") return { tone: "err", label: "Missing GPS" };
  return { tone: "quiet", label: "GPS" };
}

export const needsAttention = (r: VisitRow) => signatureFlag(r).tone !== "quiet" || evvFlag(r).tone !== "quiet";

/** Quiet when healthy; an orange or red pill, with its own drawn mark, only when something is wrong. */
function FlagCell({ flag, kind }: { flag: Flag; kind: "sig" | "evv" }) {
  if (flag.tone === "quiet") return <span className={cx("text-[13.5px] font-normal", QUIET)}>{flag.label}</span>;
  return (
    <span title={flag.title} className={cx("badge inline-flex h-[22px] items-center gap-1 whitespace-nowrap rounded-full border px-2 text-[12.5px] font-medium",
      flag.tone === "warn" ? "warn border-[#EFE1C4] bg-[#FCF6EC] text-[#9A5B13]" : "err border-[#ECCFCF] bg-[#FBF1F1] text-[#A62B2B]")}>
      <FlagMark kind={flag.tone === "err" ? "cross" : kind === "sig" ? "dot" : "bang"} />{flag.label}
    </span>
  );
}

function FlagMark({ kind }: { kind: "cross" | "dot" | "bang" }) {
  if (kind === "dot") return <svg width="6" height="6" viewBox="0 0 6 6" aria-hidden><circle cx="3" cy="3" r="3" fill="currentColor" /></svg>;
  if (kind === "cross") return <svg width="9" height="9" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" /></svg>;
  return <svg width="9" height="9" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden><path d="M8 3v6.5" /><circle cx="8" cy="13" r="0.6" fill="currentColor" /></svg>;
}

export interface NotesTableFilters {
  rangeParam: string; rangeLabel: string; from: string; to: string;
  clients: string[]; caregivers: string[]; services: string[];
  attention: boolean; unsigned: boolean; state: string; q: string;
}

const RANGE_KEYS = ["period", "week", "month", "from", "to"];

export function NotesTable({ title, subtitle, rows, filters, counts, options, presets, today, canReturn, canExport, canManual, initialOpen }: {
  title: string;
  subtitle: string;
  rows: VisitRow[];
  filters: NotesTableFilters;
  counts: { all: number; unsigned: number; attention: number };
  options: { clients: PillOption[]; staff: PillOption[]; services: PillOption[] };
  presets: NotesPreset[];
  /** Chicago today: the last day the date picker allows. */
  today: string;
  canReturn: boolean;
  canExport: boolean;
  canManual: boolean;
  initialOpen: string | null;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = useTransition();
  const [q, setQState] = useState(filters.q);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [openId, setOpenId] = useState<string | null>(initialOpen);
  const search = useRef<HTMLInputElement>(null);

  /** Every filter is the URL: change it in place and let the server re-read the rows. */
  const go = (patch: Partial<NotesUrlFilters>, rangeParam?: string) => {
    const p = new URLSearchParams(window.location.search);
    if (rangeParam !== undefined) { for (const k of RANGE_KEYS) p.delete(k); for (const [k, v] of new URLSearchParams(rangeParam)) p.set(k, v); }
    writeNotesFilters(p, patch);
    p.delete("open");
    setPicked(new Set());
    startTransition(() => router.replace(`${pathname}?${p}`, { scroll: false }));
  };
  // The "/" filter narrows the loaded rows at once; the URL keeps it (replaceState, no reload) so the export matches.
  const setQ = (v: string) => {
    setQState(v);
    const p = new URLSearchParams(window.location.search);
    writeNotesFilters(p, { q: v });
    const qs = p.toString();
    window.history.replaceState(window.history.state, "", qs ? `${window.location.pathname}?${qs}` : window.location.pathname);
  };

  const shown = useMemo(() => {
    const sorted = [...rows].sort((a, b) => b.clockInIso.localeCompare(a.clockInIso));
    return q.trim() ? sorted.filter((r) => matchesNoteQuery(r, q)) : sorted;
  }, [rows, q]);

  const setOpen = useCallback((id: string | null) => {
    setOpenId(id);
    const p = new URLSearchParams(window.location.search);
    if (id) p.set("open", id); else p.delete("open");
    const qs = p.toString();
    window.history.replaceState(window.history.state, "", qs ? `${window.location.pathname}?${qs}` : window.location.pathname);
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      const typing = t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
      if (e.key === "/" && !typing) { e.preventDefault(); search.current?.focus(); return; }
      if (typing) { if (e.key === "Escape" && t === search.current) search.current?.blur(); return; }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allOn = shown.length > 0 && shown.every((r) => picked.has(r.id));
  const sel = shown.filter((r) => picked.has(r.id));
  const ids = sel.map((r) => r.id).join(",");
  const done = shown.filter((r) => r.status === "completed");
  const totalMin = done.reduce((n, r) => n + (r.minutes ?? 0), 0), totalUnits = done.reduce((n, r) => n + r.units, 0);
  const cols = 9;
  const anyFilter = filters.clients.length + filters.caregivers.length + filters.services.length > 0 || filters.attention || filters.unsigned || Boolean(filters.state) || Boolean(q.trim());
  const clearAll = () => { setQState(""); go({ clients: [], caregivers: [], services: [], attention: false, unsigned: false, q: "" }); };

  // The export carries the page's own query string, so it is the rows on screen, 1:1.
  const exportQ = (() => {
    const p = new URLSearchParams(filters.rangeParam);
    writeNotesFilters(p, { clients: filters.clients, caregivers: filters.caregivers, services: filters.services, attention: filters.attention, unsigned: filters.unsigned, q });
    if (filters.state) p.set("state", filters.state);
    return p.toString();
  })();
  const exportN = done.length;

  const chip = (on: boolean, tone: "warn" | "err") => cx("inline-flex h-9 shrink-0 items-center gap-2 rounded-lg border px-3 text-[13.5px] font-medium transition-colors",
    on ? (tone === "err" ? "border-[#ECCFCF] bg-[#FBF1F1] text-[#A62B2B]" : "border-[#EFE1C4] bg-[#FCF6EC] text-[#9A5B13]") : cx(LINE, "bg-white text-[#1A1816] hover:bg-[#F6F6F7]"));

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="mb-4 flex flex-wrap items-start gap-3">
        <div className="mr-auto min-w-0">
          <h1 className="text-[24px] leading-tight">{title}</h1>
          <p className="mt-0.5 text-[14px] text-muted-foreground">{subtitle}</p>
        </div>
        {canExport && (exportN > 0
          ? <a href={`/reports/visits.pdf?${exportQ}`} className="inline-flex h-10 items-center rounded-lg border border-[#ECEBE9] bg-white px-4 text-[14px] font-medium text-[#1A1816] hover:bg-[#F6F6F7]">Export filtered PDF <span className={cx("ml-1", MONO)}>({exportN})</span></a>
          : <span aria-disabled className="inline-flex h-10 cursor-not-allowed items-center rounded-lg border border-[#ECEBE9] bg-white px-4 text-[14px] font-medium text-[#8C857D]">Export filtered PDF <span className={cx("ml-1", MONO)}>(0)</span></span>)}
        {canManual && <Link href="/visits/new" className="inline-flex h-10 items-center rounded-lg bg-[#231F1D] px-4 text-[14px] font-semibold text-white hover:bg-[#352F2C]">+ Manual note</Link>}
      </header>

      {/* Toolbar: the dates, the two exception toggles, Clear filters, and the "/" filter on the right. */}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <DateRangePill label={filters.rangeLabel} presets={presets} maxDate={today} current={{ param: filters.rangeParam, from: filters.from, to: filters.to }} onApply={(rangeParam) => go({}, rangeParam)} />
        <button type="button" aria-pressed={filters.attention} onClick={() => go({ attention: !filters.attention })} className={chip(filters.attention, "err")} title={filters.attention ? "Show every note" : "Only notes with an orange or red flag"}>
          <span aria-hidden className={cx("size-1.5 rounded-full", counts.attention ? "bg-[#A62B2B]" : "bg-[#D9D6D2]")} />Needs attention <span className={MONO}>({counts.attention})</span>
        </button>
        <button type="button" aria-pressed={filters.unsigned} onClick={() => go({ unsigned: !filters.unsigned })} className={chip(filters.unsigned, "warn")}>
          <span aria-hidden className={cx("size-1.5 rounded-full", counts.unsigned ? "bg-[#9A5B13]" : "bg-[#D9D6D2]")} />Unsigned <span className={MONO}>({counts.unsigned})</span>
        </button>
        {anyFilter && <button type="button" onClick={clearAll} className="inline-flex h-9 items-center rounded-lg px-2.5 text-[13.5px] font-medium text-[#68625A] hover:bg-[#F6F6F7] hover:text-[#1A1816]">Clear filters</button>}
        <label className={cx("relative ml-auto flex h-9 w-full items-center rounded-lg border bg-white sm:w-[240px]", LINE, "focus-within:border-[#1A1816]")}>
          <input ref={search} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter notes, client, PMI..." aria-label="Filter notes, client, PMI" className="own-focus h-full min-w-0 flex-1 bg-transparent px-3 text-[13.5px] text-[#1A1816] outline-none [color-scheme:light] placeholder:text-[#8C857D]" />
          {q ? <button type="button" onClick={() => setQ("")} aria-label="Clear filter" className="mr-1.5 rounded p-0.5 text-[#8C857D] hover:text-[#46413C]"><X className="size-3.5" /></button>
            : <kbd className={cx("mr-2 rounded border px-1.5 text-[11.5px] leading-[18px] text-[#68625A]", LINE, MONO)}>/</kbd>}
        </label>
      </div>

      {/* Batch bar: hidden until at least one row is ticked. */}
      {sel.length > 0 && (
        <div className={cx("mb-3 flex h-10 items-center gap-2 rounded-lg border bg-white pl-3 pr-1.5", LINE)}>
          <span className="min-w-0 flex-1 truncate text-[13.5px] text-[#46413C]"><span className="font-medium text-clay-text">{sel.length} selected</span>  <span className={MONO}>{hrs(sel.reduce((n, r) => n + (r.minutes ?? 0), 0))}</span></span>
          {canExport && <a href={`/reports/visits.pdf?${exportQ}&ids=${ids}`} className={cx("inline-flex h-8 items-center rounded-md border bg-white px-3 text-[13.5px] text-[#1A1816] hover:bg-[#F6F6F7]", LINE)}>Export PDF</a>}
          {canExport && <a href={`/reports/visits.csv?${exportQ}&ids=${ids}`} className={cx("inline-flex h-8 items-center rounded-md border bg-white px-3 text-[13.5px] text-[#1A1816] hover:bg-[#F6F6F7]", LINE)}>Export CSV</a>}
          {canReturn && <ReturnMany ids={sel.filter((r) => r.status === "completed" && !r.returned).map((r) => r.id)} onDone={() => { setPicked(new Set()); router.refresh(); }} />}
          <button type="button" onClick={() => setPicked(new Set())} className="inline-flex h-8 items-center rounded-md px-3 text-[13.5px] text-[#68625A] hover:bg-[#F6F6F7] hover:text-[#1A1816]">Clear</button>
        </div>
      )}

      <div className="flex min-h-0 flex-1 items-stretch gap-4">
        <div className={cx("flex min-h-[420px] min-w-0 flex-1 flex-col overflow-hidden rounded-xl border bg-white", LINE)}>
          <div className="min-h-0 flex-1 overflow-auto">
            <table className="w-full min-w-[900px] border-collapse text-left">
              <colgroup>
                <col className="w-10" /><col className="w-[128px]" /><col className="w-[152px]" /><col className="w-[132px]" /><col className="w-[140px]" />
                <col /><col className="w-[68px]" /><col className="w-[118px]" /><col className="w-[112px]" />
              </colgroup>
              <thead className={cx("sticky top-0 z-[1]", WARM)}>
                <tr className={cx("border-b text-[11.5px] font-semibold uppercase tracking-[0.08em] text-[#68625A]", LINE)}>
                  <th className="py-3 pl-4 pr-0"><input type="checkbox" aria-label="Select all shown" checked={allOn} onChange={() => setPicked(allOn ? new Set() : new Set(shown.map((r) => r.id)))} className="size-3.5 accent-[#231F1D]" /></th>
                  <th className="px-3 py-3">Date &amp; time</th>
                  <th className="px-1.5 py-2"><ColumnFilter label="Client" heading="Clients" options={options.clients.map((o) => ({ value: o.value, label: o.label, meta: o.hint ? `PMI ${o.hint}` : undefined }))} value={filters.clients} onChange={(clients) => go({ clients })} /></th>
                  <th className="px-1.5 py-2"><ColumnFilter label="Caregiver" heading="Caregivers" options={options.staff.map((o) => ({ value: o.value, label: o.label }))} value={filters.caregivers} onChange={(caregivers) => go({ caregivers })} /></th>
                  <th className="px-1.5 py-2"><ColumnFilter label="Service" heading="Services" options={options.services.map((o) => ({ value: o.value, label: shortService(o.label), meta: o.hint }))} value={filters.services} onChange={(services) => go({ services })} /></th>
                  <th className="px-3 py-3">Note</th>
                  <th className="px-3 py-3 text-right">Hours</th>
                  <th className="px-3 py-3">Signature</th>
                  <th className="px-3 py-3">EVV</th>
                </tr>
              </thead>
              <tbody>
                {pending ? Array.from({ length: 6 }, (_, i) => (
                  <tr key={i} className={cx("border-b", LINE)}>{Array.from({ length: cols }, (_, j) => <td key={j} className="px-3 py-4"><div className={cx("h-3 animate-pulse rounded bg-[#efede8]", j === 0 ? "w-3.5" : j % 3 ? "w-24" : "w-16")} /></td>)}</tr>
                )) : shown.length === 0 ? (
                  <tr><td colSpan={cols} className="px-4 py-24 text-center">
                    {anyFilter ? (<>
                      <div className="text-[15px] font-medium text-[#1A1816]">{filters.attention && !filters.unsigned && !filters.clients.length && !filters.caregivers.length && !filters.services.length && !q.trim() ? "All sessions signed with valid GPS" : "No notes match these filters"}</div>
                      <div className="mt-1 text-[13.5px] text-[#68625A]">Nothing in {filters.rangeLabel} fits what is chosen.</div>
                      <button type="button" onClick={clearAll} className="mt-3 inline-flex h-9 items-center rounded-lg border border-[#ECEBE9] bg-white px-3.5 text-[13.5px] font-medium text-[#1A1816] hover:bg-[#F6F6F7]">Clear all filters</button>
                    </>) : (<>
                      <div className="text-[15px] font-medium text-[#1A1816]">No sessions in {filters.rangeLabel}</div>
                      {presets[1] && <button type="button" onClick={() => go({}, presets[1]!.param)} className="mt-3 text-[13.5px] font-medium text-clay-text hover:underline">Show {presets[1].label.toLowerCase()}</button>}
                    </>)}
                  </td></tr>
                ) : shown.map((r) => {
                  const on = r.id === openId;
                  const end = r.clockOutIso ? clock(r.clockOutIso) : null;
                  return (
                    <tr key={r.id} id={`note-row-${r.id}`} aria-selected={on} onClick={() => setOpen(r.id)} onMouseEnter={() => { if (r.status === "completed") prefetchNoteBytes(r.id); }}
                      className={cx("group cursor-pointer border-b align-middle transition-colors last:border-0", LINE, on ? "bg-[#FDF2EE]" : picked.has(r.id) ? "bg-[#F6F6F7]" : "hover:bg-[#fafaf8]")}>
                      <td className="py-3 pl-4 pr-0" onClick={(e) => e.stopPropagation()}>
                        <input type="checkbox" aria-label={`Select ${r.client}, ${day(r.clockInIso)}`} checked={picked.has(r.id)} onChange={() => toggle(r.id)} className="size-3.5 accent-[#231F1D]" />
                      </td>
                      <td className="whitespace-nowrap px-3 py-3">
                        <button type="button" onClick={(e) => { e.stopPropagation(); setOpen(r.id); }} className="text-left text-[14px] font-semibold text-[#1A1816] focus-visible:underline focus-visible:outline-none">{day(r.clockInIso)}</button>
                        <div className={cx("text-[12.5px] text-[#68625A]", MONO)}>{clock(r.clockInIso)}{end ? ` – ${end}` : " – open"}</div>
                      </td>
                      <td className="max-w-0 px-3 py-3">
                        <div className="line-clamp-2 break-words text-[14px] font-semibold leading-[1.3] text-[#1A1816]" title={r.client}>{r.client}</div>
                        {r.pmi && <div className={cx("truncate text-[12.5px] text-[#68625A]", IDENT)}>PMI {r.pmi}</div>}
                      </td>
                      <td className="max-w-0 px-3 py-3 text-[14px] text-[#1A1816]" title={r.staff}><div className="line-clamp-2 break-words leading-[1.3]">{r.staff}</div></td>
                      <td className="max-w-0 px-3 py-3 text-[14px] text-[#1A1816]" title={`${r.serviceLabel} (${r.serviceKey})`}><div className="line-clamp-2 break-words leading-[1.3]">{shortService(r.serviceLabel)}</div></td>
                      <td className="max-w-0 px-3 py-3"><div className="truncate text-[13.5px] text-[#4b5563]" title={r.preview || undefined}>{r.preview || <span className={QUIET}>No note yet</span>}</div></td>
                      <td className={cx("whitespace-nowrap px-3 py-3 text-right text-[13.5px] text-[#1A1816]", MONO)}>{r.minutes == null ? <span className="text-clay-text">open</span> : hrs(r.minutes)}</td>
                      <td className="whitespace-nowrap px-3 py-3"><FlagCell kind="sig" flag={signatureFlag(r)} /></td>
                      <td className="whitespace-nowrap px-3 py-3"><FlagCell kind="evv" flag={evvFlag(r)} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className={cx("flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t py-2.5 pl-4 pr-4 text-[13px] text-[#68625A] md:pr-24", LINE, WARM)}>
            <span>
              Showing <span className="font-semibold text-[#1A1816]">{shown.length}</span> notes ({filters.rangeLabel})  |  <span className={cx("font-semibold text-[#1A1816]", MONO)}>{hrs(totalMin)}</span> <span className={MONO}>({totalUnits} units)</span>
            </span>
            <span className="hidden md:inline">Click any row to open the note full screen  |  Check rows to batch export or return</span>
          </div>
        </div>

        <FullScreenNoteReader rows={shown} openId={openId} canReturn={canReturn} backLabel="Notes" onSelect={(id) => { setOpen(id); document.getElementById(`note-row-${id}`)?.scrollIntoView({ block: "nearest" }); }} onClose={() => setOpen(null)} onReturned={() => router.refresh()} />
      </div>
    </div>
  );
}

/** A column header that is also its filter: "CLIENT ▾" opens a stay-open checklist; chosen values tint it sage with a count. */
function ColumnFilter({ label, heading, options, value, onChange }: { label: string; heading: string; options: MultiOption[]; value: string[]; onChange: (v: string[]) => void }) {
  const on = value.length > 0;
  return (
    <MultiSelectPopover
      heading={heading}
      options={options}
      value={value}
      onChange={onChange}
      search={options.length > 8}
      width={300}
      trigger={
        <button type="button" aria-label={`${label} filter${on ? `, ${value.length} selected` : ""}`}
          className={cx("inline-flex h-8 max-w-full items-center gap-1 rounded-md px-1.5 text-[11.5px] font-semibold uppercase tracking-[0.08em] transition-colors",
            on ? "bg-[#EBF4EF] text-[#2F6B4F] ring-1 ring-[#CFE4D8]" : "text-[#68625A] hover:bg-white hover:text-[#1A1816]")}>
          <span className="truncate">{label}</span>
          {on && <span className={cx("rounded-full bg-[#2F6B4F] px-1.5 text-[10.5px] leading-4 tracking-normal text-white", MONO)}>{value.length}</span>}
          <ChevronDown aria-hidden className="size-3.5 shrink-0" />
        </button>
      }
    />
  );
}

function ReturnForm({ label, ids, onDone, className }: { label: string; ids: string[]; onDone: () => void; className: string }) {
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
      <PopoverTrigger render={<button type="button" disabled={!ids.length} className={className} />}>{label}</PopoverTrigger>
      <PopoverContent align="end" className="w-[320px] p-3">
        <label className="grid gap-1.5 text-[13.5px] font-medium text-[#1A1816]">
          What needs fixing?
          <textarea autoFocus value={reason} onChange={(e) => setReason(e.target.value)} rows={3} className={cx("own-focus rounded-lg border bg-white px-3 py-2 text-[13.5px] font-normal outline-none focus:border-ring", LINE)} placeholder="The caregiver sees this when they reopen the note" />
        </label>
        <button type="button" disabled={busy || reason.trim().length < 3} onClick={send} className="mt-2.5 h-9 w-full rounded-lg bg-[#1A1816] text-[13.5px] font-medium text-white disabled:opacity-40">
          {busy ? "Returning" : ids.length > 1 ? `Return ${ids.length} notes` : "Return to caregiver"}
        </button>
      </PopoverContent>
    </Popover>
  );
}

function ReturnMany({ ids, onDone }: { ids: string[]; onDone: () => void }) {
  return <ReturnForm label="Return" ids={ids} onDone={onDone} className={cx("inline-flex h-8 items-center rounded-md border bg-white px-3 text-[13.5px] text-[#1A1816] hover:bg-[#F6F6F7] disabled:opacity-40", LINE)} />;
}
