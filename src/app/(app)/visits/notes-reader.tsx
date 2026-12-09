"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { CalendarDays, ChevronDown, Loader2, Minus, Plus } from "lucide-react";
import { toast } from "sonner";
import { DateInput } from "@/components/date-input";
import { DownloadButton } from "@/components/download-button";
import { FilterMenu } from "@/components/filter-menu";
import { cx } from "@/components/kit";
import { getNoteBytes, prefetchNoteBytes } from "@/components/note-bytes";
import { PdfPages } from "@/components/pdf-pages";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { returnNote } from "./record-actions";

/**
 * The office Notes reader (Dec 9, 2026, the user's mockup): one filter bar with no search (date
 * frame, service, caregiver, and an All / Unsigned / Returned segment counted in that scope), then
 * a list of notes grouped by pay period on the left and the finished Daily Service Note on the
 * right. Clicking a row shows its PDF at once; ↑ and ↓ step through the list. The list's footer
 * totals what matches. Selection lives in `?open=`, which only touches the URL.
 */

export interface ReaderRow {
  id: string;
  client: string;
  personId: string;
  when: string;          // "Mon Dec 8, 8:00a–12:00p"
  dateLabel: string;     // "Mon Dec 8, 2026"
  service: string;       // short name
  staff: string;
  minutes: number | null;
  units: number;
  standing: "signed" | "unsigned" | "returned" | "in_progress" | "void";
  evv: string;
  period: string;        // pay period label the row falls in
}

export interface ReaderFilters { service: string; staff: string; state: string; rangeParam: string; rangeLabel: string; from: string; to: string }

const SOFT = "bg-[#f8fafc]";
const STANDING: Record<ReaderRow["standing"], { label: string; dot: string; text: string }> = {
  signed: { label: "Signed", dot: "bg-ok", text: "text-ok" },
  unsigned: { label: "Unsigned", dot: "bg-warn", text: "text-warn" },
  returned: { label: "Returned", dot: "bg-danger", text: "text-danger" },
  in_progress: { label: "In progress", dot: "bg-primary", text: "text-primary" },
  void: { label: "Void", dot: "bg-gray-400", text: "text-muted-foreground" },
};
const EVV: Record<string, string> = { accepted: "EVV accepted", exported: "EVV sent", pending: "EVV pending", rejected: "EVV rejected" };
const hrs = (m: number) => `${(m / 60).toFixed(1)} h`;
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3];

export function NotesReader({ rows, filters, counts, services, staff, presets, totals, canReturn }: {
  rows: ReaderRow[];
  filters: ReaderFilters;
  counts: { all: number; unsigned: number; returned: number };
  services: { value: string; label: string }[];
  staff: { value: string; label: string }[];
  presets: { label: string; param: string; hint: string }[];
  totals: { notes: number; minutes: number; units: number };
  canReturn: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const wanted = params.get("open");
  const selected = rows.find((r) => r.id === wanted) ?? rows[0] ?? null;
  const at = selected ? rows.indexOf(selected) : -1;
  const [zoom, setZoom] = useState(1);
  const [loaded, setLoaded] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const navigate = (patch: Partial<{ service: string; staff: string; state: string; rangeParam: string }>) => {
    const next = { ...filters, ...patch };
    const p = new URLSearchParams(next.rangeParam);
    if (next.service) p.set("service", next.service);
    if (next.staff) p.set("staff", next.staff);
    if (next.state) p.set("state", next.state);
    router.push(`${pathname}?${p}`);
  };
  const select = (id: string) => {
    const p = new URLSearchParams(params.toString());
    p.set("open", id);
    window.history.replaceState(null, "", `${pathname}?${p}`);
  };

  // ↑ / ↓ step through the list, wherever focus is, unless someone is typing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      const n = rows[at + (e.key === "ArrowDown" ? 1 : -1)];
      if (!n) return;
      e.preventDefault();
      select(n.id);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- select reads the current params on each call
  }, [rows, at]);

  // Keep the chosen row in view, and fetch its neighbours so a step is instant.
  useEffect(() => {
    if (!selected) return;
    listRef.current?.querySelector<HTMLElement>(`[data-row="${selected.id}"]`)?.scrollIntoView({ block: "nearest" });
    for (const k of [1, -1, 2]) { const n = rows[at + k]; if (n) prefetchNoteBytes(n.id); }
  }, [selected, rows, at]);

  const groups = useMemo(() => {
    const out: { period: string; rows: ReaderRow[] }[] = [];
    for (const r of rows) {
      const last = out[out.length - 1];
      if (last && last.period === r.period) last.rows.push(r);
      else out.push({ period: r.period, rows: [r] });
    }
    return out;
  }, [rows]);

  const zoomStep = (dir: 1 | -1) => setZoom((z) => { const i = ZOOMS.findIndex((x) => x >= z - 1e-6); return ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, (i < 0 ? ZOOMS.length - 1 : i) + dir))]; });
  const recordHref = selected ? `${pathname}?${new URLSearchParams({ ...Object.fromEntries(params.entries()), visit: selected.id })}` : "#";
  const seg = (on: boolean) => cx("flex h-8 items-center gap-2 rounded-md px-3 text-[14.5px] font-medium", on ? "bg-card text-text-strong shadow-sm" : "text-muted-foreground hover:text-text-strong");

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="mb-4 flex flex-wrap items-center gap-2.5">
        <DateFrame filters={filters} presets={presets} onApply={(rangeParam) => navigate({ rangeParam })} />
        <FilterMenu aria-label="Service" icon={<span className="text-muted-foreground">Service:</span>} value={filters.service} onChange={(service) => navigate({ service })} className={cx("h-10 border-transparent", SOFT)} options={[{ value: "", label: "All services" }, ...services]} />
        <FilterMenu aria-label="Caregiver" icon={<span className="text-muted-foreground">Caregiver:</span>} value={filters.staff} onChange={(staffId) => navigate({ staff: staffId })} className={cx("h-10 border-transparent", SOFT)} options={[{ value: "", label: "All caregivers" }, ...staff]} />
        <div className={cx("ml-auto flex h-10 items-center rounded-lg p-1", SOFT)} role="group" aria-label="Status">
          {([["", "All", counts.all], ["unsigned", "Unsigned", counts.unsigned], ["returned", "Returned", counts.returned]] as const).map(([v, label, n]) => (
            <button key={v || "all"} type="button" aria-pressed={filters.state === v} onClick={() => navigate({ state: v })} className={seg(filters.state === v)}>
              {label}<span className={cx("tabular-nums", v === "unsigned" && n ? "text-warn" : v === "returned" && n ? "text-danger" : "text-muted-foreground")}>{n}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="grid min-h-[560px] flex-1 gap-5 lg:min-h-0 lg:grid-cols-[328px_minmax(0,1fr)]">
        {/* The list: no borders, no rules; the selected row carries the soft tint and a 3px bar. */}
        <div className="flex min-h-0 flex-col">
          <div className="flex items-baseline justify-between px-3 pb-2 text-[13.5px] text-muted-foreground">
            <span className="font-medium">{filters.rangeLabel}</span>
            <span className="font-[family-name:var(--font-plex-mono)] [font-variant-numeric:tabular-nums]">Showing {rows.length} of {counts.all}</span>
          </div>
          <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto pr-1" role="listbox" aria-label="Notes" aria-activedescendant={selected ? `note-${selected.id}` : undefined}>
            {rows.length === 0 && <p className="px-3 py-10 text-center text-[14.5px] text-muted-foreground">No notes match these filters.</p>}
            {groups.map((g) => (
              <section key={g.period} className="mb-3">
                {groups.length > 1 && <div className="sticky top-0 z-[1] flex items-baseline justify-between bg-page px-3 pb-1.5 pt-1 text-[13.5px] text-muted-foreground">
                  <span className="font-medium">{g.period}</span>
                  <span className="tabular-nums">{g.rows.length} note{g.rows.length === 1 ? "" : "s"}</span>
                </div>}
                {g.rows.map((r) => {
                  const on = r.id === selected?.id;
                  const st = STANDING[r.standing];
                  return (
                    <button
                      key={r.id}
                      type="button"
                      data-row={r.id}
                      id={`note-${r.id}`}
                      role="option"
                      aria-selected={on}
                      onClick={() => select(r.id)}
                      onMouseEnter={() => prefetchNoteBytes(r.id)}
                      className={cx("block w-full rounded-lg px-3 py-2.5 text-left transition-colors", on ? "bg-[#eff9fc] shadow-[inset_3px_0_0_#0098c0]" : "hover:bg-[#f8fafc]")}
                    >
                      <span className="flex items-baseline gap-2">
                        <span className="min-w-0 flex-1 truncate text-[15.5px] font-semibold text-text-strong">{r.client}</span>
                        <span className={cx("flex shrink-0 items-center gap-1.5 text-[14px] font-medium", st.text)}><span aria-hidden className={cx("size-1.5 rounded-full", st.dot)} />{st.label}</span>
                      </span>
                      <span className="mt-0.5 block text-[14.5px] text-text">{r.when}</span>
                      <span className="mt-0.5 flex items-baseline gap-2 text-[14px] text-muted-foreground">
                        <span className="min-w-0 flex-1 truncate">{r.service} — {r.staff}</span>
                        <span className="shrink-0 font-[family-name:var(--font-plex-mono)] text-[13.5px]">{r.minutes == null ? "open" : hrs(r.minutes)}</span>
                      </span>
                    </button>
                  );
                })}
              </section>
            ))}
          </div>
          <div className="flex items-baseline justify-between border-t border-line-soft px-3 pb-1 pt-3 text-[14.5px]">
            <span className="text-muted-foreground"><span className="font-semibold text-text-strong">{totals.notes}</span> note{totals.notes === 1 ? "" : "s"}, <span className="font-semibold text-text-strong">{hrs(totals.minutes)}</span></span>
            <span className="font-[family-name:var(--font-plex-mono)] text-[14px] text-muted-foreground">{totals.units} units</span>
          </div>
        </div>

        {/* The note itself, as it prints. */}
        <div className={cx("flex min-h-0 flex-col overflow-hidden rounded-xl", SOFT)}>
          {selected ? (
            <>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line-soft bg-card px-4 py-2.5">
                <span className="text-[16px] font-semibold text-text-strong">{selected.client}</span>
                <span className="text-[14.5px] text-muted-foreground">{selected.dateLabel}</span>
                <span className={cx("text-[14px] font-medium", STANDING[selected.standing].text)}>{STANDING[selected.standing].label}</span>
                <span className={cx("text-[14px]", selected.evv === "accepted" ? "text-ok" : selected.evv === "rejected" ? "text-danger" : "text-muted-foreground")}>{EVV[selected.evv] ?? selected.evv}</span>
                <span className="ml-auto flex items-center gap-2">
                  <span className="inline-flex h-9 items-center overflow-hidden rounded-lg border border-line text-[14px]" role="group" aria-label="Zoom">
                    <button type="button" onClick={() => zoomStep(-1)} disabled={zoom <= 0.5} aria-label="Zoom out" className="flex h-full w-8 items-center justify-center hover:bg-hover disabled:opacity-40"><Minus className="size-3.5" /></button>
                    <button type="button" onClick={() => setZoom(1)} title="Reset zoom" className="h-full min-w-[54px] border-x border-line font-[family-name:var(--font-plex-mono)] text-[13.5px] hover:bg-hover">{Math.round(zoom * 100)}%</button>
                    <button type="button" onClick={() => zoomStep(1)} disabled={zoom >= 3} aria-label="Zoom in" className="flex h-full w-8 items-center justify-center hover:bg-hover disabled:opacity-40"><Plus className="size-3.5" /></button>
                  </span>
                  {canReturn && selected.standing !== "returned" && selected.standing !== "void" && <ReturnNote visitId={selected.id} onDone={() => router.refresh()} />}
                  <Link href={recordHref} scroll={false} className="inline-flex h-9 items-center rounded-lg border border-line bg-card px-3 text-[14px] font-medium hover:bg-hover">Open record</Link>
                  <DownloadButton href={`/visits/${selected.id}/note.pdf`} className="h-9 px-3 text-[14px]">Download PDF</DownloadButton>
                </span>
              </div>
              <div className="relative min-h-0 flex-1" onWheel={(e) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); zoomStep(e.deltaY < 0 ? 1 : -1); } }}>
                {loaded !== selected.id && <div className="absolute inset-0 z-[1] flex items-center justify-center gap-2 text-[14px] text-muted-foreground"><Loader2 className="size-4 animate-spin" aria-hidden />Preparing the note</div>}
                <PdfPages key={selected.id} src={`/visits/${selected.id}/note.pdf`} bytes={() => getNoteBytes(selected.id)} fit="width" zoom={zoom} onFirstPage={() => setLoaded(selected.id)} />
              </div>
            </>
          ) : (
            <div className="flex flex-1 items-center justify-center p-10 text-[14.5px] text-muted-foreground">Pick a note on the left to read it here.</div>
          )}
        </div>
      </div>
    </div>
  );
}

/** "Date frame": the pay-period presets and Last 30 days, or a start and end date. */
function DateFrame({ filters, presets, onApply }: { filters: ReaderFilters; presets: { label: string; param: string; hint: string }[]; onApply: (param: string) => void }) {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(filters.from);
  const [to, setTo] = useState(filters.to);
  const active = presets.find((p) => p.param === filters.rangeParam);
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (o) { setFrom(filters.from); setTo(filters.to); } }}>
      <PopoverTrigger render={<button type="button" className={cx("flex h-10 items-center gap-2 rounded-lg px-3 text-[14.5px] text-text hover:bg-hover", SOFT)} />}>
        <CalendarDays className="size-4 text-muted-foreground" />
        <span className="text-muted-foreground">Date frame:</span>
        <span className="font-semibold text-text-strong">{filters.rangeLabel}</span>
        <span className="text-[13.5px] font-medium text-primary">{active?.label ?? "Custom"}</span>
        <ChevronDown className="size-3.5 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[340px] p-2">
        {presets.map((p) => (
          <button key={p.param} type="button" onClick={() => { setOpen(false); onApply(p.param); }} className={cx("flex w-full items-baseline justify-between rounded-md px-3 py-2 text-left text-[14.5px] hover:bg-hover", p.param === filters.rangeParam && "bg-primary-soft text-primary")}>
            <span className="font-medium">{p.label}</span>
            <span className="text-[13px] text-muted-foreground">{p.hint}</span>
          </button>
        ))}
        <div className="mt-2 border-t border-line-soft px-1 pt-3">
          <div className="mb-2 text-[13.5px] font-medium text-muted-foreground">Custom dates</div>
          <div className="grid grid-cols-2 gap-2">
            <label className="grid gap-1 text-[13px] text-muted-foreground">Start date<DateInput value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Start date" /></label>
            <label className="grid gap-1 text-[13px] text-muted-foreground">End date<DateInput value={to} onChange={(e) => setTo(e.target.value)} aria-label="End date" /></label>
          </div>
          <button type="button" disabled={!from || !to || from > to} onClick={() => { setOpen(false); onApply(`from=${from}&to=${to}`); }} className="mt-3 h-9 w-full rounded-lg bg-primary text-[14px] font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50">Apply dates</button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** Return note: one line on what needs fixing, then the note goes back to the caregiver. */
function ReturnNote({ visitId, onDone }: { visitId: string; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [pending, start] = useTransition();
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<button type="button" className="inline-flex h-9 items-center rounded-lg border border-line bg-card px-3 text-[14px] font-medium hover:bg-hover" />}>Return note</PopoverTrigger>
      <PopoverContent align="end" className="w-[320px] p-3">
        <label className="grid gap-1.5 text-[14px] font-medium text-text-strong">
          What needs fixing?
          <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} className="rounded-lg border border-line bg-card px-3 py-2 text-[14px] font-normal outline-none focus:border-primary" placeholder="The caregiver sees this when they reopen the note" />
        </label>
        <button
          type="button"
          disabled={pending || reason.trim().length < 3}
          onClick={() => start(async () => {
            const r = await returnNote(visitId, reason);
            if (r.errors || (r.message && !/Returned/.test(r.message))) toast.error(r.message ?? "Could not return the note.");
            else { toast.success(r.message ?? "Returned."); setOpen(false); setReason(""); onDone(); }
          })}
          className="mt-2.5 h-9 w-full rounded-lg bg-primary text-[14px] font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
        >
          {pending ? "Returning" : "Return to caregiver"}
        </button>
      </PopoverContent>
    </Popover>
  );
}
