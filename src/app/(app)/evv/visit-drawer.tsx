"use client";

import { ArrowDown, ArrowUp, ChevronRight, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { cx, Select } from "@/components/kit";
import { DateTimeInput } from "@/components/time-input";
import { DHS_EDIT_ACTIONS, DHS_EDIT_REASONS } from "@/evv/dhs-codes";
import { reasonLabel } from "@/evv/labels";
import type { visitDetail } from "@/evv/review";
import { serviceShort } from "@/lib/note-fields";
import { fmtDateTime, toLocalInput } from "@/lib/format";
import type { ActionState } from "@/lib/validation";
import { acknowledgeAction, commentAction, correctVisitAction, exceptionAction, resubmitAction, reviewVisitAction, voidVisitAction } from "./actions";
import { AMBER, KICKER, MONO, IDENT, RED, WELL } from "./ui";

type Detail = Awaited<ReturnType<typeof visitDetail>>;

const TZ = "America/Chicago";
const clock = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ });
const REJECTED = ["rejected", "correction_required", "permanently_failed"];
const AWAITING = ["submitted", "transmitting", "retry_scheduled", "blocked"];
const tonal = "inline-flex h-8 items-center justify-center rounded-[8px] bg-[#f5f4f0] px-2.5 text-[13px] font-medium text-[#46413C] hover:bg-[#EEEEEF] hover:text-[#1A1816] disabled:opacity-40";
const field = "border-0 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)]";

function useToast(state: ActionState, onOk?: () => void) {
  const cb = useRef(onOk);
  useEffect(() => { cb.current = onOk; });
  useEffect(() => { if (state.ok) { toast.success(state.message ?? "Saved."); cb.current?.(); } else if (state.message && !state.errors) toast.error(state.message); }, [state]);
}

/**
 * The HHAX v2 correction drawer (Dec 10, 2026, the approved spec): a 416px white card beside the
 * table. Kicker, client and identifiers; the issue in one plain sentence; the visit's facts; the
 * MN DHS Appendix B reason and action codes; and one dark Save & Resubmit button. ↑ ↓ step through
 * the rows on screen and Esc closes. Below xl it covers the screen.
 */
export function VisitDrawer({ detail, person, caregiver, kicker, prevHref, nextHref, closeHref, canCorrect, canResubmit, reviewers }: {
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
}) {
  const router = useRouter();
  const v = detail.visit;
  const latest = detail.submissions[detail.submissions.length - 1];
  const st = v.submissionStatus ?? "";
  const rejected = REJECTED.includes(st), pending = AWAITING.includes(st), manual = v.manualEntry || v.corrected;
  const [pendingSave, start] = useTransition();
  const inAt = v.clockInAt ? toLocalInput(v.clockInAt) : "", outAt = v.clockOutAt ? toLocalInput(v.clockOutAt) : "";
  const form = useRef<HTMLFormElement>(null);
  const [reason, setReason] = useState<string>(v.editReasonCode ?? (manual ? "218" : "219"));
  const [action, setAction] = useState<string>(v.editActionCode ?? "123");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable || t.closest("[role=listbox],[role=dialog]"))) return;
      if (e.key === "Escape") { e.preventDefault(); router.push(closeHref, { scroll: false }); }
      else if (e.key === "ArrowUp" && prevHref) { e.preventDefault(); router.push(prevHref, { scroll: false }); }
      else if (e.key === "ArrowDown" && nextHref) { e.preventDefault(); router.push(nextHref, { scroll: false }); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router, closeHref, prevHref, nextHref]);
  useEffect(() => { document.getElementById(`evv-row-${v.id}`)?.scrollIntoView({ block: "nearest" }); }, [v.id]);

  const issue = rejected
    ? `${latest?.rejectionMessage ?? "HHAX turned this visit back."} Confirm the DHS codes and resubmit.`
    : pending ? "Sent to HHAX and waiting on the transaction status. Poll HHAX to check."
    : manual ? "Entered or changed by hand. Confirm the DHS reason and action codes, then resubmit."
    : v.complianceReasons.length ? `${v.complianceReasons.map(reasonLabel).join(". ")}.`
    : "Review this visit and resubmit if anything changed.";
  const method = (type: string) => {
    const e = detail.events.find((x) => x.type === type);
    if (!e) return "Missing";
    if (e.verificationMethod === "manual" || (manual && !e.hasLocation)) return "Manual";
    if (e.verificationMethod === "mobile") return e.hasLocation ? "GPS" : "No GPS";
    return e.verificationMethod === "ivr" ? "IVR" : e.verificationMethod.replace(/_/g, " ");
  };
  const fmtDob = person.dob ? `${person.dob.slice(5, 7)}/${person.dob.slice(8, 10)}/${person.dob.slice(0, 4)}` : null;

  const save = () => start(async () => {
    const data = form.current ? new FormData(form.current) : new FormData();
    const clockIn = String(data.get("clockInAt") ?? inAt), clockOut = String(data.get("clockOutAt") ?? outAt), note = String(data.get("explanation") ?? "");
    const changed = canCorrect && (clockIn !== inAt || clockOut !== outAt);
    if (changed) {
      if (!canCorrect) { toast.error("Changing times needs the correct permission."); return; }
      if (note.trim().length < 10) { toast.error("Say what was wrong and how you confirmed it (10 characters or more)."); return; }
      const fd = new FormData();
      if (clockIn !== inAt) fd.set("clockInAt", clockIn);
      if (clockOut !== outAt) fd.set("clockOutAt", clockOut);
      fd.set("reasonCode", "SUPERVISOR_REVIEW");
      fd.set("dhsReasonCode", reason);
      fd.set("dhsActionCode", action);
      fd.set("explanation", note.trim());
      const r = await correctVisitAction(v.id, {}, fd);
      if (r.ok) { toast.success("Saved with DHS codes. Resubmitting to HHAX."); form.current?.reset(); router.refresh(); } else toast.error(r.message ?? "Could not save the correction.");
      return;
    }
    const r = await resubmitAction(v.id);
    if (r.ok) { toast.success("Resubmitting to HHAX. Codes are recorded when a time is corrected."); router.refresh(); } else toast.error(r.message ?? "Could not resubmit.");
  });

  return (
    <aside aria-label="Visit" className="fixed inset-0 z-40 overflow-y-auto bg-[#F6F6F7] p-3 xl:sticky xl:inset-auto xl:top-4 xl:z-auto xl:bg-transparent xl:p-0">
      <div className="flex min-h-full flex-col rounded-[14px] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] xl:max-h-[calc(100vh-9rem)] xl:min-h-[560px] xl:overflow-y-auto">
        <div className="flex-1 p-5">
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <div className={cx("text-[11px] font-semibold uppercase tracking-[0.08em]", rejected ? "text-[#A62B2B]" : "text-[#9A5B13]")}>{kicker}</div>
              <div className="mt-0.5 truncate text-[19px] font-semibold text-[#1A1816]">{person.name}</div>
              <div className={cx("mt-0.5 text-[12px] text-[#68625A]", IDENT)}>{["PMI " + person.pmi, fmtDob && `DOB ${fmtDob}`, person.waiver && `${person.waiver} Waiver`].filter(Boolean).join(" | ")}</div>
            </div>
            <div className="flex shrink-0 gap-1">
              <button type="button" aria-label="Previous visit" disabled={!prevHref} onClick={() => prevHref && router.push(prevHref, { scroll: false })} className={cx(tonal, "w-8 px-0")}><ArrowUp size={14} /></button>
              <button type="button" aria-label="Next visit" disabled={!nextHref} onClick={() => nextHref && router.push(nextHref, { scroll: false })} className={cx(tonal, "w-8 px-0")}><ArrowDown size={14} /></button>
              <button type="button" aria-label="Close" onClick={() => router.push(closeHref, { scroll: false })} className={cx(tonal, "w-8 px-0")}><X size={14} /></button>
            </div>
          </div>

          <div className={cx("mt-4 rounded-[11px] px-3.5 py-3 text-[13.5px] leading-snug", rejected ? RED : AMBER)}>{issue}</div>

          <div className={cx(WELL, "mt-3 px-3.5 py-3")}>
            <div className={KICKER}>Visit details</div>
            <dl className="mt-2 grid gap-1.5 text-[13.5px]">
              <Row k="Service" v={<b className="font-semibold text-[#1A1816]">{serviceShort(v.serviceCode, v.modifiers)} ({[v.serviceCode, ...v.modifiers].join(" ")})</b>} />
              <Row k="Caregiver" v={caregiver} />
              <Row k="Clock-In / Out" v={<span className={MONO}>{v.clockInAt ? clock.format(v.clockInAt) : "—"} {method("clock_in")} → {v.clockOutAt ? clock.format(v.clockOutAt) : "—"} {method("clock_out")}</span>} />
              <Row k="EVVMSID" v={<span className={cx("text-[12.5px]", IDENT)}>~{v.id.slice(0, 18)}</span>} />
            </dl>
          </div>

          <form ref={form} onSubmit={(e) => e.preventDefault()} className={cx(WELL, "mt-3 grid gap-2.5 px-3.5 py-3")}>
            <div className={KICKER}>MN DHS Appendix B</div>
            <label className="grid gap-1 text-[13px] font-medium text-[#46413C]">Reason Code
              <Select value={reason} onChange={(e) => setReason(e.target.value)} className={field} aria-label="Reason code">
                {Object.entries(DHS_EDIT_REASONS).map(([c, l]) => <option key={c} value={c}>{c} — {l}</option>)}
              </Select>
            </label>
            <label className="grid gap-1 text-[13px] font-medium text-[#46413C]">Action Code
              <Select value={action} onChange={(e) => setAction(e.target.value)} className={field} aria-label="Action code">
                {Object.entries(DHS_EDIT_ACTIONS).map(([c, l]) => <option key={c} value={c}>{c} — {l}</option>)}
              </Select>
            </label>
            {canCorrect && (<>
              <div className="grid grid-cols-1 gap-2.5">
                <div className="grid gap-1 text-[13px] font-medium text-[#46413C]">Clock-in<DateTimeInput key={`in-${inAt}`} name="clockInAt" defaultValue={inAt} /></div>
                <div className="grid gap-1 text-[13px] font-medium text-[#46413C]">Clock-out<DateTimeInput key={`out-${outAt}`} name="clockOutAt" defaultValue={outAt} /></div>
              </div>
              <label className="grid gap-1 text-[13px] font-medium text-[#46413C]">Correction note<textarea name="explanation" rows={2} className="own-focus rounded-[9px] bg-white px-3 py-2 text-[13.5px] font-normal text-[#1A1816] shadow-[0_1px_2px_rgba(15,23,42,0.04)] outline-none" /></label>
            </>)}
          </form>

          <MoreActions detail={detail} reviewers={reviewers} canCorrect={canCorrect} canResubmit={canResubmit} />
        </div>
        {canResubmit && v.evvRequired && v.status !== "voided" && (
          <div className="sticky bottom-0 rounded-b-[14px] bg-white p-4 pt-2">
            <button type="button" disabled={pendingSave} onClick={save} className="h-10 w-full rounded-[9px] bg-[#1A1816] text-[14px] font-semibold text-white hover:bg-black disabled:opacity-50">{pendingSave ? "Saving…" : "Save & Resubmit to HHAX v2"}</button>
          </div>
        )}
      </div>
    </aside>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return <div className="flex items-baseline justify-between gap-3"><dt className="shrink-0 text-[#68625A]">{k}</dt><dd className="min-w-0 text-right text-[#1A1816]">{v}</dd></div>;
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
      <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded-[9px] px-1 py-1.5 text-[13px] font-medium text-[#68625A] hover:text-[#1A1816] [&::-webkit-details-marker]:hidden">
        <ChevronRight size={14} aria-hidden className="transition-transform group-open:rotate-90" />More{open.length ? ` (${open.length} open)` : ""}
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
          <ul className="mt-2 grid gap-1 text-[#46413C]">
            {detail.submissions.map((s) => <li key={s.id} className="flex justify-between gap-3"><span className={IDENT}>{s.transactionId ?? s.externalReferenceId ?? "—"}</span><span className="text-[#68625A]">{fmtDateTime(s.lastAttemptAt ?? s.requestedAt)}</span></li>)}
            {detail.submissions.length === 0 && <li className="text-[#68625A]">Not sent yet.</li>}
            {detail.comments.map((c) => <li key={c.id}><span className="text-[#68625A]">{fmtDateTime(c.createdAt)}</span> {c.body}</li>)}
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
      <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} placeholder={undo ? "Why the void is undone" : "Why this visit is voided"} className="own-focus rounded-[9px] bg-white px-3 py-2 text-[13.5px] shadow-[0_1px_2px_rgba(15,23,42,0.04)] outline-none" />
      <div className="flex gap-1.5">
        <button type="button" disabled={pending || reason.trim().length < 5} onClick={() => start(async () => { const r = await voidVisitAction(visitId, reason, undo); if (r.ok) { toast.success(r.message); onDone(); } else toast.error(r.message ?? "Failed."); })} className="h-8 rounded-[8px] bg-[#1A1816] px-3 text-[13px] font-semibold text-white disabled:opacity-40">{undo ? "Undo void" : "Void visit"}</button>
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
      <input name="externalReferenceId" required placeholder="Aggregator reference" aria-label="Aggregator reference" className="own-focus h-9 rounded-[9px] bg-white px-3 text-[13.5px] shadow-[0_1px_2px_rgba(15,23,42,0.04)] outline-none" />
      <input name="note" placeholder="Where the confirmation came from" aria-label="Note" className="own-focus h-9 rounded-[9px] bg-white px-3 text-[13.5px] shadow-[0_1px_2px_rgba(15,23,42,0.04)] outline-none" />
      <div className="flex gap-1.5"><button type="submit" disabled={pending} className="h-8 rounded-[8px] bg-[#1A1816] px-3 text-[13px] font-semibold text-white disabled:opacity-40">Save</button><button type="button" onClick={onDone} className={tonal}>Cancel</button></div>
    </form>
  );
}

function CommentForm({ visitId }: { visitId: string }) {
  const [state, action, pending] = useActionState(commentAction.bind(null, visitId), {});
  const form = useRef<HTMLFormElement>(null);
  useToast(state, () => form.current?.reset());
  return (
    <form ref={form} action={action} className="mt-2 flex gap-1.5">
      <input name="body" required placeholder="Add an internal comment" aria-label="Internal comment" className="own-focus h-8 min-w-0 flex-1 rounded-[8px] bg-white px-3 text-[13px] shadow-[0_1px_2px_rgba(15,23,42,0.04)] outline-none" />
      <button type="submit" disabled={pending} className={tonal}>Add</button>
    </form>
  );
}
