"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Plus, Search } from "lucide-react";
import { cx } from "@/components/kit";
import { fmtMoney } from "@/lib/format";

/**
 * The client directory (Dec 12, 2026): unboxed on the white page. Each row says what a coordinator
 * needs before opening the chart: the service and waiver, how much of the authorization is left,
 * who is assigned, and the one thing holding the client up. A healthy client reads "On track" in
 * muted text, never a green pill.
 */

export type ClientStatus = "intake" | "active" | "discharged";

export interface ClientRow {
  id: string;
  name: string;
  pmi: string;
  status: ClientStatus;
  waiver: string;
  service: { label: string; code: string } | null;
  auth: { left: number; authorized: number; low: boolean } | null;
  dsps: string[];
  holds: { n: number; cents: number } | null;
  live: boolean;
  unsigned: number;
  noCode: boolean;
}

type Tab = "all" | "attention" | "shift" | "low" | "discharged";

const IDENT = "font-[family-name:var(--font-plex-mono),ui-monospace,monospace]";
const NUM = "[font-variant-numeric:tabular-nums]";
const needs = (r: ClientRow) => Boolean(r.holds?.n) || r.unsigned > 0 || r.noCode || Boolean(r.auth?.low);

export function ClientsTable({ title, rows, canAdd }: { title: string; rows: ClientRow[]; canAdd: boolean }) {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("all");
  const [q, setQ] = useState("");

  const current = useMemo(() => rows.filter((r) => r.status !== "discharged"), [rows]);
  const counts = {
    all: current.length,
    attention: current.filter(needs).length,
    shift: current.filter((r) => r.live).length,
    low: current.filter((r) => r.auth?.low).length,
    discharged: rows.length - current.length,
  };
  const tabs: { key: Tab; label: string }[] = [
    { key: "all", label: "All" },
    { key: "attention", label: "Needs attention" },
    { key: "shift", label: "On shift" },
    { key: "low", label: "Low auth" },
    ...(counts.discharged ? [{ key: "discharged" as Tab, label: "Discharged" }] : []),
  ];

  const shown = useMemo(() => {
    const base = tab === "discharged" ? rows.filter((r) => r.status === "discharged")
      : tab === "attention" ? current.filter(needs)
      : tab === "shift" ? current.filter((r) => r.live)
      : tab === "low" ? current.filter((r) => r.auth?.low)
      : current;
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const list = words.length ? base.filter((r) => { const hay = `${r.name} ${r.pmi} ${r.waiver} ${r.service?.code ?? ""}`.toLowerCase(); return words.every((w) => hay.includes(w)); }) : base;
    // What needs someone first, then by name.
    return [...list].sort((a, b) => Number(needs(b)) - Number(needs(a)) || Number(b.live) - Number(a.live) || a.name.localeCompare(b.name));
  }, [rows, current, tab, q]);

  const active = rows.filter((r) => r.status === "active").length;
  return (
    <div className="mx-auto w-full max-w-[1280px]">
      <div className="flex flex-wrap items-end justify-between gap-4 pt-4">
        <div>
          <h1 className="text-[30px]">{title}</h1>
          <p className="mt-1.5 text-[14px] text-[#68625A]"><span className={NUM}>{active}</span> active client{active === 1 ? "" : "s"}{counts.attention > 0 && <>, <span className={NUM}>{counts.attention}</span> need{counts.attention === 1 ? "s" : ""} attention today</>}</p>
        </div>
        {canAdd && (
          <Link href="/clients/new" className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[#231F1D] px-5 text-[14px] font-medium text-white transition-[background-color,transform] duration-150 hover:bg-[#352F2C] active:scale-[0.97]">
            <Plus className="size-4" strokeWidth={2} />New client
          </Link>
        )}
      </div>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-b border-[#F0EEEA] pb-4">
        <div role="tablist" aria-label="Filter clients" className="flex flex-wrap items-center gap-1">
          {tabs.map((t) => (
            <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)}
              className={cx("inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[13.5px] transition-colors", tab === t.key ? "bg-[#F2F1EE] font-semibold text-[#1A1816]" : "text-[#46413C] hover:bg-[#F6F6F7] hover:text-[#1A1816]")}>
              {t.label}<span className={cx(NUM, "text-[12.5px] text-[#8C857D]")}>{counts[t.key]}</span>
            </button>
          ))}
        </div>
        <label className="relative w-full sm:w-[300px]">
          <span className="sr-only">Search clients</span>
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-[#8C857D]" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search client, PMI, or waiver…"
            className="own-focus h-9 w-full rounded-full bg-[#FAFAFA] pl-9 pr-4 text-[13.5px] text-[#1A1816] ring-1 ring-[#181615]/6 placeholder:text-[#8C857D] focus:bg-white focus:outline-none focus:ring-[#181615]/16 max-sm:text-[16px]" />
        </label>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[920px] border-collapse text-left">
          <thead>
            <tr className="border-b border-[#F0EEEA] text-[11.5px] font-semibold uppercase tracking-[0.06em] text-[#8C857D]">
              <th className="py-3 pl-3 pr-4 font-semibold">Client</th>
              <th className="py-3 pr-4 font-semibold">Service &amp; waiver</th>
              <th className="py-3 pr-4 font-semibold">Authorization</th>
              <th className="py-3 pr-4 font-semibold">Assigned DSP</th>
              <th className="py-3 pr-4 font-semibold">Status</th>
              <th className="py-3 pr-3 text-right font-semibold">Chart</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id} onClick={() => router.push(`/clients/${r.id}`)} className="group cursor-pointer border-b border-[#F0EEEA] transition-colors hover:bg-[#F9F8F6]">
                <td className="py-3 pl-3 pr-4 align-top">
                  <Link href={`/clients/${r.id}`} onClick={(e) => e.stopPropagation()} className="block text-[14px] font-semibold text-[#1A1816]">{r.name}</Link>
                  <span className={cx(IDENT, "mt-0.5 block text-[12px] text-[#8C857D]")}>PMI {r.pmi}</span>
                </td>
                <td className="py-3 pr-4 align-top">
                  <span className="block text-[13.5px] text-[#1A1816]">{r.service?.label ?? <span className="text-[#8C857D]">No active authorization</span>}</span>
                  <span className="mt-1 flex items-center gap-2">
                    {r.service && <span className={cx(IDENT, "text-[12px] text-[#68625A]")}>{r.service.code}</span>}
                    {r.waiver && <span className="rounded-[5px] bg-[#F2F1EE] px-1.5 py-px text-[11px] font-semibold text-[#46413C]">{r.waiver}</span>}
                  </span>
                </td>
                <td className="py-3 pr-4 align-top">
                  {r.auth ? (
                    <div className="w-[160px]">
                      <span className={cx(NUM, "text-[13.5px] font-medium", r.auth.low ? "text-[#A62B2B]" : "text-[#1A1816]")}>{r.auth.left.toLocaleString("en-US")} / {r.auth.authorized.toLocaleString("en-US")} u left</span>
                      <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-[#F0EEEA]">
                        <div className={cx("h-full rounded-full", r.auth.low ? "bg-[#A62B2B]" : "bg-[#231F1D]")} style={{ width: `${Math.round((r.auth.left / Math.max(1, r.auth.authorized)) * 100)}%` }} />
                      </div>
                    </div>
                  ) : <span className="text-[13px] text-[#8C857D]">None active</span>}
                </td>
                <td className="py-3 pr-4 align-top text-[13.5px] text-[#46413C]">
                  {r.dsps.length ? <>{r.dsps[0]}{r.dsps.length > 1 && <span className="text-[#8C857D]"> +{r.dsps.length - 1}</span>}</> : <span className="text-[#8C857D]">Unassigned</span>}
                </td>
                <td className="py-3 pr-4 align-top"><StatusCell r={r} /></td>
                <td className="py-3 pr-3 text-right align-top">
                  <span className="whitespace-nowrap text-[13.5px] text-[#8C857D] group-hover:hidden">Open ›</span>
                  <span className="hidden whitespace-nowrap text-[13.5px] font-semibold text-[#8F3F29] group-hover:inline">Open chart ›</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {shown.length === 0 && <p className="py-10 text-center text-[14px] text-[#68625A]">{q ? "Nobody matches that search." : "No clients here."}</p>}
      </div>
      {shown.length > 0 && <p className="pt-4 text-[13px] text-[#8C857D]">Showing <span className={NUM}>{shown.length}</span> of <span className={NUM}>{tab === "discharged" ? counts.discharged : counts.all}</span> {tab === "discharged" ? "discharged" : "current"} clients</p>}
    </div>
  );
}

function Dot({ tone }: { tone: "danger" | "warn" | "clay" }) {
  return <span aria-hidden className={cx("mt-[7px] size-1.5 shrink-0 rounded-full", tone === "danger" ? "bg-[#A62B2B]" : tone === "warn" ? "bg-[#9A5B13]" : "bg-[#B85A3F]")} />;
}

/** The one thing holding this client up, in order of what costs the agency most. */
function StatusCell({ r }: { r: ClientRow }) {
  const sub = r.unsigned > 0 ? `${r.unsigned} unsigned note${r.unsigned === 1 ? "" : "s"}` : null;
  if (r.status === "discharged") return <span className="text-[13.5px] text-[#8C857D]">Discharged</span>;
  if (r.holds?.n) return <Line tone="danger" text={`${r.holds.n} hold${r.holds.n === 1 ? "" : "s"} (${fmtMoney(r.holds.cents / 100)})`} sub={sub} />;
  if (r.live) return <Line tone="clay" text="On shift now" sub={sub} />;
  if (r.unsigned > 0) return <Line tone="warn" text={sub!} />;
  if (r.noCode) return <Line tone="warn" text="Signing code due" />;
  if (r.auth?.low) return <Line tone="danger" text="Low authorization" />;
  if (r.status === "intake") return <span className="text-[13.5px] text-[#8C857D]">Intake</span>;
  return <span className="text-[13.5px] text-[#8C857D]">On track</span>;
}

function Line({ tone, text, sub }: { tone: "danger" | "warn" | "clay"; text: string; sub?: string | null }) {
  const color = tone === "danger" ? "text-[#A62B2B]" : tone === "warn" ? "text-[#9A5B13]" : "text-[#8F3F29]";
  return (
    <div className="flex gap-2">
      <Dot tone={tone} />
      <div>
        <span className={cx("block text-[13.5px] font-medium [font-variant-numeric:tabular-nums]", color)}>{text}</span>
        {sub && <span className="block text-[12px] text-[#8C857D]">{sub}</span>}
      </div>
    </div>
  );
}
