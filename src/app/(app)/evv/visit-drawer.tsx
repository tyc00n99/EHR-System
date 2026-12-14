"use client";

import { ChevronDown, ChevronRight, ChevronUp, Send, ShieldCheck, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { cx, Select } from "@/components/kit";
import { PinButton } from "@/components/pin-button";
import { DateTimeInput } from "@/components/time-input";
import { DHS_EDIT_ACTIONS, DHS_EDIT_REASONS } from "@/evv/dhs-codes";
import { playbookForRejection } from "@/evv/hhax-playbooks";
import { simulateManualEditImpact } from "@/evv/impact";
import { reasonLabel } from "@/evv/labels";
import type { visitDetail } from "@/evv/review";
import { serviceShort } from "@/lib/note-fields";
import { fmtDateTime, toLocalInput } from "@/lib/format";
import type { ActionState } from "@/lib/validation";
import { acknowledgeAction, commentAction, correctVisitAction, exceptionAction, promptCaregiverClockOutAction, resubmitAction, reviewVisitAction, voidVisitAction } from "./actions";
import { FixCard } from "./fix-card";
import { useDrawerMotion } from "./motion";
import { AMBER, IDENT, KICKER, MONO, PRESS, RED, WELL, fmtPct, pctIfClosed } from "./ui";

type Detail = Awaited<ReturnType<typeof visitDetail>>;

const TZ = "America/Chicago";
const clock = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ });
const dayFmt = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const REJECTED = ["rejected", "correction_required", "permanently_failed"];
const AWAITING = ["submitted", "transmitting", "retry_scheduled", "blocked"];
const tonal = "evv-press inline-flex h-8 items-center justify-center rounded-[8px] bg-panel px-2.5 text-[13px] font-medium text-muted-foreground hover:bg-well hover:text-text disabled:opacity-40";
const field = "border border-line bg-card";

function useToast(state: ActionState, onOk?: () => void) {
  const cb = useRef(onOk);
  useEffect(() => { cb.current = onOk; });
  useEffect(() => { if (state.ok) { toast.success(state.message ?? "Saved."); cb.current?.(); } else if (state.message && !state.errors) toast.error(state.message); }, [state]);
}

/**
 * The Visit Inspector (Dec 14, 2026, Option 2): a 424px drawer beside the table that slides in over
 * 200ms and out over 160ms, and moves at 0ms when ↑ ↓ or Esc drove it. Kicker, client and
 * identifiers; the issue in one plain sentence; the visit's facts; then either the MN DHS Appendix B
 * correction (closed visits) or, for an open clock-in, the EVV safeguard: prompt the caregiver to
 * clock out on their phone, keep the shift open, and only behind an explicit, coded, explained
 * supervisor override close it by hand. Below xl it covers the screen.
 */
export function VisitDrawer({ detail, person, caregiver, kicker, prevHref, nextHref, closeHref, canCorrect, canResubmit, reviewers, standing, monthBudget }: {
  detail: Detail;
  person: { name: string; pmi: string; dob: string | null; waiver: string | null };
  caregiver: string;
  kicker: string;
  prevHref: string | null;
  nextHref: string | null;
  closeHref: string;
  canCorrect: boolean;
  canResubmit: boolean;
  reviewers: { id: string; label: string }[];
  /** The range's real-time standing, for the live "if closed by hand" math. */
  standing: { verified: number; complete: number };
  /** The visit's calendar month, which is how DHS grades the 80% floor. */
  monthBudget?: MonthBudget | null;
}) {
  const router = useRouter();
  const { drawerRef, instant, close, go } = useDrawerMotion(closeHref);
  const v = detail.visit;
  const latest = detail.submissions[detail.submissions.length - 1];
  const st = v.submissionStatus ?? "";
  const open = v.status === "in_progress" || (Boolean(v.clockInAt) && !v.clockOutAt && v.status !== "completed");
  const rejected = !open && REJECTED.includes(st), pending = !open && AWAITING.includes(st), manual = v.manualEntry || v.corrected;
  const [pendingSave, start] = useTransition();
  const inAt = v.clockInAt ? toLocalInput(v.clockInAt) : "", outAt = v.clockOutAt ? toLocalInput(v.clockOutAt) : "";
  const form = useRef<HTMLFormElement>(null);
  const [reason, setReason] = useState<string>(v.editReasonCode ?? (manual ? "218" : "219"));
  const [action, setAction] = useState<string>(v.editActionCode ?? "123");
  // Live values, so the drawer knows the moment a time differs from what was recorded.
  const [inVal, setInVal] = useState(inAt);
  const [outVal, setOutVal] = useState(outAt);
  const timesEdited = canCorrect && (inVal !== inAt || outVal !== outAt);
  const now = latestPct(standing.verified, standing.complete);
  const ifClosed = pctIfClosed(standing.verified, standing.complete, 1);
  const first = caregiver.split(/\s+/)[0] ?? caregiver;
  const playbook = rejected ? playbookForRejection({ vendorCode: latest?.vendorRejectionCode, message: latest?.rejectionMessage }) : null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable || t.closest("[role=listbox],[role=dialog]"))) return;
      if (e.key === "Escape") { e.preventDefault(); close(true); }
      else if (e.key === "ArrowUp" && prevHref) { e.preventDefault(); go(prevHref, true); }
      else if (e.key === "ArrowDown" && nextHref) { e.preventDefault(); go(nextHref, true); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close, go, prevHref, nextHref]);
  useEffect(() => { document.getElementById(`evv-row-${v.id}`)?.scrollIntoView({ block: "nearest" }); }, [v.id]);

  const inTime = v.clockInAt ? clock.format(v.clockInAt) : null;
  const issue = open
    ? `Shift clocked in electronically${inTime ? ` at ${inTime}` : ""}. It stays open and out of completed compliance until ${first} clocks out on mobile or by phone.`
    : rejected && playbook ? (latest?.rejectionMessage ?? "HHAeXchange turned this visit back.")
    : rejected ? `${latest?.rejectionMessage ?? "HHAeXchange turned this visit back."} Confirm the DHS reason and action codes, add a supervisor explanation, and resubmit.`
    : pending ? "Sent to HHAeXchange and waiting on the transaction status. Poll HHAX to check."
    : manual ? "Entered or changed by hand. Confirm the DHS reason and action codes, then resubmit."
    : v.complianceReasons.length ? `${v.complianceReasons.map(reasonLabel).join(". ")}.`
    : "Review this visit and resubmit if anything changed.";
  const method = (type: string) => {
    const e = detail.events.find((x) => x.type === type);
    if (!e) return type === "clock_out" && open ? `Awaiting ${first}'s mobile clock-out` : "Missing";
    if (e.verificationMethod === "manual" || (manual && !e.hasLocation)) return "Manual";
    if (e.verificationMethod === "mobile") return e.hasLocation ? "Mobile GPS" : "Mobile, no GPS";
    return e.verificationMethod === "ivr" ? "IVR" : e.verificationMethod.replace(/_/g, " ");
  };
  const fmtDob = person.dob ? `${person.dob.slice(5, 7)}/${person.dob.slice(8, 10)}/${person.dob.slice(0, 4)}` : null;
  const schedule = `${v.serviceDate ? dayFmt.format(new Date(`${v.serviceDate}T12:00:00Z`)) : "No date"}, ${inTime ?? "—"} – ${v.clockOutAt ? clock.format(v.clockOutAt) : open ? "Active" : "—"}`;

  const save = () => start(async () => {
    const data = form.current ? new FormData(form.current) : new FormData();
    const clockIn = String(data.get("clockInAt") ?? inAt), clockOut = String(data.get("clockOutAt") ?? outAt), note = String(data.get("explanation") ?? "");
    const changed = canCorrect && (clockIn !== inAt || clockOut !== outAt);
    if (changed) {
      if (note.trim().length < 10) { toast.error("Say what was wrong and how you confirmed it (10 characters or more)."); return; }
      const fd = new FormData();
      if (clockIn !== inAt) fd.set("clockInAt", clockIn);
      if (clockOut !== outAt) fd.set("clockOutAt", clockOut);
      fd.set("reasonCode", "SUPERVISOR_REVIEW");
      fd.set("dhsReasonCode", reason);
      fd.set("dhsActionCode", action);
      fd.set("explanation", note.trim());
      const r = await correctVisitAction(v.id, {}, fd);
      if (r.ok) { toast.success("Saved with DHS codes. Resubmitting to HHAX."); form.current?.reset(); setInVal(inAt); setOutVal(outAt); router.refresh(); } else toast.error(r.message ?? "Could not save the correction.");
      return;
    }
    const r = await resubmitAction(v.id);
    if (r.ok) { toast.success("Resubmitting to HHAX. Codes are recorded when a time is corrected."); router.refresh(); } else toast.error(r.message ?? "Could not resubmit.");
  });

  const tone = open || pending || manual ? "text-warn" : rejected ? "text-danger" : "text-warn";
  return (
    <aside ref={drawerRef} data-state="enter" data-instant={instant ? "true" : "false"} aria-label="Visit" className="evv-drawer fixed inset-0 z-40 overflow-y-auto bg-well p-3 xl:sticky xl:inset-auto xl:top-4 xl:z-auto xl:bg-transparent xl:p-0">
      <div className="flex min-h-full flex-col rounded-[14px] border border-line bg-card xl:max-h-[calc(100vh-9rem)] xl:min-h-[560px] xl:overflow-y-auto">
        <div className="min-w-0 flex-1 p-5">
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <div className={cx("text-[12px] font-semibold uppercase tracking-[0.08em]", rejected ? "text-danger" : tone)}>{kicker}</div>
              <div className="mt-0.5 truncate text-[19px] font-semibold text-text">{person.name}</div>
              <div className="mt-0.5 flex flex-wrap gap-x-3 text-[12.5px] text-muted-foreground">
                <span className={IDENT}>PMI {person.pmi}</span>
                {fmtDob && <span className={MONO}>DOB {fmtDob}</span>}
                {person.waiver && <span>{person.waiver} Waiver</span>}
              </div>
            </div>
            <div className="flex shrink-0 gap-1">
              <PinButton type="visit" id={v.visitId ?? v.id} compact className="bg-panel" />
              <button type="button" aria-label="Previous visit" disabled={!prevHref} onClick={() => prevHref && go(prevHref)} className={cx(tonal, "w-8 px-0")}><ChevronUp size={15} /></button>
              <button type="button" aria-label="Next visit" disabled={!nextHref} onClick={() => nextHref && go(nextHref)} className={cx(tonal, "w-8 px-0")}><ChevronDown size={15} /></button>
              <button type="button" aria-label="Close" onClick={() => close()} className={cx(tonal, "w-8 px-0")}><X size={15} /></button>
            </div>
          </div>

          <div className={cx("mt-4 rounded-[11px] border px-3.5 py-3 text-[13.5px] leading-snug", rejected ? "border-danger/20 bg-danger-soft text-danger" : "border-warn/20 bg-warn-soft text-warn")}>{issue}</div>

          {playbook && <FixCard key={`${v.id}-${playbook.code}`} playbook={playbook} visitId={v.id} personId={v.personId} canResubmit={canResubmit} canCorrect={canCorrect} formId={`evv-codes-${v.id}`} />}

          <div className={cx(WELL, "mt-3 border border-line px-3.5 py-3")}>
            <div className={KICKER}>Visit details</div>
            <dl className="mt-2 grid gap-1.5 text-[13.5px]">
              <Row k="Service" v={<><b className="font-semibold text-text">{serviceShort(v.serviceCode, v.modifiers)}</b> <span className={cx("text-muted-foreground", IDENT)}>({[v.serviceCode, ...v.modifiers].join(" ")})</span></>} />
              <Row k="Caregiver" v={caregiver} />
              <Row k="Schedule" v={<span className={MONO}>{schedule}</span>} />
              <Row k="Clock-in" v={method("clock_in")} />
              <Row k="Clock-out" v={method("clock_out")} />
              <Row k="EVVMSID" v={<span className={cx("text-[12.5px]", IDENT)}>{open ? "Active shift, not submitted" : `~${v.id.slice(0, 18)}`}</span>} />
            </dl>
          </div>

          {open ? (
            <OpenShiftSafeguard visitId={v.id} caregiver={first} now={now} ifClosed={ifClosed} inAt={inAt} canCorrect={canCorrect} onKeepOpen={() => close()} />
          ) : (
            <form ref={form} id={`evv-codes-${v.id}`} onSubmit={(e) => e.preventDefault()} className={cx(WELL, "mt-3 grid min-w-0 gap-2.5 border border-line px-3.5 py-3")}>
              <div className={KICKER}>MN DHS Appendix B</div>
              <CodeSelects reason={reason} setReason={setReason} action={action} setAction={setAction} />
              {canCorrect && (<>
                <div className="grid min-w-0 grid-cols-1 gap-2.5">
                  <div className="grid min-w-0 gap-1 text-[13px] font-medium text-text">Clock-in<div className="w-full min-w-0"><DateTimeInput key={`in-${inAt}`} name="clockInAt" defaultValue={inAt} onChange={(e) => setInVal(e.target.value)} /></div></div>
                  <div className="grid min-w-0 gap-1 text-[13px] font-medium text-text">Clock-out<div className="w-full min-w-0"><DateTimeInput key={`out-${outAt}`} name="clockOutAt" defaultValue={outAt} onChange={(e) => setOutVal(e.target.value)} /></div></div>
                </div>
                <label className="grid min-w-0 gap-1 text-[13px] font-medium text-text">Correction note<textarea name="explanation" rows={2} placeholder="Describe the verification source and the reason, for the HHAX audit." className="own-focus w-full min-w-0 rounded-[9px] border border-line bg-card px-3 py-2 text-[13.5px] font-normal text-text outline-none placeholder:text-hint" /></label>
              </>)}
            </form>
          )}

          <MoreActions detail={detail} reviewers={reviewers} canCorrect={canCorrect} canResubmit={canResubmit} />
        </div>
        {!open && canResubmit && v.evvRequired && v.status !== "voided" && (
          <div className="sticky bottom-0 rounded-b-[14px] border-t border-line bg-card p-4">
            <ImpactCallout show={timesEdited} status={v.complianceStatus} budget={monthBudget ?? null} />
            <button type="button" disabled={pendingSave} onClick={save} className={cx("h-10 w-full rounded-[9px] bg-text text-[14px] font-semibold text-card hover:bg-black active:scale-[0.98] disabled:opacity-50", PRESS)}>{pendingSave ? "Saving…" : "Save and Resubmit to HHAX v2"}</button>
          </div>
        )}
      </div>
    </aside>
  );
}

export type MonthBudget = { monthLabel: string; compliant: number; exemptLiveIn: number; complete: number; floor?: number };

/**
 * What a manual time edit does to the month's MN DHS real-time rate, shown above Save the moment a
 * time changes. A compliant visit edited by hand becomes a manual entry: it leaves the numerator
 * and stays in the denominator. Amber while the month keeps its buffer, red when the edit lands
 * below the floor, a muted line when the visit costs nothing.
 */
function ImpactCallout({ show, status, budget }: { show: boolean; status: string; budget: MonthBudget | null }) {
  let body: React.ReactNode = null, tone = "text-muted-foreground";
  if (budget) {
    const month = budget.monthLabel;
    const r = simulateManualEditImpact({
      currentCompliant: budget.compliant, currentExemptLiveIn: budget.exemptLiveIn, currentComplete: budget.complete,
      visitCurrentlyCountsAsCompliant: status === "COMPLIANT" || status === "EXEMPT_LIVE_IN", visitIsLiveInExempt: status === "EXEMPT_LIVE_IN", dhsMinPercent: budget.floor,
    });
    if (r.exempt) body = <>Live-in exempt, does not reduce the {month} rate.</>;
    else if (r.alreadyNoncompliant) body = <>{status === "NONCOMPLIANT" ? "Already counted as manual" : "Not counted as real-time today"}, no additional impact on the {month} rate.</>;
    else if (r.projectedPercent != null && r.currentPercent != null) {
      if (r.crossesBelowFloor || r.alreadyBelowFloor) {
        tone = "border-danger/20 bg-danger-soft text-danger";
        body = <>Warning: this edit puts {month} at <b className="font-semibold tabular-nums">{fmtPct(r.projectedPercent)}</b>, below the {r.floor}% MN DHS floor{r.liveVisitsToReachFloor > 0 ? <span className="tabular-nums">. {r.liveVisitsToReachFloor} more live {r.liveVisitsToReachFloor === 1 ? "visit" : "visits"} would bring it back</span> : null}.</>;
      } else {
        tone = "border-warn/20 bg-warn-soft text-warn";
        const delta = r.deltaPoints;
        body = <>Manual time edit moves the {month} DHS rate from <b className="font-semibold tabular-nums">{fmtPct(r.currentPercent)} → {fmtPct(r.projectedPercent)}</b> <span className="tabular-nums">({delta < 0 ? "−" : "+"}{Math.abs(delta).toFixed(1)} pts, {r.manualEditsLeftBeforeFloor} {r.manualEditsLeftBeforeFloor === 1 ? "edit" : "edits"} left above {r.floor}%)</span>.</>;
      }
    }
  }
  const visible = show && body != null;
  const boxed = tone !== "text-muted-foreground";
  return (
    <div aria-live="polite" className={cx("grid transition-[grid-template-rows,opacity] duration-[180ms] ease-out motion-reduce:transition-opacity", visible ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0")}>
      <div className="min-h-0 overflow-hidden">
        {body != null && (
          <p className={cx("mb-3 text-[13.5px] leading-snug", boxed ? cx("rounded-[11px] border px-3.5 py-2.5", tone) : cx("text-[13px]", tone))}>{body}</p>
        )}
      </div>
    </div>
  );
}

const latestPct = (verified: number, complete: number) => (complete === 0 ? null : Math.round((verified / complete) * 1000) / 10);

function CodeSelects({ reason, setReason, action, setAction }: { reason: string; setReason: (v: string) => void; action: string; setAction: (v: string) => void }) {
  return (<>
    <label className="grid min-w-0 gap-1 text-[13px] font-medium text-text">Reason code
      <Select value={reason} onChange={(e) => setReason(e.target.value)} className={cx(field, "w-full min-w-0")} aria-label="Reason code">
        {Object.entries(DHS_EDIT_REASONS).map(([c, l]) => <option key={c} value={c}>{c}, {l}</option>)}
      </Select>
    </label>
    <label className="grid min-w-0 gap-1 text-[13px] font-medium text-text">Action code
      <Select value={action} onChange={(e) => setAction(e.target.value)} className={cx(field, "w-full min-w-0")} aria-label="Action code">
        {Object.entries(DHS_EDIT_ACTIONS).map(([c, l]) => <option key={c} value={c}>{c}, {l}</option>)}
      </Select>
    </label>
  </>);
}

/**
 * The MN DHS EVV safeguard for an open clock-in. Closing a live GPS shift from the office turns it
 * into a noncompliant manual entry, so the primary action asks the caregiver to clock out on their
 * phone; the manual close sits behind a fold, an acknowledgment, Appendix B codes and a note.
 */
function OpenShiftSafeguard({ visitId, caregiver, now, ifClosed, inAt, canCorrect, onKeepOpen }: { visitId: string; caregiver: string; now: number | null; ifClosed: number | null; inAt: string; canCorrect: boolean; onKeepOpen: () => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [ack, setAck] = useState(false);
  const [reason, setReason] = useState("218");
  const [action, setAction] = useState("123");
  const [outAt, setOutAt] = useState("");
  const [note, setNote] = useState("");
  const prompt = () => start(async () => {
    const r = await promptCaregiverClockOutAction(visitId);
    if (r.ok) toast.success(r.message ?? "Clock-out prompt sent."); else toast.error(r.message ?? "Could not send the prompt.");
    router.refresh();
  });
  const ready = ack && Boolean(reason) && Boolean(action) && Boolean(outAt) && note.trim().length >= 10;
  const override = () => start(async () => {
    const fd = new FormData();
    fd.set("clockOutAt", outAt);
    fd.set("reasonCode", "SUPERVISOR_REVIEW");
    fd.set("dhsReasonCode", reason);
    fd.set("dhsActionCode", action);
    fd.set("explanation", note.trim());
    const r = await correctVisitAction(visitId, {}, fd);
    if (r.ok) { toast.success("Closed by supervisor override with DHS codes. It counts as a manual entry."); router.refresh(); } else toast.error(r.message ?? "Could not close the shift.");
  });
  const drop = now != null && ifClosed != null ? <><b className={MONO}>{fmtPct(now)}</b> to <b className={MONO}>{fmtPct(ifClosed)}</b></> : null;
  return (
    <>
      <div className="mt-3 rounded-[11px] border border-ok/25 bg-ok-soft px-3.5 py-3">
        <div className={cx(KICKER, "flex items-center gap-1.5 text-ok")}><ShieldCheck size={14} aria-hidden />MN DHS EVV safeguard</div>
        <p className="mt-1.5 text-[13.5px] leading-snug text-text">Closing this shift by hand turns a live GPS visit into a noncompliant manual entry{drop ? <>, taking the MN DHS EVV rate from {drop}</> : null}.</p>
        <button type="button" disabled={pending} onClick={prompt} className={cx("mt-3 inline-flex h-10 w-full items-center justify-center gap-2 rounded-[9px] bg-ok text-[14px] font-semibold text-white hover:bg-ok-hover disabled:opacity-50", PRESS)}><Send size={14} aria-hidden />{pending ? "Sending…" : "Prompt Caregiver Mobile Clock-Out"}</button>
        <button type="button" onClick={onKeepOpen} className={cx("mt-2 h-9 w-full rounded-[9px] border border-ok/25 bg-card text-[13.5px] font-medium text-ok hover:bg-well", PRESS)}>Keep Open for Active Shift</button>
      </div>
      {canCorrect && (
        <details className="group mt-3 rounded-[11px] border border-line">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 px-3.5 py-2.5 text-[13px] font-medium text-muted-foreground hover:text-text [&::-webkit-details-marker]:hidden">
            <ChevronRight size={14} aria-hidden className="transition-transform duration-150 group-open:rotate-90" />Supervisor manual override{ifClosed != null ? <span className={MONO}>&nbsp;(reduces EVV to {fmtPct(ifClosed)})</span> : null}
          </summary>
          <div className="grid min-w-0 gap-2.5 border-t border-line px-3.5 py-3">
            <label className="flex items-start gap-2 text-[13px] text-text">
              <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="mt-0.5 size-3.5 accent-[var(--text)]" />
              <span>I confirm {caregiver} cannot clock out on their phone or by phone call, and that this visit will count as a noncompliant manual entry.</span>
            </label>
            <CodeSelects reason={reason} setReason={setReason} action={action} setAction={setAction} />
            <div className="grid min-w-0 gap-1 text-[13px] font-medium text-text">Clock-out<div className="w-full min-w-0"><DateTimeInput key={`ov-${inAt}`} name="overrideClockOut" defaultValue="" onChange={(e) => setOutAt(e.target.value)} /></div></div>
            <label className="grid min-w-0 gap-1 text-[13px] font-medium text-text">Supervisor note
              <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder="Who confirmed the end time and how (10 characters or more)." className="own-focus w-full min-w-0 rounded-[9px] border border-line bg-card px-3 py-2 text-[13.5px] font-normal text-text outline-none placeholder:text-hint" />
            </label>
            <button type="button" disabled={!ready || pending} onClick={override} className={cx("h-9 rounded-[9px] bg-text text-[13.5px] font-semibold text-card hover:bg-black disabled:opacity-40", PRESS)}>Close shift by override</button>
          </div>
        </details>
      )}
    </>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return <div className="flex items-baseline justify-between gap-3"><dt className="shrink-0 text-muted-foreground">{k}</dt><dd className="min-w-0 text-right text-text">{v}</dd></div>;
}

/** Everything else a reviewer can do, folded: review, void, acknowledge, exceptions, comments, history. */
function MoreActions({ detail, reviewers, canCorrect, canResubmit }: { detail: Detail; reviewers: { id: string; label: string }[]; canCorrect: boolean; canResubmit: boolean }) {
  const v = detail.visit;
  const [pending, start] = useTransition();
  const [panel, setPanel] = useState<"none" | "void" | "ack">("none");
  const act = (fn: () => Promise<ActionState>) => start(async () => { const r = await fn(); if (r.ok) toast.success(r.message ?? "Done."); else toast.error(r.message ?? "Failed."); });
  const open = detail.exceptions.filter((e) => e.status === "open" || e.status === "acknowledged");
  return (
    <details className="group mt-3">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded-[9px] px-1 py-1.5 text-[13px] font-medium text-muted-foreground hover:text-text [&::-webkit-details-marker]:hidden">
        <ChevronRight size={14} aria-hidden className="transition-transform duration-150 group-open:rotate-90" />Version history and audit trail{open.length ? ` (${open.length} open)` : ""}
      </summary>
      <div className="mt-1 grid gap-3">
        <div className="flex flex-wrap gap-1.5">
          <button type="button" disabled={pending} onClick={() => act(() => reviewVisitAction(v.id))} className={tonal}>Mark reviewed</button>
          {canResubmit && detail.submissions.length > 0 && <button type="button" onClick={() => setPanel(panel === "ack" ? "none" : "ack")} className={tonal}>Mark acknowledged</button>}
          {canCorrect && <button type="button" onClick={() => setPanel(panel === "void" ? "none" : "void")} className={tonal}>{v.status === "voided" ? "Undo void" : "Void"}</button>}
          {v.visitId && <a href={`/visits/${v.visitId}`} className={tonal}>Open the note</a>}
        </div>
        {panel === "void" && <VoidForm visitId={v.id} undo={v.status === "voided"} onDone={() => setPanel("none")} />}
        {panel === "ack" && <AckForm visitId={v.id} onDone={() => setPanel("none")} />}
        {open.length > 0 && (
          <ul className="grid gap-2">{open.map((e) => <ExceptionRow key={e.id} e={e} reviewers={reviewers} pending={pending} act={act} />)}</ul>
        )}
        <div className={cx(WELL, "px-3.5 py-3 text-[13px]")}>
          <div className={KICKER}>History</div>
          <ul className="mt-2 grid gap-1 text-text">
            {detail.submissions.map((s) => <li key={s.id} className="flex justify-between gap-3"><span className={IDENT}>{s.transactionId ?? s.externalReferenceId ?? "—"}</span><span className="text-muted-foreground">{fmtDateTime(s.lastAttemptAt ?? s.requestedAt)}</span></li>)}
            {detail.submissions.length === 0 && <li className="text-muted-foreground">Not sent yet.</li>}
            {detail.comments.map((c) => <li key={c.id}><span className="text-muted-foreground">{fmtDateTime(c.createdAt)}</span> {c.body}</li>)}
          </ul>
          <CommentForm visitId={v.id} />
        </div>
      </div>
    </details>
  );
}

function ExceptionRow({ e, reviewers, pending, act }: { e: Detail["exceptions"][number]; reviewers: { id: string; label: string }[]; pending: boolean; act: (fn: () => Promise<ActionState>) => void }) {
  const [assignee, setAssignee] = useState(e.assignedTo ?? "");
  return (
    <li className={cx("rounded-[11px] px-3.5 py-3 text-[13px]", e.severity === "error" ? RED : AMBER)}>
      <div className="font-semibold">{reasonLabel(e.type)}</div>
      {e.detail && <div className="mt-0.5 opacity-90">{e.detail}</div>}
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {e.status === "open" && <button type="button" disabled={pending} onClick={() => act(() => exceptionAction(e.id, "acknowledge"))} className={tonal}>Acknowledge</button>}
        <button type="button" disabled={pending} onClick={() => act(() => exceptionAction(e.id, "resolve"))} className={tonal}>Resolve</button>
        <Select value={assignee} onChange={(ev) => setAssignee(ev.target.value)} className={cx(field, "h-8 w-auto")} aria-label="Assign to"><option value="">Assign to…</option>{reviewers.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}</Select>
        <button type="button" disabled={pending || !assignee || assignee === e.assignedTo} onClick={() => act(() => exceptionAction(e.id, "assign", undefined, assignee))} className={tonal}>Assign</button>
      </div>
    </li>
  );
}

function VoidForm({ visitId, undo, onDone }: { visitId: string; undo: boolean; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [pending, start] = useTransition();
  return (
    <div className={cx(WELL, "grid gap-2 px-3.5 py-3")}>
      <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} placeholder={undo ? "Why the void is undone" : "Why this visit is voided"} className="own-focus rounded-[9px] border border-line bg-card px-3 py-2 text-[13.5px] outline-none" />
      <div className="flex gap-1.5">
        <button type="button" disabled={pending || reason.trim().length < 5} onClick={() => start(async () => { const r = await voidVisitAction(visitId, reason, undo); if (r.ok) { toast.success(r.message); onDone(); } else toast.error(r.message ?? "Failed."); })} className="h-8 rounded-[8px] bg-text px-3 text-[13px] font-semibold text-card disabled:opacity-40">{undo ? "Undo void" : "Void visit"}</button>
        <button type="button" onClick={onDone} className={tonal}>Cancel</button>
      </div>
    </div>
  );
}

function AckForm({ visitId, onDone }: { visitId: string; onDone: () => void }) {
  const [state, action, pending] = useActionState(acknowledgeAction.bind(null, visitId), {});
  useToast(state, onDone);
  return (
    <form action={action} className={cx(WELL, "grid gap-2 px-3.5 py-3")}>
      <input name="externalReferenceId" required placeholder="Aggregator reference" aria-label="Aggregator reference" className="own-focus h-9 rounded-[9px] border border-line bg-card px-3 text-[13.5px] outline-none" />
      <input name="note" placeholder="Where the confirmation came from" aria-label="Note" className="own-focus h-9 rounded-[9px] border border-line bg-card px-3 text-[13.5px] outline-none" />
      <div className="flex gap-1.5"><button type="submit" disabled={pending} className="h-8 rounded-[8px] bg-text px-3 text-[13px] font-semibold text-card disabled:opacity-40">Save</button><button type="button" onClick={onDone} className={tonal}>Cancel</button></div>
    </form>
  );
}

function CommentForm({ visitId }: { visitId: string }) {
  const [state, action, pending] = useActionState(commentAction.bind(null, visitId), {});
  const form = useRef<HTMLFormElement>(null);
  useToast(state, () => form.current?.reset());
  return (
    <form ref={form} action={action} className="mt-2 flex gap-1.5">
      <input name="body" required placeholder="Add an internal comment" aria-label="Internal comment" className="own-focus h-8 min-w-0 flex-1 rounded-[8px] border border-line bg-card px-3 text-[13px] outline-none" />
      <button type="submit" disabled={pending} className={tonal}>Add</button>
    </form>
  );
}
