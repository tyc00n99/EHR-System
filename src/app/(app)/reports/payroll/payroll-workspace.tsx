"use client";

import "@/components/directory/directory.css";
import "./payroll.css";
import Link from "next/link";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ChevronDown, ChevronLeft, ChevronRight, ExternalLink, Lock, Minus, Search } from "lucide-react";
import { Facepile, MiniProgressBar, PersonAvatar, StatusPill } from "@/components/directory/directory-ui";
import { PayrollIdField } from "@/components/payroll-id-field";
import { fmtMoney } from "@/lib/format";
import { HOLD_LABEL } from "@/lib/pay";
import { holdPhrase, type PayrollDirectoryRow, type PayrollDirectoryTotals, type PayrollShift, type PayrollWeek } from "@/lib/payroll-directory";
import type { PayrollProvider } from "@/lib/payroll-export";
import { cn } from "@/lib/utils";
import { closePayPeriod, pushPayrollToQuickBooks, voidPayrollBatchAction } from "./actions";
import { PushButton, QboEmployeeSelect, SyncRosterButton } from "./close-controls";

export interface PayrollPeriodView {
  startDate: string;
  label: string;
  state: "open" | "ended" | "upcoming" | "closed";
  badge: string;
  prev: string;
  next: string | null;
}
export interface PayrollBatchView {
  id: string;
  provider: PayrollProvider;
  status: string;
  label: string;
  sentParts: number;
  remainingLines: number;
  pushedBy: string | null;
}

type Tab = "cleared" | "hold" | "all";

/** The export menu, in Tycoon's order. `format` is the CSV route's query value. */
const FORMATS: { format: PayrollProvider; label: string }[] = [
  { format: "quickbooks", label: "QuickBooks Payroll CSV" },
  { format: "gusto", label: "Gusto format" },
  { format: "adp", label: "ADP Run format" },
  { format: "standard", label: "Standard EVVora CSV" },
];
const FORMAT_NAME: Record<PayrollProvider, string> = { quickbooks: "QuickBooks Payroll CSV", gusto: "Gusto format", adp: "ADP Run format", standard: "Standard EVVora CSV" };

/** "Senior Direct Support Professional" reads "Senior DSP", so the subtitle holds one line. */
const compactTitle = (t: string | null) => t?.replace(/direct support professional/gi, "DSP").replace(/\s+/g, " ").trim() || null;
const h1 = (n: number) => `${n.toFixed(1)} h`;
const DAY = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const SHORT = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const day = (iso: string) => DAY.format(new Date(`${iso}T00:00:00Z`)).replace(",", "");
const short = (iso: string) => SHORT.format(new Date(`${iso}T00:00:00Z`));

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

function download(href: string) {
  const a = document.createElement("a");
  a.href = href;
  a.download = "";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** Closes on Escape and on any press outside the wrapper. */
function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) close(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("pointerdown", down); document.removeEventListener("keydown", key); };
  }, [open, close]);
  return ref;
}

/** 16px rounded checkbox: the tick and the dash draw themselves with stroke-dashoffset. */
function Check({ state, onChange, label }: { state: "checked" | "mixed" | "unchecked"; onChange: () => void; label: string }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={state === "mixed" ? "mixed" : state === "checked"}
      aria-label={label}
      data-state={state}
      onClick={(e) => { e.stopPropagation(); onChange(); }}
      className="pr-check own-focus"
    >
      <svg viewBox="0 0 12 12" aria-hidden="true">
        <path className="pr-tick" d="M2.5 6.3 5 8.6 9.6 3.6" />
        <path className="pr-dash" d="M3 6h6" />
      </svg>
    </button>
  );
}

function ClockedInLock() {
  return (
    <span role="checkbox" aria-checked={false} aria-disabled="true" aria-label="Cannot push to payroll while clocked in" title="Cannot push to payroll while clocked in" className="pr-lock" onClick={(e) => e.stopPropagation()}>
      <Lock className="size-3.5" strokeWidth={2} />
    </span>
  );
}

/** Gliding underline tabs: the bar is placed by writing its style from refs, never state. */
function UnderlineTabs({ value, onChange, options }: { value: Tab; onChange: (t: Tab) => void; options: { key: Tab; label: string; count: number; dot?: boolean }[] }) {
  const wrap = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLSpanElement>(null);
  useIsoLayoutEffect(() => {
    const place = () => {
      const el = wrap.current?.querySelector<HTMLElement>(`[data-tab="${value}"]`);
      if (!el || !bar.current) return;
      bar.current.style.width = `${el.offsetWidth}px`;
      bar.current.style.transform = `translateX(${el.offsetLeft}px)`;
      bar.current.style.opacity = "1";
    };
    place();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(place) : null;
    if (wrap.current) ro?.observe(wrap.current);
    return () => ro?.disconnect();
  }, [value]);
  return (
    <div ref={wrap} role="tablist" aria-label="Filter caregivers" className="pr-tabs">
      {options.map((o) => (
        <button key={o.key} data-tab={o.key} type="button" role="tab" aria-selected={o.key === value} onClick={() => onChange(o.key)} className="pr-tab own-focus">
          {o.dot && <span aria-hidden="true" className="pr-tab-dot" />}
          <span>{o.label}</span>
          <span className="pr-count num">{o.count}</span>
        </button>
      ))}
      <span ref={bar} aria-hidden="true" className="pr-underline" />
    </div>
  );
}

function ExportCsvMenu({ periodStart, defaultFormat, closedBatch }: { periodStart: string; defaultFormat: PayrollProvider; closedBatch: { id: string; provider: PayrollProvider } | null }) {
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));
  // A closed period serves its locked snapshot in the format it was closed in; any other format is built live.
  const hrefFor = (f: PayrollProvider) => (closedBatch && closedBatch.provider === f ? `/reports/payroll.csv?batchId=${closedBatch.id}` : `/reports/payroll.csv?period=${periodStart}&format=${f}`);
  return (
    <div ref={ref} className="pr-pop-wrap">
      <button type="button" className="pr-btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        Export CSV <ChevronDown className="size-4 text-[var(--text-muted)]" />
      </button>
      <div role="menu" data-open={open} className="pr-pop" aria-hidden={!open}>
        {FORMATS.map((f) => (
          <a key={f.format} role="menuitem" tabIndex={open ? 0 : -1} href={hrefFor(f.format)} download onClick={() => setOpen(false)} className="pr-pop-item">
            <span>{f.label}</span>
            {f.format === defaultFormat && <span className="pr-default">Default</span>}
          </a>
        ))}
      </div>
    </div>
  );
}

function ClosePeriodButton({ period, rows, totals, provider, batch, canVoid }: { period: PayrollPeriodView; rows: PayrollDirectoryRow[]; totals: PayrollDirectoryTotals; provider: PayrollProvider; batch: PayrollBatchView | null; canVoid: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const ref = useDismiss(open, () => setOpen(false));
  const clockedIn = rows.filter((r) => r.open);
  const closed = period.state === "closed" && batch;
  const pushedToQbo = batch?.status === "pushed" || (batch?.sentParts ?? 0) > 0;
  if (closed && !canVoid) return <button type="button" className="pr-btn pr-btn-dark" disabled>Closed</button>;
  const names = clockedIn.map((r) => r.name);
  const who = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return (
    <div ref={ref} className="pr-pop-wrap">
      <button type="button" className="pr-btn pr-btn-dark" aria-expanded={open} disabled={!closed && (period.state === "upcoming" || totals.pushable === 0)} title={!closed && totals.pushable === 0 ? "No cleared hours to close yet" : undefined} onClick={() => setOpen((v) => !v)}>
        {closed ? "Reopen period" : "Close period"}
      </button>
      <div role="dialog" aria-label={closed ? "Reopen period" : "Close period"} data-open={open} className="pr-pop pr-pop-pad" aria-hidden={!open}>
        {closed ? (
          <>
            <div className="text-[15px] font-semibold text-[var(--text-strong)]">Reopen {period.label}?</div>
            <p className="mt-1.5 text-[13.5px] leading-[1.5] text-[var(--text-muted)]">The locked snapshot stays on record as void, and you can close the period again from the current notes.{pushedToQbo ? " Entries already in QuickBooks are not removed: delete them under Time in QuickBooks first, or the hours will be there twice." : ""}</p>
          </>
        ) : (
          <>
            <div className="text-[15px] font-semibold text-[var(--text-strong)]">Close {period.label}?</div>
            <p className="mt-1.5 text-[13.5px] leading-[1.5] text-[var(--text-muted)] num">
              This locks cleared payroll for {totals.pushable} {totals.pushable === 1 ? "caregiver" : "caregivers"}, {h1(totals.hours)} and {fmtMoney(totals.pay)}, as a {FORMAT_NAME[provider]} snapshot. Held shifts are left out and paid once they clear.
            </p>
            {clockedIn.length > 0 && (
              <p className="mt-2.5 rounded-[9px] bg-[var(--danger-soft)] px-3 py-2 text-[13.5px] leading-[1.5] text-[var(--danger)]">
                {who} {clockedIn.length === 1 ? "is" : "are"} still clocked in, so {clockedIn.length === 1 ? "they are" : "they are all"} left out of this close to protect EVV compliance. The visit has to be clocked out at the client&apos;s home; payroll never clocks anyone out.
              </p>
            )}
          </>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className="pr-btn pr-btn-sm pr-btn-text" onClick={() => setOpen(false)}>Cancel</button>
          <button
            type="button"
            className="pr-btn pr-btn-sm pr-btn-dark"
            disabled={pending}
            onClick={() => start(async () => {
              if (closed) {
                const r = await voidPayrollBatchAction(batch.id);
                if (!r.ok) { toast.error(r.error ?? "Could not reopen the period."); return; }
                toast.success("Period reopened.");
              } else {
                const r = await closePayPeriod(period.startDate, provider);
                if (!r.ok) { toast.error(r.error); return; }
                toast.success(r.created ? `Period closed.${r.excluded ? ` ${r.excluded} still clocked in ${r.excluded === 1 ? "was" : "were"} left out.` : ""}` : "This period was already closed.");
              }
              setOpen(false);
              router.refresh();
            })}
          >
            {pending ? (closed ? "Reopening…" : "Closing…") : closed ? "Reopen period" : "Close period"}
          </button>
        </div>
      </div>
    </div>
  );
}

function TextLinkButton({ visitId }: { visitId: string }) {
  const [state, setState] = useState<"idle" | "busy" | "sent">("idle");
  return (
    <button
      type="button"
      className="pr-btn pr-btn-sm pr-textlink"
      disabled={state === "busy"}
      onClick={async (e) => {
        e.stopPropagation();
        setState("busy");
        try {
          const res = await fetch(`/api/client-sign/visit/${visitId}/start`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: true }) });
          const j = await res.json();
          if (!res.ok || !j.ok) { toast.error(j.message ?? "Could not make a signing link."); setState("idle"); return; }
          if (j.texted?.sent) { toast.success("Signing link texted to the client."); setState("sent"); window.setTimeout(() => setState("idle"), 2600); }
          else { toast.message(j.texted?.reason ?? "The link was not texted."); setState("idle"); }
        } catch {
          toast.error("Could not make a signing link.");
          setState("idle");
        }
      }}
    >
      <span className="pr-swap">
        <span data-shown={state === "idle"}>Text link</span>
        <span data-shown={state === "busy"} aria-hidden={state !== "busy"}>Sending…</span>
        <span data-shown={state === "sent"} aria-hidden={state !== "sent"}>Sent</span>
      </span>
    </button>
  );
}

function ShiftRow({ s }: { s: PayrollShift }) {
  const open = s.held.includes("open");
  const tone = open ? "danger" : s.held.length ? "warn" : undefined;
  const reason = s.held.length ? s.held.map((r) => HOLD_LABEL[r]).join(", ") : null;
  return (
    <div className="pr-shift num" data-tone={tone}>
      <div className="font-medium text-[var(--text-strong)]">{day(s.date)}</div>
      <div className="min-w-0">
        <div className="text-[var(--text-strong)]">{s.clientName || "Client"}</div>
        <div className={cn("text-[13.5px]", open ? "text-[var(--danger)]" : reason ? "text-[var(--warn)]" : "text-[var(--text-muted)]")}>{reason ?? s.service}</div>
      </div>
      <div className="pr-col-h text-right">{s.hours == null ? "Open" : h1(s.hours)}</div>
      <div className={cn("pr-col-ot text-right", s.overtimeHours > 0 ? "text-[var(--accent-clay-text)]" : "text-[var(--text-hint)]")}>{s.overtimeHours > 0 ? `${h1(s.overtimeHours)} OT` : "–"}</div>
      <div className="text-right text-[var(--text-strong)]">{s.pay == null ? "–" : fmtMoney(s.pay)}</div>
    </div>
  );
}

function WeekColumn({ w }: { w: PayrollWeek }) {
  return (
    <div className="pr-week" data-tone={w.tone}>
      <div className="pr-week-head num">
        <div><span className="font-semibold text-[var(--text-strong)]">Week {w.index}</span><span className="ml-3 text-[var(--text-muted)]">{short(w.startDate)} – {short(w.endDate)}</span></div>
        <div className="text-[var(--text-muted)]">{h1(w.hours)}{w.overtimeHours > 0 ? `, ${h1(w.overtimeHours)} OT` : ""}, {fmtMoney(w.pay)}</div>
      </div>
      {w.shifts.length ? w.shifts.map((s) => <ShiftRow key={s.visitId} s={s} />) : <div className="px-2.5 py-4 text-[14.5px] text-[var(--text-muted)]">No shifts logged in Week {w.index} yet.</div>}
    </div>
  );
}

export function PayrollWorkspace({
  period, rows, totals, weeklyHours, provider, qboConnected, roster, matched, idLabel, batch, canPush, canVoid, canEditIds, approveTimeUrl,
}: {
  period: PayrollPeriodView;
  rows: PayrollDirectoryRow[];
  totals: PayrollDirectoryTotals;
  weeklyHours: number;
  provider: PayrollProvider;
  qboConnected: boolean;
  roster: { id: string; name: string }[];
  matched: string[];
  idLabel: string;
  batch: PayrollBatchView | null;
  canPush: boolean;
  canVoid: boolean;
  canEditIds: boolean;
  approveTimeUrl: string;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("all");
  const [q, setQ] = useState("");
  const [openIds, setOpenIds] = useState<Set<string>>(() => new Set());
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [pushing, startPush] = useTransition();
  const matchedSet = useMemo(() => new Set(matched), [matched]);

  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows.filter((r) => {
      const held = r.open || r.heldCount > 0;
      if (tab === "cleared" && held) return false;
      if (tab === "hold" && !held) return false;
      return !needle || r.name.toLowerCase().includes(needle) || (r.title ?? "").toLowerCase().includes(needle);
    });
  }, [rows, tab, q]);

  // Only pushable rows can ever be ticked; a still-clocked-in caregiver is skipped by Select all.
  const pushableIds = useMemo(() => new Set(rows.filter((r) => r.pushable).map((r) => r.staffId)), [rows]);
  const selected = useMemo(() => rows.filter((r) => picked.has(r.staffId) && pushableIds.has(r.staffId)), [rows, picked, pushableIds]);
  const selectable = visible.filter((r) => r.pushable);
  const allOn = selectable.length > 0 && selectable.every((r) => picked.has(r.staffId));
  const someOn = selectable.some((r) => picked.has(r.staffId));
  const selPay = selected.reduce((n, r) => n + r.readyPay, 0);
  const staffParam = selected.map((r) => r.staffId).join(",");

  const toggle = (set: Set<string>, id: string) => { const n = new Set(set); if (n.has(id)) n.delete(id); else n.add(id); return n; };
  const anyOpen = visible.some((r) => openIds.has(r.staffId));
  const hasSelection = selected.length > 0;
  const unmatched = qboConnected ? rows.filter((r) => r.pushable && !matchedSet.has(r.staffId)) : [];
  const pushedToQbo = batch?.provider === "quickbooks" && batch.status === "pushed";
  const partialQbo = batch?.provider === "quickbooks" && batch.status !== "pushed" && batch.sentParts > 0;

  const push = () => startPush(async () => {
    if (!qboConnected) {
      download(`/reports/payroll.csv?period=${period.startDate}&format=${provider}&staff=${staffParam}`);
      toast.message(`QuickBooks Online is not connected, so the ${FORMAT_NAME[provider]} for ${selected.length === 1 ? "this caregiver" : `these ${selected.length} caregivers`} downloaded instead. Connect it under Settings, Pay.`);
      return;
    }
    // QuickBooks takes one snapshot per period, so the push carries every cleared caregiver, not only those ticked.
    const r = await pushPayrollToQuickBooks(period.startDate, false);
    if (!r.ok) toast.error(r.error);
    else if (r.complete) toast.success(selected.length < totals.pushable ? `${r.message} QuickBooks receives the whole cleared period, all ${totals.pushable} caregivers.` : r.message);
    else toast.warning(r.message);
    setPicked(new Set());
    router.refresh();
  });

  return (
    <div className="pr ux-dir ux-scope mx-auto w-full max-w-[1520px] pb-20 pt-2">
      {/* Header: title, period stepper, status. No summary line underneath. */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="pr-title">Payroll</h1>
          <div className="pr-stepper num">
            <Link href={`/reports/payroll?period=${period.prev}`} aria-label="Previous pay period"><ChevronLeft className="size-4" /></Link>
            <span className="pr-range">{period.label}</span>
            {period.next ? <Link href={`/reports/payroll?period=${period.next}`} aria-label="Next pay period"><ChevronRight className="size-4" /></Link> : <span aria-disabled="true" aria-label="No later pay period"><ChevronRight className="size-4" /></span>}
          </div>
          <span className={cn("pr-badge num", period.state === "closed" ? "pr-badge-closed" : period.state === "open" ? "pr-badge-open" : "pr-badge-quiet")}>{period.badge}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a href={`/reports/payroll.pdf?period=${period.startDate}`} download className="pr-btn">Export PDF</a>
          <ExportCsvMenu periodStart={period.startDate} defaultFormat={provider} closedBatch={batch ? { id: batch.id, provider: batch.provider } : null} />
          <ClosePeriodButton period={period} rows={rows} totals={totals} provider={provider} batch={batch} canVoid={canVoid} />
        </div>
      </div>

      {pushedToQbo && (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-[12px] border border-[var(--ok-line)] bg-[var(--ok-soft)] px-4 py-3 text-[14px] text-[var(--ok)] num">
          <span className="font-medium">Pushed to QuickBooks Online, {batch.sentParts} {batch.sentParts === 1 ? "entry" : "entries"} in batch {batch.label}{batch.pushedBy ? `, by ${batch.pushedBy}` : ""}.</span>
          <a href={approveTimeUrl} target="_blank" rel="noopener noreferrer" className="ml-auto inline-flex items-center gap-1 font-medium underline-offset-2 hover:underline">Approve time in QuickBooks <ExternalLink className="size-3.5" /></a>
        </div>
      )}
      {partialQbo && (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-[12px] bg-[var(--warn-soft)] px-4 py-3 text-[14px] text-[var(--warn)] num">
          <span className="font-medium">{batch.sentParts} entries are in QuickBooks; {batch.remainingLines} {batch.remainingLines === 1 ? "caregiver is" : "caregivers are"} not yet. Retry sends only what is missing.</span>
          {canPush && <span className="ml-auto"><PushButton periodStart={period.startDate} includeHeld={false} retry={batch.remainingLines} /></span>}
        </div>
      )}
      {unmatched.length > 0 && !pushedToQbo && (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-[12px] bg-[var(--warn-soft)] px-4 py-3 text-[14px] text-[var(--warn)]">
          <span>{unmatched.length === 1 ? `${unmatched[0].name} is` : `${unmatched.length} caregivers are`} not matched to a QuickBooks employee yet. Open the row to pick one before pushing.</span>
          {canPush && <span className="ml-auto"><SyncRosterButton /></span>}
        </div>
      )}

      {/* The hairline filter row morphs into the forest-tint selection bar while caregivers are ticked. */}
      <div className="pr-bar">
        <div className="pr-filters" data-shown={!hasSelection} aria-hidden={hasSelection}>
          <UnderlineTabs
            value={tab}
            onChange={setTab}
            options={[
              { key: "cleared", label: "Cleared", count: totals.cleared },
              { key: "hold", label: "On hold", count: totals.onHold, dot: totals.onHold > 0 },
              { key: "all", label: "All", count: totals.all },
            ]}
          />
          <div className="flex items-center gap-3 max-md:w-full">
            <button type="button" className="pr-btn" onClick={() => setOpenIds(anyOpen ? new Set() : new Set(visible.map((r) => r.staffId)))}>{anyOpen ? "Collapse all" : "Expand all"}</button>
            <label className="pr-search">
              <Search aria-hidden="true" className="size-4" />
              <span className="sr-only">Filter caregivers</span>
              <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") setQ(""); }} placeholder="Filter caregivers…" />
            </label>
          </div>
        </div>
        <div className="pr-select" data-shown={hasSelection} aria-hidden={!hasSelection}>
          <button type="button" className="pr-minus" aria-label="Clear selection" onClick={() => setPicked(new Set())}><Minus className="size-3.5" strokeWidth={2.6} /></button>
          <span className="text-[15px] font-medium text-[var(--text-strong)] num">{selected.length} selected, {fmtMoney(selPay)} cleared</span>
          <span className="ml-auto flex flex-wrap items-center gap-2">
            <a className="pr-btn pr-btn-sm" href={`/reports/payroll/stubs.pdf?period=${period.startDate}&staff=${staffParam}`} download tabIndex={hasSelection ? 0 : -1}>Download stubs PDF</a>
            <a className="pr-btn pr-btn-sm" href={`/reports/payroll.csv?period=${period.startDate}&format=${provider}&staff=${staffParam}`} download tabIndex={hasSelection ? 0 : -1}>Export CSV</a>
            <button type="button" className="pr-btn pr-btn-sm pr-btn-forest" disabled={pushing || (qboConnected && !canPush)} title={qboConnected && !canPush ? "Pushing needs both the Settings and View pay abilities" : undefined} onClick={push} tabIndex={hasSelection ? 0 : -1}>{pushing ? "Pushing…" : "Push to payroll"}</button>
            <button type="button" className="pr-btn pr-btn-sm pr-btn-text" onClick={() => setPicked(new Set())} tabIndex={hasSelection ? 0 : -1}>Clear</button>
          </span>
        </div>
      </div>

      <div role="table" aria-label="Payroll by caregiver" className="overflow-x-clip">
        <div role="row" className="pr-grid pr-head">
          <div role="columnheader">
            <Check state={allOn ? "checked" : someOn ? "mixed" : "unchecked"} label="Select all cleared caregivers" onChange={() => setPicked(allOn ? new Set() : new Set(selectable.map((r) => r.staffId)))} />
          </div>
          <div role="columnheader">Caregiver</div>
          <div role="columnheader" className="pr-col-clients">Clients</div>
          <div role="columnheader" className="pr-col-hours">Hours</div>
          <div role="columnheader" className="pr-right">Gross pay</div>
          <div role="columnheader" className="pr-col-status">Status</div>
          <div role="columnheader" className="pr-col-actions"><span className="sr-only">Actions</span></div>
        </div>

        {visible.length === 0 && (
          <div className="px-2 py-10 text-[14.5px] text-[var(--text-muted)]">{rows.length === 0 ? "No shifts in this pay period yet." : q ? "No caregiver matches that filter." : tab === "hold" ? "Nothing on hold. Every caregiver with shifts is cleared." : "No cleared caregivers yet."}</div>
        )}

        {visible.map((r) => {
          const isOpen = openIds.has(r.staffId);
          const isPicked = picked.has(r.staffId) && r.pushable;
          const wk = r.weeks.map((w) => `Wk ${w.index} ${h1(w.readyHours)}`).join(", ");
          const ot = r.readyOvertimeHours > 0;
          const needsQbo = qboConnected && r.pushable && !matchedSet.has(r.staffId);
          const needsId = provider === "adp" && r.pushable && !r.payrollExternalId;
          return (
            <div role="rowgroup" key={r.staffId} className="pr-row" data-open={isOpen} data-selected={isPicked}>
              <div
                role="row"
                tabIndex={0}
                aria-expanded={isOpen}
                className="pr-grid pr-row-main own-focus"
                onClick={() => setOpenIds((s) => toggle(s, r.staffId))}
                onKeyDown={(e) => { if ((e.key === "Enter" || e.key === " ") && e.target === e.currentTarget) { e.preventDefault(); setOpenIds((s) => toggle(s, r.staffId)); } }}
              >
                <div role="cell">{r.open ? <ClockedInLock /> : r.pushable ? <Check state={isPicked ? "checked" : "unchecked"} label={`Select ${r.name}`} onChange={() => setPicked((s) => toggle(s, r.staffId))} /> : <span className="pr-lock" aria-hidden="true" />}</div>
                <div role="cell" className="flex min-w-0 items-center gap-3">
                  <PersonAvatar name={r.name} toneKey={r.staffId} size={46} />
                  <div className="min-w-0">
                    <Link href={`/staff/${r.staffId}?tab=pay&period=${period.startDate}`} onClick={(e) => e.stopPropagation()} className="block text-[16px] font-medium text-[var(--text-strong)] hover:underline">{r.name}</Link>
                    <div className="text-[14px] leading-[1.35] text-[var(--text-muted)] num">{[compactTitle(r.title), r.exempt ? "Exempt" : `${fmtMoney(r.rate)}/hr`].filter(Boolean).join(", ")}</div>
                  </div>
                </div>
                <div role="cell" className="pr-col-clients min-w-0"><Facepile people={r.clients} max={2} /></div>
                <div role="cell" className="pr-col-hours num">
                  <div className="text-[15px] text-[var(--text-strong)]">{h1(r.readyHours)} ready</div>
                  <div className="my-1.5 w-[86%] max-w-[240px]" title={`Busiest week against the ${weeklyHours} h overtime line`}><MiniProgressBar pct={r.loadPct} tone={ot ? "clay" : "accent"} /></div>
                  <div className={cn("text-[13.5px]", ot ? "text-[var(--accent-clay-text)]" : "text-[var(--text-muted)]")}>{r.exempt ? `Exempt, ${wk}` : wk}</div>
                </div>
                <div role="cell" className="pr-right num">
                  {r.open ? <span className="text-[16px] font-medium text-[var(--text-muted)]">On hold</span> : <div className="text-[16px] font-semibold text-[var(--text-strong)]">{fmtMoney(r.readyPay)}</div>}
                  {!r.open && ot && <div className="text-[13.5px] text-[var(--accent-clay-text)]">+{h1(r.readyOvertimeHours)} OT</div>}
                </div>
                <div role="cell" className="pr-col-status min-w-0 num">
                  {r.open ? (
                    <><StatusPill tone="danger" dot>Still clocked in</StatusPill><div className="mt-1 text-[13.5px] text-[var(--text-muted)]">Cannot push until clocked out</div></>
                  ) : r.heldCount > 0 ? (
                    <><StatusPill tone="warn" dot>{r.heldCount} {r.heldCount === 1 ? "hold" : "holds"}</StatusPill><div className="mt-1 text-[13.5px] leading-[1.4] text-[var(--text-muted)]">{fmtMoney(r.heldPay)} held ({holdPhrase(r.heldReasons)})</div></>
                  ) : (
                    <StatusPill tone="ok" dot>Cleared</StatusPill>
                  )}
                </div>
                <div role="cell" className="pr-col-actions pr-actions">
                  {r.unsignedVisitId && !r.open && <TextLinkButton visitId={r.unsignedVisitId} />}
                  {!r.open && r.heldCount === 0 && r.readyHours > 0 && (
                    <a className="pr-btn pr-btn-sm pr-stub" href={`/reports/payroll/stubs.pdf?period=${period.startDate}&staff=${r.staffId}`} download onClick={(e) => e.stopPropagation()}>Stub PDF</a>
                  )}
                  <span className="pr-chev" aria-hidden="true"><ChevronRight className="size-[18px]" /></span>
                </div>
              </div>
              <div className="pr-acc" aria-hidden={!isOpen}>
                <div>
                  <div className="pr-well">
                    <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
                      {r.weeks.map((w) => <WeekColumn key={w.index} w={w} />)}
                    </div>
                    {(needsQbo || needsId) && (
                      <div className="mt-5 flex flex-wrap items-center gap-3 text-[14px] text-[var(--text-muted)]" onClick={(e) => e.stopPropagation()}>
                        {needsQbo && (canPush ? <><span>QuickBooks employee</span><QboEmployeeSelect staffId={r.staffId} roster={roster} /></> : <span className="text-[var(--warn)]">Not matched to a QuickBooks employee.</span>)}
                        {needsId && <><span>{idLabel}</span><PayrollIdField staffId={r.staffId} value={r.payrollExternalId} label={idLabel} canEdit={canEditIds} inline /></>}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          );
        })}

        {rows.length > 0 && (
          <div role="row" className="pr-grid pr-foot num">
            <div role="cell" />
            <div role="cell">Cleared total ({totals.pushable} pushable)</div>
            <div role="cell" className="pr-col-clients" />
            <div role="cell" className="pr-col-hours">{h1(totals.hours)} cleared ({h1(totals.overtimeHours)} OT)</div>
            <div role="cell" className="pr-right font-semibold">{fmtMoney(totals.pay)}</div>
            <div role="cell" className="pr-col-status text-[var(--text-muted)]">{totals.holds} open {totals.holds === 1 ? "hold" : "holds"}</div>
            <div role="cell" className="pr-col-actions" />
          </div>
        )}
      </div>
    </div>
  );
}
