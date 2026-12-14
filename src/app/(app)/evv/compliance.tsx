"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { ArrowRight, CalendarClock, CheckCircle2 } from "lucide-react";
import { PersonAvatar } from "@/components/directory/directory-ui";
import { cx } from "@/components/kit";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import type { ComplianceSummary } from "@/evv/reporting";
import { cutoffMode, ordinal } from "@/evv/cutoff";
import { promptCaregiverClockOutAction, reconcileAction, runQueueAction } from "./actions";
import { EvvTable, SlashSearch, UnderlineTabs, useRowFilter, type ViewTab } from "./evv-table";
import { CARD, DHS_MIN, IDENT, KICKER, MONO, PRESS, fmtPct, pctIfClosed, type EvvRow, type RowView } from "./ui";

const monthName = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" });
const dueFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const DAY = 86_400_000;

export interface ComplianceExtras {
  trend: { month: string; percent: number | null }[];
  /** The range's last calendar month against the DHS floor: manual edits it can still absorb, or live visits it needs. */
  monthBuffer: { monthLabel: string; editsLeft: number; liveNeeded: number; floor: number } | null;
  manualByStaff: Record<string, number>;
  openByStaff: Record<string, number>;
  editCodes: { code: string; label: string; count: number }[];
  /** ISO date the range's data is due to the aggregator, and today's Chicago date. */
  due: string;
  today: string;
  /** The month closing at the next DHS submission cutoff, and what is still outstanding in it. */
  cutoff: CutoffInfo;
}

export interface CutoffInfo {
  monthLabel: string; deadline: string; deadlineDay: number; daysLeft: number;
  unsubmitted: number; rejected: number; awaitingPoll: number; complete: number; accepted: number;
  /** Visits anywhere already flagged as near or past their deadline. */
  approaching: number;
  canRun: boolean;
}

/** Ink for a rate: Forest Green at or over the DHS minimum, amber within 10 points, red below that. */
const rateInk = (p: number | null) => (p == null ? "text-muted-foreground" : p >= DHS_MIN ? "text-ok" : p >= 70 ? "text-warn" : "text-danger");
const rateFill = (p: number | null) => (p == null ? "bg-rule-strong" : p >= DHS_MIN ? "bg-ok" : p >= 70 ? "bg-warn" : "bg-danger");

function Hint({ label, value, tip }: { label: string; value: number; tip: string }) {
  return (
    <Tooltip>
      <TooltipTrigger render={<button type="button" className="cursor-help text-muted-foreground underline decoration-dotted decoration-[var(--rule-strong)] underline-offset-[3px] hover:text-text" />}>
        {label}: <b className={cx("font-semibold text-text", MONO)}>{value}</b>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-[260px] leading-snug">{tip}</TooltipContent>
    </Tooltip>
  );
}

/**
 * EVV Compliance (Dec 14, 2026, Option 2 "Operational Triage"). One hero card with the MN DHS
 * real-time standing, the six-month trend and four triage tiles; then the compliance-safe open
 * shift queue beside caregiver standings; then the exception workbench. A tile filters the
 * workbench. Every number is EVVora's estimate from `complianceSummary`; the official
 * determination is DHS's. Open shifts are never closed from here: the primary action asks the
 * caregiver to clock out on their phone, so the visit keeps its real-time GPS.
 */
export function ComplianceTab({ s, x, rows, total, hrefs, openId, drawerOpen, initialView }: {
  s: ComplianceSummary;
  x: ComplianceExtras;
  rows: EvvRow[];
  total: number;
  hrefs: { queue: string; roster: string; dates: string; keep: string };
  openId: string | null;
  drawerOpen: boolean;
  initialView: RowView;
}) {
  const p = s.estimatedCompliancePercent;
  const verified = s.totals.compliant + s.totals.exemptLiveIn;
  const complete = s.totals.complete;
  const delta = p == null ? null : Math.round((p - DHS_MIN) * 10) / 10;
  const dueDays = Math.round((Date.parse(`${x.due}T12:00:00Z`) - Date.parse(`${x.today}T12:00:00Z`)) / DAY);

  const openRows = rows.filter((r) => r.open);
  const rejected = rows.filter((r) => r.sync.kind === "rejected");
  const manual = rows.filter((r) => r.capture.kind === "manual" || r.capture.kind === "edited");
  const pending = rows.filter((r) => r.sync.kind === "pending");
  const codes = (list: string[]) => [...new Set(list.filter(Boolean))].slice(0, 3).join(", ");
  const rejCodes = codes(rejected.map((r) => r.sync.text.replace(/^Rejected\s*/, "")));
  const manCodes = codes(manual.map((r) => (r.capture.text.match(/\((\d+)\)/) ?? [])[1] ?? ""));
  const batches = codes(pending.map((r) => r.sync.text.replace(/^Pending\s*/, "")));

  const wb = useRowFilter(rows.filter((r) => r.exception), initialView === "all" ? "needs" : initialView);
  const tabs: ViewTab[] = [
    { key: "needs", label: "Needs action", count: wb.count("needs"), dot: "warn" },
    { key: "open", label: "Open clock-ins", count: wb.count("open"), dot: "warn" },
    { key: "rejected", label: "HHAX rejected", count: wb.count("rejected"), dot: "danger" },
    { key: "manual", label: "Manual or delayed", count: wb.count("manual"), dot: "warn" },
    { key: "pending", label: "Pending poll", count: wb.count("pending") },
  ];
  const tile = (key: RowView) => ({ active: wb.view === key, toggle: () => { wb.setView(wb.view === key ? "needs" : key); document.getElementById("evv-workbench")?.scrollIntoView({ block: "nearest" }); } });

  const allClosed = pctIfClosed(verified, complete, openRows.length);
  const standings = [...s.byCaregiver].sort((a, b) => (a.percent ?? 0) - (b.percent ?? 0));
  const below = standings.filter((c) => (c.percent ?? 0) < DHS_MIN).length;

  return (
    <TooltipProvider delay={150}>
      <div className="grid gap-[18px]">
        <CutoffStrip c={x.cutoff} />
        {/* Hero: real-time standing, trend and triage tiles. */}
        <section className={cx(CARD, "grid gap-5 p-5", drawerOpen ? "grid-cols-1" : "2xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]")}>
          <div className={cx("grid gap-5", drawerOpen ? "lg:grid-cols-[minmax(0,1fr)_290px]" : "md:grid-cols-[minmax(0,1fr)_290px]", !drawerOpen && "2xl:border-r 2xl:border-line 2xl:pr-5")}>
            <div className="flex min-w-0 flex-col">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className={KICKER}>MN DHS real-time standing</div>
                <div className="flex flex-wrap gap-1.5">
                  {delta != null && <span className={cx("rounded-full px-2.5 py-0.5 text-[12.5px] font-semibold", delta >= 0 ? "bg-ok-soft text-ok" : "bg-danger-soft text-danger", MONO)}>{delta >= 0 ? "+" : "−"}{Math.abs(delta).toFixed(1)} pts vs 80% min</span>}
                  <span className={cx("rounded-full border border-line px-2.5 py-0.5 text-[12.5px] font-medium text-text", MONO)}>Due {dueFmt.format(new Date(`${x.due}T12:00:00Z`))} ({dueDays}d)</span>
                </div>
              </div>
              <div className="mt-1 flex flex-wrap items-baseline gap-x-2.5">
                <span className={cx("text-[36px] font-semibold leading-none tracking-[-0.02em]", MONO, rateInk(p))}>{fmtPct(p)}</span>
                <span className={cx("text-[13.5px] text-muted-foreground", MONO)}>{verified} of {complete} completed visits</span>
              </div>
              <div className="mt-auto pt-6">
                <div className="relative h-2 rounded-full bg-panel">
                  <div className={cx("evv-bar h-2 w-full rounded-full", rateFill(p))} style={{ transform: `scaleX(${Math.min(100, Math.max(0, p ?? 0)) / 100})` }} />
                  <span aria-hidden className="absolute -top-1.5 h-5 w-[2px] rounded-full bg-text" style={{ left: `${DHS_MIN}%` }} />
                </div>
                <div className={cx("relative mt-2 flex h-4 justify-between text-[12px] text-muted-foreground", MONO)}>
                  <span>0%</span><span className="absolute -translate-x-1/2 font-semibold text-text" style={{ left: `${DHS_MIN}%` }}>80% min</span><span>100%</span>
                </div>
                <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
                  <span className="text-muted-foreground">Manual: <b className={cx("font-semibold text-text", MONO)}>{s.totals.manualOrCorrected}</b></span>
                  <Hint label="Live-in exempt" value={s.totals.exemptLiveIn} tip="Visits by a live-in caregiver. Minnesota lets them be entered after the fact, so they count as verified without real-time GPS." />
                  <Hint label="Open shifts" value={openRows.length} tip="Caregivers clocked in and not yet clocked out. They are left out of the score until the caregiver clocks out on their phone or by phone call." />
                  {x.monthBuffer && (
                    <span className={cx("ml-auto", MONO, x.monthBuffer.liveNeeded > 0 ? "text-danger" : "text-muted-foreground")}>
                      {x.monthBuffer.liveNeeded > 0
                        ? `${x.monthBuffer.monthLabel}: need ${x.monthBuffer.liveNeeded} live ${x.monthBuffer.liveNeeded === 1 ? "visit" : "visits"} to reach ${x.monthBuffer.floor}%`
                        : `${x.monthBuffer.monthLabel}: ${x.monthBuffer.editsLeft} ${x.monthBuffer.editsLeft === 1 ? "edit" : "edits"} left above ${x.monthBuffer.floor}%`}
                    </span>
                  )}
                </div>
              </div>
            </div>
            <Trend trend={x.trend} />
          </div>

          <div className={cx("grid content-start gap-2.5", drawerOpen ? "grid-cols-2 xl:grid-cols-4" : "grid-cols-2")}>
            <Tile label="HHAX rejected" n={rejected.length} sub={rejected.length ? `Code ${rejCodes || "pending"} fix` : "Nothing turned back"} tone="danger" {...tile("rejected")} />
            <Tile label="Open clock-ins" n={openRows.length} sub="Awaiting mobile clock-out" tone="ok" {...tile("open")} />
            <Tile label="Manual or delayed" n={manual.length} sub={manual.length ? (manCodes ? `Codes ${manCodes}` : "No DHS code yet") : "None in these dates"} tone="warn" {...tile("manual")} />
            <Tile label="Awaiting poll" n={pending.length} sub={pending.length ? (batches ? `Batch ${batches}` : "Sent, no answer yet") : "Nothing waiting"} tone="neutral" {...tile("pending")} />
          </div>
        </section>

        {/* Open shifts beside caregiver standings. */}
        <div className={cx("grid gap-[18px]", drawerOpen ? "grid-cols-1 2xl:grid-cols-2" : "lg:grid-cols-2")}>
          <section className={cx(CARD, "p-5")}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div className={cx(KICKER, "text-ok")}>Compliance-safe open shift queue</div>
                <h2 className={cx("mt-0.5 text-[17px] font-semibold text-text", MONO)}>Open Clock-Ins ({openRows.length})</h2>
              </div>
              {openRows.length > 0 && allClosed != null && <span className={cx("rounded-full border border-line px-2.5 py-0.5 text-[12.5px] text-muted-foreground", MONO)}>Manual close drops EVV to {fmtPct(allClosed)}</span>}
            </div>
            <div className="mt-3 grid gap-2.5">
              {openRows.length === 0 && <p className="rounded-[11px] bg-well px-4 py-6 text-center text-[13.5px] text-muted-foreground">Nobody is clocked in right now.</p>}
              {openRows.slice(0, 3).map((r) => <OpenShift key={r.id} r={r} inspect={`/evv?${new URLSearchParams([...new URLSearchParams(hrefs.keep).entries(), ["visit", r.id]])}`} />)}
              {openRows.length > 3 && <Link href={`${hrefs.queue}&view=open`} className={cx("inline-flex items-center gap-1 justify-self-start text-[13px] font-medium text-text hover:underline", MONO)}>View all open ({openRows.length}) <ArrowRight size={13} aria-hidden /></Link>}
            </div>
          </section>

          <section className={cx(CARD, "flex flex-col p-5")}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div className={KICKER}>Caregiver standings</div>
                <h2 className="mt-0.5 text-[17px] font-semibold text-text">Real-Time Rate vs 80% Minimum</h2>
              </div>
              <div className="flex items-center gap-2">
                {standings.length > 0 && <span className={cx("text-[13px] font-medium", below ? "text-warn" : "text-ok", MONO)}>{below ? `${below} below 80%` : `All ${standings.length} above 80%`}</span>}
                <Link href={hrefs.roster} scroll={false} className={cx("inline-flex h-8 items-center gap-1 rounded-[8px] border border-line bg-card px-2.5 text-[13px] font-medium text-text hover:bg-well", PRESS)}>All caregivers <ArrowRight size={13} aria-hidden /></Link>
              </div>
            </div>
            <div className="mt-3 grid gap-1">
              {standings.length === 0 && <p className="rounded-[11px] bg-well px-4 py-6 text-center text-[13.5px] text-muted-foreground">No completed EVV visits in these dates.</p>}
              {standings.slice(0, 5).map((c) => {
                const man = x.manualByStaff[c.staffId] ?? 0, open = x.openByStaff[c.staffId] ?? 0;
                const facts = [`${c.required} visit${c.required === 1 ? "" : "s"}`, man ? `${man} manual` : "", open ? `${open} open` : ""].filter(Boolean).join(", ");
                return (
                  <Link key={c.staffId} href={`/evv?tab=queue&staffId=${c.staffId}&${hrefs.dates}`} className="-mx-2 rounded-[9px] px-2 py-1.5 transition-colors duration-150 hover:bg-well">
                    <div className="flex items-baseline justify-between gap-3 text-[13.5px]">
                      <span className="min-w-0 truncate"><b className="font-semibold text-text">{c.name}</b> <span className={cx("text-muted-foreground", MONO)}>({facts})</span></span>
                      <span className={cx("font-semibold", MONO, rateInk(c.percent))}>{fmtPct(c.percent)}</span>
                    </div>
                    <div className="relative mt-1.5 h-1.5 rounded-full bg-panel">
                      <div className={cx("evv-bar h-1.5 w-full rounded-full", rateFill(c.percent))} style={{ transform: `scaleX(${Math.min(100, Math.max(0, c.percent ?? 0)) / 100})` }} />
                      <span aria-hidden className="absolute -top-1 h-3.5 w-[2px] rounded-full bg-text" style={{ left: `${DHS_MIN}%` }} />
                    </div>
                  </Link>
                );
              })}
            </div>
            {standings.length > 0 && <div className={cx("mt-2 flex items-center justify-end gap-1.5 text-[12px] text-muted-foreground", MONO)}><span aria-hidden className="h-3 w-[2px] rounded-full bg-text" />80% DHS min</div>}
            {x.editCodes.some((c) => c.count > 0) && (
              <div className="mt-auto flex flex-wrap items-center gap-1.5 border-t border-line pt-3 text-[13px]">
                <span className="mr-1 font-semibold text-text">Top DHS edit codes:</span>
                {x.editCodes.filter((c) => c.count > 0).map((c) => (
                  <span key={c.code} className={cx("rounded-full border border-line px-2.5 py-0.5 text-[12.5px] text-muted-foreground", IDENT)}>{c.code} {c.label} ({c.count})</span>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Exception workbench. */}
        <section id="evv-workbench" className={cx(CARD, "p-5")}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className={cx("text-[17px] font-semibold text-text", MONO)}>Exception Workbench ({wb.count("needs")})</h2>
            <Link href={hrefs.queue} className={cx("inline-flex h-8 items-center gap-1 rounded-[8px] border border-line bg-card px-3 text-[13px] font-medium text-text hover:bg-well", PRESS, MONO)}>Open full queue ({total}) <ArrowRight size={13} aria-hidden /></Link>
          </div>
          <div className="mt-2 flex flex-wrap items-end justify-between gap-x-4 gap-y-2 border-b border-line">
            <UnderlineTabs tabs={tabs} value={wb.view} onChange={wb.setView} />
            <div className="pb-0.5"><SlashSearch value={wb.q} onChange={wb.setQ} /></div>
          </div>
          <EvvTable key={`${wb.view}:${wb.q}`} rows={wb.shown} openId={openId} total={wb.shown.length} empty={wb.q ? "Nothing matches that search." : "Nothing needs you here in these dates."} />
        </section>
      </div>
    </TooltipProvider>
  );
}

/** Six months on a 60–100% scale, so the 80% target sits as a dashed midline. */
function Trend({ trend }: { trend: ComplianceExtras["trend"] }) {
  const h = (v: number | null) => (v == null ? 0 : Math.min(1, Math.max(0.04, (v - 60) / 40)));
  return (
    <div className="rounded-[12px] border border-line bg-well px-3.5 pb-3 pt-3">
      <div className="flex items-baseline justify-between text-[12.5px]">
        <span className="font-medium text-text">6-Month Trend</span>
        <span className={cx("font-medium text-ok", MONO)}>80% target</span>
      </div>
      <div className="mt-2 grid grid-cols-6 gap-1.5">
        {trend.map((t, i) => {
          const last = i === trend.length - 1;
          const low = t.percent != null && t.percent < DHS_MIN;
          return <span key={t.month} className={cx("text-center text-[12px]", MONO, last ? "font-semibold text-ok" : low ? "text-warn" : "text-muted-foreground", last && low && "text-warn")}>{t.percent == null ? "—" : `${Math.round(t.percent)}%`}</span>;
        })}
      </div>
      <div className="relative mt-1 grid h-12 grid-cols-6 items-end gap-1.5">
        <span aria-hidden className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-dashed border-hint/60" />
        {trend.map((t, i) => {
          const last = i === trend.length - 1;
          const low = t.percent != null && t.percent < DHS_MIN;
          return (
            <div key={t.month} className="flex h-full items-end">
              <div className={cx("evv-bar w-full origin-bottom rounded-[5px]", last ? (low ? "bg-warn" : "bg-ok") : low ? "bg-warn/30" : "bg-rule-strong")} style={{ height: `${h(t.percent) * 100}%` }} />
            </div>
          );
        })}
      </div>
      <div className="mt-1.5 grid grid-cols-6 gap-1.5">
        {trend.map((t, i) => <span key={t.month} className={cx("text-center text-[12px]", i === trend.length - 1 ? "font-semibold text-text" : "text-muted-foreground")}>{monthName.format(new Date(`${t.month}-15T12:00:00Z`))}</span>)}
      </div>
    </div>
  );
}

const TILE_TONE = {
  danger: { box: "border-danger/20 bg-danger-soft", ink: "text-danger", dot: "bg-danger" },
  ok: { box: "border-ok/20 bg-ok-soft", ink: "text-ok", dot: "bg-ok" },
  warn: { box: "border-warn/20 bg-warn-soft", ink: "text-warn", dot: "bg-warn" },
  neutral: { box: "border-line bg-well", ink: "text-muted-foreground", dot: "bg-hint" },
} as const;

/** A triage tile: one count that toggles the workbench filter below. Quiet when it is zero. */
function Tile({ label, n, sub, tone, active, toggle }: { label: string; n: number; sub: string; tone: keyof typeof TILE_TONE; active: boolean; toggle: () => void }) {
  const t = TILE_TONE[n === 0 ? "neutral" : tone];
  return (
    <button type="button" aria-pressed={active} onClick={toggle} className={cx("evv-tile min-w-0 rounded-[12px] border px-4 py-3.5 text-left", t.box)}>
      <div className="flex items-center justify-between gap-2">
        <span className={cx("text-[12px] font-semibold uppercase tracking-[0.08em]", t.ink)}>{label}</span>
        <span aria-hidden className={cx("size-1.5 shrink-0 rounded-full", t.dot)} />
      </div>
      <div className={cx("mt-1.5 text-[26px] font-semibold leading-none text-text", MONO)}>{n}</div>
      <div className={cx("mt-1.5 truncate text-[12.5px]", n && tone === "ok" ? "text-ok" : "text-muted-foreground", MONO)}>{sub}</div>
    </button>
  );
}

function OpenShift({ r, inspect }: { r: EvvRow; inspect: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const prompt = () => start(async () => {
    const x = await promptCaregiverClockOutAction(r.id);
    if (x.ok) toast.success(x.message ?? "Clock-out prompt sent."); else toast.error(x.message ?? "Could not send the prompt.");
    router.refresh();
  });
  return (
    <div className="rounded-[12px] border border-line bg-well p-3.5">
      <div className="flex items-start gap-3">
        <PersonAvatar name={r.client} toneKey={r.personId} size={32} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline justify-between gap-x-2">
            <span className="truncate text-[14px] font-semibold text-text">{r.client}</span>
            <span className={cx("text-[12.5px] text-muted-foreground", MONO)}>{r.day}, {r.time}</span>
          </div>
          <div className="truncate text-[12.5px] text-muted-foreground"><span className={IDENT}>PMI {r.pmi}</span>, {r.caregiver}, {r.service}</div>
        </div>
      </div>
      <div className="mt-3 flex justify-end gap-2">
        <button type="button" disabled={pending} onClick={prompt} className={cx("h-8 rounded-[8px] bg-ok px-3 text-[13px] font-semibold text-white hover:bg-ok-hover disabled:opacity-50", PRESS)}>{pending ? "Sending…" : "Prompt mobile clock-out"}</button>
        <Link href={inspect} scroll={false} className={cx("inline-flex h-8 items-center rounded-[8px] border border-line bg-card px-3 text-[13px] font-medium text-text hover:bg-well", PRESS)}>Inspect</Link>
      </div>
    </div>
  );
}

/**
 * The Monthly Submission Cutoff strip (Dec 14, 2026). MN DHS wants each month's EVV data at the
 * aggregator by the policy's deadline day of the next month. Within five days of it, or whenever a
 * visit is already flagged as near or past its deadline, this names what is outstanding and offers
 * the two moves that drain it. When the closing month is fully accepted it says so, quietly.
 */
function CutoffStrip({ c }: { c: CutoffInfo }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [which, setWhich] = useState<"run" | "poll" | null>(null);
  const mode = cutoffMode(c);
  if (mode === "quiet") return null;
  const day = ordinal(c.deadlineDay);
  if (mode === "clear") {
    return (
      <div className="flex">
        <span className={cx("inline-flex items-center gap-1.5 rounded-full bg-ok-soft px-3 py-1 text-[13px] font-medium text-ok")}><CheckCircle2 size={14} aria-hidden />All {c.monthLabel} visits accepted in HHAX before the {day}</span>
      </div>
    );
  }
  const go = (kind: "run" | "poll", fn: () => Promise<{ ok?: boolean; message?: string }>) => { setWhich(kind); start(async () => { const r = await fn(); if (r.ok) toast.success(r.message ?? "Done."); else toast.error(r.message ?? "Something went wrong."); setWhich(null); router.refresh(); }); };
  const late = c.daysLeft < 0;
  const when = late ? `${Math.abs(c.daysLeft)} ${Math.abs(c.daysLeft) === 1 ? "day" : "days"} past` : c.daysLeft === 0 ? "Due today" : `${c.daysLeft} ${c.daysLeft === 1 ? "day" : "days"} left`;
  const parts = [`${c.unsubmitted} unsubmitted`, `${c.rejected} rejected`, `${c.awaitingPoll} awaiting poll`];
  const urgent = late || c.daysLeft <= 2;
  const btn = cx("inline-flex h-9 items-center justify-center rounded-[9px] px-3.5 text-[13.5px] font-semibold disabled:opacity-50", PRESS);
  return (
    <section aria-label="Monthly submission cutoff" className={cx("rounded-[14px] border bg-card flex flex-wrap items-center gap-x-5 gap-y-3 px-5 py-3.5", urgent ? "border-danger/25" : "border-warn/25")}>
      <div className={cx("flex size-10 shrink-0 items-center justify-center rounded-[10px]", urgent ? "bg-danger-soft text-danger" : "bg-warn-soft text-warn")}><CalendarClock size={18} aria-hidden /></div>
      <div className="min-w-0 flex-1">
        <div className={KICKER}>Monthly submission cutoff</div>
        <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2.5 text-[15px] text-text">
          <b className={cx("font-semibold", MONO, urgent ? "text-danger" : "text-warn")}>{when}</b>
          <span>{c.monthLabel} visits are due in HHAX by {dueFmt.format(new Date(`${c.deadline}T12:00:00Z`))}.</span>
        </div>
        <div className={cx("mt-0.5 text-[13px] text-muted-foreground", MONO)}>
          {parts.join(", ")}{c.approaching > 0 ? `. ${c.approaching} ${c.approaching === 1 ? "visit is" : "visits are"} flagged near or past a deadline` : ""}.
        </div>
      </div>
      {c.canRun && (
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={pending} onClick={() => go("run", runQueueAction)} className={cx(btn, "bg-text text-card hover:bg-black")}>{pending && which === "run" ? "Submitting…" : "Submit ready visits"}</button>
          {c.awaitingPoll > 0 && <button type="button" disabled={pending} onClick={() => go("poll", reconcileAction)} className={cx(btn, "border border-line bg-card text-text hover:bg-well")}>{pending && which === "poll" ? "Polling…" : "Poll pending"}</button>}
        </div>
      )}
    </section>
  );
}
