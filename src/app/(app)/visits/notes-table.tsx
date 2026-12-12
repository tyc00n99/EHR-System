"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Check, ChevronDown, X } from "lucide-react";
import { toast } from "sonner";
import { DateRangePill } from "@/components/filter-pill";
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

export interface NotesFilters { service: string; staff: string; state: string; rangeParam: string; rangeLabel: string; from: string; to: string }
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

/** Quiet when healthy; an orange or red pill, with its own glyph, only when something is wrong. */
function FlagCell({ flag, kind }: { flag: Flag; kind: "sig" | "evv" }) {
  if (flag.tone === "quiet") return <span className={cx("text-[13.5px] font-normal", QUIET)}>{flag.label}</span>;
  const glyph = flag.tone === "err" ? "✕" : kind === "sig" ? "●" : "!";
  return (
    <span title={flag.title} className={cx("badge inline-flex h-[22px] items-center gap-1 whitespace-nowrap rounded-full border px-2 text-[12.5px] font-medium",
      flag.tone === "warn" ? "warn border-[#f5c46b] bg-[#fff7e6] text-[#9A5B13]" : "err border-[#f4a7a7] bg-[#FBF1F1] text-[#A62B2B]")}>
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
  // The note opens full screen (Dec 12, 2026), so the table always keeps every column.
  const cols = 10;
  const preset = presets.find((p) => p.param === filters.rangeParam);
  const filtered = Boolean(filters.service || filters.staff || filters.state || q.trim());
  const attentionOn = filters.state === "attention", unsignedOn = filters.state === "unsigned";

  const chip = (on: boolean, tone: "warn" | "err") => cx("inline-flex h-9 shrink-0 items-center gap-2 rounded-lg border px-3 text-[13.5px] font-medium transition-colors",
    on ? (tone === "err" ? "border-[#f4a7a7] bg-[#FBF1F1] text-[#A62B2B]" : "border-[#f5c46b] bg-[#fff7e6] text-[#9A5B13]") : cx(LINE, "bg-white text-[#1A1816] hover:bg-[#F6F6F7]"));

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Toolbar: date frame, the two exception toggles, three facets, and the "/" filter on the right. */}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <DateRangePill label={filters.rangeLabel} presets={presets} current={{ param: filters.rangeParam, from: filters.from, to: filters.to }} onApply={(rangeParam) => navigate({ rangeParam })} />
        <button type="button" aria-pressed={attentionOn} onClick={() => navigate({ state: attentionOn ? "" : "attention" })} className={chip(attentionOn, "err")} title={attentionOn ? "Show all notes" : "Only notes with an orange or red flag"}>
          <span aria-hidden className={cx("size-1.5 rounded-full", counts.attention ? "bg-[#A62B2B]" : "bg-[#D9D6D2]")} />Needs attention <span className={MONO}>({counts.attention})</span>
        </button>
        <button type="button" aria-pressed={unsignedOn} onClick={() => navigate({ state: unsignedOn ? "" : "unsigned" })} className={chip(unsignedOn, "warn")}>
          <span aria-hidden className={cx("size-1.5 rounded-full", counts.unsigned ? "bg-[#9A5B13]" : "bg-[#D9D6D2]")} />Unsigned <span className={MONO}>({counts.unsigned})</span>
        </button>
        <Facet label="Service" value={filters.service} options={services} onChange={(service) => navigate({ service })} />
        <Facet label="Caregiver" value={filters.staff} options={staff} onChange={(s) => navigate({ staff: s })} />
        <Facet label="Status" value={filters.state} options={[{ value: "attention", label: "Needs attention" }, { value: "unsigned", label: "Unsigned" }, { value: "returned", label: "Returned" }, { value: "manual", label: "Manual entries" }, { value: "open", label: "In progress" }]} onChange={(state) => navigate({ state })} />
        <label className={cx("relative ml-auto flex h-9 w-full items-center rounded-lg border bg-white sm:w-[210px]", LINE, "focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/15")}>
          <input ref={search} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter notes, client, PMI..." aria-label="Filter notes, client, PMI" className="own-focus h-full min-w-0 flex-1 bg-transparent px-3 text-[13.5px] text-[#1A1816] outline-none placeholder:text-[#8C857D]" />
          {q ? <button type="button" onClick={() => setQ("")} aria-label="Clear filter" className="mr-1.5 rounded p-0.5 text-[#8C857D] hover:text-[#46413C]"><X className="size-3.5" /></button>
            : <kbd className={cx("mr-2 rounded border px-1.5 text-[11.5px] leading-[18px] text-[#68625A]", LINE, MONO)}>/</kbd>}
        </label>
      </div>

      {/* Batch bar: hidden until at least one row is ticked. */}
      {sel.length > 0 && (
        <div className={cx("mb-3 flex h-10 items-center gap-2 rounded-lg border bg-white pl-3 pr-1.5", LINE)}>
          <span className="min-w-0 flex-1 truncate text-[13.5px] text-[#46413C]"><span className="font-medium text-clay-text">{sel.length} selected</span>  <span className={MONO}>{hrs(sel.reduce((n, r) => n + (r.minutes ?? 0), 0))}</span></span>
          {canExport && <a href={`/reports/visits.pdf?${filters.rangeParam}&ids=${ids}`} className={cx("inline-flex h-8 items-center rounded-md border bg-white px-3 text-[13.5px] text-[#1A1816] hover:bg-[#F6F6F7]", LINE)}>Export PDF</a>}
          {canExport && <a href={`/reports/visits.csv?${filters.rangeParam}&ids=${ids}`} className={cx("inline-flex h-8 items-center rounded-md border bg-white px-3 text-[13.5px] text-[#1A1816] hover:bg-[#F6F6F7]", LINE)}>Export CSV</a>}
          {canReturn && <ReturnMany ids={sel.filter((r) => r.status === "completed" && !r.returned).map((r) => r.id)} onDone={() => { setPicked(new Set()); router.refresh(); }} />}
          <button type="button" onClick={() => setPicked(new Set())} className="inline-flex h-8 items-center rounded-md px-3 text-[13.5px] text-[#68625A] hover:bg-[#F6F6F7] hover:text-[#1A1816]">Clear</button>
        </div>
      )}

      <div className="flex min-h-0 flex-1 items-stretch gap-4">
        <div className={cx("flex min-h-[420px] min-w-0 flex-1 flex-col overflow-hidden rounded-xl border bg-white", LINE)}>
          <div className="min-h-0 flex-1 overflow-auto">
            <table className={"w-full border-collapse text-left"}>
              <thead className={cx("sticky top-0 z-[1]", WARM)}>
                <tr className={cx("border-b text-[11.5px] font-semibold uppercase tracking-[0.08em] text-[#68625A]", LINE)}>
                  <th className="w-10 py-3 pl-4 pr-0 [overflow:visible] [text-overflow:clip]"><input type="checkbox" aria-label="Select all shown" checked={allOn} onChange={() => setPicked(allOn ? new Set() : new Set(shown.map((r) => r.id)))} className="size-3.5 accent-primary" /></th>
                  <th className="px-3 py-3">Date &amp; time</th>
                  <th className="px-3 py-3">Client</th>
                  <th className="px-3 py-3">Caregiver</th>
                  <th className="px-3 py-3">Service</th>
                  <th className="px-3 py-3">Note</th>
                  <th className="px-3 py-3 text-right">Hours</th>
                  <th className="px-3 py-3">Signature</th>
                  <th className="px-3 py-3">EVV</th>
                  <th className="w-[120px] px-3 py-3"><span className="sr-only">Open</span></th>
                </tr>
              </thead>
              <tbody>
                {pending ? Array.from({ length: 6 }, (_, i) => (
                  <tr key={i} className={cx("border-b", LINE)}>{Array.from({ length: cols }, (_, j) => <td key={j} className="px-3 py-4"><div className={cx("h-3 animate-pulse rounded bg-[#efede8]", j === 0 ? "w-3.5" : j % 3 ? "w-24" : "w-16")} /></td>)}</tr>
                )) : shown.length === 0 ? (
                  <tr><td colSpan={cols} className="px-4 py-24 text-center">
                    {attentionOn && !q.trim() && !filters.service && !filters.staff ? (<>
                      <div className="text-[15px] font-medium text-[#1A1816]">All sessions signed with valid GPS</div>
                      <div className="mt-1 text-[13.5px] text-[#68625A]">Nothing in {preset ? preset.label.toLowerCase() : filters.rangeLabel} needs attention.</div>
                      <button type="button" onClick={() => navigate({ state: "" })} className="mt-3 text-[13.5px] font-medium text-clay-text hover:underline">Show all notes</button>
                    </>) : filtered ? (<>
                      <div className="text-[15px] font-medium text-[#1A1816]">No notes match these filters</div>
                      <button type="button" onClick={() => { setQ(""); if (filters.service || filters.staff || filters.state) navigate({ service: "", staff: "", state: "" }); }} className="mt-3 text-[13.5px] font-medium text-clay-text hover:underline">Clear filters</button>
                    </>) : (<>
                      <div className="text-[15px] font-medium text-[#1A1816]">No sessions in {preset ? preset.label.toLowerCase() : filters.rangeLabel}</div>
                      {preset?.key === "current" && <button type="button" onClick={() => navigate({ rangeParam: presets.find((p) => p.key === "last")!.param })} className="mt-3 text-[13.5px] font-medium text-clay-text hover:underline">Show last pay period</button>}
                    </>)}
                  </td></tr>
                ) : shown.map((r) => {
                  const on = r.id === openId;
                  const end = r.clockOutIso ? clock(r.clockOutIso) : null;
                  return (
                    <tr key={r.id} id={`note-row-${r.id}`} aria-selected={on} onClick={() => setOpen(r.id)} onMouseEnter={() => { if (r.status === "completed") prefetchNoteBytes(r.id); }}
                      className={cx("group cursor-pointer border-b align-middle transition-colors last:border-0", LINE, on ? "bg-[#eef7fb]" : picked.has(r.id) ? "bg-[#F6F6F7]" : "hover:bg-[#fafaf8]")}>
                      <td className="w-10 py-3 pl-4 pr-0 [overflow:visible] [text-overflow:clip]" onClick={(e) => e.stopPropagation()}>
                        <input type="checkbox" aria-label={`Select ${r.client}, ${day(r.clockInIso)}`} checked={picked.has(r.id)} onChange={() => toggle(r.id)} className="size-3.5 accent-primary" />
                      </td>
                      <td className="whitespace-nowrap px-3 py-3">
                        <button type="button" onClick={(e) => { e.stopPropagation(); setOpen(r.id); }} className="text-left text-[14px] font-semibold text-[#1A1816] focus-visible:underline focus-visible:outline-none">{day(r.clockInIso)}</button>
                        <div className={cx("text-[12.5px] text-[#68625A]", MONO)}>{clock(r.clockInIso)}{end ? ` – ${end}` : " – open"}</div>
                      </td>
                      <td className={cx("whitespace-nowrap px-3 py-3")}>
                        <div className="truncate text-[14px] font-semibold text-[#1A1816]">{r.client}</div>
                        {r.pmi && <div className={cx("text-[12.5px] text-[#68625A]", IDENT)}>PMI {r.pmi}</div>}
                      </td>
                      <td className={cx("whitespace-nowrap px-3 py-3 text-[14px] text-[#1A1816]")}>{r.staff}</td>
                      <td className={cx("whitespace-nowrap px-3 py-3 text-[14px] text-[#1A1816]")} title={`${r.serviceLabel} (${r.serviceKey})`}>{shortService(r.serviceLabel)}</td>
                      <td className="w-[30%] max-w-0 px-3 py-3"><div className="truncate text-[13.5px] text-[#4b5563]" title={r.preview || undefined}>{r.preview || <span className={QUIET}>No note yet</span>}</div></td>
                      <td className={cx("whitespace-nowrap px-3 py-3 text-right text-[13.5px] text-[#1A1816]", MONO)}>{r.minutes == null ? <span className="text-clay-text">open</span> : hrs(r.minutes)}</td>
                      <td className="whitespace-nowrap px-3 py-3"><FlagCell kind="sig" flag={signatureFlag(r)} /></td>
                      <td className="whitespace-nowrap px-3 py-3"><FlagCell kind="evv" flag={evvFlag(r)} /></td>
                      <td className="whitespace-nowrap px-3 py-3 text-right"><span className="text-[13px] font-medium text-clay-text opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">Open note →</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className={cx("flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t py-2.5 pl-4 pr-4 text-[13px] text-[#68625A] md:pr-24", LINE, WARM)}>
            <span>
              <>Showing <span className="font-semibold text-[#1A1816]">{shown.length}</span> notes ({filters.rangeLabel})  |  <span className={cx("font-semibold text-[#1A1816]", MONO)}>{hrs(totalMin)}</span> <span className={MONO}>({totalUnits} units)</span></>
            </span>
            <span className="hidden md:inline">Click any row to open the note full screen  |  Check rows to batch export or return</span>
          </div>
        </div>

        <FullScreenNoteReader rows={shown} openId={openId} canReturn={canReturn} backLabel="Notes" onSelect={(id) => { setOpen(id); document.getElementById(`note-row-${id}`)?.scrollIntoView({ block: "nearest" }); }} onClose={() => setOpen(null)} onReturned={() => router.refresh()} />
      </div>
    </div>
  );
}

/** A facet: "Service: All ▾", one choice, a tick on the chosen value. */
function Facet({ label, value, options, onChange }: { label: string; value: string; options: { value: string; label: string }[]; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const chosen = options.find((o) => o.value === value)?.label;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<button type="button" aria-label={`${label}: ${chosen ?? "All"}`} className={cx("inline-flex h-9 max-w-[260px] shrink-0 items-center gap-1 rounded-lg border bg-white px-3 text-[13.5px] hover:bg-[#F6F6F7]", LINE, chosen && "border-[#cfcbc2]")} />}>
        <span className="text-[#68625A]">{label}:</span>
        <span className="truncate font-medium text-[#1A1816]">{chosen ?? "All"}</span>
        <ChevronDown aria-hidden className="size-3.5 shrink-0 text-[#8C857D]" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto min-w-56 max-w-80 gap-0 p-1">
        <div className="max-h-72 overflow-y-auto">
          {[{ value: "", label: "All" }, ...options].map((o) => (
            <button key={o.value || "all"} type="button" onClick={() => { setOpen(false); if (o.value !== value) onChange(o.value); }}
              className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-[13.5px] text-[#1A1816] hover:bg-[#F6F6F7]">
              <Check aria-hidden className={cx("size-3.5 shrink-0", o.value === value ? "text-clay-text" : "invisible")} />
              <span className="min-w-0 flex-1 truncate">{o.label}</span>
            </button>
          ))}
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
