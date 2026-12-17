"use client";

import { CircleHelp, Printer, X } from "lucide-react";
import { InlineFilters } from "@/components/directory/directory-ui";
import "./programming.css";
import { chicagoIso, nextProgressReview, type ProgressReviewTiming } from "@/lib/programming";
import { FilterMenu } from "@/components/filter-menu";
import { useActionState, useEffect, useState, useTransition, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Badge, Button, Field, FormError, Input, Select, Textarea, cx } from "@/components/kit";
import { fmtDate } from "@/lib/format";
import type { ActionState } from "@/lib/validation";
import { addGoalEntry, addGoalQuestion, addGoalReview, createGoal, reinstateGoalQuestion, retireGoalQuestion, setGoalStatus, updateGoal } from "../goal-actions";
import { DateInput } from "@/components/date-input";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

export interface GoalView {
  id: string; title: string; outcome: string | null; supports: string | null; measurement: string | null; description: string | null; category: string; status: "active" | "met" | "discontinued"; startDate: string | null; targetDate: string | null; createdAt: Date;
  questions: { id: string; prompt: string; active: boolean; yes: number; no: number; na: number; thisMonth: { yes: number; no: number }; lastMonth: { yes: number; no: number } }[];
  reviews: { id: string; assessment: string; note: string; reviewedAt: Date; by: string }[];
  /** The progress log: one row per visit that addressed the outcome (with the caregiver's line, if any) and per hand-written entry. */
  entries: { id: string; visitId: string | null; at: Date; by: string; body: string | null }[];
}

const ASSESSMENT: Record<string, { label: string; dot: string; tone: "ok" | "warn" | "accent" | "danger" | "neutral" }> = {
  on_track: { label: "On track", dot: "bg-ok", tone: "ok" },
  needs_attention: { label: "Needs attention", dot: "bg-warn", tone: "warn" },
  met: { label: "Met", dot: "bg-primary", tone: "accent" },
  not_met: { label: "Not met", dot: "bg-danger", tone: "danger" },
};

/** The one chip a goal carries: the latest review's judgement, or the lifecycle status when nobody has reviewed it. */
function standing(g: GoalView) {
  if (g.status === "met") return ASSESSMENT.met;
  if (g.status === "discontinued") return { label: "Discontinued", dot: "bg-gray-400", tone: "neutral" as const };
  const latest = g.reviews[0];
  return latest ? ASSESSMENT[latest.assessment] ?? ASSESSMENT.on_track : { label: "Not reviewed yet", dot: "bg-gray-400", tone: "neutral" as const };
}

function useToast(state: ActionState, onOk?: () => void) {
  useEffect(() => { if (state.ok) { toast.success(state.message ?? "Saved."); onOk?.(); } else if (state.message && !state.errors) toast.error(state.message); }, [state, onOk]);
}

/**
 * Programming (Dec 9, 2026, built to the user's mockup). Three views across the top — Active
 * outcomes, Met, Daily activities — with the day range and New outcome on the right. Active
 * outcomes are cards grouped by support area, two to a row: standing and target on top, the title
 * and the first line of the outcome, the latest review quoted with who wrote it, and the log's size
 * at the foot. A rail on the right carries quick actions, the daily activities and the met outcomes.
 * Opening a card shows the outcome in full with its progress log (GoalDetail).
 */
const DAY_OPTIONS = [30, 60, 90, 180, 365] as const;

/** Support areas outcomes are grouped under. Stored keys from before the picker returned map onto them. */
export const OUTCOME_AREAS = [
  ["health", "Health & safety"],
  ["daily_living", "Daily living & home"],
  ["social", "Community & relationships"],
  ["employment", "Work"],
  ["other", "Other"],
] as const;
const AREA_ALIAS: Record<string, string> = { safety: "health", behavioral: "health", nutrition: "daily_living", homemaking: "daily_living", community: "social", communication: "social", family: "social" };
const areaKey = (c: string) => (OUTCOME_AREAS.some(([k]) => k === c) ? c : AREA_ALIAS[c] ?? "other");
const areaLabel = (k: string) => OUTCOME_AREAS.find(([key]) => key === k)?.[1] ?? "Other";

const REVIEW_EVERY_DAYS = 90;
const DAY = 86_400_000;
const isoToDate = (iso: string) => new Date(`${iso}T12:00:00`);
const shortDate = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/Chicago" });
const attentionOf = (g: GoalView) => { const a = g.reviews[0]?.assessment; return a === "needs_attention" || a === "not_met"; };

type View = "active" | "met" | "activities";

/** Yes-rate of an outcome's live daily questions over the counted window, or null when there is nothing to rate. */
function yesRate(g: GoalView): number | null {
  const t = g.questions.filter((q) => q.active).reduce((a, q) => ({ yes: a.yes + q.yes, all: a.all + q.yes + q.no }), { yes: 0, all: 0 });
  return t.all ? Math.round((t.yes / t.all) * 100) : null;
}

export function LifePlan({ personId, personName, goals, manage, days, activities, library, now, progressTiming }: { personId: string; personName: string; goals: GoalView[]; manage: boolean; days: number; activities: string[]; library?: ReactNode; now: number; progressTiming?: ProgressReviewTiming }) {
  const router = useRouter();
  const [selected, setSelected] = useState<string | "new" | null>(null);
  const [reviewFirst, setReviewFirst] = useState(false);
  const [view, setView] = useState<View>("active");
  const current = goals.find((g) => g.id === selected) ?? null;
  const back = () => { setSelected(null); setReviewFirst(false); };

  if (current) {
    return <div className="rounded-xl border border-line bg-card p-5 lg:p-6"><BackLink onClick={back} /><GoalDetail key={current.id} personId={personId} g={current} manage={manage} days={days} startReviewing={reviewFirst} /></div>;
  }

  // Needs attention first, then never reviewed, then on track; within each, reviewed longest ago first.
  const rank = (g: GoalView) => (attentionOf(g) ? 0 : !g.reviews[0] ? 1 : 2);
  const lastReview = (g: GoalView) => g.reviews[0]?.reviewedAt.getTime() ?? 0;
  const active = goals.filter((g) => g.status === "active").sort((a, b) => rank(a) - rank(b) || lastReview(a) - lastReview(b) || a.title.localeCompare(b.title));
  const done = goals.filter((g) => g.status !== "active");

  // Group by support area; a group holding an outcome that needs attention comes first.
  const groups = new Map<string, GoalView[]>();
  for (const g of active) { const k = areaKey(g.category); groups.set(k, [...(groups.get(k) ?? []), g]); }
  const ordered = [...groups.entries()].sort((a, b) => Math.min(...a[1].map(rank)) - Math.min(...b[1].map(rank)) || OUTCOME_AREAS.findIndex(([k]) => k === a[0]) - OUTCOME_AREAS.findIndex(([k]) => k === b[0]));

  // The next 90-day review: the active outcome whose last review (or start) is oldest.
  const reviewBase = (g: GoalView) => g.reviews[0]?.reviewedAt ?? (g.startDate ? isoToDate(g.startDate) : g.createdAt);
  const nextReview = active.length ? [...active].sort((a, b) => reviewBase(a).getTime() - reviewBase(b).getTime())[0] : null;
  const reviewDue = nextReview ? new Date(reviewBase(nextReview).getTime() + REVIEW_EVERY_DAYS * DAY) : null;

  const open = (id: string, review = false) => { setReviewFirst(review); setSelected(id); };
  const segs = [
    { key: "active" as const, label: "Active outcomes", count: active.length },
    { key: "met" as const, label: "Archived", count: done.length },
    { key: "activities" as const, label: "Daily activities", count: activities.length },
  ];

  // The 90-day review, worked out live: overdue the day after it falls due.
  // Counted in Chicago calendar days, so "Nd overdue" agrees with the due date printed beside it.
  const todayIso = chicagoIso(now);
  const reviewOverdueDays = reviewDue ? Math.max(0, Math.round((Date.parse(`${todayIso}T00:00:00Z`) - Date.parse(`${chicagoIso(reviewDue.getTime())}T00:00:00Z`)) / DAY)) : 0;
  const progress = progressTiming ? nextProgressReview(progressTiming, todayIso) : null;

  // The summary card counts the same window as the cards (the range menu).
  const since = now - days * DAY;
  const notesLogged = new Set(active.flatMap((g) => g.entries.filter((e) => e.visitId && e.at.getTime() >= since).map((e) => e.visitId!))).size;
  const rates = active.map(yesRate).filter((r): r is number => r != null);
  const avgRate = rates.length ? Math.round(rates.reduce((a, b) => a + b, 0) / rates.length) : null;
  const nextTarget = active.map((g) => g.targetDate).filter((d): d is string => Boolean(d) && d! >= todayIso).sort()[0] ?? null;
  const rangeTitle = days === 365 ? "12-month summary" : `${days}-day summary`;

  return (
    <div className="prog pb-28">
      <div className="mb-5 flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="ux-dir min-w-0"><InlineFilters label="Programming view" options={segs} value={view} onChange={(k) => setView(k)} /></div>
        <div className="ml-auto flex items-center gap-2">
          <FilterMenu aria-label="How far back to count the log" value={String(days)} className="h-9" onChange={(v) => router.push(`/clients/${personId}?tab=lifeplan&days=${v}`)} options={DAY_OPTIONS.map((d) => ({ value: String(d), label: d === 365 ? "Last year" : `Last ${d} days` }))} />
          {manage && <Button variant="outline" type="button" className="prog-press h-9 font-semibold" onClick={() => setSelected("new")}>+ New outcome</Button>}
        </div>
      </div>

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0">
          {view === "active" && (goals.length === 0 ? (
            <p className="rounded-xl border border-line p-5 text-[14px] text-muted-foreground">{manage ? "No outcomes yet. Add them from the support plan addendum." : "A supervisor adds outcomes from the support plan."}</p>
          ) : active.length === 0 ? (
            <p className="rounded-xl border border-line p-5 text-[14px] text-muted-foreground">Every outcome is met or closed.</p>
          ) : ordered.map(([k, list], i) => (
            <section key={k} className={cx(i > 0 && "mt-6")}>
              <div className="mb-2.5 text-[13px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">{areaLabel(k)}</div>
              <div className="grid items-start gap-3.5 md:grid-cols-2 2xl:grid-cols-3">{list.map((g) => <OutcomeCard key={g.id} g={g} days={days} now={now} onOpen={() => open(g.id)} />)}</div>
            </section>
          )))}
          {view === "met" && (done.length === 0
            ? <p className="rounded-xl border border-line p-5 text-[14px] text-muted-foreground">No archived outcomes yet. Met and discontinued outcomes land here.</p>
            : <div className="grid items-start gap-3.5 md:grid-cols-2 2xl:grid-cols-3">{done.map((g) => <OutcomeCard key={g.id} g={g} days={days} now={now} onOpen={() => open(g.id)} />)}</div>)}
          {view === "activities" && library && <div className="rounded-xl border border-line">{library}</div>}
        </div>

        <aside className="grid gap-3.5">
          <section className="rounded-2xl bg-card p-4 shadow-card" aria-label="Reviews and addendum">
            <div className="mb-3 text-[15px] font-semibold tracking-[-0.01em] text-text-strong">Reviews &amp; addendum</div>
            <div className="grid gap-2">
              {nextReview && reviewDue && (
                <ReviewRow
                  name="90-day review"
                  overdue={reviewOverdueDays > 0}
                  sub={reviewOverdueDays > 0
                    ? <><span className="rounded-[6px] bg-danger-soft px-1.5 py-px font-semibold text-danger">{reviewOverdueDays}d overdue</span><span>Due {shortDate(reviewDue)}</span></>
                    : <span>Due {shortDate(reviewDue)}</span>}
                  title={nextReview.title}
                  action={manage ? <button type="button" onClick={() => open(nextReview.id, true)} className={cx("prog-btn", reviewOverdueDays > 0 && "prog-btn-urgent")}>Record</button> : null}
                />
              )}
              <ReviewRow
                name="Progress review"
                overdue={Boolean(progress?.overdue)}
                sub={progress?.overdue
                  ? <><span className="rounded-[6px] bg-danger-soft px-1.5 py-px font-semibold text-danger">Overdue</span><span>Due {shortDate(isoToDate(progress.due))}</span></>
                  : <span>Semi-annual · {progress ? `Next ${shortDate(isoToDate(progress.due))}` : "Not scheduled"}</span>}
                action={manage ? <Link href={`/clients/${personId}/progress-review`} className={cx("prog-btn", progress?.overdue && "prog-btn-urgent")}>Record</Link> : null}
              />
            </div>
            <button type="button" onClick={() => printAddendum(personName, active)} className="prog-btn prog-btn-full mt-3"><Printer className="size-4" aria-hidden />Print addendum summary</button>
          </section>

          <section className="rounded-2xl bg-card p-4 shadow-card" aria-label={rangeTitle}>
            <div className="mb-2 text-[15px] font-semibold tracking-[-0.01em] text-text-strong">{rangeTitle}</div>
            <dl className="text-[13.5px]">
              <SummaryRow label="Notes logged" value={notesLogged.toLocaleString()} first />
              <SummaryRow label="Average completion" value={avgRate == null ? "No answers yet" : `${avgRate}% yes`} tone={avgRate == null ? "muted" : avgRate >= 70 ? "ok" : avgRate >= 50 ? "warn" : "danger"} />
              <SummaryRow label="Next outcome target" value={nextTarget ? isoToDate(nextTarget).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "None set"} tone={nextTarget ? undefined : "muted"} />
            </dl>
          </section>
        </aside>
      </div>

      {/* New outcome opens centred over the list, the page blurred behind it (user, Sept 29, 2026). */}
      {selected === "new" && manage && (
        <Dialog open onOpenChange={(o) => { if (!o) back(); }}>
          <DialogContent showCloseButton={false} overlayClassName="bg-black/20 supports-backdrop-filter:backdrop-blur-sm" className="block max-h-[calc(100vh-3rem)] w-[calc(100%-2rem)] overflow-y-auto p-6 sm:max-w-[760px] lg:p-8">
            <DialogTitle className="sr-only">New outcome</DialogTitle>
            <NewGoal personId={personId} onDone={back} />
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

function ReviewRow({ name, sub, action, overdue, title }: { name: string; sub: ReactNode; action: ReactNode; overdue?: boolean; title?: string }) {
  return (
    <div title={title} className={cx("flex items-center justify-between gap-2 rounded-[10px] border px-3 py-2.5", overdue ? "border-danger/25 bg-danger-soft/40" : "border-line bg-page")}>
      <div className="min-w-0">
        <div className="text-[14px] font-semibold text-text-strong">{name}</div>
        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[12.5px] tabular-nums text-muted-foreground">{sub}</div>
      </div>
      {action}
    </div>
  );
}

function SummaryRow({ label, value, tone, first }: { label: string; value: string; tone?: "ok" | "warn" | "danger" | "muted"; first?: boolean }) {
  return (
    <div className={cx("flex items-center justify-between gap-3 py-2", !first && "border-t border-line-soft")}>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cx("font-semibold tabular-nums", tone === "ok" ? "text-ok" : tone === "warn" ? "text-warn" : tone === "danger" ? "text-danger" : tone === "muted" ? "font-medium text-muted-foreground" : "text-text-strong")}>{value}</dd>
    </div>
  );
}

const sinceDays = (days: number) => Date.now() - days * DAY;

/**
 * One outcome as a card: standing and target, the title, the first line of the outcome, the latest
 * review quoted with its author, and the log's size at the foot. Amber is spent on one thing: an
 * outcome that needs attention.
 */
function OutcomeCard({ g, days, now, onOpen }: { g: GoalView; days: number; now: number; onOpen: () => void }) {
  const st = standing(g);
  const attention = attentionOf(g) && g.status === "active";
  const latest = g.reviews[0];
  const recent = g.entries.filter((e) => e.at.getTime() >= now - days * DAY);
  // Notes in the range: those that ticked the outcome, or — for outcomes with daily questions — those that answered them.
  const visits = Math.max(recent.filter((e) => e.visitId).length, ...g.questions.map((q) => q.yes + q.no + q.na));
  const count = visits ? `${visits} note${visits === 1 ? "" : "s"}` : `${recent.length} ${recent.length === 1 ? "entry" : "entries"}`;
  const live = g.questions.some((q) => q.active);
  const rate = yesRate(g);
  const overdue = g.targetDate && g.status === "active" && isoToDate(g.targetDate).getTime() < now;
  const firstLine = g.outcome?.split(/(?<=[.!?])\s/)[0]?.trim();
  return (
    <button type="button" onClick={onOpen} className={cx("prog-card flex flex-col rounded-[14px] border bg-card px-4 py-3.5 text-left", attention ? "border-warn/50" : "border-line")}>
      <span className="flex items-center justify-between gap-3 text-[13px]">
        <span className={cx("flex items-center gap-2 font-semibold", attention ? "text-warn" : st.tone === "ok" ? "text-ok" : st.tone === "danger" ? "text-danger" : "text-muted-foreground")}><span className={cx("size-1.5 rounded-full", st.dot)} />{st.label}</span>
        <span className={cx("tabular-nums", overdue ? "font-medium text-danger" : "text-muted-foreground")}>{g.targetDate ? `Target ${shortDate(isoToDate(g.targetDate))}` : "Ongoing"}</span>
      </span>
      <span className="mt-1.5 text-[15.5px] font-semibold leading-snug tracking-[-0.01em] text-text-strong">{g.title}</span>
      {firstLine && <span className="mt-1 line-clamp-2 text-[13.5px] leading-snug text-muted-foreground">{firstLine.replace(/\.$/, "")}.</span>}
      {latest && (
        <span className={cx("mt-3 block rounded-[9px] px-3 py-2.5 text-[13px] leading-snug", attention ? "bg-warn-soft text-warn" : "bg-panel text-text")}>
          <span className="line-clamp-3">“{latest.note.trim().replace(/^["\u201c]|["\u201d]$/g, "")}”</span>
          <span className="mt-0.5 block font-medium text-text-strong">— {latest.by.split(" ")[0]}, {shortDate(latest.reviewedAt)}</span>
        </span>
      )}
      <span className="mt-auto flex items-center justify-between gap-3 pt-3.5 text-[13px]">
        <span className="flex min-w-0 items-center gap-2.5">
          {rate != null && <span aria-hidden className="h-1 w-14 shrink-0 overflow-hidden rounded-full bg-panel"><span className={cx("block h-full rounded-full", rate >= 70 ? "bg-ok" : rate >= 50 ? "bg-warn" : "bg-danger")} style={{ width: `${rate}%` }} /></span>}
          <span className="truncate tabular-nums text-muted-foreground">{count} · {live ? (rate != null ? <strong className="font-semibold text-text-strong">{rate}% yes</strong> : "No answers yet") : "Outcome-only"}</span>
        </span>
        <span className="prog-open shrink-0 font-semibold text-muted-foreground">{attention ? "Log & review →" : "Open →"}</span>
      </span>
    </button>
  );
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** A plain printable summary of the active outcomes, in the addendum's order: outcome, supports, measurement, latest review. */
function printAddendum(personName: string, goals: GoalView[]) {
  const w = window.open("", "_blank", "width=900,height=1000");
  if (!w) { toast.error("Allow pop-ups to print the summary."); return; }
  const today = new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "America/Chicago" });
  const body = goals.map((g, i) => {
    const r = g.reviews[0];
    return `<section><h2>${i + 1}. ${esc(g.title)}</h2><p class="meta">${esc(areaLabel(areaKey(g.category)))}, ${esc(standing(g).label)}${g.targetDate ? `, Target ${esc(g.targetDate)}` : ""}</p>`
      + `<h3>Outcome</h3><p>${esc(g.outcome ?? "Not written yet.")}</p>`
      + `<h3>Supports and methods</h3><p>${esc(g.supports ?? "Not written yet.")}</p>`
      + `<h3>How progress is measured</h3><p>${esc(g.measurement ?? "Not written yet.")}</p>`
      + (r ? `<h3>Latest review</h3><p>${esc(r.note)} — ${esc(r.by)}, ${esc(shortDate(r.reviewedAt))}</p>` : "")
      + `</section>`;
  }).join("");
  w.document.write(`<!doctype html><html><head><title>Support plan addendum summary, ${esc(personName)}</title><style>body{font:14px/1.5 Georgia,serif;margin:48px;color:#000}h1{font-size:22px;margin:0}h2{font-size:17px;margin:28px 0 2px}h3{font-size:12px;text-transform:uppercase;letter-spacing:.06em;margin:12px 0 2px;color:#444}p{margin:0;white-space:pre-line}.meta{color:#555;font-size:13px}section{break-inside:avoid}</style></head><body><h1>Support plan addendum summary</h1><p class="meta">${esc(personName)}, ${goals.length} active outcome${goals.length === 1 ? "" : "s"}, printed ${esc(today)}</p>${body}</body></html>`);
  w.document.close();
  w.focus();
  w.print();
}

function BackLink({ onClick }: { onClick: () => void }) {
  return <button type="button" onClick={onClick} className="mb-4 text-[13px] font-medium text-primary hover:underline">← All outcomes</button>;
}

const PARA = "whitespace-pre-line text-[14px] leading-[1.55] text-text";
const H4 = "mb-1 text-[11.5px] font-semibold uppercase tracking-[0.07em] text-muted-foreground";

type LogRow = { key: string; at: Date; kind: string; kindTone?: "accent" | "warn" | "ok" | "danger"; body: string; visitId?: string | null };

function GoalDetail({ personId, g, manage, days, startReviewing }: { personId: string; g: GoalView; manage: boolean; days: number; startReviewing?: boolean }) {
  const [pending, start] = useTransition();
  const [editing, setEditing] = useState(false);
  const [reviewing, setReviewing] = useState(Boolean(startReviewing));
  const [adding, setAdding] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [newQ, setNewQ] = useState("");
  const st = standing(g);
  const live = g.questions.filter((q) => q.active);
  const retired = g.questions.filter((q) => !q.active);

  // The log: notes and hand-written entries, reviews, and the day the outcome was added — one list, newest first.
  const log: LogRow[] = [
    ...g.entries.map((e): LogRow => ({ key: `e${e.id}`, at: e.at, kind: e.visitId ? `Note, ${e.by}` : `Entry, ${e.by}`, body: e.body?.trim() || "Worked on during this visit.", visitId: e.visitId })),
    ...g.reviews.map((r): LogRow => { const a = ASSESSMENT[r.assessment]; return { key: `r${r.id}`, at: r.reviewedAt, kind: `Review, ${r.by}`, kindTone: a?.tone === "neutral" ? undefined : a?.tone, body: `${a?.label ?? r.assessment}. ${r.note}` }; }),
    { key: "start", at: g.startDate ? new Date(`${g.startDate}T12:00:00`) : g.createdAt, kind: "Started", body: g.startDate ? `Outcome in effect from ${fmtDate(g.startDate)}.` : "Outcome added." },
  ].sort((a, b) => b.at.getTime() - a.at.getTime());
  const shown = showAll ? log : log.slice(0, 12);
  const recent = g.entries.filter((e) => e.at.getTime() >= sinceDays(days)).length;
  const openNote = (visitId: string) => { const u = new URL(window.location.href); u.searchParams.set("note", visitId); window.history.pushState(null, "", u.toString()); };

  return (
    <div>
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="max-w-3xl text-[21px] leading-tight">{g.title}</h2>
          <div className="mt-1 text-[13px] text-muted-foreground">{[g.startDate && `Since ${fmtDate(g.startDate)}`, g.targetDate && `Target ${fmtDate(g.targetDate)}`, recent ? `${recent} log ${recent === 1 ? "entry" : "entries"} in the last ${days} days` : null].filter(Boolean).join(", ")}</div>
        </div>
        <Badge tone={st.tone}>{st.label}</Badge>
        {manage && (<>
          <Button variant="outline" className="h-8" onClick={() => { setEditing((v) => !v); setReviewing(false); }}>{editing ? "Close" : "Edit"}</Button>
          {g.status === "active" && <Button className="h-8" onClick={() => { setReviewing((v) => !v); setEditing(false); }}>{reviewing ? "Close" : "Review"}</Button>}
          <FilterMenu aria-label="Outcome status" value={g.status} disabled={pending} className="h-8" onChange={(v) => start(async () => { await setGoalStatus(g.id, personId, v as GoalView["status"]); toast.success("Status updated"); })} options={[{ value: "active", label: "Active" }, { value: "met", label: "Met" }, { value: "discontinued", label: "Discontinued" }]} />
        </>)}
      </div>

      {editing && manage ? <EditGoal personId={personId} g={g} onDone={() => setEditing(false)} /> : (
        <div className="mt-5 grid gap-x-8 gap-y-5 lg:grid-cols-2">
          <div>
            <div className={H4}>Outcome</div>
            <p className={PARA}>{g.outcome?.trim() || <span className="text-muted-foreground">Not written yet. Copy the outcome from the support plan addendum.</span>}</p>
          </div>
          <div className="grid gap-y-5">
            <div>
              <div className={H4}>Supports and methods</div>
              <p className={PARA}>{g.supports?.trim() || <span className="text-muted-foreground">Not written yet.</span>}</p>
            </div>
            <div>
              <div className={H4}>How progress is measured</div>
              <p className={PARA}>{g.measurement?.trim() || <span className="text-muted-foreground">Not written yet.</span>}</p>
            </div>
          </div>
        </div>
      )}

      {reviewing && manage && <ReviewForm personId={personId} goalId={g.id} onDone={() => setReviewing(false)} />}

      <section className="mt-6 border-t border-line-soft pt-4">
        <div className="mb-2 flex flex-wrap items-center gap-3">
          <div className={cx(H4, "mb-0")}>Progress log</div>
          <span className="text-[13px] text-muted-foreground">{log.length - 1} {log.length - 1 === 1 ? "entry" : "entries"}, from notes, entries and reviews</span>
          {manage && <button type="button" onClick={() => setAdding((v) => !v)} className="ml-auto text-[13px] font-medium text-primary hover:underline">{adding ? "Cancel" : "+ Add an entry"}</button>}
        </div>
        {adding && manage && <EntryForm personId={personId} goalId={g.id} onDone={() => setAdding(false)} />}
        <div className="grid grid-cols-[110px_minmax(0,1fr)] gap-x-4 gap-y-2 text-[14px] md:grid-cols-[110px_150px_minmax(0,1fr)]">
          {shown.map((r) => (
            <div key={r.key} className="contents">
              <span className="text-[13px] text-muted-foreground tabular-nums">{fmtDate(r.at)}</span>
              <span className={cx("text-[13px]", r.kindTone === "warn" || r.kindTone === "danger" ? "font-medium text-warn" : r.kindTone ? "text-primary" : "text-muted-foreground", "md:block hidden")}>{r.kind}</span>
              <span className="whitespace-pre-line">
                <span className={cx("mr-1.5 text-[13px] md:hidden", r.kindTone ? "text-primary" : "text-muted-foreground")}>{r.kind}:</span>
                {r.body}
                {r.visitId && <button type="button" onClick={() => openNote(r.visitId!)} className="ml-2 text-[13px] font-medium text-primary hover:underline">Open note</button>}
              </span>
            </div>
          ))}
        </div>
        {log.length > shown.length && <button type="button" onClick={() => setShowAll(true)} className="mt-3 text-[13px] font-medium text-primary hover:underline">Show {log.length - shown.length} more</button>}
      </section>

      {(live.length > 0 || retired.length > 0 || (manage && g.status === "active")) && (
        <details className="mt-6 border-t border-line-soft pt-4">
          <summary className="flex cursor-pointer list-none items-center gap-2 [&::-webkit-details-marker]:hidden">
            <span className={cx(H4, "mb-0")}>Daily questions, optional{live.length ? `, ${live.length}` : ""}</span>
            <span className="text-[13px] text-muted-foreground">Yes/no prompts a caregiver can answer when they tick this outcome on a note. Not required.</span>
            <span className="ml-auto text-muted-foreground">⌄</span>
          </summary>
          <ul className="mt-2 divide-y divide-line-soft">
            {live.map((q) => { const total = q.yes + q.no; const pct = total ? Math.round((q.yes / total) * 100) : null; return (
              <li key={q.id} className="flex flex-wrap items-center gap-3 py-2.5 text-[14px]">
                <span className="min-w-0 flex-1">{q.prompt}</span>
                <span className="text-[13px] tabular-nums text-muted-foreground">{pct == null ? "no answers yet" : `${pct}% yes, ${q.yes} / ${total}`}{q.na ? `, ${q.na} n/a` : ""}</span>
                {manage && <button type="button" disabled={pending} onClick={() => { if (confirm("Retire this question? Past responses stay.")) start(() => retireGoalQuestion(q.id, personId)); }} className="text-[13px] hover:text-danger">Retire</button>}
              </li>
            ); })}
            {retired.map((q) => { const total = q.yes + q.no; return (
              <li key={q.id} className="flex flex-wrap items-center gap-3 py-2.5 text-[14px]">
                <span className="min-w-0 flex-1 text-text-strong line-through decoration-danger decoration-1">{q.prompt}</span>
                <span className="text-[13px] tabular-nums text-muted-foreground">{total ? `${q.yes} yes, ${q.no} no` : "no answers yet"}{q.na ? `, ${q.na} n/a` : ""}</span>
                {manage && g.status === "active" && <button type="button" disabled={pending} onClick={() => start(async () => { await reinstateGoalQuestion(q.id, personId); toast.success("Question reinstated"); })} className="text-[13px] font-medium text-primary hover:underline">Reinstate</button>}
              </li>
            ); })}
          </ul>
          {retired.length > 0 && <p className="mt-1 flex items-center gap-1.5 text-[13px] text-muted-foreground"><CircleHelp className="size-3.5" /> A struck-through question is retired: no longer asked, past answers kept.</p>}
          {manage && g.status === "active" && (
            <div className="mt-2 flex gap-2">
              <Input value={newQ} onChange={(e) => setNewQ(e.target.value)} placeholder="Add a yes/no question caregivers can answer on a note" className="h-8 text-[13px]" />
              <Button variant="outline" className="h-8" disabled={pending || !newQ.trim()} onClick={() => start(async () => { const r = await addGoalQuestion(g.id, personId, newQ); if (r.message) toast.error(r.message); else { toast.success("Question added"); setNewQ(""); } })}>Add</Button>
            </div>
          )}
        </details>
      )}
    </div>
  );
}

function EntryForm({ personId, goalId, onDone }: { personId: string; goalId: string; onDone: () => void }) {
  const [state, action, pending] = useActionState(addGoalEntry.bind(null, goalId, personId), {});
  useToast(state, onDone);
  const e = state.errors ?? {};
  return (
    <form action={action} className="mb-4 rounded-lg border border-primary bg-primary-soft/30 p-3">
      <FormError message={state.errors ? state.message : undefined} />
      <Field label="Entry" error={e.body}><Textarea name="body" required className="min-h-14" placeholder="A weight, a call with the family, something a note did not carry" /></Field>
      <div className="mt-2 flex gap-2"><Button type="submit" className="h-8" disabled={pending}>{pending ? "Saving…" : "Add to the log"}</Button><Button type="button" variant="ghost" className="h-8" onClick={onDone}>Cancel</Button></div>
    </form>
  );
}

function ReviewForm({ personId, goalId, onDone }: { personId: string; goalId: string; onDone: () => void }) {
  const [state, action, pending] = useActionState(addGoalReview.bind(null, goalId, personId), {});
  useToast(state, onDone);
  const e = state.errors ?? {};
  return (
    <form action={action} className="mt-4 rounded-lg border border-primary bg-primary-soft/30 p-4">
      <div className="mb-3 text-[15px] font-semibold text-text-strong">Record a review</div>
      <FormError message={state.errors ? state.message : undefined} />
      <div className="grid gap-3 sm:grid-cols-[180px_1fr]">
        <Field label="Where it stands" error={e.assessment}><Select name="assessment" defaultValue="on_track"><option value="on_track">On track</option><option value="needs_attention">Needs attention</option><option value="met">Met — close the outcome</option><option value="not_met">Not met</option></Select></Field>
        <Field label="Note" error={e.note}><Textarea name="note" required className="min-h-16" placeholder="What the log shows, what changed, what happens next" /></Field>
      </div>
      <div className="mt-3 flex gap-2"><Button type="submit" disabled={pending}>{pending ? "Saving…" : "Save review"}</Button><Button type="button" variant="ghost" onClick={onDone}>Cancel</Button></div>
    </form>
  );
}

function GoalFields({ g, e }: { g?: GoalView; e: Record<string, string | undefined> }) {
  return (<>
    <Field label="Outcome" error={e.title} hint="A short name for it, as it appears in the plan's list" className="sm:col-span-6"><Input name="title" defaultValue={g?.title ?? ""} placeholder="Eat three meals and drink enough water" required /></Field>
    <Field label="The outcome, as the plan states it" error={e.outcome} className="sm:col-span-6"><Textarea name="outcome" defaultValue={g?.outcome ?? ""} className="min-h-24" placeholder="Harold will keep adequate nutrition and hydration by eating three meals a day and drinking at least six glasses of water, so that…" /></Field>
    <Field label="Supports and methods" error={e.supports} hint="What staff do, when, and how" className="sm:col-span-6"><Textarea name="supports" defaultValue={g?.supports ?? ""} className="min-h-24" placeholder="Staff prepare meals at 8:00, 12:30 and 6:00 and sit with Harold while he eats…" /></Field>
    <Field label="How progress is measured" error={e.measurement} hint="And how often it is reviewed" className="sm:col-span-6"><Textarea name="measurement" defaultValue={g?.measurement ?? ""} className="min-h-16" placeholder="Monthly weight, meals eaten in full on daily notes; reviewed every 90 days." /></Field>
    <Field label="Support area" error={e.category} hint="Outcomes are grouped by it" className="sm:col-span-6"><Select name="category" defaultValue={g ? areaKey(g.category) : "health"}>{OUTCOME_AREAS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}</Select></Field>
    <Field label="Start" error={e.startDate} className="sm:col-span-3"><DateInput name="startDate" defaultValue={g?.startDate ?? ""} /></Field>
    <Field label="Target" error={e.targetDate} className="sm:col-span-3"><DateInput name="targetDate" defaultValue={g?.targetDate ?? ""} /></Field>
  </>);
}

function EditGoal({ personId, g, onDone }: { personId: string; g: GoalView; onDone: () => void }) {
  const [state, action, pending] = useActionState(updateGoal.bind(null, g.id, personId), {});
  useToast(state, onDone);
  const e = state.errors ?? {};
  return (
    <form action={action} className="mt-4 rounded-lg border border-primary bg-primary-soft/30 p-4">
      <FormError message={state.errors ? state.message : undefined} />
      <div className="grid gap-3 sm:grid-cols-6"><GoalFields g={g} e={e} /></div>
      <div className="mt-3 flex gap-2"><Button type="submit" disabled={pending}>{pending ? "Saving…" : "Save"}</Button><Button type="button" variant="ghost" onClick={onDone}>Cancel</Button></div>
    </form>
  );
}

function NewGoal({ personId, onDone }: { personId: string; onDone: () => void }) {
  const [state, submit, pending] = useActionState(createGoal.bind(null, personId), {});
  useToast(state, onDone);
  const [questions, setQuestions] = useState<string[]>([]);
  const e = state.errors ?? {};
  return (
    <form action={submit} className="max-w-3xl">
      <h2 className="text-[19px] leading-tight">New outcome</h2>
      <p className="mt-1 text-[13.5px] text-muted-foreground">Copy it from the support plan addendum, paragraph by paragraph.</p>
      <FormError message={state.errors ? state.message : undefined} />
      <div className="mt-4 grid gap-3 sm:grid-cols-6">
        <GoalFields e={e} />
        <div className="sm:col-span-6">
          <span className="mb-1.5 block text-[13px] font-medium">Daily yes/no questions <span className="font-normal text-muted-foreground">(optional — most outcomes need none)</span></span>
          {e.questions && <span className="mb-1 block text-[13px] text-danger">{e.questions}</span>}
          <div className="space-y-2">{questions.map((q, i) => (
            <div key={i} className="flex items-center gap-2">
              <Input name="questions[]" value={q} onChange={(ev) => setQuestions((qs) => qs.map((x, j) => (j === i ? ev.target.value : x)))} placeholder="Did Harold drink at least two glasses of water?" />
              <button type="button" onClick={() => setQuestions((qs) => qs.filter((_, j) => j !== i))} aria-label={`Remove question ${i + 1}`} title="Remove this question" className="grid size-9 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-danger-soft hover:text-danger">
                <X size={16} />
              </button>
            </div>
          ))}</div>
          <button type="button" onClick={() => setQuestions((qs) => [...qs, ""])} className="mt-2 text-[13px] font-medium text-primary hover:underline">+ {questions.length ? "Another question" : "Add a question"}</button>
        </div>
      </div>
      <div className="mt-4 flex gap-2"><Button type="submit" disabled={pending}>{pending ? "Saving…" : "Add outcome"}</Button><Button type="button" variant="ghost" onClick={onDone}>Cancel</Button></div>
    </form>
  );
}
