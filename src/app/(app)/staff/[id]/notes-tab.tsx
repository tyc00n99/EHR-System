"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CalendarDays, Check, ChevronDown, Search, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cx } from "@/components/kit";
import type { VisitFilters, VisitRow } from "../../visits/visits-table";
import { CompactDateRange, type DatePreset, type PillOption } from "@/components/filter-pill";
import type { VisitDetail } from "@/lib/visit-table";
import type { SessionPeriod } from "@/lib/session-table";
import { shortService } from "@/lib/short-service";
import { returnNote } from "../../visits/record-actions";
import { MONO } from "./ui";

/**
 * The staff record's Notes tab (Dec 9, 2026, Tycoon's spec): one toolbar row, a ledger grouped by
 * client (or by pay period), a selection bar only while rows are ticked, and a 400px inspection
 * sheet that opens on a row, steps with ↑ ↓ and closes with Esc. "/" focuses the filter box.
 */

const TZ = "America/Chicago";
const part = (d: Date, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: TZ, ...o }).format(d);
const clock = (iso: string) => part(new Date(iso), { hour: "numeric", minute: "2-digit" }).replace(/:00(?=\s?[AP]M)/i, "").replace(/\s?([AP])M$/i, (_, a: string) => a.toLowerCase());
const dayLabel = (iso: string) => `${part(new Date(iso), { weekday: "short" })} ${part(new Date(iso), { month: "short", day: "numeric" })}`;
const longDay = (iso: string) => `${part(new Date(iso), { weekday: "short" })} ${part(new Date(iso), { month: "short", day: "numeric", year: "numeric" })}`;
const stamp = (iso: string) => `${part(new Date(iso), { month: "short", day: "numeric", year: "numeric" })} at ${clock(iso)}`;
const hoursSp = (min: number) => `${(min / 60).toFixed(1)} h`;

function metres(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371000, toRad = (x: number) => (x * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat), dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

type Tone = "ok" | "warn" | "muted" | "accent" | "danger";
const DOT: Record<Tone, string> = { ok: "bg-[#047857]", warn: "bg-[#b45309]", muted: "bg-[#cbd5e1]", accent: "bg-[#0098c0]", danger: "bg-[#dc2626]" };
const INK: Record<Tone, string> = { ok: "text-[#047857]", warn: "text-[#b45309]", muted: "text-[#64748b]", accent: "text-[#334155]", danger: "text-[#b91c1c]" };
function Status({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  return <span className={cx("inline-flex items-center gap-1.5 whitespace-nowrap text-[13.5px]", INK[tone])}><span aria-hidden className={cx("size-1.5 shrink-0 rounded-full", DOT[tone])} />{children}</span>;
}
function signature(r: VisitRow): { tone: Tone; label: string } {
  if (r.status === "void") return { tone: "muted", label: "Void" };
  if (r.status === "in_progress") return { tone: "accent", label: "In progress" };
  return r.signed ? { tone: "ok", label: "Signed" } : { tone: "warn", label: "Unsigned" };
}
const EVV: Record<VisitRow["evv"], { tone: Tone; label: string }> = {
  accepted: { tone: "ok", label: "Accepted" }, pending: { tone: "muted", label: "Pending" }, exported: { tone: "accent", label: "Sent" }, rejected: { tone: "danger", label: "Rejected" },
};

const BTN = "inline-flex h-8 shrink-0 items-center gap-1 rounded-[8px] bg-white px-2.5 text-[13.5px] text-[#334155] shadow-[0_0_0_1px_rgba(15,23,42,0.08)] hover:bg-[#f1f5f9]";

function Menu({ label, value, options, onChange }: { label: string; value: string[]; options: PillOption[]; onChange: (v: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const chosen = options.filter((o) => value.includes(o.value)).map((o) => o.label);
  const shown = chosen.length === 0 ? null : chosen.length === 1 ? chosen[0] : `${chosen.length}`;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<button type="button" aria-label={`${label}: ${chosen.join(", ") || "any"}`} className={cx(BTN, "max-w-[220px]")} />}>
        <span className="text-[#64748b]">{label}{shown ? ":" : ""}</span>
        {shown && <span className="truncate font-medium text-[#0f172a]">{shown}</span>}
        <ChevronDown aria-hidden className="size-3.5 shrink-0 text-[#94a3b8]" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto min-w-56 max-w-80 gap-0 p-1">
        <div className="max-h-72 overflow-y-auto">
          {options.map((o) => {
            const on = value.includes(o.value);
            return (
              <button key={o.value} type="button" onClick={() => onChange(on ? value.filter((x) => x !== o.value) : [...value, o.value])} className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-[13.5px] text-[#334155] hover:bg-[#f1f5f9]">
                <Check aria-hidden className={cx("size-3.5 shrink-0", on ? "text-[#0098c0]" : "invisible")} />
                <span className="min-w-0 flex-1 truncate">{o.label}</span>
                {o.count != null && <span className={cx("shrink-0 text-[12.5px] text-[#94a3b8]", MONO)}>{o.count}</span>}
              </button>
            );
          })}
          {value.length > 0 && <button type="button" onClick={() => onChange([])} className="mt-1 w-full px-2.5 pb-1 pt-2 text-left text-[13px] text-[#64748b] hover:text-[#0f172a]">Clear</button>}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export interface ClientInfo { name: string; first: string; pmi: string; waiver: string }

export function StaffNotesTab({ staffId, rows, details, periodOf, clients, filters, options, presets, preset, unsignedAny, homes, canExport, error }: {
  staffId: string;
  rows: VisitRow[];
  details: Record<string, VisitDetail>;
  periodOf: Record<string, SessionPeriod>;
  clients: Record<string, ClientInfo>;
  filters: VisitFilters;
  options: { clients: PillOption[]; services: PillOption[] };
  presets: (DatePreset & { key: string })[];
  preset: string | null;
  unsignedAny: number;
  homes: Record<string, { lat: number; lng: number }[]>;
  canExport: boolean;
  error?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [view, setView] = useState<"client" | "period">("client");
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [openId, setOpenId] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);

  const navigate = (patch: Partial<{ client: string[]; service: string[]; state: string; rangeParam: string }>) => {
    const next = { ...filters, ...patch };
    const p = new URLSearchParams(next.rangeParam);
    p.set("tab", "visits");
    if (next.client.length) p.set("client", next.client.join(","));
    if (next.service.length) p.set("service", next.service.join(","));
    if (next.state) p.set("state", next.state);
    setPicked(new Set());
    startTransition(() => router.push(`/staff/${staffId}?${p}`, { scroll: false }));
  };

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const sorted = [...rows].sort((a, b) => b.clockInIso.localeCompare(a.clockInIso));
    if (!needle) return sorted;
    return sorted.filter((r) => [r.client, shortService(r.serviceLabel), r.serviceLabel, r.serviceKey, dayLabel(r.clockInIso), details[r.id]?.note ?? ""].join(" ").toLowerCase().includes(needle));
  }, [rows, q, details]);

  // By client: one block per client, clients in order of their latest note. By pay period: newest period first.
  const groups = useMemo(() => {
    const out: { key: string; rows: VisitRow[] }[] = [];
    const at = new Map<string, number>();
    for (const r of shown) {
      const key = view === "client" ? r.personId : periodOf[r.id].key;
      const i = at.get(key);
      if (i == null) { at.set(key, out.length); out.push({ key, rows: [r] }); } else out[i].rows.push(r);
    }
    return out;
  }, [shown, view, periodOf]);
  const ordered = useMemo(() => groups.flatMap((g) => g.rows), [groups]);

  const open = openId ? rows.find((r) => r.id === openId) ?? null : null;
  const step = useCallback((dir: 1 | -1) => {
    if (!openId) return;
    const i = ordered.findIndex((r) => r.id === openId);
    const next = ordered[i + dir];
    if (next) { setOpenId(next.id); document.getElementById(`note-${next.id}`)?.scrollIntoView({ block: "nearest" }); }
  }, [openId, ordered]);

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
  const presetObj = presets.find((p) => p.key === preset);
  const filtered = Boolean(filters.client.length || filters.service.length || filters.state || q.trim());
  const split = Boolean(open);
  const showClient = view === "period";
  const colCount = 6 + (showClient ? 1 : 0) + (split ? 0 : 1);
  const rangeQ = `${filters.rangeParam}&staff=${staffId}`;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="Group notes" className="flex rounded-[8px] bg-[#f1f5f9] p-0.5">
          {(["client", "period"] as const).map((v) => (
            <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => setView(v)} className={cx("h-7 rounded-[6px] px-3 text-[13.5px] font-medium transition-colors", view === v ? "bg-white text-[#0f172a] shadow-[0_1px_2px_rgba(15,23,42,0.12),0_0_0_1px_rgba(15,23,42,0.06)]" : "text-[#64748b] hover:text-[#0f172a]")}>{v === "client" ? "By client" : "By pay period"}</button>
          ))}
        </div>
        <button type="button" aria-pressed={filters.state === "unsigned"} onClick={() => navigate({ state: filters.state === "unsigned" ? "" : "unsigned" })}
          className={cx("inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[8px] px-2.5 text-[13.5px] transition-colors", filters.state === "unsigned" ? "bg-[#fffbeb] font-medium text-[#b45309] shadow-[0_0_0_1px_rgba(180,83,9,0.25)]" : "bg-white text-[#334155] shadow-[0_0_0_1px_rgba(15,23,42,0.08)] hover:bg-[#f1f5f9]")}>
          Unsigned <span className={cx(unsignedAny ? "text-[#b45309]" : "text-[#94a3b8]", MONO)}>{unsignedAny}</span>
        </button>
        <CompactDateRange
          label={presetObj?.label ?? filters.rangeLabel}
          presets={presets}
          current={{ param: filters.rangeParam, from: filters.from, to: filters.to }}
          onApply={(param) => navigate({ rangeParam: param })}
          triggerClassName={BTN}
          trigger={<>
            <CalendarDays size={15} aria-hidden className="shrink-0 text-[#64748b]" />
            <span className="font-medium text-[#0f172a]">{presetObj?.label ?? filters.rangeLabel}</span>
            <ChevronDown size={14} aria-hidden className="shrink-0 text-[#94a3b8]" />
          </>}
        />
        {options.clients.length > 1 && <Menu label="Client" value={filters.client} options={options.clients} onChange={(v) => navigate({ client: v })} />}
        {options.services.length > 1 && <Menu label="Service" value={filters.service} options={options.services.map((o) => ({ ...o, label: shortService(o.label) }))} onChange={(v) => navigate({ service: v })} />}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <label className="relative flex h-8 w-full items-center rounded-[8px] bg-[#f8fafc] focus-within:bg-white focus-within:shadow-[0_0_0_1px_#0098c0] sm:w-56">
            <span aria-hidden className={cx("ml-2.5 text-[13px] text-[#94a3b8]", MONO)}>/</span>
            <input ref={search} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter notes…" aria-label="Filter notes (press / to focus)" className="own-focus h-full min-w-0 flex-1 bg-transparent px-2 text-[13.5px] text-[#0f172a] outline-none placeholder:text-[#94a3b8]" />
            {q ? <button type="button" onClick={() => setQ("")} aria-label="Clear filter" className="mr-1.5 rounded p-0.5 text-[#94a3b8] hover:text-[#334155]"><X className="size-3.5" /></button> : <Search aria-hidden className="mr-2.5 size-3.5 text-[#94a3b8]" />}
          </label>
          {canExport && <a href={`/reports/visits.csv?${rangeQ}`} className={BTN}>Export CSV</a>}
          {canExport && <a href={`/reports/visits.pdf?${rangeQ}`} className={BTN}>Export PDF</a>}
        </div>
      </div>

      {sel.length > 0 && (
        <div className="mb-3 flex h-9 items-center gap-2 rounded-[8px] bg-[#f8fafc] pl-3 pr-1.5">
          <span className={cx("min-w-0 flex-1 truncate text-[13px] text-[#334155]", MONO)}><span className="font-medium text-[#0098c0]">{sel.length} selected</span>  {hoursSp(selMin).replace(" h", " hrs")} ({selUnits} units)</span>
          {canExport && <a href={`/reports/visits.pdf?${rangeQ}&ids=${ids}`} className={cx(BTN, "h-7")}>Export PDF</a>}
          {canExport && <a href={`/reports/visits.csv?${rangeQ}&ids=${ids}`} className={cx(BTN, "h-7")}>Export CSV</a>}
          <button type="button" onClick={() => setPicked(new Set())} className="inline-flex h-7 items-center rounded px-2.5 text-[13px] text-[#64748b] hover:bg-[#f1f5f9] hover:text-[#0f172a]">Clear</button>
        </div>
      )}

      <div className="flex items-start gap-5">
        <div className="min-w-0 flex-1 overflow-x-auto">
          <table className="w-full border-separate border-spacing-0 text-left">
            <thead>
              <tr className="text-[13px] text-[#64748b]">
                <th className="w-9 py-2 pl-3 pr-0"><input type="checkbox" aria-label="Select all shown" checked={allOn} onChange={() => setPicked(allOn ? new Set() : new Set(shown.map((r) => r.id)))} className="size-3.5 accent-[#0098c0]" /></th>
                <th className="px-3 py-2 font-normal">Date &amp; time</th>
                {showClient && <th className="px-3 py-2 font-normal">Client</th>}
                <th className="px-3 py-2 font-normal">Service</th>
                {!split && <th className="px-3 py-2 font-normal">Note</th>}
                <th className="px-3 py-2 text-right font-normal">Hours</th>
                <th className="px-3 py-2 font-normal">Signature</th>
                <th className="px-3 py-2 pr-4 font-normal">EVV</th>
              </tr>
            </thead>
            <tbody>
              {error ? (
                <tr><td colSpan={colCount} className="px-4 py-12 text-center"><div className="text-[14.5px] font-medium text-[#0f172a]">Notes could not load</div><div className="mt-1 text-[13.5px] text-[#64748b]">{error}</div><button type="button" onClick={() => startTransition(() => router.refresh())} className={cx(BTN, "mt-3")}>Try again</button></td></tr>
              ) : pending ? (
                Array.from({ length: 6 }, (_, i) => (
                  <tr key={i}>{Array.from({ length: colCount }, (_, j) => <td key={j} className="px-3 py-3.5"><div className={cx("h-3 animate-pulse rounded bg-[#eef2f6]", j === 0 ? "w-3.5" : j % 3 ? "w-24" : "w-16")} /></td>)}</tr>
                ))
              ) : shown.length === 0 ? (
                <tr><td colSpan={colCount} className="px-4 py-14 text-center">
                  {filtered ? (<>
                    <div className="text-[14.5px] font-medium text-[#0f172a]">No notes match these filters</div>
                    <button type="button" onClick={() => { setQ(""); if (filters.client.length || filters.service.length || filters.state) navigate({ client: [], service: [], state: "" }); }} className="mt-2 text-[13.5px] font-medium text-[#0098c0] hover:underline">Clear filters</button>
                  </>) : <div className="text-[14.5px] text-[#64748b]">No notes in {presetObj ? presetObj.label.charAt(0).toLowerCase() + presetObj.label.slice(1) : filters.rangeLabel}.</div>}
                </td></tr>
              ) : groups.map((g) => {
                const done = g.rows.filter((r) => r.status === "completed");
                const min = done.reduce((n, r) => n + (r.minutes ?? 0), 0);
                const unsigned = done.filter((r) => !r.signed).length;
                const c = clients[g.key];
                const per = view === "period" ? periodOf[g.rows[0].id] : null;
                return [
                  <tr key={`g-${g.key}`}>
                    <td colSpan={colCount} className="pb-1 pt-3">
                      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-0.5 rounded-[9px] bg-[#f8fafc] px-3.5 py-2.5">
                        {per ? (
                          <span className="text-[14px]"><span className="font-semibold text-[#0f172a]">{per.label}</span><span className="ml-2.5 text-[#64748b]">{per.tag}</span></span>
                        ) : (
                          <span className="text-[14px]"><span className="font-semibold text-[#0f172a]">{c?.name ?? g.rows[0].client}</span>{c && <span className="ml-3 text-[13px] text-[#64748b]">PMI <span className={MONO}>{c.pmi}</span><span className="ml-2.5">{c.waiver}</span></span>}</span>
                        )}
                        <span className="flex gap-4 text-[13px] text-[#64748b]">
                          <span><b className={cx("font-medium text-[#0f172a]", MONO)}>{g.rows.length}</b> note{g.rows.length === 1 ? "" : "s"}</span>
                          <span><b className={cx("font-medium text-[#0f172a]", MONO)}>{(min / 60).toFixed(1)}</b> hrs</span>
                          <span className={unsigned ? "font-medium text-[#b45309]" : "text-[#047857]"}>{unsigned ? `${unsigned} unsigned` : "All signed"}</span>
                        </span>
                      </div>
                    </td>
                  </tr>,
                  ...g.rows.map((r) => {
                    const on = r.id === openId, sig = signature(r), evv = EVV[r.evv];
                    const note = details[r.id]?.note;
                    const out = details[r.id]?.clockOutIso;
                    const cell = cx("px-3 py-2.5 align-top transition-colors", on ? "bg-[#eff9fc]" : picked.has(r.id) ? "bg-[#f8fafc]" : r.status === "completed" && !r.signed ? "bg-[#fffdf5] group-hover:bg-[#fffbeb]" : "group-hover:bg-[#f8fafc]");
                    return (
                      <tr key={r.id} id={`note-${r.id}`} onClick={() => setOpenId(on ? null : r.id)} aria-selected={on} className="group cursor-pointer">
                        <td className={cx(cell, "w-9 rounded-l-[8px] pl-3 pr-0", on && "shadow-[inset_3px_0_0_#0098c0]")} onClick={(e) => e.stopPropagation()}>
                          <input type="checkbox" aria-label={`Select ${dayLabel(r.clockInIso)}`} checked={picked.has(r.id)} onChange={() => toggle(r.id)} className="mt-1 size-3.5 accent-[#0098c0]" />
                        </td>
                        <td className={cx(cell, "whitespace-nowrap")}>
                          <button type="button" onClick={(e) => { e.stopPropagation(); setOpenId(on ? null : r.id); }} className="text-left text-[14px] font-medium text-[#0f172a] focus-visible:underline focus-visible:outline-none">{dayLabel(r.clockInIso)}</button>
                          <span className={cx("ml-2 text-[12.5px] text-[#64748b]", MONO)}>{clock(r.clockInIso)}{out ? `–${clock(out)}` : ""}</span>
                        </td>
                        {showClient && <td className={cx(cell, "whitespace-nowrap text-[14px] text-[#0f172a]")}>{r.client}</td>}
                        <td className={cx(cell, split ? "max-w-[180px]" : "max-w-[220px]")}>
                          <div className="truncate text-[14px] text-[#0f172a]" title={r.serviceLabel}>{shortService(r.serviceLabel)}</div>
                          {split && <div className={cx("text-[12.5px] text-[#64748b]", MONO)}>{r.serviceKey}</div>}
                        </td>
                        {!split && <td className={cx(cell, "w-[34%] max-w-0")}><div className="truncate text-[13.5px] text-[#475569]" title={note ?? undefined}>{note || <span className="text-[#94a3b8]">No note yet</span>}</div></td>}
                        <td className={cx(cell, "whitespace-nowrap text-right text-[14px] text-[#334155]", MONO)}>{r.minutes == null ? <span className="text-[#0098c0]">open</span> : hoursSp(r.minutes)}</td>
                        <td className={cx(cell, "whitespace-nowrap")}><Status tone={sig.tone}>{sig.label}</Status>{r.returned && <div className="mt-0.5 text-[12.5px] text-[#b45309]">Returned</div>}</td>
                        <td className={cx(cell, "whitespace-nowrap rounded-r-[8px] pr-4")}><Status tone={evv.tone}>{evv.label}</Status></td>
                      </tr>
                    );
                  }),
                ];
              })}
            </tbody>
          </table>
        </div>

        {open && <NoteSheet key={open.id} row={open} detail={details[open.id]} staffId={staffId} client={clients[open.personId]} homes={homes[open.personId] ?? []} onClose={() => setOpenId(null)} />}
      </div>
      {open && <p className="mt-3 hidden text-[13px] text-[#94a3b8] lg:block">↑ ↓ to step through notes · Esc to close</p>}
    </div>
  );
}

function NoteSheet({ row, detail, staffId, client, homes, onClose }: { row: VisitRow; detail?: VisitDetail; staffId: string; client?: ClientInfo; homes: { lat: number; lng: number }[]; onClose: () => void }) {
  const router = useRouter();
  const [returning, setReturning] = useState(false);
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, startBusy] = useTransition();
  const sig = signature(row), evv = EVV[row.evv];
  const unsigned = row.status === "completed" && !row.signed;
  const first = client?.first ?? row.client.split(" ")[0];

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
    : { tone: "warn" as Tone, text: `Awaiting ${first}'s code` };
  const visitHref = (() => { const p = new URLSearchParams(typeof window === "undefined" ? "" : window.location.search); p.set("tab", "visits"); p.set("visit", row.id); return `/staff/${staffId}?${p}`; })();
  const tint = (t: Tone) => t === "ok" ? "text-[#047857]" : t === "warn" ? "text-[#b45309]" : "text-[#334155]";
  const QUIET = "inline-flex h-9 shrink-0 items-center whitespace-nowrap rounded-[8px] bg-white px-3 text-[13.5px] text-[#334155] shadow-[0_0_0_1px_rgba(15,23,42,0.08)] hover:bg-[#f1f5f9]";

  const send = () => startBusy(async () => {
    const r = await returnNote(row.id, reason);
    setMsg(r.message ?? null);
    if (r.message === "Returned to the caregiver.") { setReturning(false); setReason(""); router.refresh(); }
  });

  return (
    <aside aria-label="Note" className={cx(
      "fixed inset-y-0 right-0 z-50 flex w-full max-w-[400px] flex-col bg-[#f8fafc] shadow-[-12px_0_32px_rgba(15,23,42,0.10)]",
      "lg:sticky lg:top-[150px] lg:z-auto lg:max-h-[calc(100vh-170px)] lg:w-[400px] lg:shrink-0 lg:rounded-[12px] lg:shadow-[0_1px_3px_rgba(15,23,42,0.04),0_0_0_1px_rgba(15,23,42,0.05)]")}>
      <div className="flex items-start gap-3 px-5 pb-3 pt-5">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1"><span className="text-[17px] font-semibold text-[#0f172a]">{longDay(row.clockInIso)}</span><Status tone={sig.tone}>{sig.label}</Status></div>
          <div className="mt-0.5 text-[13.5px] text-[#64748b]">{clock(row.clockInIso)}{detail?.clockOutIso ? ` to ${clock(detail.clockOutIso)}` : ""}{row.minutes != null ? ` (${(row.minutes / 60).toFixed(1)} hrs)` : " · in progress"}</div>
        </div>
        <button type="button" onClick={onClose} aria-label="Close note (Esc)" className="-mr-1 rounded-[8px] p-1.5 text-[#64748b] hover:bg-[#eef2f6] hover:text-[#0f172a]"><X className="size-4" /></button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2.5 text-[14px]">
          <dt className="text-[#64748b]">Client</dt><dd className="text-right font-medium text-[#0f172a]">{row.client}</dd>
          <dt className="text-[#64748b]">Service</dt><dd className="text-right text-[#0f172a]">{shortService(row.serviceLabel)} <span className={cx("text-[#64748b]", MONO)}>({row.serviceKey})</span></dd>
          <dt className="text-[#64748b]">Submitted</dt><dd className={cx("text-right text-[#0f172a]", MONO)}>{detail?.submittedIso ? stamp(detail.submittedIso) : <span className="font-sans text-[#94a3b8]">Not yet</span>}</dd>
        </dl>

        {detail?.returnReason && <p className="mt-4 rounded-[8px] bg-[#fffbeb] px-3 py-2 text-[13px] text-[#92400e]">Returned: {detail.returnReason}</p>}

        <div className="mt-4 rounded-[10px] bg-white p-4 shadow-[0_0_0_1px_rgba(15,23,42,0.04)]">
          <div className="text-[12px] font-semibold uppercase tracking-[0.07em] text-[#64748b]">Progress note</div>
          <p className="mt-2 whitespace-pre-line text-[14px] leading-[1.6] text-[#1e293b]">{detail?.note || <span className="text-[#94a3b8]">No note written yet.</span>}</p>
        </div>

        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3">
          <div><dt className="text-[13px] text-[#64748b]">Clock-in / out</dt><dd className={cx("mt-0.5 text-[14px] text-[#0f172a]", MONO)}>{clock(row.clockInIso)} – {detail?.clockOutIso ? clock(detail.clockOutIso) : "open"}</dd></div>
          <div><dt className="text-[13px] text-[#64748b]">GPS verification</dt><dd className={cx("mt-0.5 text-[14px]", tint(gps.tone))}>{gps.text}</dd></div>
          <div><dt className="text-[13px] text-[#64748b]">Client signature</dt><dd className={cx("mt-0.5 text-[14px]", tint(clientSig.tone))}>{clientSig.text}</dd></div>
          <div><dt className="text-[13px] text-[#64748b]">EVV status</dt><dd className="mt-0.5"><Status tone={evv.tone}>{evv.label}</Status></dd></div>
        </dl>
      </div>

      {returning && (
        <div className="px-5 pb-3">
          <label htmlFor="return-reason" className="text-[13px] text-[#64748b]">What needs fixing?</label>
          <textarea id="return-reason" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} rows={3} className="own-focus mt-1 w-full resize-none rounded-[8px] bg-white px-2.5 py-2 text-[13.5px] shadow-[0_0_0_1px_rgba(15,23,42,0.08)] outline-none focus:shadow-[0_0_0_1px_#0098c0]" />
          <div className="mt-2 flex justify-end gap-2">
            <button type="button" onClick={() => { setReturning(false); setMsg(null); }} className="h-8 rounded-[8px] px-3 text-[13.5px] text-[#64748b] hover:bg-[#eef2f6]">Cancel</button>
            <button type="button" disabled={busy || reason.trim().length < 3} onClick={send} className="h-8 rounded-[8px] bg-[#0f172a] px-3 text-[13.5px] font-medium text-white disabled:opacity-40">{busy ? "Sending…" : "Send back"}</button>
          </div>
        </div>
      )}
      {msg && <p role="status" className="px-5 pb-2 text-[13px] text-[#64748b]">{msg}</p>}

      <div className="flex items-center gap-2 px-5 pb-5 pt-2">
        {row.status === "completed" && !detail?.locked && !row.returned && !returning && <button type="button" onClick={() => { setReturning(true); setMsg(null); }} className={QUIET}>Return note</button>}
        {row.status === "completed" && <a href={`/visits/${row.id}/note.pdf`} target="_blank" rel="noreferrer" className={QUIET}>Print PDF</a>}
        <div className="ml-auto min-w-0 text-right">
          {unsigned ? (
            <a href={visitHref} title={`Opens the service record, where ${first} enters their own code`} className="inline-flex h-9 items-center whitespace-nowrap rounded-[8px] bg-[#0098c0] px-3.5 text-[13.5px] font-medium text-white hover:bg-[#0081a5]">Request signature</a>
          ) : detail?.clientSignedIso ? (
            <span className="text-[13px] text-[#047857]">Signed by {first} · <span className={MONO}>{part(new Date(detail.clientSignedIso), { month: "short", day: "numeric" })}, {clock(detail.clientSignedIso)}</span></span>
          ) : null}
        </div>
      </div>
    </aside>
  );
}
