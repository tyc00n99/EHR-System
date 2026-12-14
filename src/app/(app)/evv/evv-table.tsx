"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { toast } from "sonner";
import { Search, X } from "lucide-react";
import { PersonAvatar } from "@/components/directory/directory-ui";
import { FilterPill, type PillOption } from "@/components/filter-pill";
import { cx } from "@/components/kit";
import { resubmitAction, reviewVisitAction } from "./actions";
import { AMBER, GREEN, IDENT, MONO, PRESS, RED, matchesView, type EvvRow, type RowView } from "./ui";

/* ---------- pills ---------- */

type Tone = "warn" | "danger" | "ok" | "neutral" | "quiet";
const TONE: Record<Tone, string> = {
  warn: AMBER,
  danger: RED,
  ok: GREEN,
  neutral: "border border-line bg-card text-muted-foreground",
  quiet: "bg-transparent !px-0 text-muted-foreground",
};
const DOT: Record<Tone, string> = { warn: "bg-warn", danger: "bg-danger", ok: "bg-ok", neutral: "bg-hint", quiet: "bg-ok" };

/** A status pill with a 6px leading dot. Healthy states are quiet text with a green dot, never a green pill. */
export function Pill({ tone, children, className }: { tone: Tone; children: ReactNode; className?: string }) {
  return (
    <span className={cx("inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-[12.5px] font-medium", TONE[tone], className)}>
      <span aria-hidden className={cx("size-1.5 shrink-0 rounded-full", DOT[tone])} />{children}
    </span>
  );
}

function Capture({ c }: { c: EvvRow["capture"] }) {
  if (c.kind === "gps") return <Pill tone="quiet">{c.text}</Pill>;
  if (c.kind === "clockin") return <Pill tone="neutral">{c.text}</Pill>;
  return <Pill tone="warn">{c.text}</Pill>;
}

function Sync({ s }: { s: EvvRow["sync"] }) {
  if (s.kind === "rejected") return <Pill tone="danger">{s.text}</Pill>;
  if (s.kind === "pending" || s.kind === "open") return <Pill tone="warn">{s.text}</Pill>;
  if (s.kind === "accepted") return <Pill tone="quiet">{s.text}</Pill>;
  return <span className="text-[13px] text-hint">{s.text}</span>;
}

/* ---------- toolbar pieces ---------- */

const isTyping = (t: EventTarget | null) => { const el = t as HTMLElement | null; return Boolean(el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable)); };

/** The inline search with a "/" key: focus is instant, typing narrows what is loaded. */
export function SlashSearch({ value, onChange, placeholder = "Search client, PMI…" }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "/" && !e.metaKey && !e.ctrlKey && !isTyping(e.target)) { e.preventDefault(); box.current?.focus(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <label className="flex h-8 min-w-[200px] items-center gap-2 text-muted-foreground">
      <Search size={14} aria-hidden className="shrink-0 text-hint" />
      <input ref={box} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label="Search visits"
        onKeyDown={(e) => { if (e.key === "Escape") { onChange(""); e.currentTarget.blur(); } }}
        className="own-focus h-full min-w-0 flex-1 bg-transparent text-[13.5px] text-text outline-none placeholder:text-hint" />
      {value ? <button type="button" onClick={() => onChange("")} aria-label="Clear search" className="text-hint hover:text-text"><X size={14} /></button>
        : <kbd className={cx("rounded-[5px] border border-line px-1.5 text-[12px] leading-[18px] text-muted-foreground", MONO)}>/</kbd>}
    </label>
  );
}

export interface ViewTab { key: RowView; label: string; count: number; dot?: "warn" | "danger" }

/** Underline filter tabs, directory style: dot, label and a quiet count. */
export function UnderlineTabs({ tabs, value, onChange }: { tabs: ViewTab[]; value: RowView; onChange: (v: RowView) => void }) {
  return (
    <div role="group" aria-label="Filter visits" className="flex min-w-0 flex-wrap gap-x-5 gap-y-1">
      {tabs.map((t) => (
        <button key={t.key} type="button" aria-pressed={value === t.key} onClick={() => onChange(t.key)}
          className={cx("evv-utab inline-flex h-9 items-center gap-1.5 whitespace-nowrap text-[13.5px] transition-colors duration-150", value === t.key ? "font-semibold text-text" : "font-medium text-muted-foreground hover:text-text")}>
          {t.dot && <span aria-hidden className={cx("size-1.5 rounded-full", t.dot === "danger" ? "bg-danger" : "bg-warn")} />}
          {t.label}<span className={cx("text-[12.5px] font-normal text-hint", MONO)}>{t.count}</span>
        </button>
      ))}
    </div>
  );
}

/** Mirror a client filter into the URL without a server round trip, so ↑ ↓ in the drawer step through the same rows. */
export function writeParam(key: string, value: string | null) {
  const u = new URL(window.location.href);
  if (value) u.searchParams.set(key, value); else u.searchParams.delete(key);
  window.history.replaceState(window.history.state, "", u.toString());
}

export function useRowFilter(rows: EvvRow[], initial: RowView) {
  const [view, setViewState] = useState<RowView>(initial);
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const shown = rows.filter((r) => matchesView(r, view) && (!needle || `${r.client} ${r.pmi} ${r.caregiver} ${r.service} ${r.code}`.toLowerCase().includes(needle)));
  const setView = (v: RowView) => { setViewState(v); writeParam("view", v === "all" ? null : v); };
  return { view, setView, q, setQ, shown, count: (v: RowView) => rows.filter((r) => matchesView(r, v)).length };
}

/* ---------- the table ---------- */

const PAGE = 25;

/**
 * The EVV visit table on the directory kit (Dec 14, 2026): an unboxed hairline table, 12px headers,
 * a monogram and two lines for client and caregiver, 6px status dots, and a quiet footer with paging.
 * A row opens its visit in the drawer (`?visit=<id>`, server-rendered). In the queue it also
 * carries ticks for the batch actions.
 */
export function EvvTable({ rows, openId, selectable, empty, total }: { rows: EvvRow[]; openId?: string | null; selectable?: boolean; empty: string; total?: number }) {
  const router = useRouter();
  const sp = useSearchParams();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [page, setPage] = useState(0);
  const [pending, start] = useTransition();
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const at = Math.min(page, pages - 1);
  const slice = rows.slice(at * PAGE, at * PAGE + PAGE);
  const open = (id: string) => {
    const q = new URLSearchParams(window.location.search || sp.toString());
    if (q.get("visit") === id) q.delete("visit"); else q.set("visit", id);
    q.delete("roster");
    router.push(`/evv?${q}`, { scroll: false });
  };
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const sel = rows.filter((r) => picked.has(r.id));
  const finish = (msg: string, ok: boolean) => { toast[ok ? "success" : "error"](msg); setPicked(new Set()); router.refresh(); };
  const resubmit = () => start(async () => {
    // MN DHS safeguard: a live shift is never resubmitted; it is waiting on the caregiver's own clock-out.
    const eligible = sel.filter((r) => !r.open);
    const skipped = sel.length - eligible.length;
    let ok = 0; for (const r of eligible) { const x = await resubmitAction(r.id); if (x.ok) ok++; }
    finish(`Resubmitted ${ok} of ${eligible.length}.${skipped ? ` Skipped ${skipped} open clock-in${skipped === 1 ? "" : "s"}, still awaiting mobile clock-out.` : ""}`, ok === eligible.length);
  });
  const reviewed = () => start(async () => {
    let ok = 0; for (const r of sel) { const x = await reviewVisitAction(r.id); if (x.ok) ok++; }
    finish(`Marked ${ok} of ${sel.length} reviewed.`, ok === sel.length);
  });
  const th = "h-9 px-3 text-left text-[12px] font-semibold text-muted-foreground";
  const td = "px-3 py-2.5 align-middle";
  const tint = (r: EvvRow) => r.id === openId ? "bg-ok-soft" : picked.has(r.id) ? "bg-row-selected" : r.sync.kind === "rejected" ? "bg-danger-soft/60 hover:bg-danger-soft" : r.exception ? "bg-well hover:bg-panel" : "hover:bg-well";
  return (
    <div>
      {selectable && sel.length > 0 && (
        <div className="mb-2 flex h-10 items-center gap-1.5 rounded-[10px] bg-panel pl-3 pr-1.5">
          <span className={cx("mr-auto text-[13.5px] font-medium text-text", MONO)}>{sel.length} selected</span>
          <button type="button" disabled={pending} onClick={resubmit} className={cx("h-8 rounded-[8px] border border-line bg-card px-3 text-[13px] font-medium text-text disabled:opacity-50", PRESS)}>Resubmit eligible</button>
          <button type="button" disabled={pending} onClick={reviewed} className={cx("h-8 rounded-[8px] border border-line bg-card px-3 text-[13px] font-medium text-text disabled:opacity-50", PRESS)}>Mark reviewed</button>
          <button type="button" onClick={() => setPicked(new Set())} className={cx("h-8 rounded-[8px] px-3 text-[13px] text-muted-foreground hover:text-text", PRESS)}>Clear</button>
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] border-collapse text-[13.5px]">
          <thead>
            <tr className="border-b border-line">
              {selectable && <th className={cx(th, "w-8 pr-0")}><input type="checkbox" aria-label="Select all" checked={rows.length > 0 && sel.length === rows.length} onChange={() => setPicked(sel.length === rows.length ? new Set() : new Set(rows.map((r) => r.id)))} className="size-3.5 accent-[var(--text)]" /></th>}
              <th className={th}>Date and time</th>
              <th className={th}>Client and caregiver</th>
              <th className={th}>Service</th>
              <th className={th}>Verification</th>
              <th className={th}>HHAX status</th>
            </tr>
          </thead>
          <tbody>
            {slice.length === 0 ? (
              <tr><td colSpan={selectable ? 6 : 5} className="px-3 py-14 text-center text-[14px] text-muted-foreground">{empty}</td></tr>
            ) : slice.map((r) => (
              <tr key={r.id} id={`evv-row-${r.id}`} aria-selected={r.id === openId} onClick={() => open(r.id)} className={cx("cursor-pointer border-b border-line transition-colors duration-150", tint(r))}>
                {selectable && <td className={cx(td, "w-8 pr-0")} onClick={(e) => e.stopPropagation()}><input type="checkbox" aria-label={`Select ${r.client}, ${r.day}`} checked={picked.has(r.id)} onChange={() => toggle(r.id)} className="size-3.5 accent-[var(--text)]" /></td>}
                <td className={td}><div className="font-semibold text-text">{r.day}</div><div className={cx("text-[12.5px] text-muted-foreground", MONO)}>{r.time}</div></td>
                <td className={td}>
                  <div className="flex items-center gap-2.5">
                    <PersonAvatar name={r.client} toneKey={r.personId} size={30} />
                    <div className="min-w-0"><div className="truncate font-semibold text-text">{r.client}</div><div className="truncate text-[12.5px] text-muted-foreground"><span className={IDENT}>PMI {r.pmi}</span>, {r.caregiver}</div></div>
                  </div>
                </td>
                <td className={td}><div className="text-text">{r.service}</div><div className={cx("text-[12.5px] text-muted-foreground", IDENT)}>{r.code}</div></td>
                <td className={td}><Capture c={r.capture} /></td>
                <td className={td}><Sync s={r.sync} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className={cx("flex items-center justify-between gap-3 px-1 pt-3 text-[12.5px] text-hint", MONO)}>
        <span>Showing {slice.length} of {total ?? rows.length} visits</span>
        <span className="flex items-center gap-2">
          {pages > 1 && <button type="button" disabled={at === 0} onClick={() => setPage(at - 1)} className={cx("rounded-[6px] px-2 py-0.5 hover:text-text disabled:opacity-40", PRESS)}>Previous</button>}
          Page {at + 1} of {pages}
          {pages > 1 && <button type="button" disabled={at >= pages - 1} onClick={() => setPage(at + 1)} className={cx("rounded-[6px] px-2 py-0.5 hover:text-text disabled:opacity-40", PRESS)}>Next</button>}
        </span>
      </div>
    </div>
  );
}

/* ---------- Review Queue ---------- */

/**
 * The Review Queue (Dec 14, 2026): caregiver and service pills, underline tabs that filter the loaded
 * visits (All, Needs attention, Open clock-ins, HHAX rejected, Manual or delayed), a "/" search,
 * ticks and the batch bar. Resubmit skips open clock-ins.
 */
export function QueueView({ rows, filter, staff, services, openId, initialView, rangeLabel }: { rows: EvvRow[]; filter: Record<string, string>; staff: PillOption[]; services: PillOption[]; openId?: string | null; initialView: RowView; rangeLabel: string }) {
  const router = useRouter();
  const f = useRowFilter(rows, initialView);
  const go = (patch: Record<string, string | undefined>) => {
    const next: Record<string, string> = { ...filter, tab: "queue" };
    for (const [k, v] of Object.entries(patch)) { if (v) next[k] = v; else delete next[k]; }
    if (f.view !== "all") next.view = f.view;
    router.push(`/evv?${new URLSearchParams(next)}`);
  };
  const need = f.count("needs");
  const tabs: ViewTab[] = [
    { key: "all", label: "All visits", count: rows.length },
    { key: "needs", label: "Needs attention", count: need, dot: "warn" },
    { key: "open", label: "Open clock-ins", count: f.count("open"), dot: "warn" },
    { key: "rejected", label: "HHAX rejected", count: f.count("rejected"), dot: "danger" },
    { key: "manual", label: "Manual or delayed", count: f.count("manual"), dot: "warn" },
  ];
  return (
    <section className="rounded-[14px] border border-line bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[17px] font-semibold text-text">Review Queue</h2>
          <p className="mt-0.5 text-[13px] text-muted-foreground tabular-nums">All EVV visits in {rangeLabel}. Open clock-ins need a mobile prompt or a guarded override.</p>
        </div>
        <span className={cx("text-[13px] text-muted-foreground", MONO)}>{need} need attention</span>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <FilterPill label="All caregivers" value={filter.staffId ? [filter.staffId] : []} options={staff} single search onApply={(v) => go({ staffId: v[0] })} />
        <FilterPill label="All services" value={filter.serviceCode ? [filter.serviceCode] : []} options={services} single onApply={(v) => go({ serviceCode: v[0] })} />
      </div>
      <div className="mt-2 flex flex-wrap items-end justify-between gap-x-4 gap-y-2 border-b border-line">
        <UnderlineTabs tabs={tabs} value={f.view} onChange={f.setView} />
        <div className="pb-0.5"><SlashSearch value={f.q} onChange={f.setQ} /></div>
      </div>
      <EvvTable key={`${f.view}:${f.q}`} rows={f.shown} openId={openId} selectable total={f.shown.length} empty={f.q ? "Nothing matches that search." : "No visits here in these dates."} />
    </section>
  );
}
