"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { CalendarDays, Check, ChevronDown, ChevronUp, Loader2, Minus, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { DateInput } from "@/components/date-input";
import { DownloadButton } from "@/components/download-button";
import { cx } from "@/components/kit";
import { getNoteBytes, prefetchNoteBytes } from "@/components/note-bytes";
import { PdfPages } from "@/components/pdf-pages";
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

export interface NotesFilters { service: string; staff: string; state: string; rangeParam: string; rangeLabel: string; from: string; to: string }
export interface NotesPreset { key: string; label: string; hint: string; param: string }

const TZ = "America/Chicago";
const MONO = "font-[family-name:var(--font-plex-mono)] [font-variant-numeric:tabular-nums]";
const LINE = "border-[#e7e5df]";
const WARM = "bg-[#f7f6f2]";
const QUIET = "text-[#9ca3af]";
const part = (iso: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: TZ, ...o }).format(new Date(iso));
const clock = (iso: string) => part(iso, { hour: "numeric", minute: "2-digit" });
const day = (iso: string) => part(iso, { weekday: "short", month: "short", day: "numeric" });
const hrs = (min: number) => `${(min / 60).toFixed(1)} h`;
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3];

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
  if (r.gps === "missing") return { tone: "err", label: "No clock-out GPS" };
  return { tone: "quiet", label: "GPS" };
}

export const needsAttention = (r: VisitRow) => signatureFlag(r).tone !== "quiet" || evvFlag(r).tone !== "quiet";

/** Quiet when healthy; an orange or red pill, with its own glyph, only when something is wrong. */
function FlagCell({ flag, kind }: { flag: Flag; kind: "sig" | "evv" }) {
  if (flag.tone === "quiet") return <span className={cx("text-[13.5px] font-normal", QUIET)}>{flag.label}</span>;
  const glyph = flag.tone === "err" ? "✕" : kind === "sig" ? "●" : "!";
  return (
    <span title={flag.title} className={cx("badge inline-flex h-[22px] items-center gap-1 whitespace-nowrap rounded-full border px-2 text-[12.5px] font-medium",
      flag.tone === "warn" ? "warn border-[#f5c46b] bg-[#fff7e6] text-[#b45309]" : "err border-[#f4a7a7] bg-[#fef2f2] text-[#b91c1c]")}>
      <span aria-hidden className={kind === "sig" && flag.tone === "warn" ? "text-[9px]" : "text-[11px] font-bold"}>{glyph}</span>{flag.label}
    </span>
  );
}

export function NotesTable({ rows, filters, counts, services, staff, presets, canReturn, canExport, initialOpen }: {
  rows: VisitRow[];
  filters: NotesFilters;
  counts: { all: number; unsigned: number; attention: number };
  services: { value: string; label: string }[];
  staff: { value: string; label: string }[];
  presets: NotesPreset[];
  canReturn: boolean;
  canExport: boolean;
  initialOpen: string | null;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = useTransition();
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [openId, setOpenId] = useState<string | null>(initialOpen);
  const search = useRef<HTMLInputElement>(null);

  const navigate = (patch: Partial<Pick<NotesFilters, "service" | "staff" | "state" | "rangeParam">>) => {
    const next = { ...filters, ...patch };
    const p = new URLSearchParams(next.rangeParam);
    if (next.service) p.set("service", next.service);
    if (next.staff) p.set("staff", next.staff);
    if (next.state) p.set("state", next.state);
    setPicked(new Set());
    startTransition(() => router.push(`${pathname}?${p}`, { scroll: false }));
  };

  const shown = useMemo(() => {
    const sorted = [...rows].sort((a, b) => b.clockInIso.localeCompare(a.clockInIso));
    const needle = q.trim().toLowerCase();
    if (!needle) return sorted;
    return sorted.filter((r) => [r.client, r.pmi ?? "", r.staff, r.serviceLabel, shortService(r.serviceLabel), r.serviceKey, day(r.clockInIso), r.preview ?? ""].join(" ").toLowerCase().includes(needle));
  }, [rows, q]);

  const open = openId ? shown.find((r) => r.id === openId) ?? rows.find((r) => r.id === openId) ?? null : null;
  const setOpen = useCallback((id: string | null) => {
    setOpenId(id);
    const p = new URLSearchParams(window.location.search);
    if (id) p.set("open", id); else p.delete("open");
    const qs = p.toString();
    window.history.replaceState(window.history.state, "", qs ? `${window.location.pathname}?${qs}` : window.location.pathname);
  }, []);
  const step = useCallback((dir: 1 | -1) => {
    if (!openId) return;
    const next = shown[shown.findIndex((r) => r.id === openId) + dir];
    if (!next) return;
    setOpen(next.id);
    document.getElementById(`note-row-${next.id}`)?.scrollIntoView({ block: "nearest" });
  }, [openId, shown, setOpen]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      const typing = t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
      if (e.key === "/" && !typing) { e.preventDefault(); search.current?.focus(); return; }
      if (typing) { if (e.key === "Escape" && t === search.current) search.current?.blur(); return; }
      if (e.key === "Escape" && openId) { if (document.querySelector("[data-slot='popover-content']")) return; setOpen(null); return; }
      if (openId && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); step(e.key === "ArrowDown" ? 1 : -1); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openId, step, setOpen]);

  // While a note is open, fetch its neighbours so a step shows at once.
  useEffect(() => {
    if (!openId) return;
    const i = shown.findIndex((r) => r.id === openId);
    for (const k of [1, -1, 2]) { const n = shown[i + k]; if (n && n.status === "completed") prefetchNoteBytes(n.id); }
  }, [openId, shown]);

  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allOn = shown.length > 0 && shown.every((r) => picked.has(r.id));
  const sel = shown.filter((r) => picked.has(r.id));
  const ids = sel.map((r) => r.id).join(",");
  const done = shown.filter((r) => r.status === "completed");
  const totalMin = done.reduce((n, r) => n + (r.minutes ?? 0), 0), totalUnits = done.reduce((n, r) => n + r.units, 0);
  const split = Boolean(open);
  const cols = split ? 8 : 10;
  // While the sheet is open the table gives up the note column and some padding so every column stays on one line.
  const preset = presets.find((p) => p.param === filters.rangeParam);
  const filtered = Boolean(filters.service || filters.staff || filters.state || q.trim());
  const attentionOn = filters.state === "attention", unsignedOn = filters.state === "unsigned";

  const chip = (on: boolean, tone: "warn" | "err") => cx("inline-flex h-9 shrink-0 items-center gap-2 rounded-lg border px-3 text-[13.5px] font-medium transition-colors",
    on ? (tone === "err" ? "border-[#f4a7a7] bg-[#fef2f2] text-[#b91c1c]" : "border-[#f5c46b] bg-[#fff7e6] text-[#b45309]") : cx(LINE, "bg-white text-[#1f2937] hover:bg-[#f7f6f2]"));

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Toolbar: date frame, the two exception toggles, three facets, and the "/" filter on the right. */}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <DateFrame filters={filters} presets={presets} active={preset} onApply={(rangeParam) => navigate({ rangeParam })} />
        <button type="button" aria-pressed={attentionOn} onClick={() => navigate({ state: attentionOn ? "" : "attention" })} className={chip(attentionOn, "err")} title={attentionOn ? "Show all notes" : "Only notes with an orange or red flag"}>
          <span aria-hidden className={cx("size-1.5 rounded-full", counts.attention ? "bg-[#dc2626]" : "bg-[#d1d5db]")} />Needs attention <span className={MONO}>({counts.attention})</span>
        </button>
        <button type="button" aria-pressed={unsignedOn} onClick={() => navigate({ state: unsignedOn ? "" : "unsigned" })} className={chip(unsignedOn, "warn")}>
          <span aria-hidden className={cx("size-1.5 rounded-full", counts.unsigned ? "bg-[#d97706]" : "bg-[#d1d5db]")} />Unsigned <span className={MONO}>({counts.unsigned})</span>
        </button>
        <Facet label="Service" value={filters.service} options={services} onChange={(service) => navigate({ service })} />
        <Facet label="Caregiver" value={filters.staff} options={staff} onChange={(s) => navigate({ staff: s })} />
        <Facet label="Status" value={filters.state} options={[{ value: "attention", label: "Needs attention" }, { value: "unsigned", label: "Unsigned" }, { value: "returned", label: "Returned" }, { value: "manual", label: "Manual entries" }, { value: "open", label: "In progress" }]} onChange={(state) => navigate({ state })} />
        <label className={cx("relative ml-auto flex h-9 w-full items-center rounded-lg border bg-white sm:w-[210px]", LINE, "focus-within:border-[#0098c0] focus-within:ring-2 focus-within:ring-[#0098c0]/15")}>
          <input ref={search} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter notes, client, PMI..." aria-label="Filter notes, client, PMI" className="own-focus h-full min-w-0 flex-1 bg-transparent px-3 text-[13.5px] text-[#111827] outline-none placeholder:text-[#9ca3af]" />
          {q ? <button type="button" onClick={() => setQ("")} aria-label="Clear filter" className="mr-1.5 rounded p-0.5 text-[#9ca3af] hover:text-[#374151]"><X className="size-3.5" /></button>
            : <kbd className={cx("mr-2 rounded border px-1.5 text-[11.5px] leading-[18px] text-[#6b7280]", LINE, MONO)}>/</kbd>}
        </label>
      </div>

      {/* Batch bar: hidden until at least one row is ticked. */}
      {sel.length > 0 && (
        <div className={cx("mb-3 flex h-10 items-center gap-2 rounded-lg border bg-white pl-3 pr-1.5", LINE)}>
          <span className="min-w-0 flex-1 truncate text-[13.5px] text-[#374151]"><span className="font-medium text-[#0098c0]">{sel.length} selected</span>  <span className={MONO}>{hrs(sel.reduce((n, r) => n + (r.minutes ?? 0), 0))}</span></span>
          {canExport && <a href={`/reports/visits.pdf?${filters.rangeParam}&ids=${ids}`} className={cx("inline-flex h-8 items-center rounded-md border bg-white px-3 text-[13.5px] text-[#1f2937] hover:bg-[#f7f6f2]", LINE)}>Export PDF</a>}
          {canExport && <a href={`/reports/visits.csv?${filters.rangeParam}&ids=${ids}`} className={cx("inline-flex h-8 items-center rounded-md border bg-white px-3 text-[13.5px] text-[#1f2937] hover:bg-[#f7f6f2]", LINE)}>Export CSV</a>}
          {canReturn && <ReturnMany ids={sel.filter((r) => r.status === "completed" && !r.returned).map((r) => r.id)} onDone={() => { setPicked(new Set()); router.refresh(); }} />}
          <button type="button" onClick={() => setPicked(new Set())} className="inline-flex h-8 items-center rounded-md px-3 text-[13.5px] text-[#6b7280] hover:bg-[#f7f6f2] hover:text-[#111827]">Clear</button>
        </div>
      )}

      <div className="flex min-h-0 flex-1 items-stretch gap-4">
        <div className={cx("flex min-h-[420px] min-w-0 flex-1 flex-col overflow-hidden rounded-xl border bg-white", LINE)}>
          <div className="min-h-0 flex-1 overflow-auto">
            <table className={cx("w-full border-collapse text-left", split && "[&_td]:px-2 [&_th]:px-2 [&_td:first-child]:pl-3 [&_th:first-child]:pl-3")}>
              <thead className={cx("sticky top-0 z-[1]", WARM)}>
                <tr className={cx("border-b text-[11.5px] font-semibold uppercase tracking-[0.08em] text-[#6b7280]", LINE)}>
                  <th className="w-10 py-3 pl-4 pr-0 [overflow:visible] [text-overflow:clip]"><input type="checkbox" aria-label="Select all shown" checked={allOn} onChange={() => setPicked(allOn ? new Set() : new Set(shown.map((r) => r.id)))} className="size-3.5 accent-[#0098c0]" /></th>
                  <th className="px-3 py-3">Date &amp; time</th>
                  <th className="px-3 py-3">Client</th>
                  <th className="px-3 py-3">Caregiver</th>
                  <th className="px-3 py-3">Service</th>
                  {!split && <th className="px-3 py-3">Note</th>}
                  <th className="px-3 py-3 text-right">Hours</th>
                  <th className="px-3 py-3">Signature</th>
                  <th className="px-3 py-3">EVV</th>
                  {!split && <th className="w-[120px] px-3 py-3"><span className="sr-only">Open</span></th>}
                </tr>
              </thead>
              <tbody>
                {pending ? Array.from({ length: 6 }, (_, i) => (
                  <tr key={i} className={cx("border-b", LINE)}>{Array.from({ length: cols }, (_, j) => <td key={j} className="px-3 py-4"><div className={cx("h-3 animate-pulse rounded bg-[#efede8]", j === 0 ? "w-3.5" : j % 3 ? "w-24" : "w-16")} /></td>)}</tr>
                )) : shown.length === 0 ? (
                  <tr><td colSpan={cols} className="px-4 py-24 text-center">
                    {attentionOn && !q.trim() && !filters.service && !filters.staff ? (<>
                      <div className="text-[15px] font-medium text-[#111827]">All sessions signed with valid GPS</div>
                      <div className="mt-1 text-[13.5px] text-[#6b7280]">Nothing in {preset ? preset.label.toLowerCase() : filters.rangeLabel} needs attention.</div>
                      <button type="button" onClick={() => navigate({ state: "" })} className="mt-3 text-[13.5px] font-medium text-[#0098c0] hover:underline">Show all notes</button>
                    </>) : filtered ? (<>
                      <div className="text-[15px] font-medium text-[#111827]">No notes match these filters</div>
                      <button type="button" onClick={() => { setQ(""); if (filters.service || filters.staff || filters.state) navigate({ service: "", staff: "", state: "" }); }} className="mt-3 text-[13.5px] font-medium text-[#0098c0] hover:underline">Clear filters</button>
                    </>) : (<>
                      <div className="text-[15px] font-medium text-[#111827]">No sessions in {preset ? preset.label.toLowerCase() : filters.rangeLabel}</div>
                      {preset?.key === "current" && <button type="button" onClick={() => navigate({ rangeParam: presets.find((p) => p.key === "last")!.param })} className="mt-3 text-[13.5px] font-medium text-[#0098c0] hover:underline">Show last pay period</button>}
                    </>)}
                  </td></tr>
                ) : shown.map((r) => {
                  const on = r.id === openId;
                  const end = r.clockOutIso ? clock(r.clockOutIso) : null;
                  return (
                    <tr key={r.id} id={`note-row-${r.id}`} aria-selected={on} onClick={() => setOpen(on ? null : r.id)} onMouseEnter={() => { if (r.status === "completed") prefetchNoteBytes(r.id); }}
                      className={cx("group cursor-pointer border-b align-middle transition-colors last:border-0", LINE, on ? "bg-[#eef7fb]" : picked.has(r.id) ? "bg-[#f7f6f2]" : "hover:bg-[#fafaf8]")}>
                      <td className="w-10 py-3 pl-4 pr-0 [overflow:visible] [text-overflow:clip]" onClick={(e) => e.stopPropagation()}>
                        <input type="checkbox" aria-label={`Select ${r.client}, ${day(r.clockInIso)}`} checked={picked.has(r.id)} onChange={() => toggle(r.id)} className="size-3.5 accent-[#0098c0]" />
                      </td>
                      <td className="whitespace-nowrap px-3 py-3">
                        <button type="button" onClick={(e) => { e.stopPropagation(); setOpen(on ? null : r.id); }} className="text-left text-[14px] font-semibold text-[#111827] focus-visible:underline focus-visible:outline-none">{day(r.clockInIso)}</button>
                        <div className={cx("text-[12.5px] text-[#6b7280]", MONO)}>{clock(r.clockInIso)}{end ? ` – ${end}` : " – open"}</div>
                      </td>
                      <td className={cx("whitespace-nowrap px-3 py-3", split && "max-w-[130px] truncate")}>
                        <div className="truncate text-[14px] font-semibold text-[#111827]">{r.client}</div>
                        {!split && r.pmi && <div className={cx("text-[12.5px] text-[#6b7280]", MONO)}>PMI {r.pmi}</div>}
                      </td>
                      <td className={cx("whitespace-nowrap px-3 py-3 text-[14px] text-[#1f2937]", split && "max-w-[110px] truncate")}>{r.staff}</td>
                      <td className={cx("whitespace-nowrap px-3 py-3 text-[14px] text-[#1f2937]", split && "max-w-[130px] truncate")} title={`${r.serviceLabel} (${r.serviceKey})`}>{shortService(r.serviceLabel)}</td>
                      {!split && <td className="w-[30%] max-w-0 px-3 py-3"><div className="truncate text-[13.5px] text-[#4b5563]" title={r.preview || undefined}>{r.preview || <span className={QUIET}>No note yet</span>}</div></td>}
                      <td className={cx("whitespace-nowrap px-3 py-3 text-right text-[13.5px] text-[#111827]", MONO)}>{r.minutes == null ? <span className="text-[#0098c0]">open</span> : hrs(r.minutes)}</td>
                      <td className="whitespace-nowrap px-3 py-3"><FlagCell kind="sig" flag={signatureFlag(r)} /></td>
                      <td className="whitespace-nowrap px-3 py-3"><FlagCell kind="evv" flag={evvFlag(r)} /></td>
                      {!split && <td className="whitespace-nowrap px-3 py-3 text-right"><span className="text-[13px] font-medium text-[#0098c0] opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">Inspect PDF →</span></td>}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className={cx("flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t py-2.5 pl-4 pr-4 text-[13px] text-[#6b7280]", !split && "md:pr-24", LINE, WARM)}>
            <span>
              {split ? <><span className={MONO}>{shown.length}</span> notes  |  <span className={cx("font-semibold text-[#111827]", MONO)}>{hrs(totalMin)}</span></>
                : <>Showing <span className="font-semibold text-[#111827]">{shown.length}</span> notes ({filters.rangeLabel})  |  <span className={cx("font-semibold text-[#111827]", MONO)}>{hrs(totalMin)}</span> <span className={MONO}>({totalUnits} units)</span></>}
            </span>
            <span className="hidden md:inline">{split ? "↑ ↓ step rows  |  Esc close" : "Click any row to open the Medicaid PDF  |  Check rows to batch export or return"}</span>
          </div>
        </div>

        {open && <PdfSheet key={open.id} row={open} index={shown.findIndex((r) => r.id === open.id)} total={shown.length} canReturn={canReturn} onStep={step} onClose={() => setOpen(null)} onReturned={() => router.refresh()} />}
      </div>
    </div>
  );
}

/** The right-hand sheet: the real Daily Service Note, exactly as it prints. */
function PdfSheet({ row, index, total, canReturn, onStep, onClose, onReturned }: { row: VisitRow; index: number; total: number; canReturn: boolean; onStep: (d: 1 | -1) => void; onClose: () => void; onReturned: () => void }) {
  const [zoom, setZoom] = useState(1);
  const [loaded, setLoaded] = useState(false);
  const zoomStep = (dir: 1 | -1) => setZoom((z) => { const i = ZOOMS.findIndex((x) => x >= z - 1e-6); return ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, (i < 0 ? ZOOMS.length - 1 : i) + dir))]; });
  const ready = row.status === "completed";
  const btn = cx("inline-flex h-8 shrink-0 items-center rounded-md border bg-white px-2.5 text-[13.5px] text-[#1f2937] hover:bg-[#f7f6f2] disabled:opacity-40", LINE);
  return (
    <>
      <div aria-hidden onClick={onClose} className="notes-sheet-veil fixed inset-0 z-40 bg-black/20 lg:hidden" />
      <aside aria-label={`Daily Service Note, ${row.client}`} className={cx(
        "notes-sheet fixed inset-y-0 right-0 z-50 flex w-full max-w-[590px] flex-col overflow-hidden border-l bg-white shadow-[-12px_0_32px_rgba(17,24,39,.10)]",
        "lg:static lg:z-auto lg:w-[590px] lg:max-w-[46vw] lg:shrink-0 lg:rounded-xl lg:border lg:shadow-none", LINE)}>
        <div className={cx("flex flex-wrap items-center gap-2 border-b px-3 py-2.5", LINE)}>
          <button type="button" onClick={() => onStep(-1)} disabled={index <= 0} aria-label="Previous note (↑)" className={cx(btn, "w-8 justify-center px-0")}><ChevronUp className="size-4" /></button>
          <button type="button" onClick={() => onStep(1)} disabled={index < 0 || index >= total - 1} aria-label="Next note (↓)" className={cx(btn, "w-8 justify-center px-0")}><ChevronDown className="size-4" /></button>
          <span className="order-first w-full min-w-0 text-[14px] font-semibold leading-tight text-[#111827] sm:order-none sm:w-auto sm:flex-1">{row.client} — {day(row.clockInIso).replace(",", "")}</span>
          <span className={cx("inline-flex h-8 items-center overflow-hidden rounded-md border text-[13px]", LINE)} role="group" aria-label="Zoom">
            <button type="button" onClick={() => zoomStep(-1)} disabled={zoom <= 0.5} aria-label="Zoom out" className="flex h-full w-7 items-center justify-center hover:bg-[#f7f6f2] disabled:opacity-40"><Minus className="size-3.5" /></button>
            <button type="button" onClick={() => setZoom(1)} title="Reset zoom" className={cx("h-full min-w-[44px] border-x hover:bg-[#f7f6f2]", LINE, MONO)}>{Math.round(zoom * 100)}%</button>
            <button type="button" onClick={() => zoomStep(1)} disabled={zoom >= 3} aria-label="Zoom in" className="flex h-full w-7 items-center justify-center hover:bg-[#f7f6f2] disabled:opacity-40"><Plus className="size-3.5" /></button>
          </span>
          {canReturn && ready && !row.returned && <ReturnOne visitId={row.id} onDone={onReturned} className={btn} />}
          {ready && <DownloadButton href={`/visits/${row.id}/note.pdf`} className="h-8 px-3 text-[13.5px]" >Download PDF</DownloadButton>}
          <button type="button" onClick={onClose} aria-label="Close (Esc)" className={cx(btn, "w-8 justify-center px-0")}><X className="size-4" /></button>
        </div>
        <div className={cx("relative min-h-0 flex-1", WARM)} onWheel={(e) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); zoomStep(e.deltaY < 0 ? 1 : -1); } }}>
          {ready ? (<>
            {!loaded && <div className="absolute inset-0 z-[1] flex items-center justify-center gap-2 text-[13.5px] text-[#6b7280]"><Loader2 className="size-4 animate-spin" aria-hidden />Preparing the note</div>}
            <PdfPages src={`/visits/${row.id}/note.pdf`} bytes={() => getNoteBytes(row.id)} fit="width" zoom={zoom} onFirstPage={() => setLoaded(true)} />
          </>) : (
            <div className="flex h-full items-center justify-center p-10 text-center text-[14px] text-[#6b7280]">{row.status === "void" ? "This visit was voided. There is no note to print." : "The visit is still in progress. The note prints once the caregiver clocks out."}</div>
          )}
        </div>
      </aside>
    </>
  );
}

/** A facet: "Service: All ▾", one choice, a tick on the chosen value. */
function Facet({ label, value, options, onChange }: { label: string; value: string; options: { value: string; label: string }[]; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const chosen = options.find((o) => o.value === value)?.label;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<button type="button" aria-label={`${label}: ${chosen ?? "All"}`} className={cx("inline-flex h-9 max-w-[260px] shrink-0 items-center gap-1 rounded-lg border bg-white px-3 text-[13.5px] hover:bg-[#f7f6f2]", LINE, chosen && "border-[#cfcbc2]")} />}>
        <span className="text-[#6b7280]">{label}:</span>
        <span className="truncate font-medium text-[#111827]">{chosen ?? "All"}</span>
        <ChevronDown aria-hidden className="size-3.5 shrink-0 text-[#9ca3af]" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto min-w-56 max-w-80 gap-0 p-1">
        <div className="max-h-72 overflow-y-auto">
          {[{ value: "", label: "All" }, ...options].map((o) => (
            <button key={o.value || "all"} type="button" onClick={() => { setOpen(false); if (o.value !== value) onChange(o.value); }}
              className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-[13.5px] text-[#1f2937] hover:bg-[#f7f6f2]">
              <Check aria-hidden className={cx("size-3.5 shrink-0", o.value === value ? "text-[#0098c0]" : "invisible")} />
              <span className="min-w-0 flex-1 truncate">{o.label}</span>
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

const RANGE_FMT = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const YEAR_FMT = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
function fmtRange(from: string, to: string) {
  const a = new Date(`${from}T12:00:00Z`), b = new Date(`${to}T12:00:00Z`);
  if (from === to) return YEAR_FMT.format(a);
  return from.slice(0, 4) === to.slice(0, 4) ? `${RANGE_FMT.format(a)} – ${YEAR_FMT.format(b)}` : `${YEAR_FMT.format(a)} – ${YEAR_FMT.format(b)}`;
}

/** The date frame: three presets, or a start and end date. */
function DateFrame({ filters, presets, active, onApply }: { filters: NotesFilters; presets: NotesPreset[]; active?: NotesPreset; onApply: (param: string) => void }) {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(filters.from);
  const [to, setTo] = useState(filters.to);
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (o) { setFrom(filters.from); setTo(filters.to); } }}>
      <PopoverTrigger render={<button type="button" className={cx("inline-flex h-9 shrink-0 items-center gap-2 rounded-lg border bg-white px-3 text-[13.5px] hover:bg-[#f7f6f2]", LINE)} />}>
        <CalendarDays className="size-4 text-[#6b7280]" aria-hidden />
        <span className="font-semibold text-[#111827]">{fmtRange(filters.from, filters.to)}</span>
        <span className="text-[#6b7280]">{active?.label ?? "Custom"}</span>
        <ChevronDown className="size-3.5 text-[#9ca3af]" aria-hidden />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[340px] p-2">
        {presets.map((p) => (
          <button key={p.param} type="button" onClick={() => { setOpen(false); onApply(p.param); }} className={cx("flex w-full items-baseline justify-between rounded-md px-3 py-2 text-left text-[14px] hover:bg-[#f7f6f2]", p.param === filters.rangeParam && "bg-[#eef7fb] text-[#0098c0]")}>
            <span className="font-medium">{p.label}</span>
            <span className="text-[12.5px] text-[#6b7280]">{p.hint}</span>
          </button>
        ))}
        <div className="mt-2 border-t border-[#efede8] px-1 pt-3">
          <div className="mb-2 text-[13px] font-medium text-[#6b7280]">Custom</div>
          <div className="grid grid-cols-2 gap-2">
            <label className="grid gap-1 text-[12.5px] text-[#6b7280]">Start date<DateInput value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Start date" /></label>
            <label className="grid gap-1 text-[12.5px] text-[#6b7280]">End date<DateInput value={to} onChange={(e) => setTo(e.target.value)} aria-label="End date" /></label>
          </div>
          <button type="button" disabled={!from || !to || from > to} onClick={() => { setOpen(false); onApply(`from=${from}&to=${to}`); }} className="mt-3 h-9 w-full rounded-lg bg-primary text-[14px] font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50">Apply dates</button>
        </div>
      </PopoverContent>
    </Popover>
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
        <label className="grid gap-1.5 text-[13.5px] font-medium text-[#111827]">
          What needs fixing?
          <textarea autoFocus value={reason} onChange={(e) => setReason(e.target.value)} rows={3} className={cx("own-focus rounded-lg border bg-white px-3 py-2 text-[13.5px] font-normal outline-none focus:border-[#0098c0]", LINE)} placeholder="The caregiver sees this when they reopen the note" />
        </label>
        <button type="button" disabled={busy || reason.trim().length < 3} onClick={send} className="mt-2.5 h-9 w-full rounded-lg bg-[#111827] text-[13.5px] font-medium text-white disabled:opacity-40">
          {busy ? "Returning" : ids.length > 1 ? `Return ${ids.length} notes` : "Return to caregiver"}
        </button>
      </PopoverContent>
    </Popover>
  );
}

function ReturnOne({ visitId, onDone, className }: { visitId: string; onDone: () => void; className: string }) {
  return <ReturnForm label="Return note" ids={[visitId]} onDone={onDone} className={className} />;
}

function ReturnMany({ ids, onDone }: { ids: string[]; onDone: () => void }) {
  return <ReturnForm label="Return" ids={ids} onDone={onDone} className={cx("inline-flex h-8 items-center rounded-md border bg-white px-3 text-[13.5px] text-[#1f2937] hover:bg-[#f7f6f2] disabled:opacity-40", LINE)} />;
}
