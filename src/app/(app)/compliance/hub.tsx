"use client";

import { Dialog } from "@base-ui/react/dialog";
import { Popover } from "@base-ui/react/popover";
import { Check, Clock, Download, FileX, Hourglass, Minus, Search, TriangleAlert, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { cx } from "@/components/kit";
import { cellMatches, cellText, STATUS_WORD, type CellStatus, type HubCell, type HubCounts, type HubFilter } from "@/lib/compliance-hub";
import { fmtDate } from "@/lib/format";
import { HIT_PCT, RULE_HITS, WINDOW } from "@/lib/note-similarity";
import { Marked } from "../visits/record/audit-protection";
import { TaskActions } from "../tasks/task-actions";

export type View = "staff" | "clients" | "notes";

export interface StaffRow { id: string; name: string; fullName: string; title: string; fraction: { ok: number; total: number }; cells: HubCell[]; file: HubCell[] }
export interface ClientRow { id: string; name: string; pmi: string; waiver: string; county: string; fraction: { ok: number; total: number }; cells: HubCell[] }
export interface FlagRow { id: string; title: string; summary: string; status: "open" | "resolved"; severity: "needs_review" | "blocker"; stamp: string; resolvedOn: string }
export interface FlagDetail {
  taskId: string; resolved: boolean; note: string; staffId: string; name: string; client: string; service: string;
  hits: number; hitLine: string; window: { id: string; day: string; pct: number | null }[];
  baseline: { day: string; text: string; ranges: [number, number][] } | null;
  flagged: { day: string; pct: number; text: string; ranges: [number, number][] } | null;
  messageHref: string | null; returnLabel: string | null; returned: boolean;
}

type Col = { key: string; label: string };

/* ------------------------------------------------------------------ status chips */

const TONE: Record<CellStatus, string> = {
  ok: "bg-[var(--cp-green-soft)] text-[var(--cp-green)] border-[var(--cp-green-ring)]",
  due_soon: "bg-[var(--cp-warn-soft)] text-[var(--cp-warn)] border-[var(--cp-warn-ring)]",
  pending: "bg-[var(--cp-warn-soft)] text-[var(--cp-warn)] border-[var(--cp-warn-ring)]",
  overdue: "bg-[var(--cp-danger-soft)] text-[var(--cp-danger)] border-[var(--cp-danger-ring)]",
  missing: "bg-[var(--cp-danger-soft)] text-[var(--cp-danger)] border-[var(--cp-danger-ring)]",
  undocumented: "bg-[var(--cp-danger-soft)] text-[var(--cp-danger)] border-[var(--cp-danger-ring)]",
  none: "bg-[var(--cp-recess)] text-[var(--cp-ink2)] border-[var(--cp-line2)]",
};

function StatusIcon({ status, size = 13 }: { status: CellStatus; size?: number }) {
  const p = { size, strokeWidth: 2.2, "aria-hidden": true } as const;
  if (status === "ok") return <Check {...p} />;
  if (status === "due_soon") return <Clock {...p} />;
  if (status === "pending") return <Hourglass {...p} />;
  if (status === "undocumented") return <FileX {...p} />;
  if (status === "none") return <Minus {...p} />;
  return <TriangleAlert {...p} />;
}

function Chip({ status, children, className }: { status: CellStatus; children: ReactNode; className?: string }) {
  return (
    <span className={cx("inline-flex h-7 items-center justify-center gap-1 whitespace-nowrap rounded-md border px-2.5 text-[13px] font-medium cp-num", TONE[status], className)}>
      <StatusIcon status={status} />{children}
    </span>
  );
}

function fractionTone(f: { ok: number; total: number }, cells: HubCell[]) {
  if (f.ok < f.total) return "text-[var(--cp-danger)]";
  if (cells.some((c) => c.status === "due_soon")) return "text-[var(--cp-warn)]";
  return "text-[var(--cp-green)]";
}

/* ------------------------------------------------------------------ the hub */

export function ComplianceHub({ initialView, initialFilter, initialQuery, counts, staffColumns, clientColumns, staff, clients, flags }: {
  initialView: View; initialFilter: HubFilter; initialQuery: string; counts: HubCounts;
  staffColumns: Col[]; clientColumns: Col[]; staff: StaffRow[]; clients: ClientRow[];
  flags: { tab: "open" | "resolved"; open: FlagRow[]; resolved: FlagRow[]; currentId: string | null; detail: FlagDetail | null; missingStaff: boolean };
}) {
  const [view, setView] = useState<View>(initialView);
  const [filter, setFilter] = useState<HubFilter>(initialFilter);
  const [q, setQ] = useState(initialQuery);
  const [drawer, setDrawerState] = useState<{ id: string | null; open: boolean }>({ id: null, open: false });
  const setDrawer = (id: string | null) => setDrawerState((d) => (id ? { id, open: true } : { id: d.id, open: false }));
  const search = useRef<HTMLInputElement>(null);
  const router = useRouter();

  // The URL holds the view, filter and search so a reload or a shared link lands on the same matrix.
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    p.set("view", view);
    if (filter === "all") p.delete("filter"); else p.set("filter", filter);
    if (q.trim()) p.set("q", q.trim()); else p.delete("q");
    if (view !== "notes") { p.delete("tab"); p.delete("task"); }
    const next = `${window.location.pathname}?${p}`;
    if (next !== `${window.location.pathname}${window.location.search}`) window.history.replaceState(window.history.state, "", next);
  }, [view, filter, q]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.closest("input, textarea, select, [contenteditable=true]"))) return;
      if (!search.current) return;
      e.preventDefault();
      search.current.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const go = (v: View, f: HubFilter) => { setView(v); setFilter(v === "clients" && f === "undocumented" ? "all" : f); };
  const drawerRow = staff.find((s) => s.id === drawer.id) ?? null;
  const pct = counts.readiness.pct;

  return (
    <div className="mx-auto max-w-[1440px]">
      <header className="flex flex-wrap items-end gap-x-6 gap-y-4">
        <div className="min-w-0 flex-1">
          <div className="text-[12.5px] font-semibold uppercase tracking-[0.1em] text-[var(--cp-green)]">245D Compliance hub</div>
          <h1 className="mt-1 text-[30px] leading-[1.12] text-[var(--cp-ink)]">Compliance</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex h-10 items-center gap-1.5 rounded-full border border-[var(--cp-line2)] bg-[var(--cp-sheet)] px-4 text-[14px] text-[var(--cp-ink2)] cp-num" aria-label={`Readiness ${pct} percent, ${counts.readiness.ok} of ${counts.readiness.total} items`}>
            Readiness <b className={cx("font-semibold", pct >= 100 ? "text-[var(--cp-green)]" : "text-[var(--cp-ink)]")}>{pct}%</b> ({counts.readiness.ok}/{counts.readiness.total})
          </span>
          <a href="/compliance/packet.csv" className="cp-press inline-flex h-10 items-center gap-2 rounded-xl border border-[var(--cp-line2)] bg-[var(--cp-sheet)] px-4 text-[14px] font-medium text-[var(--cp-ink)] hover:border-[var(--cp-hint)]">
            <Download size={16} aria-hidden />Export DHS Packet
          </a>
        </div>
      </header>

      <Ribbon counts={counts} onGo={go} />

      <section className="mt-5 rounded-2xl border border-[var(--cp-line)] bg-[var(--cp-sheet)] p-5 md:p-6">
        <div className="flex flex-wrap items-center gap-3 border-b border-[var(--cp-line)] pb-5">
          <div role="tablist" aria-label="Compliance views" className="flex flex-wrap gap-1 rounded-xl border border-[var(--cp-line)] bg-[var(--cp-recess)] p-1">
            {([["staff", `Staff Matrix (${staff.length})`, null], ["clients", `Client 245D Matrix (${clients.length})`, null], ["notes", "Note Audit Flags", counts.flags.open]] as const).map(([k, label, badge]) => (
              <button key={k} type="button" role="tab" aria-selected={view === k} onClick={() => setView(k)}
                className={cx("cp-seg cp-num inline-flex h-9 items-center gap-2 rounded-lg px-3.5 text-[14.5px] font-medium", view === k ? "bg-[var(--cp-sheet)] text-[var(--cp-ink)] shadow-[0_1px_2px_rgba(26,24,22,0.08)]" : "text-[var(--cp-ink2)] hover:text-[var(--cp-ink)]")}>
                {label}
                {badge != null && <span className={cx("inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[12px] font-semibold", badge ? "bg-[var(--cp-warn-soft)] text-[var(--cp-warn)]" : "bg-[var(--cp-recess)] text-[var(--cp-ink2)]")}>{badge}</span>}
              </button>
            ))}
          </div>
          {view === "notes" ? (
            <p className="text-[14px] text-[var(--cp-ink2)]">Merged from Admin tasks: audit protection watches every signed note for repeated narratives.</p>
          ) : (
            <>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Status filter">
                {([["all", "All"], ["late", "Late & Missing"], ["undocumented", "Undocumented"], ["due30", "Due 30d"]] as const).filter(([k]) => view === "staff" || k !== "undocumented").map(([k, label]) => (
                  <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)}
                    className={cx("cp-seg cp-press h-8 rounded-full border px-3 text-[13.5px] font-medium", filter === k ? "border-[var(--cp-ink)] bg-[var(--cp-ink)] text-[var(--cp-sheet)]" : "border-[var(--cp-line2)] bg-[var(--cp-sheet)] text-[var(--cp-ink2)] hover:text-[var(--cp-ink)]")}>
                    {label}
                  </button>
                ))}
              </div>
              <label className="relative ml-auto w-full sm:w-72">
                <span className="sr-only">Filter matrix rows</span>
                <Search size={16} aria-hidden className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[var(--cp-hint)]" />
                <input ref={search} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter matrix rows"
                  className="own-focus h-10 w-full rounded-xl border border-[var(--cp-line2)] bg-[var(--cp-sheet)] pr-9 pl-9 text-base text-[var(--cp-ink)] outline-none placeholder:text-[var(--cp-hint)] focus:border-[var(--cp-green)] focus:ring-4 focus:ring-[var(--cp-green-soft)] sm:text-[14px]" />
                <kbd className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 rounded border border-[var(--cp-line2)] px-1.5 text-[12px] text-[var(--cp-hint)]">/</kbd>
              </label>
            </>
          )}
        </div>

        {view === "staff" && <StaffMatrix columns={staffColumns} rows={staff} filter={filter} q={q} onOpenFile={setDrawer} />}
        {view === "clients" && <ClientMatrix columns={clientColumns} rows={clients} filter={filter} q={q} />}
        {view === "notes" && <NoteFlags flags={flags} onOpenFile={(id) => (staff.some((s) => s.id === id) ? setDrawer(id) : router.push(`/staff/${id}?tab=compliance`))} />}
      </section>

      <StaffDrawer row={drawerRow} open={drawer.open && Boolean(drawerRow)} onClose={() => setDrawer(null)} />
    </div>
  );
}

/* ------------------------------------------------------------------ ribbon */

type Pillar = { key: string; title: string; value: string; tone: "ok" | "warn" | "danger" | "flag"; summary: string; action: string; go: [View, HubFilter] };

function pillars(c: HubCounts): Pillar[] {
  const n = c.netstudy, t = c.training, cl = c.clients, f = c.flags;
  const parts = (xs: [number, string][]) => xs.filter(([v]) => v > 0).map(([v, w]) => `${v} ${w}`).join(", ");
  const training = t.late + t.soon;
  const clientLate = cl.overdue + cl.missing;
  return [
    {
      key: "netstudy", title: "NETStudy & PDFs", value: parts([[n.noPdf, "no PDF"], [n.wait, "wait"]]) || "All filed",
      tone: n.noPdf ? "danger" : n.wait ? "warn" : "ok",
      summary: n.noPdf || n.wait
        ? `${n.wait ? `${n.wait} NETStudy 2.0 ${n.wait === 1 ? "study is" : "studies are"} waiting on the DHS determination. ` : ""}${n.noPdf ? `${n.noPdf} ${n.noPdf === 1 ? "item has" : "items have"} a date recorded but no PDF attached, which the licensor treats as missing.` : ""}`
        : "Every background study has its DHS determination, and every recorded item has its paper attached.",
      action: "Filter matrix", go: ["staff", n.noPdf ? "undocumented" : "all"],
    },
    {
      key: "training", title: "Staff Training", value: training ? `${training} action needed` : "All current",
      tone: t.late ? "danger" : t.soon ? "warn" : "ok",
      summary: training
        ? `Orientation, maltreatment reporting, annual training and evaluations: ${parts([[t.late, "overdue or missing"], [t.soon, "due within 30 days"]])}.`
        : "Orientation, maltreatment reporting, annual training and evaluations are current for every active staff member.",
      action: "Filter matrix", go: ["staff", t.late ? "late" : t.soon ? "due30" : "all"],
    },
    {
      key: "clients", title: "Client 245D", value: parts([[cl.overdue, "overdue"], [cl.missing, "missing"], [cl.soon, "due soon"]]) || "All on file",
      tone: clientLate ? "danger" : cl.soon ? "warn" : "ok",
      summary: clientLate || cl.soon
        ? `Required client plan documents: ${parts([[cl.overdue, "past their renewal"], [cl.missing, "not on file"], [cl.soon, "due within 30 days"]])}.`
        : "Every active client has each required plan document on file and current.",
      action: "Filter matrix", go: ["clients", clientLate ? "late" : cl.soon ? "due30" : "all"],
    },
    {
      key: "flags", title: "Note Audit Flags", value: f.open ? `${f.open} open ${f.open === 1 ? "flag" : "flags"}` : "None open",
      tone: f.open ? "flag" : "ok",
      summary: f.open
        ? `Audit protection found ${f.open} ${f.open === 1 ? "caregiver" : "caregivers"} with ${RULE_HITS} or more of their last ${WINDOW} notes at ${HIT_PCT}% similarity or higher.`
        : "No caregiver has crossed the note similarity threshold. Audit protection keeps watching every signed note.",
      action: "Open Note Audit Flags", go: ["notes", "all"],
    },
  ];
}

const DOT: Record<Pillar["tone"], string> = { ok: "bg-[var(--cp-green)]", warn: "bg-[var(--cp-warn)]", danger: "bg-[var(--cp-danger)]", flag: "bg-[var(--cp-orange)]" };
const VAL: Record<Pillar["tone"], string> = { ok: "text-[var(--cp-ink2)]", warn: "text-[var(--cp-warn)]", danger: "text-[var(--cp-danger)]", flag: "text-[var(--cp-warn)]" };

function Ribbon({ counts, onGo }: { counts: HubCounts; onGo: (v: View, f: HubFilter) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const list = useMemo(() => pillars(counts), [counts]);

  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(null); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(null); };
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("pointerdown", down); document.removeEventListener("keydown", key); };
  }, [open]);

  return (
    <div ref={wrap} className="relative z-20 mt-5 grid grid-cols-1 rounded-2xl border border-[var(--cp-line)] bg-[var(--cp-sheet)] shadow-[0_1px_2px_rgba(26,24,22,0.04)] sm:grid-cols-2 xl:grid-cols-4">
      {list.map((p, i) => {
        const isOpen = open === p.key;
        const right = i % 2 === 1 || i === 3;
        return (
          <div key={p.key} className={cx("relative flex min-h-[46px] items-center gap-2.5 px-4 py-2.5",
            i > 0 && "border-t border-[var(--cp-line)] sm:border-t-0", i === 1 && "sm:border-l", i === 2 && "sm:border-t xl:border-t-0 xl:border-l", i === 3 && "sm:border-t sm:border-l xl:border-t-0", "border-[var(--cp-line)]")}>
            <button type="button" aria-expanded={isOpen} aria-controls={`ribbon-${p.key}`} onClick={() => setOpen(isOpen ? null : p.key)} className="flex min-w-0 flex-1 items-start gap-2.5 text-left">
              <span aria-hidden className={cx("mt-[7px] size-2 shrink-0 rounded-full", DOT[p.tone])} />
              <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 leading-snug">
                <span className="text-[14.5px] font-semibold text-[var(--cp-ink)]">{p.title}</span>
                <span className={cx("text-[14.5px] cp-num", VAL[p.tone])}>{p.value}</span>
              </span>
            </button>
            <button type="button" onClick={() => setOpen(isOpen ? null : p.key)} aria-expanded={isOpen}
              className="cp-press h-8 shrink-0 rounded-lg border border-[var(--cp-line2)] bg-[var(--cp-sheet)] px-2.5 text-[13.5px] font-medium text-[var(--cp-ink)] hover:border-[var(--cp-hint)]">Inspect</button>
            {isOpen && (
              <div id={`ribbon-${p.key}`} role="dialog" aria-label={p.title} data-align={right ? "right" : "left"}
                className={cx("cp-ribbon-pop absolute top-[calc(100%+6px)] z-30 w-full rounded-xl border border-[var(--cp-line)] bg-[var(--cp-sheet)] p-4 shadow-[0_12px_32px_rgba(26,24,22,0.12)] sm:w-[318px]", right ? "right-0 sm:right-2" : "left-0 sm:left-2")}>
                <div className="flex items-center gap-2">
                  <span aria-hidden className={cx("size-2 rounded-full", DOT[p.tone])} />
                  <span className="flex-1 text-[15px] font-semibold text-[var(--cp-ink)]">{p.title}</span>
                  <button type="button" onClick={() => setOpen(null)} className="text-[13px] text-[var(--cp-hint)] hover:text-[var(--cp-ink)]">Close</button>
                </div>
                <p className="mt-2 max-w-[65ch] text-[14px] leading-6 text-[var(--cp-ink2)] cp-num">{p.summary}</p>
                <div className="mt-3 flex items-center justify-between border-t border-[var(--cp-line)] pt-3">
                  <span className={cx("text-[13.5px] cp-num", VAL[p.tone])}>{p.value}</span>
                  <button type="button" onClick={() => { onGo(...p.go); setOpen(null); }} className="text-[14px] font-semibold text-[var(--cp-green)] hover:underline">{p.action}</button>
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ matrices */

const TH = "px-2.5 py-3 text-left text-[13.5px] font-semibold whitespace-nowrap text-[var(--cp-ink2)]";
const STICKY_TH = "sticky left-0 z-10 min-w-[148px] border-r border-[var(--cp-line)] bg-[var(--cp-recess)] px-4 sm:min-w-[220px]";
const STICKY_TD = "sticky left-0 z-10 min-w-[148px] max-w-[148px] border-r border-[var(--cp-line)] bg-[var(--cp-sheet)] px-4 py-3 sm:min-w-[220px] sm:max-w-[320px]";

function Legend() {
  return (
    <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[13px]">
      {([["ok", "OK"], ["due_soon", "Due soon"], ["undocumented", "No PDF"], ["overdue", "Overdue or Missing"]] as const).map(([s, label]) => (
        <span key={s} className={cx("inline-flex items-center gap-1", s === "ok" ? "text-[var(--cp-green)]" : s === "due_soon" ? "text-[var(--cp-warn)]" : "text-[var(--cp-danger)]")}><StatusIcon status={s} />{label}</span>
      ))}
    </div>
  );
}

const norm = (s: string) => s.toLowerCase();

function StaffMatrix({ columns, rows, filter, q, onOpenFile }: { columns: Col[]; rows: StaffRow[]; filter: HubFilter; q: string; onOpenFile: (id: string) => void }) {
  const needle = norm(q.trim());
  const shown = rows.filter((r) => (!needle || norm(`${r.name} ${r.fullName} ${r.title}`).includes(needle)) && (filter === "all" || r.cells.some((c) => cellMatches(c, filter))));
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2 py-4">
        <p className="max-w-[65ch] text-[14px] leading-6 text-[var(--cp-ink2)]">Click any cell to record completion, attach a missing PDF certificate, or open the full 13-item personnel file.</p>
        <Legend />
      </div>
      <div className="overflow-x-auto rounded-xl border border-[var(--cp-line)]">
        <table className="w-full border-collapse">
          <thead className="bg-[var(--cp-recess)]">
            <tr>
              <th scope="col" className={cx(TH, STICKY_TH)}>Staff Member</th>
              <th scope="col" className={TH}>245D File</th>
              {columns.map((c) => <th key={c.key} scope="col" className={TH}>{c.label}</th>)}
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && <tr><td colSpan={columns.length + 2} className="px-4 py-8 text-center text-[14px] text-[var(--cp-ink2)]">{rows.length ? "No staff match this filter." : "No active staff yet."}</td></tr>}
            {shown.map((r) => (
              <tr key={r.id} className="border-t border-[var(--cp-line)]">
                <th scope="row" className={cx(STICKY_TD, "text-left font-normal")}>
                  <button type="button" onClick={() => onOpenFile(r.id)} className="block max-w-full text-left">
                    <span className="block truncate text-[15px] font-semibold text-[var(--cp-ink)] hover:underline">{r.name}</span>
                    {r.title && <span className="block truncate text-[13px] text-[var(--cp-ink2)]">{r.title}</span>}
                  </button>
                </th>
                <td className="px-3 py-3">
                  <button type="button" onClick={() => onOpenFile(r.id)} aria-label={`${r.fullName} personnel file, ${r.fraction.ok} of ${r.fraction.total} items met`}
                    className={cx("cp-num text-[15px] font-semibold hover:underline", fractionTone(r.fraction, r.file))}>{r.fraction.ok}/{r.fraction.total}</button>
                </td>
                {r.cells.map((c) => (
                  <td key={c.key} className="px-2.5 py-3">
                    <CellPopover cell={c} who={r.fullName} dim={filter !== "all" && !cellMatches(c, filter)}
                      fixHref={c.key === "cpr" ? `/staff/${r.id}?tab=compliance` : `/staff/${r.id}?tab=compliance&item=${c.key}&record=1`}
                      openHref={`/staff/${r.id}?tab=compliance${c.key === "cpr" ? "" : `&item=${c.key}`}`}
                      onFullFile={() => onOpenFile(r.id)} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function ClientMatrix({ columns, rows, filter, q }: { columns: Col[]; rows: ClientRow[]; filter: HubFilter; q: string }) {
  const needle = norm(q.trim());
  const shown = rows.filter((r) => (!needle || norm(`${r.name} ${r.pmi} ${r.county} ${r.waiver}`).includes(needle)) && (filter === "all" || r.cells.some((c) => cellMatches(c, filter))));
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2 py-4">
        <p className="max-w-[65ch] text-[14px] leading-6 text-[var(--cp-ink2)]">Click any cell to renew or inspect the client plan documents your agency requires.</p>
        <Legend />
      </div>
      <div className="overflow-x-auto rounded-xl border border-[var(--cp-line)]">
        <table className="w-full border-collapse">
          <thead className="bg-[var(--cp-recess)]">
            <tr>
              <th scope="col" className={cx(TH, STICKY_TH)}>Person Served</th>
              <th scope="col" className={TH}>245D Docs</th>
              {columns.map((c) => <th key={c.key} scope="col" className={TH}>{c.label}</th>)}
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && <tr><td colSpan={columns.length + 2} className="px-4 py-8 text-center text-[14px] text-[var(--cp-ink2)]">{rows.length ? "No clients match this filter." : "No active clients yet."}</td></tr>}
            {shown.map((r) => (
              <tr key={r.id} className="border-t border-[var(--cp-line)]">
                <th scope="row" className={cx(STICKY_TD, "text-left font-normal")}>
                  <Link href={`/clients/${r.id}?tab=documents`} className="block truncate text-[15px] font-semibold text-[var(--cp-ink)] hover:underline">{r.name}</Link>
                  <span className="block truncate text-[13px] text-[var(--cp-ink2)] cp-num">PMI {r.pmi}, {r.waiver} ({r.county})</span>
                </th>
                <td className="px-3 py-3"><span className={cx("cp-num text-[15px] font-semibold", fractionTone(r.fraction, r.cells))}>{r.fraction.ok}/{r.fraction.total}</span></td>
                {r.cells.map((c) => (
                  <td key={c.key} className="px-2.5 py-3">
                    <CellPopover cell={c} who={r.name} dim={filter !== "all" && !cellMatches(c, filter)} fixHref={`/clients/${r.id}?tab=documents`} openHref={`/clients/${r.id}?tab=documents`} client />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ cell popover */

function CellPopover({ cell, who, dim, fixHref, openHref, onFullFile, client }: { cell: HubCell; who: string; dim: boolean; fixHref: string; openHref: string; onFullFile?: () => void; client?: boolean }) {
  const ok = cell.status === "ok";
  const fixLabel = client ? (cell.status === "missing" ? "Upload document" : "Upload renewal")
    : cell.status === "undocumented" ? "Attach PDF"
    : cell.status === "pending" ? "Record DHS determination"
    : "Record completion";
  return (
    <Popover.Root>
      <Popover.Trigger aria-label={`${who}, ${cell.label}: ${STATUS_WORD[cell.status]}`} className={cx("cp-press rounded-md", dim && "opacity-40")}>
        <Chip status={cell.status} className="min-w-[68px]">{cellText(cell)}</Chip>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="start" sideOffset={6} collisionPadding={12} className="z-50">
          <Popover.Popup className="cp-pop w-[min(340px,calc(100vw-24px))] rounded-xl border border-[var(--cp-line)] bg-[var(--cp-sheet)] p-4 text-[var(--cp-ink)] shadow-[0_12px_32px_rgba(26,24,22,0.14)] outline-none">
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <div className="text-[13px] text-[var(--cp-ink2)] cp-num">{who}{cell.cite ? `, ${cell.cite}` : ""}</div>
                <Popover.Title render={<div />} className="mt-0.5 text-[15.5px] font-semibold leading-snug">{cell.label}</Popover.Title>
              </div>
              <Chip status={cell.status} className="h-6 rounded-full px-2 text-[12.5px]">{STATUS_WORD[cell.status]}</Chip>
            </div>
            <Popover.Description render={<div />} className="mt-2 max-w-[65ch] text-[14px] leading-6 text-[var(--cp-ink2)] cp-num">{cell.detail}</Popover.Description>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[13px] text-[var(--cp-ink2)] cp-num">
              <span className="min-w-0 truncate">{cell.pdf ? <>PDF {cell.pdf}</> : "No PDF attached"}</span>
              {cell.due && <span className="shrink-0">Due {fmtDate(cell.due)}</span>}
            </div>
            <div className="mt-3 flex items-center justify-between gap-3 border-t border-[var(--cp-line)] pt-3">
              {ok
                ? <Link href={openHref} className="cp-press inline-flex h-9 items-center rounded-lg border border-[var(--cp-line2)] px-3 text-[14px] font-medium hover:border-[var(--cp-hint)]">{client ? "Open documents" : "Open in staff file"}</Link>
                : <Link href={fixHref} className="cp-press inline-flex h-9 items-center rounded-lg bg-[var(--cp-green)] px-3.5 text-[14px] font-medium text-[var(--cp-sheet)] hover:bg-[var(--cp-green-hover)]">{fixLabel}</Link>}
              {onFullFile && <Popover.Close onClick={onFullFile} className="text-[14px] font-semibold text-[var(--cp-green)] hover:underline">Full 13-item file</Popover.Close>}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/* ------------------------------------------------------------------ staff drawer */

function StaffDrawer({ row: r, open, onClose }: { row: StaffRow | null; open: boolean; onClose: () => void }) {
  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Backdrop className="cp-backdrop fixed inset-0 z-40 bg-[rgba(26,24,22,0.28)]" />
        <Dialog.Popup className="cp-drawer fixed inset-y-0 right-0 z-50 flex w-full flex-col bg-[var(--cp-sheet)] text-[var(--cp-ink)] shadow-[-12px_0_40px_rgba(26,24,22,0.16)] outline-none sm:w-[560px]">
          {r && (
            <>
              <div className="flex items-start gap-3 border-b border-[var(--cp-line)] px-6 py-5">
                <div className="min-w-0 flex-1">
                  <div className="text-[12.5px] font-semibold uppercase tracking-[0.1em] text-[var(--cp-green)] cp-num">MN DHS 245D.095 personnel file</div>
                  <Dialog.Title render={<div />} className="mt-1 text-[22px] font-semibold leading-tight">{r.fullName}</Dialog.Title>
                  <Dialog.Description className="mt-1 text-[14px] text-[var(--cp-ink2)] cp-num">{r.title ? `${r.title}, ` : ""}{r.fraction.ok}/{r.fraction.total} statutory items met</Dialog.Description>
                </div>
                <Dialog.Close className="cp-press inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--cp-line2)] px-2.5 text-[13px] text-[var(--cp-ink2)] hover:text-[var(--cp-ink)]" aria-label="Close (Esc)">
                  <X size={14} aria-hidden />Esc
                </Dialog.Close>
              </div>
              <ul className="flex-1 overflow-y-auto px-6 py-2">
                {r.file.map((c) => (
                  <li key={c.key} className="flex items-start gap-3 border-b border-[var(--cp-line)] py-3.5 last:border-b-0">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline gap-x-2">
                        <span className="text-[15px] font-semibold">{c.label}</span>
                        {c.cite && <span className="text-[12.5px] text-[var(--cp-hint)] cp-num">{c.cite}</span>}
                      </div>
                      <p className="mt-0.5 max-w-[65ch] text-[14px] leading-6 text-[var(--cp-ink2)] cp-num">{c.detail}</p>
                    </div>
                    <Chip status={c.status} className="h-7 rounded-full">{STATUS_WORD[c.status]}</Chip>
                    {c.status !== "ok" && c.status !== "none" && c.key !== "hire" && (
                      <Link href={`/staff/${r.id}?tab=compliance&item=${c.key}&record=1`} className="cp-press inline-flex h-7 items-center rounded-lg bg-[var(--cp-green)] px-2.5 text-[13px] font-medium text-[var(--cp-sheet)] hover:bg-[var(--cp-green-hover)]">Fix</Link>
                    )}
                  </li>
                ))}
              </ul>
              <div className="flex items-center justify-between gap-3 border-t border-[var(--cp-line)] px-6 py-4">
                <span className="text-[13px] text-[var(--cp-ink2)]">Records and files are kept on the staff record.</span>
                <Link href={`/staff/${r.id}?tab=compliance`} className="cp-press inline-flex h-9 items-center rounded-lg border border-[var(--cp-line2)] px-3 text-[14px] font-medium hover:border-[var(--cp-hint)]">Open staff file</Link>
              </div>
            </>
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/* ------------------------------------------------------------------ note audit flags */

function NoteFlags({ flags, onOpenFile }: { flags: { tab: "open" | "resolved"; open: FlagRow[]; resolved: FlagRow[]; currentId: string | null; detail: FlagDetail | null; missingStaff: boolean }; onOpenFile: (staffId: string) => void }) {
  const list = flags.tab === "open" ? flags.open : flags.resolved;
  const href = (q: Record<string, string>) => `/compliance?${new URLSearchParams({ view: "notes", ...q })}`;
  const d = flags.detail;
  const first = d?.name.split(" ")[0] ?? "";
  return (
    <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          {([["open", "Open", flags.open.length], ["resolved", "Resolved", flags.resolved.length]] as const).map(([k, label, n]) => (
            <Link key={k} href={href({ tab: k })} scroll={false} aria-current={flags.tab === k ? "page" : undefined}
              className={cx("cp-seg cp-num inline-flex h-9 items-center rounded-lg border px-3.5 text-[14px] font-medium", flags.tab === k ? "border-[var(--cp-ink)] bg-[var(--cp-ink)] text-[var(--cp-sheet)]" : "border-[var(--cp-line2)] bg-[var(--cp-sheet)] text-[var(--cp-ink2)] hover:text-[var(--cp-ink)]")}>
              {label} {n}
            </Link>
          ))}
          <span className="ml-auto text-[13.5px] text-[var(--cp-ink2)]">Auto-monitored</span>
        </div>
        <ul className="mt-4 grid gap-2.5">
          {list.length === 0 && <li className="rounded-xl bg-[var(--cp-recess)] px-4 py-6 text-[14px] text-[var(--cp-ink2)]">{flags.tab === "open" ? "Nothing open. Audit protection is watching every signed note." : "No resolved flags yet."}</li>}
          {list.map((t) => {
            const on = flags.currentId === t.id;
            const blocker = t.severity === "blocker";
            return (
              <li key={t.id}>
                <Link href={href({ tab: flags.tab, task: t.id })} scroll={false} aria-current={on ? "true" : undefined}
                  className={cx("cp-seg block rounded-xl border px-4 py-3", on ? "border-[var(--cp-green)] border-l-[3px] bg-[var(--cp-sheet)]" : "border-[var(--cp-line)] bg-[var(--cp-sheet)] hover:border-[var(--cp-line2)]")}>
                  <div className="flex items-baseline gap-3">
                    <span className="min-w-0 flex-1 text-[15px] font-semibold text-[var(--cp-ink)]">{t.title}</span>
                    {t.status === "open"
                      ? <span className={cx("inline-flex shrink-0 items-center gap-1.5 text-[13px] font-medium", blocker ? "text-[var(--cp-danger)]" : "text-[var(--cp-warn)]")}>{blocker ? <TriangleAlert size={13} aria-hidden /> : <span aria-hidden className="size-2 rounded-full bg-[var(--cp-orange)]" />}{blocker ? "Blocker" : "Needs review"}</span>
                      : <span className="inline-flex shrink-0 items-center gap-1 text-[13px] text-[var(--cp-green)]"><Check size={13} aria-hidden />Resolved {t.resolvedOn}</span>}
                  </div>
                  <div className="mt-1 text-[14px] leading-6 text-[var(--cp-ink2)] cp-num">{t.summary}</div>
                  <div className="mt-1 text-[13px] text-[var(--cp-hint)] cp-num">{t.stamp}</div>
                </Link>
              </li>
            );
          })}
        </ul>
      </div>

      <div className="min-w-0 rounded-2xl border border-[var(--cp-line)] bg-[var(--cp-canvas)] p-5 md:p-6">
        {!flags.currentId ? <p className="text-[14px] text-[var(--cp-ink2)]">Choose a flag to see what triggered it.</p>
          : !d ? <p className="text-[14px] text-[var(--cp-ink2)]">{flags.missingStaff ? "This flag's caregiver record is no longer available." : "This flag has no note similarity detail."}</p>
          : (
            <div className="flex flex-col gap-5">
              <div className="flex flex-wrap items-start gap-3">
                <div className="min-w-0 flex-1">
                  <div className="text-[12.5px] font-semibold uppercase tracking-[0.1em] text-[var(--cp-warn)]">Auto-monitored audit protection</div>
                  <h2 className="mt-1 text-[22px] leading-tight text-[var(--cp-ink)]">{d.name} — Note Similarity Pattern</h2>
                  <div className="mt-1 text-[14px] text-[var(--cp-ink2)]">Client: {d.client}{d.service ? ` (${d.service})` : ""}, Window: Last {WINDOW} completed visits</div>
                </div>
                <button type="button" onClick={() => onOpenFile(d.staffId)} className="cp-press inline-flex h-9 items-center rounded-lg border border-[var(--cp-line2)] bg-[var(--cp-sheet)] px-3 text-[14px] font-medium text-[var(--cp-ink)] hover:border-[var(--cp-hint)]">Open 245D staff file</button>
              </div>

              <div className="flex items-center gap-4 rounded-xl border border-[var(--cp-warn-ring)] border-l-[3px] border-l-[var(--cp-warn)] bg-[var(--cp-sheet)] px-4 py-3">
                <div className="min-w-0 flex-1">
                  <div className="text-[15px] font-semibold text-[var(--cp-ink)] cp-num">Rule Triggered: {RULE_HITS}+ visits within last {WINDOW} sessions ≥ {HIT_PCT}% similarity</div>
                  <div className="text-[14px] text-[var(--cp-ink2)] cp-num">{d.hitLine}</div>
                </div>
                <span className="text-[22px] font-semibold text-[var(--cp-warn)] cp-num" aria-label={`${d.hits} of ${WINDOW}`}>{d.hits} / {WINDOW}</span>
              </div>

              <div>
                <div className="text-[12.5px] font-semibold uppercase tracking-[0.1em] text-[var(--cp-ink2)]">Rolling {WINDOW}-session similarity scores ({d.name})</div>
                <div className="mt-2 grid grid-cols-4 gap-2 sm:grid-cols-7">
                  {d.window.map((w) => {
                    const hit = (w.pct ?? 0) >= HIT_PCT;
                    return (
                      <div key={w.id} className={cx("rounded-lg border px-2 py-2.5 text-center", hit ? "border-[var(--cp-warn-ring)] bg-[var(--cp-warn-soft)] text-[var(--cp-warn)]" : "border-[var(--cp-line)] bg-[var(--cp-sheet)] text-[var(--cp-ink)]")}>
                        <div className="text-[13px]">{w.day}</div>
                        <div className="text-[16px] font-semibold cp-num">{w.pct == null ? "n/a" : `${w.pct}%`}{hit ? " !" : ""}</div>
                      </div>
                    );
                  })}
                  {Array.from({ length: Math.max(0, WINDOW - d.window.length) }).map((_, i) => <div key={`e${i}`} className="min-h-14 rounded-lg border border-dashed border-[var(--cp-line2)]" />)}
                </div>
              </div>

              <div className="grid gap-5 rounded-xl border border-[var(--cp-line)] bg-[var(--cp-sheet)] p-4 md:grid-cols-2">
                <div className="min-w-0">
                  <div className="text-[12.5px] font-semibold uppercase tracking-[0.1em] text-[var(--cp-ink2)]">{d.baseline ? `${d.baseline.day} baseline note` : "Baseline note"}</div>
                  <p className="mt-1.5 text-[14.5px] leading-7">{d.baseline ? <Marked text={d.baseline.text} ranges={d.baseline.ranges} /> : <span className="text-[var(--cp-ink2)]">The matched note is not on file.</span>}</p>
                </div>
                <div className="min-w-0">
                  <div className="text-[12.5px] font-semibold uppercase tracking-[0.1em] text-[var(--cp-warn)] cp-num">{d.flagged ? `${d.flagged.day} flagged note (${d.flagged.pct}% overlap)` : "Flagged note"}</div>
                  <p className="mt-1.5 text-[14.5px] leading-7">{d.flagged ? <Marked text={d.flagged.text} ranges={d.flagged.ranges} /> : <span className="text-[var(--cp-ink2)]">No narrative on file.</span>}</p>
                </div>
              </div>

              <TaskActions key={d.taskId} taskId={d.taskId} resolved={d.resolved} note={d.note} staffName={d.name} messageHref={d.messageHref} returnLabel={d.returnLabel} returned={d.returned} placeholderName={first} />
            </div>
          )}
      </div>
    </div>
  );
}
