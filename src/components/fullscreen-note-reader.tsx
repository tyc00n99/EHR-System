"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, useTransition, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, ArrowRight, ChevronDown, ChevronLeft, ChevronRight, Link2, Loader2, Minus, PanelLeft, Plus, Printer } from "lucide-react";
import { toast } from "sonner";
import { cx } from "@/components/kit";
import { DownloadButton } from "@/components/download-button";
import { getNoteBytes, prefetchNoteBytes, forgetNoteBytes } from "@/components/note-bytes";
import { PdfPages, prerender, type PdfFit, type PdfLayout, type PdfLayoutOptions } from "@/components/pdf-pages";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { shortService } from "@/lib/short-service";
import { returnNote } from "@/app/(app)/visits/record-actions";
import type { VisitRow } from "@/app/(app)/visits/visits-table";

/**
 * The full-screen Daily Service Note reader (Dec 12, 2026, Tycoon's "10 of 10" mockups). One
 * component for the Notes list, a client's Sessions and a team member's Notes: the real PDF on a
 * warm stone desk, a frosted top bar (who, which day, 1 Page | 2 Pages, Return, Print, Download),
 * a slim exception banner only when something is wrong, a day-grouped rail, and floating pills
 * for the page count, the link and the zoom.
 *
 * Motion rules: keyboard steps are instant; a pointer step cancels whatever is running and plays a
 * 160ms directional settle on the compositor; a rail or date-jump pick only settles opacity;
 * stepping past either end nudges 6px and back. The previous note stays on screen until the next
 * one's first page is drawn, and the neighbours are drawn off-screen ahead of time.
 */

const TZ = "America/Chicago";
const IDENT = "font-[family-name:var(--font-plex-mono)] [font-variant-numeric:tabular-nums]";
const MONO = "tabular-nums";
const EASE = "cubic-bezier(0.23, 1, 0.32, 1)";
const ZOOMS = [0.85, 1, 1.15, 1.25, 1.5];
const RAIL_W = 252;
const WIDE = "(min-width: 1280px)";
const PAGE_SHADOW = "shadow-[0_1px_2px_rgba(24,22,21,0.06),0_14px_36px_-8px_rgba(24,22,21,0.12)]";
const RETURN_PRESETS = ["Add specific goal progress", "Missing client signature", "Clarify GPS / shift details"];

const fmt = (iso: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: TZ, ...o }).format(new Date(iso));
const dayKey = (iso: string) => fmt(iso, { year: "numeric", month: "2-digit", day: "2-digit" });
const longDay = (iso: string) => fmt(iso, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
const shortDay = (iso: string) => fmt(iso, { weekday: "short", month: "short", day: "numeric" });
const clock = (iso: string) => fmt(iso, { hour: "numeric", minute: "2-digit" });

type Flag = { tone: "warn" | "err"; label: string; text: string };

/** What is wrong with a note, if anything. Clean signed notes get nothing, so no banner. */
export function noteFlag(r: VisitRow, reason?: string | null): Flag | null {
  if (r.status === "void") return null;
  if (r.returned) return { tone: "err", label: "Returned", text: reason ? `Returned: ${reason}` : "Returned to the caregiver to fix." };
  if (r.status === "in_progress") return { tone: "warn", label: "Open", text: "Still clocked in. The note prints once the caregiver clocks out." };
  if (!r.signed) return { tone: "warn", label: "Unsigned", text: "Waiting for the client's signature on this note." };
  if (r.evv === "rejected") return { tone: "err", label: "EVV rejected", text: "The aggregator rejected this visit. Correct it in the EVV queue and resubmit." };
  if (r.gps === "missing") return { tone: "err", label: "Missing GPS", text: "No clock-out GPS was captured for this visit." };
  return null;
}

function dotColor(r: VisitRow) {
  if (r.status === "void") return "bg-[#D9D6D2]";
  if (r.returned || r.evv === "rejected" || r.gps === "missing") return "bg-[#A62B2B]";
  if (r.status === "completed" && r.signed) return "bg-[#2F6B4F]";
  return "bg-[#9A5B13]";
}

const subscribeMedia = (q: string) => (cb: () => void) => { const m = window.matchMedia(q); m.addEventListener("change", cb); return () => m.removeEventListener("change", cb); };
const noopSubscribe = () => () => {};
const subscribeWide = subscribeMedia(WIDE);
function useWide() {
  return useSyncExternalStore(subscribeWide, () => window.matchMedia(WIDE).matches, () => false);
}

export interface FullScreenNoteReaderProps {
  /** The table's filtered rows; the reader steps through them newest first. */
  rows: VisitRow[];
  openId: string | null;
  canReturn: boolean;
  onSelect: (id: string) => void;
  onClose: () => void;
  /** Called after a note is returned, so the table can refresh. */
  onReturned?: (id: string) => void;
  /** Return reasons by visit id, when the page has them. */
  reasons?: Record<string, string | null | undefined>;
  /** "Notes", "Sessions": what the Back button returns to. */
  backLabel?: string;
  /** Extra buttons for the right cell, such as Request signature. */
  actions?: (row: VisitRow) => ReactNode;
}

/** Portaled to the body so no table container can clip or stack over it; nothing renders on the server. */
export function FullScreenNoteReader(props: FullScreenNoteReaderProps) {
  const hydrated = useSyncExternalStore(noopSubscribe, () => true, () => false);
  if (!hydrated || !props.openId) return null;
  return createPortal(<Reader {...props} openId={props.openId} />, document.body);
}

function Reader({ rows, openId, canReturn, onSelect, onClose, onReturned, reasons, backLabel = "Notes", actions }: FullScreenNoteReaderProps & { openId: string }) {
  const wide = useWide();
  const [railOpen, setRailOpen] = useState(() => window.matchMedia(WIDE).matches);
  const [layoutChoice, setLayoutChoice] = useState<PdfLayout | null>(null);
  const layout: PdfLayout = layoutChoice ?? (wide ? "spread" : "single");
  const [zoom, setZoom] = useState(1);
  const [railFilter, setRailFilter] = useState<"all" | "flagged">("all");
  const [scrolled, setScrolled] = useState(false);
  const [rev, setRev] = useState<Record<string, number>>({});
  const [readySrc, setReadySrc] = useState<string | null>(null);
  const [everDrawn, setEverDrawn] = useState(false);
  const [pages, setPages] = useState<number | null>(null);
  const [jumpOpen, setJumpOpen] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const desk = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const anim = useRef<Animation | null>(null);

  const sorted = useMemo(() => [...rows].sort((a, b) => b.clockInIso.localeCompare(a.clockInIso)), [rows]);
  const idx = sorted.findIndex((r) => r.id === openId);
  const row = idx >= 0 ? sorted[idx] : rows.find((r) => r.id === openId) ?? null;
  const flagged = useMemo(() => sorted.filter((r) => noteFlag(r, reasons?.[r.id])), [sorted, reasons]);
  const oneClient = useMemo(() => new Set(sorted.map((r) => r.personId)).size <= 1, [sorted]);

  const srcFor = useCallback((id: string) => `/visits/${id}/note.pdf${rev[id] ? `?r=${rev[id]}` : ""}`, [rev]);
  const opts: PdfLayoutOptions = useMemo(() => ({ layout, pad: wide ? 28 : 12, gap: 20, maxWidth: 880 }), [layout, wide]);
  const fit: PdfFit = "width";

  // The page behind does not scroll while the reader is up; focus comes here so the keys work at once.
  useEffect(() => {
    const prev = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    root.current?.focus({ preventScroll: true });
    return () => { document.documentElement.style.overflow = prev; };
  }, []);

  const play = useCallback((frames: Keyframe[], ms: number) => {
    const el = stage.current;
    if (!el || typeof el.animate !== "function") return;
    anim.current?.cancel();
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    anim.current = reduce
      ? el.animate([{ opacity: 0.7 }, { opacity: 1 }], { duration: 120, easing: "linear" })
      : el.animate(frames, { duration: ms, easing: EASE });
  }, []);

  /** older = further back in time (‹, ←, ↓). */
  const step = useCallback((older: boolean, via: "key" | "pointer") => {
    anim.current?.cancel();
    const target = idx >= 0 ? sorted[idx + (older ? 1 : -1)] : undefined;
    if (!target) {
      if (via === "pointer") play([{ transform: "translateX(0)" }, { transform: `translateX(${older ? -6 : 6}px)` }, { transform: "translateX(0)" }], 220);
      return;
    }
    onSelect(target.id);
    if (via === "pointer") play([{ opacity: 0.45, transform: `translateX(${older ? -14 : 14}px)` }, { opacity: 1, transform: "translateX(0)" }], 160);
  }, [idx, sorted, onSelect, play]);

  const jump = useCallback((id: string) => {
    if (id === openId) return;
    anim.current?.cancel();
    onSelect(id);
    play([{ opacity: 0.78 }, { opacity: 1 }], 110);
  }, [openId, onSelect, play]);

  const nextFlagged = useMemo(() => {
    if (!flagged.length) return null;
    for (let i = 1; i <= sorted.length; i++) {
      const r = sorted[(Math.max(idx, 0) + i) % sorted.length];
      if (r.id !== openId && noteFlag(r, reasons?.[r.id])) return r;
    }
    return null;
  }, [flagged, sorted, idx, openId, reasons]);

  const zoomStep = useCallback((dir: 1 | -1) => setZoom((z) => {
    const i = ZOOMS.findIndex((x) => x >= z - 1e-6);
    return ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, (i < 0 ? ZOOMS.length - 1 : i) + dir))];
  }), []);

  // Keys. Esc closes an open popover first (Base UI handles that one), then the reader.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      const popover = document.querySelector("[data-slot='popover-content']");
      if (e.key === "Escape") { if (!popover) { e.preventDefault(); onClose(); } return; }
      if (popover) return;
      if (e.key === "ArrowLeft" || e.key === "ArrowDown") { e.preventDefault(); step(true, "key"); }
      else if (e.key === "ArrowRight" || e.key === "ArrowUp") { e.preventDefault(); step(false, "key"); }
      else if (e.key === "f" || e.key === "F") { e.preventDefault(); setRailOpen((o) => !o); }
      else if (e.key === "s" || e.key === "S") { e.preventDefault(); setLayoutChoice(layout === "spread" ? "single" : "spread"); }
    };
    // Capture phase: this runs before a popover's own Esc handler removes it, so Esc closes the popover alone.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [step, onClose, layout]);

  // ⌘/Ctrl + wheel zooms the PDF instead of the browser. React's wheel handler is passive, so this is native.
  useEffect(() => {
    const el = desk.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => { if (!(e.ctrlKey || e.metaKey)) return; e.preventDefault(); zoomStep(e.deltaY < 0 ? 1 : -1); };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomStep]);

  // The open note stays in view in the rail, without re-rendering the other rows.
  useEffect(() => { document.getElementById(`nr-rail-${openId}`)?.scrollIntoView({ block: "nearest" }); }, [openId, railOpen, railFilter]);

  const src = row ? srcFor(row.id) : "";
  const ready = row?.status === "completed";
  const loaded = readySrc === src;

  // Once this note is drawn, draw its neighbours off-screen so a step shows at once.
  useEffect(() => {
    if (!loaded || idx < 0) return;
    for (const k of [1, -1]) {
      const n = sorted[idx + k];
      if (!n || n.status !== "completed") continue;
      prefetchNoteBytes(n.id);
      void prerender(srcFor(n.id), () => getNoteBytes(n.id), fit, zoom, opts);
    }
  }, [loaded, idx, sorted, srcFor, zoom, opts]);

  const onReturnedHere = (id: string) => {
    forgetNoteBytes(id);
    setRev((m) => ({ ...m, [id]: (m[id] ?? 0) + 1 }));
    onReturned?.(id);
  };

  const sameDay = useMemo(() => (row ? sorted.filter((r) => dayKey(r.clockInIso) === dayKey(row.clockInIso)).sort((a, b) => a.clockInIso.localeCompare(b.clockInIso)) : []), [sorted, row]);
  const flag = row ? noteFlag(row, reasons?.[row.id]) : null;
  const railRows = railFilter === "flagged" ? flagged : sorted;
  const railGroups = useMemo(() => {
    const out: { key: string; label: string; rows: VisitRow[] }[] = [];
    for (const r of railRows) {
      const k = dayKey(r.clockInIso);
      const last = out[out.length - 1];
      if (last && last.key === k) last.rows.push(r); else out.push({ key: k, label: shortDay(r.clockInIso), rows: [r] });
    }
    return out;
  }, [railRows]);

  const copyLink = async () => {
    if (!row) return;
    const u = new URL(window.location.href);
    u.searchParams.set("open", row.id);
    try { await navigator.clipboard.writeText(u.toString()); toast.success("Link to this note copied."); }
    catch { toast.error("The link could not be copied."); }
  };

  const print = async () => {
    if (!row) return;
    try {
      const buf = await getNoteBytes(row.id);
      const url = URL.createObjectURL(new Blob([buf], { type: "application/pdf" }));
      const frame = document.createElement("iframe");
      frame.setAttribute("aria-hidden", "true");
      frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
      frame.src = url;
      frame.onload = () => {
        try { frame.contentWindow?.focus(); frame.contentWindow?.print(); } catch { window.open(url, "_blank", "noopener"); }
        setTimeout(() => { frame.remove(); URL.revokeObjectURL(url); }, 60_000);
      };
      document.body.appendChild(frame);
    } catch { toast.error("The note could not be printed. Try Download PDF instead."); }
  };

  const iconBtn = "inline-flex size-9 shrink-0 items-center justify-center rounded-[10px] text-[#46413C] hover:bg-black/[0.05] disabled:opacity-35 active:scale-[0.97]";
  const ghost = "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-[10px] bg-white px-3 text-[13.5px] font-medium text-[#1A1816] shadow-[0_0_0_1px_rgba(24,22,21,0.09)] hover:bg-[#F6F6F7] active:scale-[0.97]";
  const pageLabel = pages ? (pages === 1 ? "1 page" : layout === "spread" && wide ? `Pages 1–${pages}` : `${pages} pages`) : "Loading";

  return (
    <div ref={root} tabIndex={-1} role="dialog" aria-modal="true" aria-label={row ? `Daily Service Note, ${row.client}, ${longDay(row.clockInIso)}` : "Daily Service Note"}
      className="fixed inset-0 z-50 flex flex-col bg-[#EFEFED] text-[#1A1816] outline-none">
      {/* A. Frosted top bar: who, which day, how it reads. */}
      <header data-scrolled={scrolled} className="nr-bar nr-bar-shadow relative z-20 grid shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 border-b border-[#ECEBE9]/75 px-3 py-2.5 lg:grid-cols-[1fr_auto_1fr] lg:px-4">
        <div className="flex min-w-0 items-center gap-2">
          <button type="button" onClick={onClose} title="Back (Esc)" className={ghost}><ArrowLeft className="size-4" aria-hidden />{backLabel}</button>
          <button type="button" onClick={() => setRailOpen((o) => !o)} aria-pressed={railOpen} title={railOpen ? "Hide rail (F)" : "Show rail (F)"} aria-label={railOpen ? "Hide rail" : "Show rail"} className={iconBtn}><PanelLeft className="size-[18px]" aria-hidden /></button>
          {row && <span className="flex min-w-0 items-center gap-2 pl-1"><span aria-hidden className={cx("size-2 shrink-0 rounded-full", dotColor(row))} /><span className="truncate text-[15px] font-semibold">{row.client}</span></span>}
        </div>

        <div className="order-last col-span-2 flex items-center justify-center gap-2 lg:order-none lg:col-span-1">
          <div className="flex h-10 items-center rounded-full bg-white/90 px-1 shadow-[0_0_0_1px_rgba(24,22,21,0.09)]">
            <button type="button" onClick={() => step(true, "pointer")} disabled={idx < 0} aria-label="Older note" title="Older note (Left arrow)" className="inline-flex size-8 items-center justify-center rounded-full text-[#46413C] hover:bg-black/[0.05] active:scale-[0.97]"><ChevronLeft className="size-4" aria-hidden /></button>
            <Popover open={jumpOpen} onOpenChange={setJumpOpen}>
              <PopoverTrigger render={<button type="button" className="inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[14.5px] font-semibold hover:bg-black/[0.04]" />}>
                <span className={MONO}>{row ? longDay(row.clockInIso) : "Note"}</span><ChevronDown className="size-3.5 text-[#8C857D]" aria-hidden />
              </PopoverTrigger>
              <PopoverContent align="center" sideOffset={8} className="nr-pop w-[320px] gap-0 p-1.5">
                <div className="px-2 pb-1.5 pt-1 text-[12px] font-medium uppercase tracking-[0.05em] text-[#68625A]">Jump to a note ({sorted.length})</div>
                <div className="max-h-[360px] overflow-y-auto">
                  {sorted.map((r) => (
                    <button key={r.id} type="button" onClick={() => { setJumpOpen(false); jump(r.id); }}
                      className={cx("flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-[13.5px] hover:bg-[#F6F6F7]", r.id === openId && "bg-[#FDF2EE]")}>
                      <span aria-hidden className={cx("size-1.5 shrink-0 rounded-full", dotColor(r))} />
                      <span className={cx("w-[92px] shrink-0 font-medium", MONO)}>{shortDay(r.clockInIso)}</span>
                      <span className={cx("shrink-0 text-[#68625A]", MONO)}>{clock(r.clockInIso)}</span>
                      <span className="min-w-0 flex-1 truncate text-right text-[#46413C]">{oneClient ? r.staff : r.client}</span>
                    </button>
                  ))}
                </div>
              </PopoverContent>
            </Popover>
            <button type="button" onClick={() => step(false, "pointer")} disabled={idx < 0} aria-label="Newer note" title="Newer note (Right arrow)" className="inline-flex size-8 items-center justify-center rounded-full text-[#46413C] hover:bg-black/[0.05] active:scale-[0.97]"><ChevronRight className="size-4" aria-hidden /></button>
          </div>
          {sameDay.length > 1 && (
            <div className="flex h-8 items-center gap-0.5 rounded-full bg-white/90 px-1 shadow-[0_0_0_1px_rgba(24,22,21,0.09)]" role="group" aria-label="Notes on this day">
              <span className={cx("px-1.5 text-[12.5px] text-[#68625A]", MONO)}>{sameDay.findIndex((r) => r.id === openId) + 1}/{sameDay.length}</span>
              {sameDay.map((r, i) => (
                <button key={r.id} type="button" onClick={() => jump(r.id)} aria-label={`Note ${i + 1} on this day, ${clock(r.clockInIso)}`} aria-current={r.id === openId}
                  className={cx("inline-flex size-6 items-center justify-center rounded-full text-[12.5px] font-medium active:scale-[0.97]", MONO, r.id === openId ? "bg-[#231F1D] text-white" : "text-[#46413C] hover:bg-black/[0.05]")}>{i + 1}</button>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2">
          <Segmented value={layout} onChange={(v) => setLayoutChoice(v)} />
          {row && actions?.(row)}
          {row && canReturn && ready && !row.returned && <ReturnPopover visitId={row.id} onDone={onReturnedHere} className={cx(ghost, "text-[#A62B2B]")} />}
          <button type="button" onClick={print} disabled={!ready} aria-label="Print note" title="Print" className={cx(iconBtn, "shadow-[0_0_0_1px_rgba(24,22,21,0.09)] bg-white")}><Printer className="size-[17px]" aria-hidden /></button>
          {row && ready && <DownloadButton href={`/visits/${row.id}/note.pdf`} className="h-9 rounded-full px-4 text-[13.5px]"><span className="hidden sm:inline">Download PDF</span><span className="sm:hidden">PDF</span></DownloadButton>}
        </div>
      </header>

      {/* B. Exception banner: only when something is wrong. */}
      {flag && (
        <div className={cx("relative z-10 flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b px-4 py-2", flag.tone === "err" ? "border-[#f4d4d4] bg-[#FBF1F1]" : "border-[#f3e2c2] bg-[#FCF6EC]")} role="status">
          <span className={cx("inline-flex h-6 items-center rounded-full border bg-white px-2.5 text-[12.5px] font-semibold", flag.tone === "err" ? "border-[#f4a7a7] text-[#A62B2B]" : "border-[#f5c46b] text-[#9A5B13]")}>{flag.label}</span>
          <span className={cx("min-w-0 flex-1 text-[13.5px]", flag.tone === "err" ? "text-[#8a2424]" : "text-[#7a4710]")}>{flag.text}</span>
          {nextFlagged && <button type="button" onClick={() => jump(nextFlagged.id)} className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[#231F1D] px-3.5 text-[13px] font-medium text-white hover:bg-[#352F2C] active:scale-[0.97]">Next flagged<ArrowRight className="size-3.5" aria-hidden /></button>}
        </div>
      )}

      <div className="relative min-h-0 flex-1">
        {/* C. The rail: grouped by day, All | Flagged. Rows are never remounted on selection. */}
        <aside data-open={railOpen} aria-label="Notes" aria-hidden={!railOpen} className="nr-rail absolute inset-y-0 left-0 z-10 flex flex-col border-r border-[#E6E4E0] bg-[#F7F7F5]" style={{ width: RAIL_W }}>
          <div className="shrink-0 p-3 pb-2">
            <div className="grid grid-cols-2 rounded-[10px] bg-[#ECEBE8] p-0.5 text-[13px]">
              {(["all", "flagged"] as const).map((k) => (
                <button key={k} type="button" onClick={() => setRailFilter(k)} aria-pressed={railFilter === k}
                  className={cx("h-8 rounded-[8px] font-medium", railFilter === k ? "bg-white text-[#1A1816] shadow-[0_1px_2px_rgba(24,22,21,0.08)]" : "text-[#68625A] hover:text-[#1A1816]")}>
                  {k === "all" ? "All" : "Flagged"} <span className={MONO}>({k === "all" ? sorted.length : flagged.length})</span>
                </button>
              ))}
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
            {railGroups.length === 0 && <p className="px-3 py-6 text-[13.5px] text-[#68625A]">Nothing flagged in this set.</p>}
            {railGroups.map((g) => (
              <div key={g.key} className="mb-1">
                <div className={cx("sticky top-0 z-[1] bg-[#F7F7F5] px-2.5 pb-1 pt-2.5 text-[12.5px] font-medium text-[#68625A]", MONO)}>{g.label}</div>
                {g.rows.map((r) => <RailRow key={r.id} r={r} active={r.id === openId} title={oneClient ? shortService(r.serviceLabel) : r.client} onPick={jump} />)}
              </div>
            ))}
          </div>
        </aside>

        {/* The desk. Its left edge moves at once; the rail slides over the gap, so the PDF re-fits once. */}
        <div ref={desk} className="absolute inset-y-0 right-0" style={{ left: railOpen && wide ? RAIL_W : 0 }}>
          <div ref={stage} className="size-full will-change-transform">
            {row && ready ? (
              <PdfPages src={src} bytes={() => getNoteBytes(row.id)} fit={fit} zoom={zoom} {...opts} holdPrevious
                className="size-full overflow-auto overscroll-contain" pageClassName={cx("rounded-[3px]", PAGE_SHADOW)}
                onScrollTop={(top) => setScrolled(top > 6)}
                onPageCount={setPages}
                onFirstPage={() => { setReadySrc(src); setEverDrawn(true); }} />
            ) : (
              <div className="flex size-full items-center justify-center p-10">
                <div className="max-w-sm rounded-2xl bg-white px-6 py-5 text-center text-[14px] text-[#68625A] shadow-[0_0_0_1px_rgba(24,22,21,0.06)]">
                  {row?.status === "void" ? "This visit was voided. There is no note to print." : row ? "The visit is still in progress. The note prints once the caregiver clocks out." : "This note is no longer in the list."}
                </div>
              </div>
            )}
          </div>
          {row && ready && !everDrawn && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 text-[13.5px] text-[#68625A]"><Loader2 className="size-4 animate-spin" aria-hidden />Preparing the note</div>
          )}

          {/* Stationary edge arrows while the rail is hidden. They sit outside the scroll box, so they never move with the page. */}
          <button type="button" data-shown={!railOpen || !wide} onClick={() => step(true, "pointer")} aria-label="Older note" className="nr-edge nr-frost absolute left-3 top-1/2 z-10 inline-flex size-10 -translate-y-1/2 items-center justify-center rounded-full text-[#46413C] shadow-[0_0_0_1px_rgba(24,22,21,0.08),0_6px_16px_-6px_rgba(24,22,21,0.2)] active:scale-[0.97]"><ChevronLeft className="size-5" aria-hidden /></button>
          <button type="button" data-shown={!railOpen || !wide} onClick={() => step(false, "pointer")} aria-label="Newer note" className="nr-edge nr-frost absolute right-3 top-1/2 z-10 inline-flex size-10 -translate-y-1/2 items-center justify-center rounded-full text-[#46413C] shadow-[0_0_0_1px_rgba(24,22,21,0.08),0_6px_16px_-6px_rgba(24,22,21,0.2)] active:scale-[0.97]"><ChevronRight className="size-5" aria-hidden /></button>

          {/* D. Floating corner pills. */}
          {row && (
            <div className="nr-frost absolute bottom-4 left-4 z-10 flex h-9 items-center gap-3 rounded-full px-3.5 text-[13px] text-[#46413C] shadow-[0_0_0_1px_rgba(24,22,21,0.08),0_6px_16px_-6px_rgba(24,22,21,0.18)]">
              <span className={cx("flex items-center gap-1.5", MONO)}>{ready && !loaded && <Loader2 className="size-3 animate-spin" aria-hidden />}{ready ? pageLabel : "No PDF"}</span>
              <span aria-hidden className="h-3.5 w-px bg-[#D9D6D2]" />
              <span className={cx("text-[12.5px] text-[#68625A]", IDENT)} title={`Visit ${row.id}`}>{row.id.slice(0, 8).toUpperCase()}</span>
              <span aria-hidden className="h-3.5 w-px bg-[#D9D6D2]" />
              <button type="button" onClick={copyLink} className="inline-flex items-center gap-1 font-medium text-clay-text hover:underline"><Link2 className="size-3.5" aria-hidden />Copy link</button>
            </div>
          )}
          {ready && (
            <div className="nr-frost absolute bottom-4 right-4 z-10 flex h-9 items-center rounded-full px-1 text-[13px] shadow-[0_0_0_1px_rgba(24,22,21,0.08),0_6px_16px_-6px_rgba(24,22,21,0.18)]" role="group" aria-label="Zoom">
              <button type="button" onClick={() => zoomStep(-1)} disabled={zoom <= ZOOMS[0]} aria-label="Zoom out" className="inline-flex size-7 items-center justify-center rounded-full hover:bg-black/[0.05] disabled:opacity-35 active:scale-[0.97]"><Minus className="size-3.5" aria-hidden /></button>
              <button type="button" onClick={() => setZoom(1)} title="Reset to fit" className={cx("min-w-[52px] rounded-full px-1 font-medium hover:bg-black/[0.05]", MONO)}>{Math.round(zoom * 100)}%</button>
              <button type="button" onClick={() => zoomStep(1)} disabled={zoom >= ZOOMS[ZOOMS.length - 1]} aria-label="Zoom in" className="inline-flex size-7 items-center justify-center rounded-full hover:bg-black/[0.05] disabled:opacity-35 active:scale-[0.97]"><Plus className="size-3.5" aria-hidden /></button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** One rail row. Memoised: choosing a note restyles two rows and remounts none, so the rail never flickers. */
const RailRow = memo(function RailRow({ r, active, title, onPick }: { r: VisitRow; active: boolean; title: string; onPick: (id: string) => void }) {
  return (
    <button type="button" id={`nr-rail-${r.id}`} onClick={() => onPick(r.id)} onMouseEnter={() => { if (r.status === "completed") prefetchNoteBytes(r.id); }} aria-current={active}
      className={cx("flex w-full items-start gap-2 rounded-[10px] px-2.5 py-2 text-left", active ? "bg-[#FDF2EE] shadow-[inset_3px_0_0_#B85A3F]" : "hover:bg-black/[0.035]")}>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-semibold text-[#1A1816]">{title}</span>
        <span className="block truncate text-[12.5px] text-[#68625A]"><span className={MONO}>{clock(r.clockInIso)}</span>, {r.staff}</span>
      </span>
      <span aria-hidden className={cx("mt-1.5 size-2 shrink-0 rounded-full", dotColor(r))} />
    </button>
  );
});

/** 1 Page | 2 Pages, with a sliding white thumb. */
function Segmented({ value, onChange }: { value: PdfLayout; onChange: (v: PdfLayout) => void }) {
  return (
    <div role="radiogroup" aria-label="Pages side by side" title="Toggle (S)" className="relative hidden h-9 w-[168px] shrink-0 grid-cols-2 rounded-[10px] bg-black/[0.05] p-0.5 text-[13px] font-medium sm:grid">
      <span aria-hidden className="nr-thumb absolute inset-y-0.5 left-0.5 w-[calc(50%-2px)] rounded-[8px] bg-white shadow-[0_1px_2px_rgba(24,22,21,0.1),0_0_0_1px_rgba(24,22,21,0.04)]" style={{ transform: value === "spread" ? "translateX(100%)" : "translateX(0)" }} />
      {(["single", "spread"] as const).map((v) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)} className={cx("relative z-[1] rounded-[8px]", value === v ? "text-[#1A1816]" : "text-[#68625A] hover:text-[#1A1816]")}>
          {v === "single" ? "1 Page" : "2 Pages"}
        </button>
      ))}
    </div>
  );
}

function ReturnPopover({ visitId, onDone, className }: { visitId: string; onDone: (id: string) => void; className: string }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, start] = useTransition();
  const send = () => start(async () => {
    const r = await returnNote(visitId, reason);
    if (r.message === "Returned to the caregiver.") { toast.success("Returned to the caregiver."); setOpen(false); setReason(""); onDone(visitId); }
    else toast.error(r.message ?? "Could not return the note.");
  });
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<button type="button" className={className} />}>Return</PopoverTrigger>
      <PopoverContent align="end" sideOffset={8} className="nr-pop w-[340px] p-3">
        <label htmlFor="nr-return" className="text-[13.5px] font-semibold text-[#1A1816]">What needs fixing?</label>
        <div className="flex flex-wrap gap-1.5">
          {RETURN_PRESETS.map((p) => (
            <button key={p} type="button" onClick={() => setReason(p)} className={cx("inline-flex h-7 items-center rounded-full border px-2.5 text-[12.5px]", reason === p ? "border-[#B85A3F] bg-[#FDF2EE] text-[#8F3F29]" : "border-[#E6E4E0] bg-white text-[#46413C] hover:bg-[#F6F6F7]")}>{p}</button>
          ))}
        </div>
        <textarea id="nr-return" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} rows={3} placeholder="The caregiver sees this when they reopen the note"
          className="own-focus w-full resize-none rounded-lg border border-[#E6E4E0] bg-white px-3 py-2 text-[13.5px] outline-none focus:border-ring" />
        <button type="button" disabled={busy || reason.trim().length < 3} onClick={send} className="h-9 w-full rounded-lg bg-[#231F1D] text-[13.5px] font-medium text-white hover:bg-[#352F2C] disabled:opacity-40">
          {busy ? "Returning" : "Return to caregiver"}
        </button>
      </PopoverContent>
    </Popover>
  );
}
