"use client";

import "@/components/directory/directory.css";
import "./payroll.css";
import Link from "next/link";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useTransition, type CSSProperties } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Check as CheckIcon, ChevronDown, ChevronLeft, ChevronRight, ExternalLink, Lock, Minus, Search } from "lucide-react";
import { PersonAvatar, StatusPill } from "@/components/directory/directory-ui";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { initialsOf, personTone } from "@/lib/person-palette";
import { PayrollIdField } from "@/components/payroll-id-field";
import { fmtMoney } from "@/lib/format";
import { HOLD_LABEL } from "@/lib/pay";
import { holdPhrase, type PayrollDirectoryRow, type PayrollDirectoryTotals, type PayrollShift, type PayrollWeek } from "@/lib/payroll-directory";
import type { PayrollProvider } from "@/lib/payroll-export";
import { cn } from "@/lib/utils";
import { closePayPeriod, exportPayrollCaregivers, pushPayrollToQuickBooks, voidPayrollBatchAction } from "./actions";
import { QboEmployeeSelect, SyncRosterButton } from "./close-controls";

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

const h1 = (n: number) => `${n.toFixed(1)} h`;

/** Hours and pay a caregiver cleared after they were pushed this period: all a catch-up push sends for them. */
export interface CatchUpView { hours: number; pay: number }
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

function ShiftRow({ s, showOt }: { s: PayrollShift; showOt: boolean }) {
  const open = s.held.includes("open");
  const tone = open ? "danger" : s.held.length ? "warn" : undefined;
  const reason = s.held.length ? s.held.map((r) => HOLD_LABEL[r]).join(", ") : null;
  return (
    <div className="pr-shift num" data-tone={tone} data-ot={showOt ? undefined : "none"}>
      <div className="font-medium text-[var(--text-strong)]">{day(s.date)}</div>
      <div className="min-w-0">
        <div className="text-[var(--text-strong)]">{s.clientName || "Client"}</div>
        <div className={cn("text-[13px]", open ? "text-[var(--danger)]" : reason ? "text-[var(--warn)]" : "text-[var(--text-muted)]")}>{reason ?? s.service}</div>
      </div>
      <div className="pr-col-h text-right">{s.hours == null ? "Open" : h1(s.hours)}</div>
      {showOt && <div className={cn("pr-col-ot text-right", s.overtimeHours > 0 ? "text-[var(--warn)]" : "text-[var(--text-hint)]")}>{s.overtimeHours > 0 ? `${h1(s.overtimeHours)} OT` : "–"}</div>}
      <div className="text-right text-[var(--text-strong)]">{s.pay == null ? "–" : fmtMoney(s.pay)}</div>
    </div>
  );
}

/** The OT column is drawn only when this caregiver has overtime somewhere in the period, so the weeks stay aligned. */
function WeekColumn({ w, showOt }: { w: PayrollWeek; showOt: boolean }) {
  return (
    <div className="pr-week" data-tone={w.tone}>
      <div className="pr-week-head num">
        <div><span className="font-semibold text-[var(--text-strong)]">Week {w.index}</span><span className="ml-3 text-[var(--text-muted)]">{short(w.startDate)} – {short(w.endDate)}</span></div>
        <div className="text-[var(--text-muted)]">{h1(w.hours)}{w.overtimeHours > 0 ? `, ${h1(w.overtimeHours)} OT` : ""}, {fmtMoney(w.pay)}</div>
      </div>
      {w.shifts.length ? w.shifts.map((s) => <ShiftRow key={s.visitId} s={s} showOt={showOt} />) : <div className="px-2.5 py-3 text-[14px] text-[var(--text-muted)]">No shifts logged in Week {w.index} yet.</div>}
    </div>
  );
}

/** One client avatar with the name on hover (a portaled tooltip, so the clipped strip cannot cut it). */
function ClientAvatar({ id, name, hidden }: { id: string; name: string; hidden?: boolean }) {
  const t = personTone(id, name);
  return (
    <Tooltip>
      <TooltipTrigger
        render={<span tabIndex={hidden ? -1 : 0} aria-label={name} aria-hidden={hidden} data-hidden={hidden ? "true" : undefined} className="pr-cav own-focus" style={{ background: t.bg, color: t.ink }} onClick={(e) => e.stopPropagation()} />}
      >
        {initialsOf(name)}
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={6}>{name}</TooltipContent>
    </Tooltip>
  );
}

const SLOT = 30;
const WINDOW = 3;

/**
 * Clients: two avatars and a "+3" chip. Pressing the chip slides the strip sideways to the next
 * clients without opening the row; the ‹ button slides back to the start.
 */
function ClientStrip({ clients }: { clients: { id: string; name: string }[] }) {
  const [offset, setOffset] = useState(0);
  if (!clients.length) return <span className="text-[13px] text-[var(--text-hint)]">–</span>;
  if (clients.length === 1) {
    const c = clients[0];
    const t = personTone(c.id, c.name);
    return (
      <div className="flex min-w-0 items-center gap-2">
        <span className="pr-cav" style={{ background: t.bg, color: t.ink }} aria-hidden="true">{initialsOf(c.name)}</span>
        <span className="truncate text-[13.5px] text-[var(--text)]">{c.name}</span>
      </div>
    );
  }
  const n = clients.length;
  const rest = n - offset;
  // Two at a time, so a third client shows as "+1" rather than crowding the chip out.
  const shown = Math.min(rest, WINDOW - 1);
  const more = rest - shown;
  return (
    <div className="pr-cstrip" onClick={(e) => e.stopPropagation()}>
      <button type="button" aria-label="Back to the first clients" data-shown={offset > 0} tabIndex={offset > 0 ? 0 : -1} className="pr-cback own-focus" onClick={(e) => { e.stopPropagation(); setOffset(0); }}>
        <ChevronLeft className="size-3.5" strokeWidth={2.4} />
      </button>
      <div className="pr-cview" style={{ width: WINDOW * SLOT }}>
        <div className="pr-ctrack" style={{ transform: `translateX(${-offset * SLOT}px)` }}>
          {clients.map((c, i) => <ClientAvatar key={c.id} id={c.id} name={c.name} hidden={i < offset || i >= offset + shown} />)}
        </div>
        {more > 0 && (
          <button type="button" className="pr-cmore own-focus num" style={{ left: shown * SLOT }} aria-label={`Show ${more} more ${more === 1 ? "client" : "clients"}`} onClick={(e) => { e.stopPropagation(); setOffset(offset + shown); }}>
            +{more}
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * One workweek's hours with the overtime line drawn on the bar. The bar runs to a quarter past the
 * line, so the line sits at 80% of the track; a week past it turns amber.
 */
function WeekHours({ w, weeklyHours, exempt }: { w: PayrollWeek; weeklyHours: number; exempt: boolean }) {
  const scale = Math.max(weeklyHours * 1.25, w.hours, 1);
  const over = !exempt && weeklyHours > 0 && w.hours > weeklyHours;
  return (
    <div className="pr-wk num" title={exempt ? `${h1(w.hours)}, exempt from overtime` : `${h1(w.hours)} against the ${weeklyHours} h overtime line`}>
      <div className={cn("text-[14px]", w.shifts.length ? (over ? "font-medium text-[var(--warn)]" : "text-[var(--text-strong)]") : "text-[var(--text-hint)]")}>{w.shifts.length ? h1(w.hours) : "–"}</div>
      <div className="pr-wkbar" data-over={over}>
        <span className="pr-wkfill" style={{ width: `${Math.min(100, (w.hours / scale) * 100)}%` }} />
        {weeklyHours > 0 && <span className="pr-wkline" style={{ left: `${(weeklyHours / scale) * 100}%` }} aria-hidden="true" />}
      </div>
    </div>
  );
}

function InPayrollMark() {
  return (
    <span role="checkbox" aria-checked={false} aria-disabled="true" aria-label="Already in payroll for this period" title="Already in payroll for this period" className="pr-lock pr-done" onClick={(e) => e.stopPropagation()}>
      <CheckIcon className="size-3.5" strokeWidth={2.4} />
    </span>
  );
}

/**
 * A locked period with caregivers cleared since and not yet in payroll. One button sends just them.
 * Someone pushed earlier whose held shifts cleared since is named with the new hours: only those go.
 */
function CatchUpNotice({ rows, extras, onPush, pushing, disabled }: { rows: PayrollDirectoryRow[]; extras: Record<string, CatchUpView>; onPush: () => void; pushing: boolean; disabled?: string }) {
  const label = (r: PayrollDirectoryRow) => (extras[r.staffId] ? `${r.name} (${h1(extras[r.staffId].hours)} cleared since the push)` : r.name);
  const names = rows.map(label);
  const who = names.length <= 3 ? (names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`) : `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;
  const extra = rows.filter((r) => extras[r.staffId]).length;
  const lead = extra === rows.length
    ? `${rows.length} ${rows.length === 1 ? "caregiver has" : "caregivers have"} more hours cleared since they were pushed: ${who}. Only the new hours are sent.`
    : `${rows.length} ${rows.length === 1 ? "caregiver is" : "caregivers are"} cleared and not yet fully in payroll: ${who}.${extra ? " For anyone already pushed, only the new hours are sent." : ""}`;
  return (
    <div className="mt-4 flex flex-wrap items-center gap-3 rounded-[12px] border border-[color-mix(in_srgb,var(--warn)_22%,transparent)] bg-[var(--warn-soft)] px-4 py-3 text-[14px] text-[var(--warn)] num">
      <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-[var(--warn)]" />
      <span><span className="font-medium">Unpushed payroll is available for this period.</span> {lead}</span>
      <button type="button" className="pr-btn pr-btn-sm pr-btn-dark ml-auto" disabled={pushing || Boolean(disabled)} title={disabled} onClick={onPush}>
        {pushing ? "Pushing…" : `Push ${rows.length} ${rows.length === 1 ? "caregiver" : "caregivers"}`}
      </button>
    </div>
  );
}

export function PayrollWorkspace({
  period, rows, totals, weeklyHours, provider, qboConnected, roster, matched, idLabel, batch, pushed, pending, extras, canPush, canVoid, canEditIds, approveTimeUrl,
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
  /** Caregivers whose hours already reached payroll this period. */
  pushed: string[];
  /** Locked period only: cleared caregivers not yet in payroll. */
  pending: string[];
  /** Of the pending, caregivers already pushed this period: the hours cleared since, which is all that goes. */
  extras: Record<string, CatchUpView>;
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
  const pushedSet = useMemo(() => new Set(pushed), [pushed]);

  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows.filter((r) => {
      const held = r.open || r.heldCount > 0;
      if (tab === "cleared" && held) return false;
      if (tab === "hold" && !held) return false;
      return !needle || r.name.toLowerCase().includes(needle) || r.clients.some((c) => c.name.toLowerCase().includes(needle));
    });
  }, [rows, tab, q]);

  // Only rows that can still go to payroll may be ticked: never someone clocked in, never someone already sent.
  const canTick = (r: PayrollDirectoryRow) => r.pushable && !pushedSet.has(r.staffId);
  const selected = rows.filter((r) => picked.has(r.staffId) && canTick(r));
  const selectable = visible.filter(canTick);
  const allOn = selectable.length > 0 && selectable.every((r) => picked.has(r.staffId));
  const someOn = selectable.some((r) => picked.has(r.staffId));
  // Someone already pushed only sends the hours cleared since, so only that counts toward the selection.
  const selPay = selected.reduce((n, r) => n + (extras[r.staffId]?.pay ?? r.readyPay), 0);
  const staffParam = selected.map((r) => r.staffId).join(",");
  const weekCount = rows[0]?.weeks.length ?? 2;

  const toggle = (set: Set<string>, id: string) => { const n = new Set(set); if (n.has(id)) n.delete(id); else n.add(id); return n; };
  const anyOpen = visible.some((r) => openIds.has(r.staffId));
  const hasSelection = selected.length > 0;
  const unmatched = qboConnected ? rows.filter((r) => canTick(r) && !matchedSet.has(r.staffId)) : [];
  const pushedToQbo = batch?.provider === "quickbooks" && batch.status === "pushed" && pending.length === 0;
  const pendingRows = rows.filter((r) => pending.includes(r.staffId));

  /** Sends exactly these caregivers: to QuickBooks when connected, otherwise as a file of just them. */
  const pushIds = (ids: string[]) => startPush(async () => {
    if (qboConnected) {
      const r = await pushPayrollToQuickBooks(period.startDate, false, ids);
      if (!r.ok) toast.error(r.error);
      else if (r.complete) toast.success(r.message);
      else toast.warning(r.message);
    } else {
      const r = await exportPayrollCaregivers(period.startDate, provider, ids);
      if (!r.ok) { toast.error(r.error); return; }
      download(`/reports/payroll.csv?batchId=${r.batchId}&lines=${r.lines.join(",")}`);
      toast.success(`${FORMAT_NAME[provider]} for ${r.staff.length === 1 ? "1 caregiver" : `${r.staff.length} caregivers`} downloaded and marked as in payroll. QuickBooks Online is not connected; connect it under Settings, Pay to push directly.`);
    }
    setPicked(new Set());
    router.refresh();
  });
  const pushBlocked = qboConnected && !canPush ? "Pushing needs both the Settings and View pay abilities" : undefined;

  return (
    <TooltipProvider delay={150}>
    <div className="pr ux-dir ux-scope mx-auto w-full max-w-[1520px] pb-20 pt-2" style={{ "--pr-weeks": weekCount } as CSSProperties}>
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

      {pendingRows.length > 0 && <CatchUpNotice rows={pendingRows} extras={extras} pushing={pushing} disabled={pushBlocked} onPush={() => pushIds(pendingRows.map((r) => r.staffId))} />}
      {pushedToQbo && batch && (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-[12px] border border-[var(--ok-line)] bg-[var(--ok-soft)] px-4 py-3 text-[14px] text-[var(--ok)] num">
          <span className="font-medium">Pushed to QuickBooks Online, {batch.sentParts} {batch.sentParts === 1 ? "entry" : "entries"} in batch {batch.label}{batch.pushedBy ? `, by ${batch.pushedBy}` : ""}.</span>
          <a href={approveTimeUrl} target="_blank" rel="noopener noreferrer" className="ml-auto inline-flex items-center gap-1 font-medium underline-offset-2 hover:underline">Approve time in QuickBooks <ExternalLink className="size-3.5" /></a>
        </div>
      )}
      {unmatched.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-[12px] bg-[var(--warn-soft)] px-4 py-3 text-[14px] text-[var(--warn)]">
          <span>{unmatched.length === 1 ? `${unmatched[0].name} is` : `${unmatched.length} caregivers are`} not matched to a QuickBooks employee yet. Open the row to pick one before pushing.</span>
          {canPush && <span className="ml-auto"><SyncRosterButton /></span>}
        </div>
      )}

      {/* The filter row morphs into the selection bar while caregivers are ticked. */}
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
              <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") setQ(""); }} placeholder="Filter caregivers or clients…" />
            </label>
          </div>
        </div>
        <div className="pr-select" data-shown={hasSelection} aria-hidden={!hasSelection}>
          <button type="button" className="pr-minus" aria-label="Clear selection" onClick={() => setPicked(new Set())}><Minus className="size-3.5" strokeWidth={2.6} /></button>
          <span className="text-[15px] font-medium text-[var(--text-strong)] num">{selected.length} selected, {fmtMoney(selPay)} cleared</span>
          <span className="ml-auto flex flex-wrap items-center gap-2">
            <a className="pr-btn pr-btn-sm" href={`/reports/payroll/stubs.pdf?period=${period.startDate}&staff=${staffParam}`} download tabIndex={hasSelection ? 0 : -1}>Download stubs PDF</a>
            <a className="pr-btn pr-btn-sm" href={`/reports/payroll.csv?period=${period.startDate}&format=${provider}&staff=${staffParam}`} download tabIndex={hasSelection ? 0 : -1}>Export CSV</a>
            <button type="button" className="pr-btn pr-btn-sm pr-btn-forest" disabled={pushing || Boolean(pushBlocked)} title={pushBlocked} onClick={() => pushIds(selected.map((r) => r.staffId))} tabIndex={hasSelection ? 0 : -1}>{pushing ? "Pushing…" : `Push ${selected.length} to payroll`}</button>
            <button type="button" className="pr-btn pr-btn-sm pr-btn-text" onClick={() => setPicked(new Set())} tabIndex={hasSelection ? 0 : -1}>Clear</button>
          </span>
        </div>
      </div>

      <div className="pr-frame">
        <div role="table" aria-label="Payroll by caregiver" className="pr-table">
          <div role="row" className="pr-grid pr-head">
            <div role="columnheader">
              <Check state={allOn ? "checked" : someOn ? "mixed" : "unchecked"} label="Select all cleared caregivers" onChange={() => setPicked(allOn ? new Set() : new Set(selectable.map((r) => r.staffId)))} />
            </div>
            <div role="columnheader">Caregiver</div>
            <div role="columnheader" className="pr-col-clients">Clients</div>
            {Array.from({ length: weekCount }, (_, i) => <div key={i} role="columnheader" className="pr-col-wk">Wk {i + 1}</div>)}
            <div role="columnheader" className="pr-right">Total hours</div>
            <div role="columnheader" className="pr-right pr-col-ot">OT</div>
            <div role="columnheader" className="pr-right">Gross pay</div>
            <div role="columnheader" className="pr-col-status">Status</div>
            <div role="columnheader" className="pr-col-actions"><span className="sr-only">Actions</span></div>
          </div>

          {visible.length === 0 && (
            <div className="px-4 py-10 text-[14px] text-[var(--text-muted)]">{rows.length === 0 ? "No shifts in this pay period yet." : q ? "No caregiver matches that filter." : tab === "hold" ? "Nothing on hold. Every caregiver with shifts is cleared." : "No cleared caregivers yet."}</div>
          )}

          {visible.map((r) => {
            const isOpen = openIds.has(r.staffId);
            const isPicked = picked.has(r.staffId) && canTick(r);
            const inPayroll = pushedSet.has(r.staffId);
            const needsQbo = qboConnected && r.pushable && !inPayroll && !matchedSet.has(r.staffId);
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
                  <div role="cell">{r.open ? <ClockedInLock /> : inPayroll ? <InPayrollMark /> : r.pushable ? <Check state={isPicked ? "checked" : "unchecked"} label={`Select ${r.name}`} onChange={() => setPicked((s) => toggle(s, r.staffId))} /> : <span className="pr-lock" aria-hidden="true" />}</div>
                  <div role="cell" className="flex min-w-0 items-center gap-2.5">
                    <PersonAvatar name={r.name} toneKey={r.staffId} size={28} />
                    <div className="min-w-0">
                      <Link href={`/staff/${r.staffId}?tab=pay&period=${period.startDate}`} onClick={(e) => e.stopPropagation()} className="block truncate text-[14px] font-semibold text-[var(--text-strong)] hover:underline">{r.name}</Link>
                      <div className="text-[13px] leading-[1.3] text-[var(--text-muted)] num">{r.exempt ? "Exempt" : `${fmtMoney(r.rate)}/hr`}</div>
                    </div>
                  </div>
                  <div role="cell" className="pr-col-clients min-w-0"><ClientStrip clients={r.clients} /></div>
                  {Array.from({ length: weekCount }, (_, i) => {
                    const w = r.weeks[i];
                    return <div key={i} role="cell" className="pr-col-wk">{w ? <WeekHours w={w} weeklyHours={weeklyHours} exempt={r.exempt} /> : <span className="text-[var(--text-hint)]">–</span>}</div>;
                  })}
                  <div role="cell" className="pr-right num">
                    <div className="text-[14px] text-[var(--text-strong)]">{h1(r.readyHours)}</div>
                    {r.heldHours > 0 && <div className="text-[13px] text-[var(--warn)]">{h1(r.heldHours)} held</div>}
                  </div>
                  <div role="cell" className={cn("pr-right pr-col-ot num text-[14px]", r.readyOvertimeHours > 0 ? "font-medium text-[var(--warn)]" : "text-[var(--text-hint)]")}>{r.exempt ? <span className="text-[13px] text-[var(--text-muted)]">Exempt</span> : r.readyOvertimeHours > 0 ? h1(r.readyOvertimeHours) : "–"}</div>
                  <div role="cell" className="pr-right num">
                    {r.open ? <span className="text-[14px] font-medium text-[var(--text-muted)]">On hold</span> : <span className="text-[14px] font-semibold text-[var(--text-strong)]">{fmtMoney(r.readyPay)}</span>}
                  </div>
                  <div role="cell" className="pr-col-status min-w-0 num">
                    {r.open ? (
                      <><StatusPill tone="danger" dot>Still clocked in</StatusPill><div className="mt-0.5 text-[13px] text-[var(--text-muted)]">Cannot push until clocked out</div></>
                    ) : inPayroll ? (
                      <StatusPill tone="ok" dot>In payroll</StatusPill>
                    ) : extras[r.staffId] ? (
                      <><StatusPill tone="warn" dot>Catch-up ready</StatusPill><div className="mt-0.5 truncate text-[13px] text-[var(--text-muted)]">{h1(extras[r.staffId].hours)}, {fmtMoney(extras[r.staffId].pay)} cleared since the push</div></>
                    ) : r.heldCount > 0 ? (
                      <><StatusPill tone="warn" dot>{r.heldCount} {r.heldCount === 1 ? "hold" : "holds"}</StatusPill><div className="mt-0.5 truncate text-[13px] text-[var(--text-muted)]" title={`${fmtMoney(r.heldPay)} held (${holdPhrase(r.heldReasons)})`}>{fmtMoney(r.heldPay)} held ({holdPhrase(r.heldReasons)})</div></>
                    ) : (
                      <StatusPill tone="ok" dot>Cleared</StatusPill>
                    )}
                  </div>
                  <div role="cell" className="pr-col-actions pr-actions">
                    {r.unsignedVisitId && !r.open && <TextLinkButton visitId={r.unsignedVisitId} />}
                    <span className="pr-chev" aria-hidden="true"><ChevronRight className="size-4" /></span>
                  </div>
                </div>
                <div className="pr-acc" aria-hidden={!isOpen}>
                  <div>
                    <div className="pr-well">
                      <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
                        {r.weeks.map((w) => <WeekColumn key={w.index} w={w} showOt={r.weeks.some((x) => x.shifts.some((sh) => sh.overtimeHours > 0))} />)}
                      </div>
                      <div className="mt-4 flex flex-wrap items-center gap-3 text-[14px] text-[var(--text-muted)]" onClick={(e) => e.stopPropagation()}>
                        {!r.open && r.readyHours > 0 && (
                          <a className="pr-btn pr-btn-sm" href={`/reports/payroll/stubs.pdf?period=${period.startDate}&staff=${r.staffId}`} download tabIndex={isOpen ? 0 : -1}>Stub PDF</a>
                        )}
                        {needsQbo && (canPush ? <><span>QuickBooks employee</span><QboEmployeeSelect staffId={r.staffId} roster={roster} /></> : <span className="text-[var(--warn)]">Not matched to a QuickBooks employee.</span>)}
                        {needsId && <><span>{idLabel}</span><PayrollIdField staffId={r.staffId} value={r.payrollExternalId} label={idLabel} canEdit={canEditIds} inline /></>}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}

          {rows.length > 0 && (
            <div role="row" className="pr-grid pr-foot num">
              <div role="cell" />
              <div role="cell">Cleared total, {totals.pushable} pushable</div>
              <div role="cell" className="pr-col-clients" />
              {Array.from({ length: weekCount }, (_, i) => <div key={i} role="cell" className="pr-col-wk" />)}
              <div role="cell" className="pr-right">{h1(totals.hours)}</div>
              <div role="cell" className="pr-right pr-col-ot">{totals.overtimeHours > 0 ? h1(totals.overtimeHours) : "–"}</div>
              <div role="cell" className="pr-right font-semibold">{fmtMoney(totals.pay)}</div>
              <div role="cell" className="pr-col-status text-[var(--text-muted)]">{totals.holds} open {totals.holds === 1 ? "hold" : "holds"}</div>
              <div role="cell" className="pr-col-actions" />
            </div>
          )}
        </div>
      </div>
    </div>
    </TooltipProvider>
  );
}
