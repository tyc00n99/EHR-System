"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CalendarDays, Check, ChevronDown, Search, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cx } from "@/components/kit";
import type { VisitFilters, VisitRow } from "../../visits/visits-table";
import { DateRangePill, type DatePreset, type PillOption } from "@/components/filter-pill";
import type { VisitDetail } from "@/lib/visit-table";
import type { SessionPeriod } from "@/lib/session-table";
import { returnNote } from "../../visits/record-actions";

/**
 * The client Sessions tab (Dec 9, 2026, user's spec): a flat audit table grouped by pay period, a
 * one-row toolbar, a selection bar that only appears when something is ticked, and a 410px
 * inspection sheet on the right that opens on a row and steps with ↑ ↓. Figures are IBM Plex Mono;
 * everything else is the app's Geist.
 */

const MONO = "font-[family-name:var(--font-plex-mono)] tabular-nums";
const LINE = "border-[#e2e8f0]";
const TZ = "America/Chicago";

/** "Individualized Home Support(s)" → IHS, with → w/, without → w/o (user's naming rule). */
export function shortService(label: string) {
  return label
    .replace(/individuali[sz]ed home supports?/gi, "IHS")
    .replace(/\bwithout\b/gi, "w/o")
    .replace(/\bwith\b/gi, "w/")
    .replace(/\s+services$/i, "");
}

const part = (d: Date, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: TZ, ...o }).format(d);
const clock = (iso: string) => part(new Date(iso), { hour: "numeric", minute: "2-digit" }).replace(/\s?([AP])M$/i, (_, a: string) => a.toLowerCase());
const dayLabel = (iso: string) => `${part(new Date(iso), { weekday: "short" })} ${part(new Date(iso), { month: "short", day: "numeric" })}`;
const longDay = (iso: string) => `${part(new Date(iso), { weekday: "short" })} ${part(new Date(iso), { month: "short", day: "numeric", year: "numeric" })}`;
const stamp = (iso: string) => `${part(new Date(iso), { month: "short", day: "numeric", year: "numeric" })} · ${clock(iso)}`;
const hours = (min: number) => `${(min / 60).toFixed(1)}h`;
const hoursSp = (min: number) => `${(min / 60).toFixed(1)} h`;

function metres(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371000, toRad = (x: number) => (x * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat), dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

type Tone = "ok" | "warn" | "muted" | "accent" | "danger";
const DOT: Record<Tone, string> = { ok: "bg-[#10b981]", warn: "bg-[#b45309]", muted: "bg-[#cbd5e1]", accent: "bg-[#0098c0]", danger: "bg-[#dc2626]" };
const INK: Record<Tone, string> = { ok: "text-[#334155]", warn: "text-[#b45309]", muted: "text-[#64748b]", accent: "text-[#334155]", danger: "text-[#b91c1c]" };

function Status({ tone, children, signed }: { tone: Tone; children: React.ReactNode; signed?: boolean }) {
  return (
    <span className={cx("inline-flex items-center gap-1.5 whitespace-nowrap text-[13.5px]", signed ? "text-[#047857]" : INK[tone])}>
      <span aria-hidden className={cx("size-1.5 shrink-0 rounded-full", signed ? "bg-[#047857]" : DOT[tone])} />{children}
    </span>
  );
}

function signature(r: VisitRow): { tone: Tone; label: string; signed?: boolean } {
  if (r.status === "void") return { tone: "muted", label: "Void" };
  if (r.status === "in_progress") return { tone: "accent", label: "In progress" };
  return r.signed ? { tone: "ok", label: "Signed", signed: true } : { tone: "warn", label: "Unsigned" };
}
const EVV: Record<VisitRow["evv"], { tone: Tone; label: string }> = {
  accepted: { tone: "ok", label: "Accepted" }, pending: { tone: "muted", label: "Pending" }, exported: { tone: "accent", label: "Sent" }, rejected: { tone: "danger", label: "Rejected" },
};

/** A restrained toolbar menu: hairline button, a list with ticks and counts. */
function Menu({ label, value, options, onChange, single }: { label: string; value: string[]; options: PillOption[]; onChange: (v: string[]) => void; single?: boolean }) {
  const [open, setOpen] = useState(false);
  const chosen = options.filter((o) => value.includes(o.value)).map((o) => o.label);
  const shown = chosen.length === 0 ? null : chosen.length === 1 ? chosen[0] : `${chosen.length}`;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<button type="button" aria-label={`${label}: ${chosen.join(", ") || "any"}`} className={cx("inline-flex h-8 max-w-[240px] shrink-0 items-center gap-1 rounded-md border bg-white px-2.5 text-[13.5px] text-[#334155] transition-colors hover:bg-[#f8fafc]", LINE, (open || shown) && "border-[#cbd5e1]")} />}>
        <span className="text-[#64748b]">{label}{shown ? ":" : ""}</span>
        {shown && <span className="truncate font-medium text-[#0f172a]">{shown}</span>}
        <ChevronDown aria-hidden className="size-3.5 shrink-0 text-[#94a3b8]" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto min-w-56 max-w-80 gap-0 p-1">
        <div className="max-h-72 overflow-y-auto">
          {options.map((o) => {
            const on = value.includes(o.value);
            return (
              <button key={o.value} type="button" onClick={() => { if (single) { onChange(on ? [] : [o.value]); setOpen(false); } else onChange(on ? value.filter((x) => x !== o.value) : [...value, o.value]); }}
                className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-[13.5px] text-[#334155] hover:bg-[#f1f5f9]">
                <Check aria-hidden className={cx("size-3.5 shrink-0", on ? "text-[#0098c0]" : "invisible")} />
                <span className="min-w-0 flex-1 truncate">{o.label}</span>
                {o.hint && <span className={cx("shrink-0 text-[12.5px] text-[#94a3b8]", MONO)}>{o.hint}</span>}
                {o.count != null && <span className={cx("shrink-0 text-[12.5px] text-[#94a3b8]", MONO)}>{o.count}</span>}
              </button>
            );
          })}
          {value.length > 0 && !single && <button type="button" onClick={() => onChange([])} className="mt-1 w-full border-t border-[#eef2f6] px-2.5 pb-1 pt-2 text-left text-[13px] text-[#64748b] hover:text-[#0f172a]">Clear</button>}
        </div>
      </PopoverContent>
    </Popover>
  );
}

const STATES: PillOption[] = [{ value: "unsigned", label: "Unsigned" }, { value: "returned", label: "Returned" }, { value: "manual", label: "Manual entries" }, { value: "open", label: "In progress" }];

const RANGE_FMT = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
function fmtRange(from: string, to: string, preset: string | null) {
  if (preset === "all") return `through ${RANGE_FMT.format(new Date(`${to}T12:00:00Z`))}`;
  const a = RANGE_FMT.format(new Date(`${from}T12:00:00Z`)), b = RANGE_FMT.format(new Date(`${to}T12:00:00Z`));
  return from === to ? a : `${a} – ${b}`;
}

export function SessionsTab({ personId, clientFirst, rows, details, periodOf, filters, options, presets, preset, unsignedAny, homes, canCsv, error }: {
  personId: string;
  clientFirst: string;
  rows: VisitRow[];
  details: Record<string, VisitDetail>;
  periodOf: Record<string, SessionPeriod>;
  filters: VisitFilters;
  options: { staff: PillOption[]; services: PillOption[] };
  presets: (DatePreset & { key: string })[];
  preset: string | null;
  unsignedAny: number;
  homes: { lat: number; lng: number }[];
  canCsv: boolean;
  error?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [openId, setOpenId] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);

  const navigate = (patch: Partial<{ staff: string[]; service: string[]; state: string; rangeParam: string }>) => {
    const next = { ...filters, ...patch };
    const p = new URLSearchParams(next.rangeParam);
    p.set("tab", "notes");
    if (next.staff.length) p.set("staff", next.staff.join(","));
    if (next.service.length) p.set("service", next.service.join(","));
    if (next.state) p.set("state", next.state);
    setPicked(new Set());
    startTransition(() => router.push(`/clients/${personId}?${p}`, { scroll: false }));
  };

  // Newest first; the search box narrows what is already loaded (caregiver, service, code, note text).
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const sorted = [...rows].sort((a, b) => b.clockInIso.localeCompare(a.clockInIso));
    if (!needle) return sorted;
    return sorted.filter((r) => [r.staff, shortService(r.serviceLabel), r.serviceLabel, r.serviceKey, dayLabel(r.clockInIso), details[r.id]?.note ?? ""].join(" ").toLowerCase().includes(needle));
  }, [rows, q, details]);

  const groups = useMemo(() => {
    const out: { period: SessionPeriod; rows: VisitRow[] }[] = [];
    for (const r of shown) {
      const p = periodOf[r.id];
      const last = out[out.length - 1];
      if (last && last.period.key === p.key) last.rows.push(r); else out.push({ period: p, rows: [r] });
    }
    return out;
  }, [shown, periodOf]);

  const open = openId ? rows.find((r) => r.id === openId) ?? null : null;
  const step = useCallback((dir: 1 | -1) => {
    if (!openId) return;
    const i = shown.findIndex((r) => r.id === openId);
    const next = shown[i + dir];
    if (next) { setOpenId(next.id); document.getElementById(`session-${next.id}`)?.scrollIntoView({ block: "nearest" }); }
  }, [openId, shown]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
      if (e.key === "/" && !typing && !e.metaKey && !e.ctrlKey) { e.preventDefault(); search.current?.focus(); return; }
      if (typing) { if (e.key === "Escape" && t === search.current) search.current?.blur(); return; }
      if (e.key === "Escape" && openId) { setOpenId(null); return; }
      if (openId && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); step(e.key === "ArrowDown" ? 1 : -1); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openId, step]);

  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allOn = shown.length > 0 && shown.every((r) => picked.has(r.id));
  const sel = rows.filter((r) => picked.has(r.id));
  const selMin = sel.reduce((n, r) => n + (r.minutes ?? 0), 0);
  const selUnits = sel.reduce((n, r) => n + (r.status === "completed" ? r.units : 0), 0);
  const ids = sel.map((r) => r.id).join(",");
  const presetLabel = presets.find((p) => p.key === preset)?.label ?? filters.rangeLabel;
  const filtered = Boolean(filters.staff.length || filters.service.length || filters.state || q.trim());
  const split = Boolean(open);
  const colCount = split ? 7 : 8;

  return (
    <div className="rounded-2xl bg-[#f8fafc] p-3 sm:p-4">
      {/* Toolbar: one row, wraps only on narrow screens. */}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <DateRangePill
          label={presetLabel}
          presets={presets}
          current={{ param: filters.rangeParam, from: filters.from, to: filters.to }}
          onApply={(param) => navigate({ rangeParam: param })}
          triggerClassName={cx("inline-flex h-8 items-center gap-2 rounded-md border bg-white px-2.5 text-[13.5px] text-[#0f172a] hover:bg-[#f8fafc]", LINE)}
          trigger={<>
            <CalendarDays size={15} aria-hidden className="shrink-0 text-[#64748b]" />
            <span className="font-medium">{preset ? presets.find((p) => p.key === preset)!.label : "Custom"}</span>
            <span className={cx("hidden text-[12.5px] text-[#64748b] sm:inline", MONO)}>{fmtRange(filters.from, filters.to, preset)}</span>
            <ChevronDown size={14} aria-hidden className="shrink-0 text-[#94a3b8]" />
          </>}
        />
        <button type="button" aria-pressed={filters.state === "unsigned"} onClick={() => navigate({ state: filters.state === "unsigned" ? "" : "unsigned" })}
          className={cx("inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-[13.5px] transition-colors", filters.state === "unsigned" ? "border-[#b45309]/40 bg-[#fffbeb] text-[#b45309]" : cx(LINE, "bg-white text-[#334155] hover:bg-[#f8fafc]"))}>
          <span aria-hidden className={cx("size-1.5 rounded-full", unsignedAny ? "bg-[#b45309]" : "bg-[#cbd5e1]")} />Unsigned <span className={MONO}>({unsignedAny})</span>
        </button>
        {options.staff.length > 0 && <Menu label="Caregiver" value={filters.staff} options={options.staff} onChange={(v) => navigate({ staff: v })} />}
        {options.services.length > 0 && <Menu label="Service" value={filters.service} options={options.services.map((o) => ({ ...o, label: shortService(o.label) }))} onChange={(v) => navigate({ service: v })} />}
        <Menu label="Status" value={filters.state ? [filters.state] : []} single options={STATES} onChange={(v) => navigate({ state: v[0] ?? "" })} />
        <label className={cx("relative ml-auto flex h-8 w-full items-center rounded-md border bg-white sm:w-64", LINE, "focus-within:border-[#0098c0] focus-within:ring-2 focus-within:ring-[#0098c0]/15")}>
          <Search aria-hidden className="ml-2.5 size-3.5 shrink-0 text-[#94a3b8]" />
          <input ref={search} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter notes…" aria-label="Filter notes" className="own-focus h-full min-w-0 flex-1 bg-transparent px-2 text-[13.5px] text-[#0f172a] outline-none placeholder:text-[#94a3b8]" />
          {q ? <button type="button" onClick={() => setQ("")} aria-label="Clear filter" className="mr-1.5 rounded p-0.5 text-[#94a3b8] hover:text-[#334155]"><X className="size-3.5" /></button>
            : <kbd className={cx("mr-2 rounded border px-1.5 text-[11.5px] leading-[18px] text-[#64748b]", LINE, MONO)}>/</kbd>}
        </label>
      </div>

      {/* Selection bar: only while something is ticked. */}
      {sel.length > 0 && (
        <div className={cx("mb-3 flex h-9 items-center gap-2 rounded-md border bg-white pl-3 pr-1.5", LINE)}>
          <span className={cx("min-w-0 flex-1 truncate text-[13px] text-[#334155]", MONO)}><span className="font-medium text-[#0098c0]">{sel.length} selected</span> · {hoursSp(selMin)} · {selUnits} units</span>
          <a href={`/clients/${personId}/notes.pdf?ids=${ids}`} className={cx("inline-flex h-7 items-center rounded border px-2.5 text-[13px] text-[#334155] hover:bg-[#f8fafc]", LINE)}>Export PDF</a>
          {canCsv && <a href={`/reports/visits.csv?from=${filters.from}&to=${filters.to}&ids=${ids}`} className={cx("inline-flex h-7 items-center rounded border px-2.5 text-[13px] text-[#334155] hover:bg-[#f8fafc]", LINE)}>Export CSV</a>}
          <button type="button" onClick={() => setPicked(new Set())} className="inline-flex h-7 items-center rounded px-2.5 text-[13px] text-[#64748b] hover:bg-[#f1f5f9] hover:text-[#0f172a]">Clear</button>
        </div>
      )}

      <div className="flex items-start gap-4">
        <div className={cx("min-w-0 flex-1 overflow-x-auto rounded-lg border bg-white", LINE)}>
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className={cx("border-b text-[12px] font-medium uppercase tracking-[0.04em] text-[#64748b]", LINE)}>
                <th className="w-9 py-2.5 pl-3 pr-0 [overflow:visible] [text-overflow:clip]"><input type="checkbox" aria-label="Select all shown" checked={allOn} onChange={() => setPicked(allOn ? new Set() : new Set(shown.map((r) => r.id)))} className="size-3.5 accent-[#0098c0]" /></th>
                <th className="px-3 py-2.5 font-medium">Date &amp; time</th>
                <th className="px-3 py-2.5 font-medium">Caregiver</th>
                <th className="px-3 py-2.5 font-medium">Service</th>
                {!split && <th className="px-3 py-2.5 font-medium">Note</th>}
                <th className="px-3 py-2.5 text-right font-medium">Hours</th>
                <th className="px-3 py-2.5 font-medium">Signature</th>
                <th className="px-3 py-2.5 pr-4 font-medium">EVV</th>
              </tr>
            </thead>
            <tbody>
              {error ? (
                <tr><td colSpan={colCount} className="px-4 py-12 text-center"><div className="text-[14.5px] font-medium text-[#0f172a]">Sessions could not load</div><div className="mt-1 text-[13.5px] text-[#64748b]">{error}</div><button type="button" onClick={() => startTransition(() => router.refresh())} className={cx("mt-3 inline-flex h-8 items-center rounded-md border bg-white px-3 text-[13.5px] hover:bg-[#f8fafc]", LINE)}>Try again</button></td></tr>
              ) : pending ? (
                Array.from({ length: 6 }, (_, i) => (
                  <tr key={i} className="border-b border-[#eef2f6] last:border-0">
                    {Array.from({ length: colCount }, (_, j) => <td key={j} className="px-3 py-3.5"><div className={cx("h-3 animate-pulse rounded bg-[#eef2f6]", j === 0 ? "w-3.5" : j % 3 ? "w-24" : "w-16")} /></td>)}
                  </tr>
                ))
              ) : shown.length === 0 ? (
                <tr><td colSpan={colCount} className="px-4 py-14 text-center">
                  {filtered ? (<>
                    <div className="text-[14.5px] font-medium text-[#0f172a]">No notes match these filters</div>
                    <button type="button" onClick={() => { setQ(""); if (filters.staff.length || filters.service.length || filters.state) navigate({ staff: [], service: [], state: "" }); }} className="mt-2 text-[13.5px] font-medium text-[#0098c0] hover:underline">Clear filters</button>
                  </>) : (<>
                    <div className="text-[14.5px] font-medium text-[#0f172a]">No sessions in {preset ? presetLabel.charAt(0).toLowerCase() + presetLabel.slice(1) : fmtRange(filters.from, filters.to, null)}</div>
                    {preset !== "all" && <button type="button" onClick={() => navigate({ rangeParam: presets.find((p) => p.key === "all")!.param })} className="mt-2 text-[13.5px] font-medium text-[#0098c0] hover:underline">Show all time</button>}
                  </>)}
                </td></tr>
              ) : groups.map((g) => {
                const done = g.rows.filter((r) => r.status === "completed");
                const min = done.reduce((n, r) => n + (r.minutes ?? 0), 0), units = done.reduce((n, r) => n + r.units, 0);
                const unsigned = done.filter((r) => !r.signed).length;
                return [
                  <tr key={`p-${g.period.key}`} className="border-y border-[#e2e8f0] bg-[#f8fafc]">
                    <td colSpan={colCount} className="px-3 py-2">
                      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-0.5">
                        <span className="text-[13.5px]"><span className="font-medium text-[#0f172a]">{g.period.label}</span><span className="ml-2 text-[#64748b]">{g.period.tag}</span></span>
                        <span className={cx("text-[12.5px] text-[#64748b]", MONO)}>{g.rows.length} session{g.rows.length === 1 ? "" : "s"} · {hoursSp(min)} · {units}u · <span className={unsigned ? "text-[#b45309]" : undefined}>{unsigned} unsigned</span></span>
                      </div>
                    </td>
                  </tr>,
                  ...g.rows.map((r) => {
                    const on = r.id === openId, sig = signature(r), evv = EVV[r.evv];
                    const note = details[r.id]?.note;
                    return (
                      <tr key={r.id} id={`session-${r.id}`} onClick={() => setOpenId(on ? null : r.id)} aria-selected={on}
                        className={cx("cursor-pointer border-b border-[#eef2f6] align-top last:border-0 transition-colors", on ? "bg-[#f1f8fb] shadow-[inset_3px_0_0_#0098c0]" : picked.has(r.id) ? "bg-[#f8fafc]" : "hover:bg-[#f8fafc]")}>
                        <td className="w-9 py-3 pl-3 pr-0 [overflow:visible] [text-overflow:clip]" onClick={(e) => e.stopPropagation()}>
                          <input type="checkbox" aria-label={`Select ${dayLabel(r.clockInIso)}`} checked={picked.has(r.id)} onChange={() => toggle(r.id)} className="mt-0.5 size-3.5 accent-[#0098c0]" />
                        </td>
                        <td className="whitespace-nowrap px-3 py-3">
                          <button type="button" onClick={(e) => { e.stopPropagation(); setOpenId(on ? null : r.id); }} className="text-left text-[14px] font-medium text-[#0f172a] focus-visible:underline focus-visible:outline-none">{dayLabel(r.clockInIso)}</button>
                          <div className={cx("text-[12.5px] text-[#64748b]", MONO)}>{clock(r.clockInIso)}{details[r.id]?.clockOutIso ? `–${clock(details[r.id].clockOutIso!)}` : ""}</div>
                        </td>
                        <td className={cx("px-3 py-3 text-[14px] text-[#0f172a]", split ? "max-w-[120px] truncate" : "whitespace-nowrap")}>{r.staff}</td>
                        <td className={cx("px-3 py-3", split ? "max-w-[190px]" : "max-w-[230px]")}>
                          <div className="truncate text-[14px] text-[#0f172a]" title={r.serviceLabel}>{shortService(r.serviceLabel)}</div>
                          <div className={cx("text-[12.5px] text-[#64748b]", MONO)}>{r.serviceKey}</div>
                        </td>
                        {!split && <td className="max-w-0 w-[32%] px-3 py-3"><div className="truncate text-[13.5px] text-[#475569]" title={note ?? undefined}>{note || <span className="text-[#94a3b8]">No note yet</span>}</div></td>}
                        <td className={cx("whitespace-nowrap px-3 py-3 text-right", MONO)}>
                          {r.minutes == null ? <span className="text-[13px] text-[#0098c0]">open</span> : (<><div className="text-[13.5px] text-[#0f172a]">{hours(r.minutes)}</div><div className="text-[12.5px] text-[#64748b]">{r.units} units</div></>)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-3"><Status tone={sig.tone} signed={sig.signed}>{sig.label}</Status>{r.returned && <div className="mt-0.5 text-[12.5px] text-[#b45309]">Returned</div>}{r.manual && <div className="mt-0.5 text-[12.5px] text-[#64748b]">Manual</div>}</td>
                        <td className="whitespace-nowrap px-3 py-3 pr-4"><Status tone={evv.tone}>{evv.label}</Status></td>
                      </tr>
                    );
                  }),
                ];
              })}
            </tbody>
          </table>
        </div>

        {open && <Sheet key={open.id} row={open} detail={details[open.id]} personId={personId} clientFirst={clientFirst} homes={homes} onClose={() => setOpenId(null)} />}
      </div>
    </div>
  );
}

function Sheet({ row, detail, personId, clientFirst, homes, onClose }: { row: VisitRow; detail?: VisitDetail; personId: string; clientFirst: string; homes: { lat: number; lng: number }[]; onClose: () => void }) {
  const router = useRouter();
  const [returning, setReturning] = useState(false);
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, startBusy] = useTransition();
  const sig = signature(row), evv = EVV[row.evv];
  const unsigned = row.status === "completed" && !row.signed;

  const gps = (() => {
    if (row.manual) return { tone: "warn" as Tone, text: "Entered manually" };
    const pt = detail?.inPoint;
    if (!pt) return { tone: "muted" as Tone, text: "Not captured" };
    if (!homes.length) return { tone: "muted" as Tone, text: `Captured${pt.accuracy ? ` (±${Math.round(pt.accuracy)}m)` : ""}` };
    const near = Math.min(...homes.map((h) => metres(pt, h)));
    return near <= 150 ? { tone: "ok" as Tone, text: `At residence (${Math.round(near)}m)` } : { tone: "warn" as Tone, text: `${near < 1000 ? `${Math.round(near)}m` : `${(near / 1609.34).toFixed(1)} mi`} from residence` };
  })();
  const clientSig = row.status !== "completed" ? { tone: "muted" as Tone, text: "After clock-out" }
    : detail?.clientSignedIso ? { tone: "ok" as Tone, text: `Signed ${stamp(detail.clientSignedIso)}` }
    : detail?.unsignedReason ? { tone: "warn" as Tone, text: `Not signed: ${detail.unsignedReason}` }
    : { tone: "warn" as Tone, text: `Awaiting ${clientFirst}'s code` };
  const sub = `${clock(row.clockInIso)}${detail?.clockOutIso ? ` – ${clock(detail.clockOutIso)}` : ""}${row.minutes != null ? ` · ${hoursSp(row.minutes)} · ${row.units} units` : " · in progress"}`;
  const visitHref = (() => { const p = new URLSearchParams(typeof window === "undefined" ? "" : window.location.search); p.set("tab", "notes"); p.set("visit", row.id); return `/clients/${personId}?${p}`; })();

  const send = () => startBusy(async () => {
    const r = await returnNote(row.id, reason);
    setMsg(r.message ?? null);
    if (r.message === "Returned to the caregiver.") { setReturning(false); setReason(""); router.refresh(); }
  });

  return (
    <aside aria-label="Note" className={cx(
      "fixed inset-y-0 right-0 z-50 flex w-full max-w-[410px] flex-col border-l bg-white shadow-[-8px_0_24px_rgba(15,23,42,.08)]",
      "lg:sticky lg:top-3 lg:z-auto lg:max-h-[calc(100vh-11rem)] lg:w-[410px] lg:shrink-0 lg:rounded-lg lg:border lg:shadow-none", LINE)}>
      <div className={cx("flex items-start gap-3 border-b px-4 py-3.5", LINE)}>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1"><span className="text-[15.5px] font-semibold text-[#0f172a]">{longDay(row.clockInIso)}</span><Status tone={sig.tone} signed={sig.signed}>{sig.label}</Status></div>
          <div className={cx("mt-0.5 text-[12.5px] text-[#64748b]", MONO)}>{sub}</div>
        </div>
        <button type="button" onClick={onClose} aria-label="Close note (Esc)" className="-mr-1 rounded p-1 text-[#64748b] hover:bg-[#f1f5f9] hover:text-[#0f172a]"><X className="size-4" /></button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2.5 text-[13.5px]">
          <dt className="text-[#64748b]">Caregiver</dt><dd className="text-right font-medium text-[#0f172a]">{row.staff}{detail?.staffTitle ? `, ${detail.staffTitle.replace(/direct support professional/i, "DSP")}` : ""}</dd>
          <dt className="text-[#64748b]">Service</dt><dd className="text-right font-medium text-[#0f172a]">{shortService(row.serviceLabel)} · <span className={MONO}>{row.serviceKey}</span></dd>
          <dt className="text-[#64748b]">Submitted</dt><dd className={cx("text-right text-[#0f172a]", MONO)}>{detail?.submittedIso ? stamp(detail.submittedIso) : <span className="font-sans text-[#94a3b8]">Not yet</span>}</dd>
        </dl>

        {detail?.returnReason && <p className="mt-4 rounded-md border border-[#fde68a] bg-[#fffbeb] px-3 py-2 text-[13px] text-[#92400e]">Returned: {detail.returnReason}</p>}

        <div className={cx("mt-4 border-t pt-4", LINE)}>
          <div className="text-[11.5px] font-medium uppercase tracking-[0.06em] text-[#64748b]">Progress note</div>
          <p className="mt-2 whitespace-pre-line text-[14px] leading-[1.6] text-[#1e293b]">{detail?.note || <span className="text-[#94a3b8]">The caregiver has not written the note yet.</span>}</p>
        </div>

        <div className={cx("mt-4 border-t pt-4", LINE)}>
          <div className="text-[11.5px] font-medium uppercase tracking-[0.06em] text-[#64748b]">Audit verification</div>
          <dl className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-3">
            <div><dt className="text-[12.5px] text-[#64748b]">Clock-in / out</dt><dd className={cx("mt-0.5 text-[13.5px] text-[#0f172a]", MONO)}>{clock(row.clockInIso)} – {detail?.clockOutIso ? clock(detail.clockOutIso) : "open"}</dd></div>
            <div><dt className="text-[12.5px] text-[#64748b]">GPS verification</dt><dd className={cx("mt-0.5 text-[13.5px]", gps.tone === "ok" ? "text-[#047857]" : gps.tone === "warn" ? "text-[#b45309]" : "text-[#334155]")}>{gps.text}</dd></div>
            <div><dt className="text-[12.5px] text-[#64748b]">Client signature</dt><dd className={cx("mt-0.5 text-[13.5px]", clientSig.tone === "ok" ? "text-[#047857]" : clientSig.tone === "warn" ? "text-[#b45309]" : "text-[#334155]")}>{clientSig.text}</dd></div>
            <div><dt className="text-[12.5px] text-[#64748b]">EVV status</dt><dd className="mt-0.5"><Status tone={evv.tone}>{evv.label}</Status></dd></div>
          </dl>
        </div>
      </div>

      {returning && (
        <div className={cx("border-t px-4 py-3", LINE)}>
          <label htmlFor="return-reason" className="text-[12.5px] text-[#64748b]">What needs fixing?</label>
          <textarea id="return-reason" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} rows={3} className={cx("own-focus mt-1 w-full resize-none rounded-md border px-2.5 py-2 text-[13.5px] outline-none focus:border-[#0098c0]", LINE)} />
          <div className="mt-2 flex justify-end gap-2">
            <button type="button" onClick={() => { setReturning(false); setMsg(null); }} className="h-8 rounded-md px-3 text-[13.5px] text-[#64748b] hover:bg-[#f1f5f9]">Cancel</button>
            <button type="button" disabled={busy || reason.trim().length < 3} onClick={send} className="h-8 rounded-md bg-[#0f172a] px-3 text-[13.5px] font-medium text-white disabled:opacity-40">{busy ? "Sending…" : "Send back"}</button>
          </div>
        </div>
      )}
      {msg && <p role="status" className="px-4 pb-2 text-[13px] text-[#64748b]">{msg}</p>}

      <div className={cx("flex items-center gap-2 border-t px-4 py-3", LINE)}>
        {row.status === "completed" && !detail?.locked && !row.returned && !returning && <button type="button" onClick={() => { setReturning(true); setMsg(null); }} className={cx("inline-flex h-8 shrink-0 items-center whitespace-nowrap rounded-md border bg-white px-3 text-[13.5px] text-[#334155] hover:bg-[#f8fafc]", LINE)}>Return note</button>}
        {row.status === "completed" && <a href={`/visits/${row.id}/note.pdf`} target="_blank" rel="noreferrer" className={cx("inline-flex h-8 shrink-0 items-center whitespace-nowrap rounded-md border bg-white px-3 text-[13.5px] text-[#334155] hover:bg-[#f8fafc]", LINE)}>Print PDF</a>}
        <div className="ml-auto min-w-0 text-right">
          {unsigned ? (
            <a href={visitHref} title={`Opens the service record, where ${clientFirst} enters their code`} className="inline-flex h-8 items-center whitespace-nowrap rounded-md bg-[#0098c0] px-3 text-[13.5px] font-medium text-white hover:bg-[#0081a5]">Request signature</a>
          ) : detail?.clientSignedIso ? (
            <span className="whitespace-nowrap text-[12.5px] text-[#047857]" title={stamp(detail.clientSignedIso)}>Signed by {clientFirst} · <span className={MONO}>{part(new Date(detail.clientSignedIso), { month: "short", day: "numeric" })}, {clock(detail.clientSignedIso)}</span></span>
          ) : null}
        </div>
      </div>
    </aside>
  );
}
