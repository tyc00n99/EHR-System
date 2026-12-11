"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { X } from "lucide-react";
import { FilterPill, type PillOption } from "@/components/filter-pill";
import { cx } from "@/components/kit";
import { resubmitAction, reviewVisitAction } from "./actions";
import { AMBER, MONO, IDENT, QUIET, RED, type EvvRow } from "./ui";

/** The capture cell: plain grey for GPS, a pill only for a manual or unverified visit. */
function Capture({ c }: { c: EvvRow["capture"] }) {
  if (c.kind === "gps") return <span className={cx("text-[13px]", QUIET)}>{c.text}</span>;
  return <span className={cx("inline-flex items-center rounded-full px-2 py-0.5 text-[12.5px] font-medium", AMBER)}>! {c.text}</span>;
}

/** The HHAX cell: plain grey when accepted or simply queued, amber while pending, red when rejected. */
function Sync({ s }: { s: EvvRow["sync"] }) {
  if (s.kind === "rejected") return <span className={cx("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[12.5px] font-medium", RED)}><X size={12} aria-hidden />{s.text}</span>;
  if (s.kind === "pending") return <span className={cx("inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[12.5px] font-medium", AMBER)}><span aria-hidden className="size-1.5 rounded-full bg-[#9A5B13]" />{s.text}</span>;
  return <span className={cx("text-[13px]", QUIET)}>{s.text}</span>;
}

/**
 * The EVV visit table (Dec 10, 2026): borderless, separated rows, no row rules. A row opens its visit
 * in the drawer (`?visit=<id>`, server-rendered); the open row is a soft sky pill. In the queue it
 * also carries ticks for the batch actions.
 */
export function EvvTable({ rows, openId, selectable, empty }: { rows: EvvRow[]; openId?: string | null; selectable?: boolean; empty: string }) {
  const router = useRouter();
  const sp = useSearchParams();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [pending, start] = useTransition();
  const open = (id: string) => { const q = new URLSearchParams(sp); if (q.get("visit") === id) q.delete("visit"); else q.set("visit", id); router.push(`/evv?${q}`, { scroll: false }); };
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const sel = rows.filter((r) => picked.has(r.id));
  const run = (label: string, fn: (id: string) => Promise<{ ok?: boolean; message?: string }>) => start(async () => {
    let ok = 0; for (const r of sel) { const x = await fn(r.id); if (x.ok) ok++; }
    toast[ok === sel.length ? "success" : "error"](`${label}: ${ok} of ${sel.length} done.`); setPicked(new Set()); router.refresh();
  });
  const th = cx("px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-[0.08em] text-[#68625A] first:rounded-l-[9px] last:rounded-r-[9px]");
  const td = "px-3 py-2.5 align-middle first:rounded-l-[11px] last:rounded-r-[11px]";
  return (
    <div>
      {selectable && sel.length > 0 && (
        <div className="mb-2 flex h-10 items-center gap-1.5 rounded-[11px] bg-[#F6F6F7] pl-3 pr-1.5">
          <span className="mr-auto text-[13.5px] font-medium text-[#1A1816]">{sel.length} selected</span>
          <button type="button" disabled={pending} onClick={() => run("Resubmit", resubmitAction)} className="h-8 rounded-[8px] bg-white px-3 text-[13px] font-medium text-[#1A1816] shadow-[0_1px_2px_rgba(15,23,42,0.04)] disabled:opacity-50">Resubmit</button>
          <button type="button" disabled={pending} onClick={() => run("Mark reviewed", (id) => reviewVisitAction(id))} className="h-8 rounded-[8px] bg-white px-3 text-[13px] font-medium text-[#1A1816] shadow-[0_1px_2px_rgba(15,23,42,0.04)] disabled:opacity-50">Mark reviewed</button>
          <button type="button" onClick={() => setPicked(new Set())} className="h-8 rounded-[8px] px-3 text-[13px] text-[#68625A] hover:text-[#1A1816]">Clear</button>
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] border-separate border-spacing-y-[3px] text-[13.5px]">
          <thead>
            <tr className="bg-[#F6F6F7]">
              {selectable && <th className={cx(th, "w-8 pr-0")}><input type="checkbox" aria-label="Select all" checked={rows.length > 0 && sel.length === rows.length} onChange={() => setPicked(sel.length === rows.length ? new Set() : new Set(rows.map((r) => r.id)))} className="size-3.5 accent-[#B85A3F]" /></th>}
              <th className={th}>Date &amp; time</th>
              <th className={th}>Client &amp; caregiver</th>
              <th className={th}>Service</th>
              <th className={th}>Capture</th>
              <th className={th}>HHAX sync</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td colSpan={selectable ? 6 : 5} className="px-3 py-14 text-center text-[14px] text-[#68625A]">{empty}</td></tr>
            ) : rows.map((r) => {
              const on = r.id === openId;
              return (
                <tr key={r.id} id={`evv-row-${r.id}`} aria-selected={on} onClick={() => open(r.id)} className={cx("cursor-pointer transition-colors", on ? "bg-[#FDF2EE]" : picked.has(r.id) ? "bg-[#fbfaf8]" : "hover:bg-[#fbfaf8]")}>
                  {selectable && <td className={cx(td, "w-8 pr-0")} onClick={(e) => e.stopPropagation()}><input type="checkbox" aria-label={`Select ${r.client}, ${r.day}`} checked={picked.has(r.id)} onChange={() => toggle(r.id)} className="size-3.5 accent-[#B85A3F]" /></td>}
                  <td className={td}><div className="font-semibold text-[#1A1816]">{r.day}</div><div className={cx("text-[12px] text-[#68625A]", MONO)}>{r.time}</div></td>
                  <td className={td}><div className="font-semibold text-[#1A1816]">{r.client}</div><div className={cx("text-[12px] text-[#68625A]", IDENT)}>PMI {r.pmi} | {r.caregiver}</div></td>
                  <td className={td}><div className="text-[#1A1816]">{r.service}</div><div className={cx("text-[12px] text-[#68625A]", IDENT)}>{r.code}</div></td>
                  <td className={td}><Capture c={r.capture} /></td>
                  <td className={td}><Sync s={r.sync} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/**
 * The queue's filter row: Needs attention, HHAX rejected and Manual / edited as one-tap chips, the
 * caregiver and service pills, and a "/" box that narrows the loaded rows as you type.
 */
export function QueueFilters({ filter, counts, staff, services, q, onQ }: { filter: Record<string, string>; counts: { attention: number; rejected: number; manual: number }; staff: PillOption[]; services: PillOption[]; q: string; onQ: (v: string) => void }) {
  const router = useRouter();
  const box = useRef<HTMLInputElement>(null);
  const go = (patch: Record<string, string | undefined>) => {
    const next: Record<string, string> = { ...filter, tab: "queue" };
    delete next.visit;
    for (const [k, v] of Object.entries(patch)) { if (v) next[k] = v; else delete next[k]; }
    router.push(`/evv?${new URLSearchParams(next)}`);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key === "/" && !(t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable))) { e.preventDefault(); box.current?.focus(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const chip = (on: boolean, tone: "amber" | "red" | "plain") => cx("inline-flex h-9 shrink-0 items-center gap-1.5 rounded-[9px] px-3 text-[13px] font-medium transition-colors",
    on ? (tone === "red" ? RED : tone === "amber" ? AMBER : "bg-[#1A1816] text-white") : "bg-white text-[#46413C] shadow-[0_1px_2px_rgba(15,23,42,0.04)] hover:bg-[#fbfaf8]");
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <button type="button" aria-pressed={filter.needsAttention === "true"} onClick={() => go({ needsAttention: filter.needsAttention === "true" ? undefined : "true" })} className={chip(filter.needsAttention === "true", "amber")}>Needs attention ({counts.attention})</button>
      <button type="button" aria-pressed={filter.rejected === "true"} onClick={() => go({ rejected: filter.rejected === "true" ? undefined : "true" })} className={chip(filter.rejected === "true", "red")}>HHAX Rejected{counts.rejected ? ` (${counts.rejected})` : ""}</button>
      <button type="button" aria-pressed={filter.manualOrCorrected === "true"} onClick={() => go({ manualOrCorrected: filter.manualOrCorrected === "true" ? undefined : "true" })} className={chip(filter.manualOrCorrected === "true", "amber")}>Manual / Edited{counts.manual ? ` (${counts.manual})` : ""}</button>
      <FilterPill label="Caregiver" value={filter.staffId ? [filter.staffId] : []} options={staff} single search onApply={(v) => go({ staffId: v[0] })} />
      <FilterPill label="Service" value={filter.serviceCode ? [filter.serviceCode] : []} options={services} single onApply={(v) => go({ serviceCode: v[0] })} />
      <label className="ml-auto flex h-9 min-w-[220px] items-center rounded-[9px] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        <input ref={box} value={q} onChange={(e) => onQ(e.target.value)} placeholder="Filter client, PMI, caregiver…" aria-label="Filter visits" className="own-focus h-full min-w-0 flex-1 bg-transparent px-3 text-[13.5px] text-[#1A1816] outline-none placeholder:text-[#8C857D]" />
        {q ? <button type="button" onClick={() => onQ("")} aria-label="Clear filter" className="mr-2 text-[#8C857D] hover:text-[#46413C]"><X size={14} /></button>
          : <kbd className={cx("mr-2 rounded-[5px] bg-[#F6F6F7] px-1.5 text-[11.5px] leading-[18px] text-[#68625A]", MONO)}>/</kbd>}
      </label>
    </div>
  );
}

/** The Review Queue body: filters over the table, with the "/" box narrowing what is loaded. */
export function QueueView({ rows, filter, counts, staff, services, openId }: { rows: EvvRow[]; filter: Record<string, string>; counts: { attention: number; rejected: number; manual: number }; staff: PillOption[]; services: PillOption[]; openId?: string | null }) {
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const shown = needle ? rows.filter((r) => `${r.client} ${r.pmi} ${r.caregiver} ${r.service} ${r.code}`.toLowerCase().includes(needle)) : rows;
  return (
    <div>
      <QueueFilters filter={filter} counts={counts} staff={staff} services={services} q={q} onQ={setQ} />
      <div className="rounded-[14px] bg-white p-3 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-4">
        <EvvTable rows={shown} openId={openId} selectable empty={needle ? "Nothing matches that filter." : "No visits in these dates."} />
      </div>
    </div>
  );
}
