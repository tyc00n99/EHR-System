"use client";

import { Popover } from "@base-ui/react/popover";
import { Check, Clock, Download, FileX, Hourglass, Minus, Search, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { cx } from "@/components/kit";
import { Crumbs, PageTopBar } from "@/components/page-top-bar";
import { askVora } from "@/components/palette-bus";
import { VoraMark } from "@/components/assistant/vora-mark";
import { cellMatches, cellText, STATUS_WORD, type CellStatus, type HubCell, type HubCounts, type HubFilter } from "@/lib/compliance-hub";
import { sortRows, type HorizonBucket, type PillarKey } from "@/lib/compliance-matrix";
import { fmtDate } from "@/lib/format";
import { HIT_PCT, RULE_HITS, WINDOW } from "@/lib/note-similarity";
import { Marked } from "../visits/record/audit-protection";
import { TaskActions } from "../tasks/task-actions";
import { filterRows, HorizonStrip, Inspector, StaffMatrix, useInspectorKeys, type MatrixRow } from "./audit-matrix";

export type View = "staff" | "clients" | "notes";

export type StaffRow = MatrixRow;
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

/* ------------------------------------------------------------------ status chips (client matrix) */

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
    <span className={cx("inline-flex h-7 items-center justify-center gap-1 whitespace-nowrap rounded-full border px-2.5 text-[12.5px] font-medium cp-num", TONE[status], className)}>
      <StatusIcon status={status} />{children}
    </span>
  );
}

function fractionTone(f: { ok: number; total: number }, cells: HubCell[]) {
  if (f.ok < f.total) return "text-[var(--cp-danger)]";
  if (cells.some((c) => c.status === "due_soon")) return "text-[var(--cp-warn)]";
  return "text-[var(--cp-ink)]";
}

/* ------------------------------------------------------------------ the hub */

type Open = { id: string; pillar: PillarKey | null } | null;

export function ComplianceHub({ initialView, initialFilter, initialHorizon, initialQuery, initialAudit, initialOpen, canWrite, counts, clientColumns, staff, clients, flags }: {
  initialView: View; initialFilter: HubFilter; initialHorizon: HorizonBucket; initialQuery: string; initialAudit: boolean; initialOpen: Open; canWrite: boolean;
  counts: HubCounts; clientColumns: Col[]; staff: StaffRow[]; clients: ClientRow[];
  flags: { tab: "open" | "resolved"; open: FlagRow[]; resolved: FlagRow[]; currentId: string | null; detail: FlagDetail | null; missingStaff: boolean };
}) {
  const [view, setView] = useState<View>(initialView);
  const [filter, setFilter] = useState<HubFilter>(initialFilter);
  const [horizon, setHorizon] = useState<HorizonBucket>(initialHorizon);
  const [q, setQ] = useState(initialQuery);
  const [audit, setAudit] = useState(initialAudit);
  const [open, setOpen] = useState<Open>(initialOpen);
  const [shown, setShown] = useState(Boolean(initialOpen));
  const [instant, setInstant] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const router = useRouter();

  // The URL holds the view, filters, search, Audit mode and the open inspector, so a reload lands in place.
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    p.set("view", view);
    if (filter === "all") p.delete("filter"); else p.set("filter", filter);
    if (horizon === "all") p.delete("horizon"); else p.set("horizon", horizon);
    if (q.trim()) p.set("q", q.trim()); else p.delete("q");
    if (audit) p.set("audit", "1"); else p.delete("audit");
    if (shown && open) { p.set("staff", open.id); if (open.pillar) p.set("pillar", open.pillar); else p.delete("pillar"); } else { p.delete("staff"); p.delete("pillar"); }
    if (view !== "notes") { p.delete("tab"); p.delete("task"); }
    const next = `${window.location.pathname}?${p}`;
    if (next !== `${window.location.pathname}${window.location.search}`) window.history.replaceState(window.history.state, "", next);
  }, [view, filter, horizon, q, audit, open, shown]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && t.closest("input, textarea, select, [contenteditable=true]")) return;
      if (!search.current) return;
      e.preventDefault();
      search.current.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const sorted = useMemo(() => sortRows(staff), [staff]);
  const rows = useMemo(() => filterRows(sorted, horizon, q), [sorted, horizon, q]);
  const order = useMemo(() => rows.map((r) => r.id), [rows]);
  const current = staff.find((s) => s.id === open?.id) ?? null;

  const openRow = useCallback((id: string, pillar: PillarKey | null) => { setInstant(false); setOpen({ id, pillar }); setShown(true); setView("staff"); }, []);
  const step = useCallback((id: string) => { setInstant(true); setOpen({ id, pillar: null }); setShown(true); }, []);
  const close = useCallback(() => { setInstant(false); setShown(false); }, []);
  useInspectorKeys(shown, order, open?.id ?? null, step, close);

  const late = staff.filter((r) => r.pillars.some((p) => p.state === "late")).length;
  const tabs: { id: View; label: string; n: number }[] = [
    { id: "staff", label: "Staff", n: staff.length },
    { id: "clients", label: "Clients", n: clients.length },
    { id: "notes", label: "Note audits", n: counts.flags.open },
  ];

  return (
    <div className="am-root">
      <PageTopBar glass right={
        <>
          <button type="button" role="switch" aria-checked={audit} onClick={() => setAudit((a) => !a)}
            className="am-btn h-8 rounded-full border border-[var(--cp-line)] bg-white px-2.5 text-[12.5px] text-[var(--cp-ink)]">
            <span className="am-switch" aria-hidden data-on={audit ? "" : undefined}><span className="am-switch-knob" /></span>
            Audit mode
          </button>
          <span className="max-sm:hidden"><button type="button" onClick={() => askVora(late ? `Which compliance items are late, and what should I fix first?` : `Summarize where our staff compliance stands.`)}
            className="am-btn h-8 px-2.5 text-[12.5px] text-[var(--cp-ink2)] hover:text-[var(--cp-ink)]">
            <VoraMark size={16} state="idle" />Ask Vora about compliance
          </button></span>
        </>
      }>
        <Crumbs items={[{ label: "Documentation" }, { label: "Compliance" }]} />
      </PageTopBar>

      <div className="am-expand -mt-2" data-open={audit ? "" : undefined} aria-hidden={!audit}>
        <div>
          <div className="mb-4 rounded-[10px] bg-[#EEF4F9] px-3.5 py-2.5 text-[0.8125rem] text-[#2D5A7B]" role="status">
            <strong className="font-semibold">Surveyor inspection view.</strong> Read-only verification. Click any green check to preview the signed certificate PDF.
          </div>
        </div>
      </div>

      <header className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <h1 className="am-title">Compliance</h1>
        <SegTabs tabs={tabs} value={view} onPick={setView} />
        <div className="ml-auto flex w-full flex-wrap items-center gap-2 sm:w-auto">
          {view !== "notes" && (
            <label className="relative min-w-0 flex-1 sm:w-60 sm:flex-none">
              <span className="sr-only">Search {view === "staff" ? "staff" : "clients"}</span>
              <Search size={14} aria-hidden className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[var(--cp-hint)]" />
              <input ref={search} value={q} onChange={(e) => setQ(e.target.value)} placeholder={view === "staff" ? "Search staff" : "Search clients"}
                className="am-input h-9 w-full pr-8 pl-8 text-base sm:text-[0.8125rem]" />
              <kbd className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-[12px] text-[var(--cp-hint)]">/</kbd>
            </label>
          )}
          <a href="/compliance/packet.csv" className="am-btn am-btn-ghost h-9 px-3 text-[0.8125rem]"><Download size={14} aria-hidden />Export binder</a>
        </div>
      </header>

      <section className="mt-4">
        {view === "staff" && (
          <>
            <HorizonStrip rows={sorted} bucket={horizon} onBucket={setHorizon} />
            <StaffMatrix rows={rows} audit={audit} canWrite={canWrite} activeId={shown ? open?.id ?? null : null} onOpen={openRow} />
          </>
        )}
        {view === "clients" && (
          <>
            <div className="flex flex-wrap gap-1.5 border-y border-[var(--cp-line)] py-2.5" role="group" aria-label="Status filter">
              {([["all", "All"], ["late", "Late & missing"], ["due30", "Due in 30 days"]] as const).map(([k, label]) => (
                <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)} className="am-bucket">{label}</button>
              ))}
            </div>
            <ClientMatrix columns={clientColumns} rows={clients} filter={filter} q={q} />
          </>
        )}
        {view === "notes" && <NoteFlags flags={flags} onOpenFile={(id) => (staff.some((s) => s.id === id) ? openRow(id, null) : router.push(`/staff/${id}?tab=compliance`))} />}
      </section>

      <Inspector row={current} pillar={open?.pillar ?? null} open={shown && Boolean(current)} audit={audit} canWrite={canWrite} instant={instant} onClose={close} />
    </div>
  );
}

/* ------------------------------------------------------------------ gliding segmented tabs */

function SegTabs({ tabs, value, onPick }: { tabs: { id: View; label: string; n: number }[]; value: View; onPick: (v: View) => void }) {
  const track = useRef<HTMLDivElement>(null);
  const thumb = useRef<HTMLSpanElement>(null);
  // The thumb is moved by writing its style from refs, never state, so a switch is one compositor move.
  useLayoutEffect(() => {
    const btn = track.current?.querySelector<HTMLElement>(`[data-seg="${value}"]`);
    const t = thumb.current;
    if (!btn || !t) return;
    t.style.width = `${btn.offsetWidth}px`;
    t.style.transform = `translateX(${btn.offsetLeft}px)`;
    t.style.opacity = "1";
  }, [value, tabs]);
  const i = tabs.findIndex((t) => t.id === value);
  return (
    <div ref={track} role="tablist" aria-label="Compliance views" className="am-seg"
      onKeyDown={(e) => {
        if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
        e.preventDefault();
        const next = (i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length;
        onPick(tabs[next]!.id);
        track.current?.querySelectorAll<HTMLButtonElement>("[role=tab]")[next]?.focus();
      }}>
      <span ref={thumb} aria-hidden className="am-seg-thumb" />
      {tabs.map((t) => (
        <button key={t.id} type="button" role="tab" data-seg={t.id} aria-selected={t.id === value} tabIndex={t.id === value ? 0 : -1} onClick={() => onPick(t.id)} className="am-seg-btn">
          {t.label}<span className="am-count">{t.n}</span>
        </button>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ matrices */

const TH = "px-2.5 py-3 text-left text-[13.5px] font-semibold whitespace-nowrap text-[var(--cp-ink2)]";
const STICKY_TH = "sticky left-0 z-10 min-w-[148px] border-r border-[var(--cp-line)] bg-white px-4 sm:min-w-[220px]";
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
      <div className="overflow-x-auto">
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th scope="col" className={cx(TH, STICKY_TH)}>Client</th>
              <th scope="col" className={TH}>On file</th>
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
                <div className="text-[13px] text-[var(--cp-ink2)] cp-num">{who}</div>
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
              {onFullFile && <Popover.Close onClick={onFullFile} className="text-[14px] font-semibold text-[var(--cp-green)] hover:underline">Full file</Popover.Close>}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/* ------------------------------------------------------------------ note audit flags */

function NoteFlags({ flags, onOpenFile }: { flags: { tab: "open" | "resolved"; open: FlagRow[]; resolved: FlagRow[]; currentId: string | null; detail: FlagDetail | null; missingStaff: boolean }; onOpenFile: (staffId: string) => void }) {
  const list = flags.tab === "open" ? flags.open : flags.resolved;
  const href = (q: Record<string, string>) => `/compliance?${new URLSearchParams({ view: "notes", ...q })}`;
  const d = flags.detail;
  const first = d?.name.split(" ")[0] ?? "";
  return (
    <div className="mt-2 grid gap-5 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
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
                <button type="button" onClick={() => onOpenFile(d.staffId)} className="cp-press inline-flex h-9 items-center rounded-lg border border-[var(--cp-line2)] bg-[var(--cp-sheet)] px-3 text-[14px] font-medium text-[var(--cp-ink)] hover:border-[var(--cp-hint)]">Open staff file</button>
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


