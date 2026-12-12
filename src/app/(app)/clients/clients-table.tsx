"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Plus, Search } from "lucide-react";
import { toast } from "sonner";
import { cx } from "@/components/kit";
import { fmtMoney } from "@/lib/format";
import { setClientCode } from "./actions";

/**
 * The client directory (Dec 12, 2026, rebuilt to Tycoon's "01-clients-directory" mockup). Each row
 * says what a coordinator needs before opening the chart: the service and how much of the
 * authorization is burned, who is on the care team and whether they are oriented, and the one thing
 * holding the client up. The one-click fixes (text a signing code, schedule) sit on the row itself.
 * A healthy client reads "Active" in muted text beside a green dot, never a green pill.
 */

export type ClientStatus = "intake" | "active" | "discharged";

export interface ClientRow {
  id: string;
  name: string;
  pmi: string;
  status: ClientStatus;
  waiver: string;
  county: string;
  service: { label: string; code: string } | null;
  auth: { left: number; authorized: number; low: boolean; endDate: string } | null;
  dsps: { name: string; oriented: boolean }[];
  unoriented: number;
  holds: { n: number; cents: number } | null;
  live: boolean;
  unsigned: number;
  noCode: boolean;
  canText: boolean;
}

type Tab = "active" | "intake" | "attention" | "discharged" | "all";

const IDENT = "font-[family-name:var(--font-plex-mono),ui-monospace,monospace]";
const NUM = "[font-variant-numeric:tabular-nums]";

/** Share of the authorization left, 0 to 1. */
const share = (a: NonNullable<ClientRow["auth"]>) => a.left / Math.max(1, a.authorized);
/** Red under 4 units or at 15% or less; amber at 25% or less. */
const burnTone = (a: NonNullable<ClientRow["auth"]>) => (a.left < 4 || share(a) <= 0.15 ? "danger" : share(a) <= 0.25 ? "warn" : "ok");

/** Needs attention: not discharged, and no active authorization, a low one, someone not oriented, or no signing code. */
export const needsAttention = (r: ClientRow) =>
  r.status !== "discharged" && (!r.auth || r.auth.low || r.unoriented > 0 || r.noCode);

const initials = (name: string) => name.split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
const thru = (iso: string) => `Thru ${new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" }).format(new Date(`${iso}T12:00:00Z`))}`;

export function ClientsTable({ title, rows: initialRows, canAdd, canSchedule = false }: { title: string; rows: ClientRow[]; canAdd: boolean; canSchedule?: boolean }) {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("active");
  const [q, setQ] = useState("");
  // Clients who were just given a code on this screen, so the row updates before the server answers.
  const [coded, setCoded] = useState<Set<string>>(() => new Set());
  const rows = useMemo(() => initialRows.map((r) => (coded.has(r.id) ? { ...r, noCode: false } : r)), [initialRows, coded]);

  const counts: Record<Tab, number> = {
    active: rows.filter((r) => r.status === "active").length,
    intake: rows.filter((r) => r.status === "intake").length,
    attention: rows.filter(needsAttention).length,
    discharged: rows.filter((r) => r.status === "discharged").length,
    all: rows.length,
  };
  const tabs: { key: Tab; label: string }[] = [
    { key: "active", label: "Active" },
    { key: "intake", label: "Intake" },
    { key: "attention", label: "Needs attention" },
    { key: "discharged", label: "Discharged" },
    { key: "all", label: "All" },
  ];

  const shown = useMemo(() => {
    const base = tab === "attention" ? rows.filter(needsAttention) : tab === "all" ? rows : rows.filter((r) => r.status === tab);
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const list = words.length ? base.filter((r) => { const hay = `${r.name} ${r.pmi} ${r.waiver} ${r.county} ${r.service?.label ?? ""} ${r.service?.code ?? ""}`.toLowerCase(); return words.every((w) => hay.includes(w)); }) : base;
    // What needs someone first, then by name.
    return [...list].sort((a, b) => Number(needsAttention(b)) - Number(needsAttention(a)) || a.name.localeCompare(b.name));
  }, [rows, tab, q]);

  return (
    <div className="mx-auto w-full max-w-[1280px]">
      <div className="flex flex-wrap items-center gap-3 pt-4">
        <h1 className="mr-auto font-display text-[27px] leading-[1.15]">{title}</h1>
        <Segmented tabs={tabs} counts={counts} value={tab} onChange={setTab} />
        <label className="relative w-full sm:w-[260px]">
          <span className="sr-only">Search clients</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[#8C857D]" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, PMI, county, service"
            className="own-focus h-9 w-full rounded-[10px] bg-[#FAFAFA] pl-9 pr-3 text-[13.5px] text-[#1A1816] ring-1 ring-[#181615]/8 placeholder:text-[#8C857D] focus:bg-white focus:outline-none focus:ring-[#181615]/20 max-sm:text-[16px]" />
        </label>
        {canAdd && (
          <Link href="/clients/migrate" className="inline-flex h-9 items-center rounded-[10px] bg-white px-3.5 text-[13.5px] font-medium text-[#1A1816] ring-1 ring-[#181615]/12 transition-[background-color,transform] duration-150 hover:bg-[#F6F5F3] active:scale-[0.97]">
            Switch to EVVora
          </Link>
        )}
        {canAdd && (
          <Link href="/clients/new" className="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-[#231F1D] px-4 text-[13.5px] font-medium text-white transition-[background-color,transform] duration-150 hover:bg-[#352F2C] active:scale-[0.97]">
            <Plus className="size-4" strokeWidth={2} />Add client
          </Link>
        )}
      </div>

      <div className="mt-5 overflow-x-auto">
        <table className="w-full min-w-[1000px] border-collapse text-left">
          <thead>
            <tr className="border-b border-[#F0EEEA] text-[11.5px] font-semibold uppercase tracking-[0.06em] text-[#8C857D]">
              <th className="py-3 pl-1 pr-4 font-semibold">Client</th>
              <th className="py-3 pr-4 font-semibold">PMI</th>
              <th className="py-3 pr-4 font-semibold">Authorizations</th>
              <th className="py-3 pr-4 font-semibold">Care team</th>
              <th className="py-3 pr-4 font-semibold">Status</th>
              <th className="py-3 pr-1 text-right font-semibold">Quick actions</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id} onClick={() => router.push(`/clients/${r.id}`)} className="cursor-pointer border-b border-[#F0EEEA] transition-colors hover:bg-[#F9F8F6]">
                <td className="py-3 pl-1 pr-4">
                  <div className="flex items-center gap-3">
                    <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-[#F2F1EE] text-[11.5px] font-semibold text-[#46413C]">{initials(r.name)}</span>
                    <div className="min-w-0">
                      <Link href={`/clients/${r.id}`} onClick={(e) => e.stopPropagation()} className="block truncate text-[14px] font-semibold text-[#1A1816]">{r.name}</Link>
                      <span className="block truncate text-[12.5px] text-[#68625A]">{[r.waiver, r.county && `${r.county} County`].filter(Boolean).join(", ")}</span>
                    </div>
                  </div>
                </td>
                <td className={cx(IDENT, "py-3 pr-4 text-[13px] text-[#46413C]")}>{r.pmi}</td>
                <td className="py-3 pr-4"><AuthCell r={r} /></td>
                <td className="py-3 pr-4"><TeamCell r={r} /></td>
                <td className="py-3 pr-4"><StatusCell r={r} /></td>
                <td className="py-3 pr-1 text-right" onClick={(e) => e.stopPropagation()}>
                  <div className="flex items-center justify-end gap-1.5">
                    {r.noCode && canAdd ? (
                      <TextCodeButton row={r} onCoded={() => setCoded((s) => new Set(s).add(r.id))} />
                    ) : canSchedule && r.status !== "discharged" ? (
                      <Link href={`/scheduling/new?personId=${r.id}`} className={QUIET}>Schedule</Link>
                    ) : null}
                    <Link href={`/clients/${r.id}`} className="inline-flex h-7 items-center gap-1 rounded-[7px] bg-[#231F1D] px-2.5 text-[12.5px] font-semibold text-white transition-[background-color,transform] duration-150 hover:bg-[#352F2C] active:scale-[0.97]">Open <span aria-hidden>→</span></Link>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {shown.length === 0 && <p className="py-10 text-center text-[14px] text-[#68625A]">{q ? "Nobody matches that search." : tab === "attention" ? "Nothing needs attention." : "No clients here."}</p>}
      </div>
    </div>
  );
}

const QUIET = "inline-flex h-7 items-center rounded-[7px] bg-white px-2.5 text-[12.5px] font-semibold text-[#1A1816] ring-1 ring-[#181615]/12 transition-[background-color,transform] duration-150 hover:bg-[#F6F6F7] active:scale-[0.97] disabled:opacity-60";

/** Filter tabs as one segmented control; a single thumb glides to the selected segment. */
function Segmented({ tabs, counts, value, onChange }: { tabs: { key: Tab; label: string }[]; counts: Record<Tab, number>; value: Tab; onChange: (t: Tab) => void }) {
  const wrap = useRef<HTMLDivElement>(null);
  const thumb = useRef<HTMLSpanElement>(null);
  // The thumb is moved by writing its style directly: measuring the segment is a layout read, not state.
  useEffect(() => {
    const place = () => {
      const el = wrap.current?.querySelector<HTMLButtonElement>(`[data-seg="${value}"]`);
      if (!el || !thumb.current) return;
      thumb.current.style.width = `${el.offsetWidth}px`;
      thumb.current.style.transform = `translateX(${el.offsetLeft}px)`;
      thumb.current.style.opacity = "1";
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [value]);
  return (
    <div ref={wrap} role="tablist" aria-label="Filter clients" className="relative flex max-w-full items-center overflow-x-auto rounded-[10px] bg-[#F6F6F7] p-[3px]">
      <span ref={thumb} aria-hidden className="seg-thumb absolute left-0 top-[3px] h-[calc(100%-6px)] rounded-[8px] bg-white opacity-0 shadow-[0_1px_2px_rgba(24,22,21,0.08),0_0_0_1px_rgba(24,22,21,0.05)]" />
      {tabs.map((t) => (
        <button key={t.key} data-seg={t.key} type="button" role="tab" aria-selected={value === t.key} onClick={() => onChange(t.key)}
          className={cx("relative z-10 inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[8px] px-3 text-[13px] transition-colors duration-150", value === t.key ? "font-semibold text-[#1A1816]" : "text-[#68625A] hover:text-[#1A1816]")}>
          {t.key === "attention" && counts.attention > 0 && <span aria-hidden className="size-1.5 rounded-full bg-[#C2741C]" />}
          {t.label}<span className={cx(NUM, "text-[12px] text-[#8C857D]")}>{counts[t.key]}</span>
        </button>
      ))}
    </div>
  );
}

function AuthCell({ r }: { r: ClientRow }) {
  if (!r.auth) return <span className="text-[13px] text-[#A62B2B]">No active authorization</span>;
  const tone = burnTone(r.auth);
  const pct = Math.round(share(r.auth) * 100);
  const color = tone === "danger" ? "#A62B2B" : tone === "warn" ? "#C2741C" : "#231F1D";
  return (
    <div className="w-[230px]">
      <div className="flex items-center gap-2">
        {r.service && <span title={r.service.code} className="max-w-[140px] truncate rounded-[5px] bg-[#F2F1EE] px-1.5 py-px text-[11.5px] font-semibold text-[#46413C]">{r.service.label}</span>}
        <span className={cx(NUM, "shrink-0 whitespace-nowrap text-[13px] font-semibold text-[#1A1816]")}>{thru(r.auth.endDate)}</span>
      </div>
      <div className="mt-1.5 h-[3.5px] overflow-hidden rounded-full bg-[#F0EEEA]">
        <div className="h-full rounded-full" style={{ width: `${Math.max(2, pct)}%`, backgroundColor: color }} />
      </div>
      <span className={cx(NUM, "mt-1 block text-[12px]", tone === "danger" ? "text-[#A62B2B]" : tone === "warn" ? "text-[#9A5B13]" : "text-[#68625A]")}>
        {r.auth.left.toLocaleString("en-US")} / {r.auth.authorized.toLocaleString("en-US")}u left ({pct}%)
      </span>
    </div>
  );
}

function TeamCell({ r }: { r: ClientRow }) {
  if (!r.dsps.length) return <span className="text-[13px] text-[#8C857D]">Unassigned</span>;
  return (
    <div>
      <div className="flex items-center gap-2">
        <span className="flex -space-x-1.5">
          {r.dsps.slice(0, 3).map((d) => (
            <span key={d.name} title={d.oriented ? d.name : `${d.name}, orientation pending`} className="relative grid size-7 place-items-center rounded-full bg-[#F2F1EE] text-[10px] font-semibold tracking-[-0.02em] text-[#46413C] ring-2 ring-white">
              {initials(d.name)}
              {!d.oriented && <span aria-hidden className="absolute -right-0.5 -top-0.5 size-1.5 rounded-full bg-[#C2741C] ring-1 ring-white" />}
            </span>
          ))}
        </span>
        <span className={cx(NUM, "text-[13px] text-[#46413C]")}>{r.dsps.length}</span>
      </div>
      {r.unoriented > 0 && <span className="mt-1 block text-[12px] font-medium text-[#9A5B13]">{r.unoriented} orientation{r.unoriented === 1 ? "" : "s"} pending</span>}
    </div>
  );
}

/** The client's status in muted text, then the one thing holding them up, as a small tinted note. */
function StatusCell({ r }: { r: ClientRow }) {
  const dot = r.status === "active" ? "bg-[#2F6B4F]" : r.status === "intake" ? "bg-[#B85A3F]" : "bg-[#B3ADA5]";
  const label = r.status === "active" ? "Active" : r.status === "intake" ? "Intake" : "Discharged";
  let note: { tone: "danger" | "warn" | "clay"; text: string } | null = null;
  if (r.status !== "discharged") {
    if (r.holds?.n) note = { tone: "danger", text: `${r.holds.n} hold${r.holds.n === 1 ? "" : "s"} (${fmtMoney(r.holds.cents / 100)})` };
    else if (!r.auth) note = { tone: "danger", text: "No active auth" };
    else if (r.noCode) note = { tone: "danger", text: "No signing code" };
    else if (r.auth.low) note = { tone: "warn", text: `${r.auth.left.toLocaleString("en-US")}u left` };
    else if (r.unsigned > 0) note = { tone: "warn", text: `${r.unsigned} unsigned note${r.unsigned === 1 ? "" : "s"}` };
    else if (r.live) note = { tone: "clay", text: "On shift now" };
  }
  return (
    <div className="flex flex-col items-start gap-1">
      <span className="inline-flex items-center gap-1.5 text-[13px] text-[#68625A]"><span aria-hidden className={cx("size-1.5 rounded-full", dot)} />{label}</span>
      {note && (
        <span className={cx(NUM, "rounded-[6px] px-1.5 py-px text-[12px] font-medium", note.tone === "danger" ? "bg-[#FBF1F1] text-[#A62B2B]" : note.tone === "warn" ? "bg-[#FCF6EC] text-[#9A5B13]" : "bg-[#FDF2EE] text-[#8F3F29]")}>{note.text}</span>
      )}
    </div>
  );
}

/** One click gives the client a new signing code and texts it when texting is set up for them. */
function TextCodeButton({ row, onCoded }: { row: ClientRow; onCoded: () => void }) {
  const [pending, start] = useTransition();
  const first = row.name.split(" ")[0];
  return (
    <button type="button" disabled={pending} className={QUIET}
      onClick={() => {
        onCoded();
        start(async () => {
          const r = await setClientCode(row.id);
          if (!r.code) { toast.error(r.message ?? "The code could not be created."); return; }
          if (r.texted) toast.success(`New signing code texted to ${first}.`);
          else toast.message(`Signing code ${r.code} for ${first}`, { description: `Read it to ${first} now. ${r.message ?? ""}`.trim(), duration: 20_000 });
          if (r.referenceError) toast.error("The code works, but it could not be saved for later reference.");
        });
      }}>
      {pending ? "Sending…" : row.canText ? "Text code" : "New code"}
    </button>
  );
}
