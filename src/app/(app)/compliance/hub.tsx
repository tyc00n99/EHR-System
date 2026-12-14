"use client";

import { Dialog } from "@base-ui/react/dialog";
import { Popover } from "@base-ui/react/popover";
import { Check, Clock, Download, FileX, Hourglass, Minus, Search, TriangleAlert, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { cx } from "@/components/kit";
import { cellMatches, cellText, STATUS_WORD, type CellStatus, type HubCell, type HubCounts, type HubFilter } from "@/lib/compliance-hub";
import { fmtDate } from "@/lib/format";
import { HIT_PCT, RULE_HITS, WINDOW } from "@/lib/note-similarity";
import { Marked } from "../visits/record/audit-protection";
import { TaskActions } from "../tasks/task-actions";
import { StaffTiers, type TierRow } from "./staff-tiers";
import { staffTier } from "@/lib/compliance-hub";

export type View = "staff" | "clients" | "notes" | "export";

export interface StaffRow extends TierRow { cells: HubCell[] }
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

export function ComplianceHub({ initialView, initialFilter, initialQuery, counts, clientColumns, staff, clients, flags }: {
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

  const drawerRow = staff.find((s) => s.id === drawer.id) ?? null;
  const pct = counts.readiness.pct;

  const tiers = { green: 0, amber: 0, red: 0 };
  for (const r of staff) tiers[staffTier(r.file)]++;
  const qq = q.trim().toLowerCase();
  const staffShown = qq ? staff.filter((r) => `${r.fullName} ${r.title}`.toLowerCase().includes(qq)) : staff;
  const tabs: [View, string][] = [["staff", `Staff 245D (${staff.length})`], ["clients", `Client 245D (${clients.length})`], ["notes", `Note Audit Flags (${counts.flags.open})`], ["export", "DHS Export"]];
  const idx = Math.max(0, tabs.findIndex(([k]) => k === view));

  return (
    <div className="mx-auto max-w-[1440px]">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <h1 className="cp3-title">245D Compliance</h1>
        <div className="flex flex-wrap items-center gap-2 cp-num" aria-label="Staff by tier">
          <span className="cp3-chip" data-tone="green">{tiers.green} current</span>
          <span className="cp3-chip" data-tone="amber">{tiers.amber} due</span>
          <span className="cp3-chip" data-tone="red">{tiers.red} late</span>
        </div>
        <span className="text-[0.875rem] text-[var(--cp-ink2)]">Sorted: Compliant → Due → Late</span>
        <div className="ml-auto flex flex-wrap items-center gap-3">
          {(view === "staff" || view === "clients") && (
            <label className="relative w-full sm:w-56">
              <span className="sr-only">Filter rows</span>
              <Search size={15} aria-hidden className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[var(--cp-hint)]" />
              <input ref={search} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter rows"
                className="own-focus h-9 w-full rounded-full border border-[var(--cp-line2)] bg-[var(--cp-sheet)] pr-8 pl-8 text-base text-[var(--cp-ink)] outline-none placeholder:text-[var(--cp-hint)] focus:border-[var(--cp-ink2)] sm:text-[0.9375rem]" />
              <kbd className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-[0.75rem] text-[var(--cp-hint)]">/</kbd>
            </label>
          )}
          <SegTabs tabs={tabs} index={idx} onPick={(k) => setView(k)} />
        </div>
      </header>

      <section className="mt-5">
        {view === "staff" && <StaffTiers rows={staffShown} startCollapsed={filter !== "all"} onOpenFile={setDrawer} />}
        {view === "clients" && (
          <div className="rounded-2xl border border-[var(--cp-line)] bg-[var(--cp-sheet)] p-5 md:p-6">
            <div className="mb-4 flex flex-wrap gap-1.5" role="group" aria-label="Status filter">
              {([["all", "All"], ["late", "Late & missing"], ["due30", "Due 30d"]] as const).map(([k, label]) => (
                <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)}
                  className={cx("cp-seg cp-press h-8 rounded-full border px-3 text-[0.8125rem] font-medium", filter === k ? "border-[var(--cp-ink)] bg-[var(--cp-ink)] text-[var(--cp-sheet)]" : "border-[var(--cp-line2)] bg-[var(--cp-sheet)] text-[var(--cp-ink2)]")}>{label}</button>
              ))}
            </div>
            <ClientMatrix columns={clientColumns} rows={clients} filter={filter} q={q} />
          </div>
        )}
        {view === "notes" && (
          <div className="rounded-2xl border border-[var(--cp-line)] bg-[var(--cp-sheet)] p-5 md:p-6">
            <NoteFlags flags={flags} onOpenFile={(id) => (staff.some((s) => s.id === id) ? setDrawer(id) : router.push(`/staff/${id}?tab=compliance`))} />
          </div>
        )}
        {view === "export" && (
          <div className="rounded-2xl border border-[var(--cp-line)] bg-[var(--cp-sheet)] p-6 md:p-8">
            <h2 className="text-[1.25rem] font-semibold text-[var(--cp-ink)]" style={{ fontFamily: "var(--font-sans)" }}>DHS export</h2>
            <p className="mt-2 max-w-[65ch] text-[0.9375rem] leading-6 text-[var(--cp-ink2)] cp-num">
              One line for every staff personnel item and every required client document, with its status, due date and the file on record. Readiness today is {pct}% ({counts.readiness.ok} of {counts.readiness.total} items). The download is logged as a records export.
            </p>
            <a href="/compliance/packet.csv" className="cp3-pill cp3-pill-dark cp3-press mt-5 inline-flex items-center gap-2"><Download size={15} aria-hidden />Download DHS packet (CSV)</a>
          </div>
        )}
      </section>

      <StaffDrawer row={drawerRow} open={drawer.open && Boolean(drawerRow)} onClose={() => setDrawer(null)} />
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


/* ------------------------------------------------------------------ segmented tabs (3A-1) */

/**
 * Dual-layer segmented control: a muted label layer, and an ink layer with white labels clipped to
 * the selected segment with clip-path: inset(). Only the clip moves, so the label never changes
 * colour mid-slide and a second click reverses from wherever it is.
 */
function SegTabs({ tabs, index, onPick }: { tabs: [View, string][]; index: number; onPick: (v: View) => void }) {
  const n = tabs.length;
  const clip = `inset(0 ${((n - index - 1) / n) * 100}% 0 ${(index / n) * 100}% round 10px)`;
  return (
    <div role="tablist" aria-label="Compliance views" className="cp3-seg relative grid rounded-[12px] p-1" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}
      onKeyDown={(e) => {
        if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
        e.preventDefault();
        const next = (index + (e.key === "ArrowRight" ? 1 : n - 1)) % n;
        onPick(tabs[next]![0]);
        (e.currentTarget.querySelectorAll<HTMLButtonElement>("[role=tab]")[next])?.focus();
      }}>
      {tabs.map(([k, label], i) => (
        <button key={k} type="button" role="tab" aria-selected={i === index} tabIndex={i === index ? 0 : -1} onClick={() => onPick(k)}
          className="cp3-seg-label relative z-0 h-9 whitespace-nowrap px-4 text-[0.875rem] font-medium cp-num">{label}</button>
      ))}
      <div aria-hidden className="cp3-seg-ink pointer-events-none absolute inset-1 grid" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))`, clipPath: clip }}>
        {tabs.map(([k, label]) => <span key={k} className="flex h-9 items-center justify-center whitespace-nowrap px-4 text-[0.875rem] font-medium text-white cp-num">{label}</span>)}
      </div>
    </div>
  );
}
