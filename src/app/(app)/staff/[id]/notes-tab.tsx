"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronDown, Search, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cx } from "@/components/kit";
import type { VisitFilters, VisitRow } from "../../visits/visits-table";
import { DateRangePill, type DatePreset, type PillOption } from "@/components/filter-pill";
import type { VisitDetail } from "@/lib/visit-table";
import type { SessionPeriod } from "@/lib/session-table";
import { shortService } from "@/lib/short-service";
import { FullScreenNoteReader } from "@/components/fullscreen-note-reader";
import { prefetchNoteBytes } from "@/components/note-bytes";
import { MONO, IDENT } from "./ui";

/**
 * The staff record's Notes tab (Dec 9, 2026, Tycoon's spec): one toolbar row, a ledger grouped by
 * client (or by pay period), a selection bar only while rows are ticked, and a 400px inspection
 * sheet that opens on a row, steps with ↑ ↓ and closes with Esc. "/" focuses the filter box.
 */

const TZ = "America/Chicago";
const part = (d: Date, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: TZ, ...o }).format(d);
const clock = (iso: string) => part(new Date(iso), { hour: "numeric", minute: "2-digit" }).replace(/:00(?=\s?[AP]M)/i, "").replace(/\s?([AP])M$/i, (_, a: string) => a.toLowerCase());
const dayLabel = (iso: string) => `${part(new Date(iso), { weekday: "short" })} ${part(new Date(iso), { month: "short", day: "numeric" })}`;
const hoursSp = (min: number) => `${(min / 60).toFixed(1)} h`;


type Tone = "ok" | "warn" | "muted" | "accent" | "danger";
const DOT: Record<Tone, string> = { ok: "bg-[#2F6B4F]", warn: "bg-[#9A5B13]", muted: "bg-[#D9D6D2]", accent: "bg-primary", danger: "bg-[#A62B2B]" };
const INK: Record<Tone, string> = { ok: "text-[#2F6B4F]", warn: "text-[#9A5B13]", muted: "text-[#68625A]", accent: "text-[#46413C]", danger: "text-[#A62B2B]" };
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

const BTN = "inline-flex h-8 shrink-0 items-center gap-1 rounded-[8px] bg-white px-2.5 text-[13.5px] text-[#46413C] shadow-[0_0_0_1px_rgba(15,23,42,0.08)] hover:bg-[#F2F1F0]";

function Menu({ label, value, options, onChange }: { label: string; value: string[]; options: PillOption[]; onChange: (v: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const chosen = options.filter((o) => value.includes(o.value)).map((o) => o.label);
  const shown = chosen.length === 0 ? null : chosen.length === 1 ? chosen[0] : `${chosen.length}`;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<button type="button" aria-label={`${label}: ${chosen.join(", ") || "any"}`} className={cx(BTN, "max-w-[220px]")} />}>
        <span className="text-[#68625A]">{label}{shown ? ":" : ""}</span>
        {shown && <span className="truncate font-medium text-[#1A1816]">{shown}</span>}
        <ChevronDown aria-hidden className="size-3.5 shrink-0 text-[#8C857D]" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto min-w-56 max-w-80 gap-0 p-1">
        <div className="max-h-72 overflow-y-auto">
          {options.map((o) => {
            const on = value.includes(o.value);
            return (
              <button key={o.value} type="button" onClick={() => onChange(on ? value.filter((x) => x !== o.value) : [...value, o.value])} className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-[13.5px] text-[#46413C] hover:bg-[#F2F1F0]">
                <Check aria-hidden className={cx("size-3.5 shrink-0", on ? "text-clay-text" : "invisible")} />
                <span className="min-w-0 flex-1 truncate">{o.label}</span>
                {o.count != null && <span className={cx("shrink-0 text-[12.5px] text-[#8C857D]", MONO)}>{o.count}</span>}
              </button>
            );
          })}
          {value.length > 0 && <button type="button" onClick={() => onChange([])} className="mt-1 w-full px-2.5 pb-1 pt-2 text-left text-[13px] text-[#68625A] hover:text-[#1A1816]">Clear</button>}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export interface ClientInfo { name: string; first: string; pmi: string; waiver: string }

export function StaffNotesTab({ staffId, rows, details, periodOf, clients, filters, options, presets, preset, unsignedAny, canExport, error }: {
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
  canExport: boolean;
  error?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [view, setView] = useState<"client" | "period">("client");
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  // `?open=<id>` reopens a note (the reader's Copy link writes it).
  const [openId, setOpenIdState] = useState<string | null>(() => (typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("open")));
  const setOpenId = useCallback((id: string | null) => {
    setOpenIdState(id);
    const p = new URLSearchParams(window.location.search);
    if (id) p.set("open", id); else p.delete("open");
    window.history.replaceState(window.history.state, "", `${window.location.pathname}?${p}`);
  }, []);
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

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
      if (e.key === "/" && !typing && !e.metaKey && !e.ctrlKey) { e.preventDefault(); search.current?.focus(); return; }
      if (typing) { if (e.key === "Escape" && t === search.current) search.current?.blur(); return; }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allOn = shown.length > 0 && shown.every((r) => picked.has(r.id));
  const sel = rows.filter((r) => picked.has(r.id));
  const selMin = sel.reduce((n, r) => n + (r.minutes ?? 0), 0);
  const selUnits = sel.reduce((n, r) => n + (r.status === "completed" ? r.units : 0), 0);
  const ids = sel.map((r) => r.id).join(",");
  const presetObj = presets.find((p) => p.key === preset);
  const filtered = Boolean(filters.client.length || filters.service.length || filters.state || q.trim());
  const showClient = view === "period";
  const colCount = 7 + (showClient ? 1 : 0);
  const rangeQ = `${filters.rangeParam}&staff=${staffId}`;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="Group notes" className="flex rounded-[8px] bg-[#F2F1F0] p-0.5">
          {(["client", "period"] as const).map((v) => (
            <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => setView(v)} className={cx("h-7 rounded-[6px] px-3 text-[13.5px] font-medium transition-colors", view === v ? "bg-white text-[#1A1816] shadow-[0_1px_2px_rgba(15,23,42,0.12),0_0_0_1px_rgba(15,23,42,0.06)]" : "text-[#68625A] hover:text-[#1A1816]")}>{v === "client" ? "By client" : "By pay period"}</button>
          ))}
        </div>
        <button type="button" aria-pressed={filters.state === "unsigned"} onClick={() => navigate({ state: filters.state === "unsigned" ? "" : "unsigned" })}
          className={cx("inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[8px] px-2.5 text-[13.5px] transition-colors", filters.state === "unsigned" ? "bg-[#FCF6EC] font-medium text-[#9A5B13] shadow-[0_0_0_1px_rgba(180,83,9,0.25)]" : "bg-white text-[#46413C] shadow-[0_0_0_1px_rgba(15,23,42,0.08)] hover:bg-[#F2F1F0]")}>
          Unsigned <span className={cx(unsignedAny ? "text-[#9A5B13]" : "text-[#8C857D]", MONO)}>{unsignedAny}</span>
        </button>
        <DateRangePill
          label={presetObj?.label ?? filters.rangeLabel}
          presets={presets}
          current={{ param: filters.rangeParam, from: filters.from, to: filters.to }}
          onApply={(param) => navigate({ rangeParam: param })}
        />
        {options.clients.length > 1 && <Menu label="Client" value={filters.client} options={options.clients} onChange={(v) => navigate({ client: v })} />}
        {options.services.length > 1 && <Menu label="Service" value={filters.service} options={options.services.map((o) => ({ ...o, label: shortService(o.label) }))} onChange={(v) => navigate({ service: v })} />}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <label className="relative flex h-8 w-full items-center rounded-[8px] bg-[#F6F6F7] focus-within:bg-white focus-within:shadow-[0_0_0_1px_var(--accent-clay)] sm:w-56">
            <span aria-hidden className={cx("ml-2.5 text-[13px] text-[#8C857D]", MONO)}>/</span>
            <input ref={search} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter notes…" aria-label="Filter notes (press / to focus)" className="own-focus h-full min-w-0 flex-1 bg-transparent px-2 text-[13.5px] text-[#1A1816] outline-none placeholder:text-[#8C857D]" />
            {q ? <button type="button" onClick={() => setQ("")} aria-label="Clear filter" className="mr-1.5 rounded p-0.5 text-[#8C857D] hover:text-[#46413C]"><X className="size-3.5" /></button> : <Search aria-hidden className="mr-2.5 size-3.5 text-[#8C857D]" />}
          </label>
          {canExport && <a href={`/reports/visits.csv?${rangeQ}`} className={BTN}>Export CSV</a>}
          {canExport && <a href={`/reports/visits.pdf?${rangeQ}`} className={BTN}>Export PDF</a>}
        </div>
      </div>

      {sel.length > 0 && (
        <div className="mb-3 flex h-9 items-center gap-2 rounded-[8px] bg-[#F6F6F7] pl-3 pr-1.5">
          <span className={cx("min-w-0 flex-1 truncate text-[13px] text-[#46413C]", MONO)}><span className="font-medium text-clay-text">{sel.length} selected</span>  {hoursSp(selMin).replace(" h", " hrs")} ({selUnits} units)</span>
          {canExport && <a href={`/reports/visits.pdf?${rangeQ}&ids=${ids}`} className={cx(BTN, "h-7")}>Export PDF</a>}
          {canExport && <a href={`/reports/visits.csv?${rangeQ}&ids=${ids}`} className={cx(BTN, "h-7")}>Export CSV</a>}
          <button type="button" onClick={() => setPicked(new Set())} className="inline-flex h-7 items-center rounded px-2.5 text-[13px] text-[#68625A] hover:bg-[#F2F1F0] hover:text-[#1A1816]">Clear</button>
        </div>
      )}

      <div className="flex items-start gap-5">
        <div className="min-w-0 flex-1 overflow-x-auto">
          <table className="w-full border-separate border-spacing-0 text-left">
            <thead>
              <tr className="text-[13px] text-[#68625A]">
                <th className="w-9 py-2 pl-3 pr-0"><input type="checkbox" aria-label="Select all shown" checked={allOn} onChange={() => setPicked(allOn ? new Set() : new Set(shown.map((r) => r.id)))} className="size-3.5 accent-primary" /></th>
                <th className="px-3 py-2 font-normal">Date &amp; time</th>
                {showClient && <th className="px-3 py-2 font-normal">Client</th>}
                <th className="px-3 py-2 font-normal">Service</th>
                <th className="px-3 py-2 font-normal">Note</th>
                <th className="px-3 py-2 text-right font-normal">Hours</th>
                <th className="px-3 py-2 font-normal">Signature</th>
                <th className="px-3 py-2 pr-4 font-normal">EVV</th>
              </tr>
            </thead>
            <tbody>
              {error ? (
                <tr><td colSpan={colCount} className="px-4 py-12 text-center"><div className="text-[14.5px] font-medium text-[#1A1816]">Notes could not load</div><div className="mt-1 text-[13.5px] text-[#68625A]">{error}</div><button type="button" onClick={() => startTransition(() => router.refresh())} className={cx(BTN, "mt-3")}>Try again</button></td></tr>
              ) : pending ? (
                Array.from({ length: 6 }, (_, i) => (
                  <tr key={i}>{Array.from({ length: colCount }, (_, j) => <td key={j} className="px-3 py-3.5"><div className={cx("h-3 animate-pulse rounded bg-[#F2F1F0]", j === 0 ? "w-3.5" : j % 3 ? "w-24" : "w-16")} /></td>)}</tr>
                ))
              ) : shown.length === 0 ? (
                <tr><td colSpan={colCount} className="px-4 py-14 text-center">
                  {filtered ? (<>
                    <div className="text-[14.5px] font-medium text-[#1A1816]">No notes match these filters</div>
                    <button type="button" onClick={() => { setQ(""); if (filters.client.length || filters.service.length || filters.state) navigate({ client: [], service: [], state: "" }); }} className="mt-2 text-[13.5px] font-medium text-clay-text hover:underline">Clear filters</button>
                  </>) : <div className="text-[14.5px] text-[#68625A]">No notes in {presetObj ? presetObj.label.charAt(0).toLowerCase() + presetObj.label.slice(1) : filters.rangeLabel}.</div>}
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
                      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-0.5 rounded-[9px] bg-[#F6F6F7] px-3.5 py-2.5">
                        {per ? (
                          <span className="text-[14px]"><span className="font-semibold text-[#1A1816]">{per.label}</span><span className="ml-2.5 text-[#68625A]">{per.tag}</span></span>
                        ) : (
                          <span className="text-[14px]"><span className="font-semibold text-[#1A1816]">{c?.name ?? g.rows[0].client}</span>{c && <span className="ml-3 text-[13px] text-[#68625A]">PMI <span className={IDENT}>{c.pmi}</span><span className="ml-2.5">{c.waiver}</span></span>}</span>
                        )}
                        <span className="flex gap-4 text-[13px] text-[#68625A]">
                          <span><b className={cx("font-medium text-[#1A1816]", MONO)}>{g.rows.length}</b> note{g.rows.length === 1 ? "" : "s"}</span>
                          <span><b className={cx("font-medium text-[#1A1816]", MONO)}>{(min / 60).toFixed(1)}</b> hrs</span>
                          <span className={unsigned ? "font-medium text-[#9A5B13]" : "text-[#2F6B4F]"}>{unsigned ? `${unsigned} unsigned` : "All signed"}</span>
                        </span>
                      </div>
                    </td>
                  </tr>,
                  ...g.rows.map((r) => {
                    const on = r.id === openId, sig = signature(r), evv = EVV[r.evv];
                    const note = details[r.id]?.note;
                    const out = details[r.id]?.clockOutIso;
                    const cell = cx("px-3 py-2.5 align-top transition-colors", on ? "bg-row-selected" : picked.has(r.id) ? "bg-[#F6F6F7]" : r.status === "completed" && !r.signed ? "bg-[#fffdf5] group-hover:bg-[#FCF6EC]" : "group-hover:bg-[#F6F6F7]");
                    return (
                      <tr key={r.id} id={`note-${r.id}`} onClick={() => setOpenId(r.id)} onMouseEnter={() => { if (r.status === "completed") prefetchNoteBytes(r.id); }} aria-selected={on} className="group cursor-pointer">
                        <td className={cx(cell, "w-9 rounded-l-[8px] pl-3 pr-0", on && "shadow-[inset_3px_0_0_var(--accent-clay)]")} onClick={(e) => e.stopPropagation()}>
                          <input type="checkbox" aria-label={`Select ${dayLabel(r.clockInIso)}`} checked={picked.has(r.id)} onChange={() => toggle(r.id)} className="mt-1 size-3.5 accent-primary" />
                        </td>
                        <td className={cx(cell, "whitespace-nowrap")}>
                          <button type="button" onClick={(e) => { e.stopPropagation(); setOpenId(r.id); }} className="text-left text-[14px] font-medium text-[#1A1816] focus-visible:underline focus-visible:outline-none">{dayLabel(r.clockInIso)}</button>
                          <span className={cx("ml-2 text-[12.5px] text-[#68625A]", MONO)}>{clock(r.clockInIso)}{out ? `–${clock(out)}` : ""}</span>
                        </td>
                        {showClient && <td className={cx(cell, "whitespace-nowrap text-[14px] text-[#1A1816]")}>{r.client}</td>}
                        <td className={cx(cell, "max-w-[220px]")}>
                          <div className="truncate text-[14px] text-[#1A1816]" title={r.serviceLabel}>{shortService(r.serviceLabel)}</div>
                        </td>
                        <td className={cx(cell, "w-[34%] max-w-0")}><div className="truncate text-[13.5px] text-[#46413C]" title={note ?? undefined}>{note || <span className="text-[#8C857D]">No note yet</span>}</div></td>
                        <td className={cx(cell, "whitespace-nowrap text-right text-[14px] text-[#46413C]", MONO)}>{r.minutes == null ? <span className="text-clay-text">open</span> : hoursSp(r.minutes)}</td>
                        <td className={cx(cell, "whitespace-nowrap")}><Status tone={sig.tone}>{sig.label}</Status>{r.returned && <div className="mt-0.5 text-[12.5px] text-[#9A5B13]">Returned</div>}</td>
                        <td className={cx(cell, "whitespace-nowrap rounded-r-[8px] pr-4")}><Status tone={evv.tone}>{evv.label}</Status></td>
                      </tr>
                    );
                  }),
                ];
              })}
            </tbody>
          </table>
        </div>

        <FullScreenNoteReader rows={ordered} openId={openId} canReturn={canExport} backLabel="Notes"
          reasons={Object.fromEntries(Object.entries(details).map(([k, d]) => [k, d.returnReason]))}
          onSelect={(id) => { setOpenId(id); document.getElementById(`note-${id}`)?.scrollIntoView({ block: "nearest" }); }}
          onClose={() => setOpenId(null)} onReturned={() => router.refresh()}
          actions={(r) => r.status === "completed" && !r.signed ? (
            <a href={`/staff/${staffId}?tab=visits&visit=${r.id}`} title={`Opens the service record, where ${clients[r.personId]?.first ?? "the client"} enters their code`} className="hidden h-9 shrink-0 items-center rounded-full bg-white px-3 text-[13.5px] font-medium text-[#1A1816] shadow-[0_0_0_1px_rgba(24,22,21,0.09)] hover:bg-[#F6F6F7] md:inline-flex">Request signature</a>
          ) : null} />
      </div>
    </div>
  );
}
