"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { cx, Select } from "@/components/kit";
import { DateInput } from "@/components/date-input";
import { TimeInput } from "@/components/time-input";
import { fromLocalInput } from "@/lib/format";
import { MANUAL_REASONS } from "@/lib/manual-note";
import type { ActionState } from "@/lib/validation";
import { createManualNote } from "../visits/actions";
import { rescheduleShift, shiftInspector, type InspectorFacts } from "./actions";
import { StateBadge } from "./schedule-grid";
import { fmtRange, type SchedShift } from "./schedule-types";
import s from "./schedule.module.css";

/**
 * The schedule's inspector (Dec 17, 2026, the four-state mockup): a white drawer on the right with
 * no backdrop, so the grid stays readable and clickable beside it. It says what the card is
 * (Completed, Missed, Live, Upcoming), who and what, the scheduled time against the clocked time,
 * and the EVV status. A missed shift gets the two fixes in place: Log manual EVV (the same audited
 * manual note as /visits/new, linked to this shift, which turns it Completed) and Reschedule.
 */

const STATE_LABEL: Record<SchedShift["state"], string> = { completed: "Completed", missed: "Missed shift", live: "Live right now", upcoming: "Upcoming", cancelled: "Cancelled" };
const STATE_TONE: Record<SchedShift["state"], string> = {
  completed: "border-[#CFE4D8] bg-[#EBF4EF] text-[#2F6B4F]",
  missed: "border-[#ECCFCF] bg-[#FBF1F1] text-[#A62B2B]",
  live: "border-[#CFE4D8] bg-[#EBF4EF] text-[#2F6B4F]",
  upcoming: "border-[#ECEBE9] bg-white text-[#68625A]",
  cancelled: "border-[#ECEBE9] bg-[#F5F4F2] text-[#68625A]",
};
const EVV_LABEL: Record<string, string> = { accepted: "Accepted by the aggregator", pending: "Waiting to send", exported: "Sent, awaiting answer", rejected: "Rejected, needs a fix" };

const hhmm = (min: number) => `${String(Math.floor((min % 1440) / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
const LABEL = "block text-[12.5px] font-medium text-[#68625A]";
const FIELD = "own-focus w-full rounded-lg border border-[#ECEBE9] bg-white px-2.5 py-2 text-[14px] text-[#1A1816] outline-none [color-scheme:light] placeholder:text-[#8C857D] focus:border-[#1A1816]";

export function ShiftInspector({ shift, canManage, onClose, onMore }: {
  shift: SchedShift;
  canManage: boolean;
  onClose: () => void;
  /** Opens Point & Ask on the card (cover, swap, cancel) for a shift still to come or live. */
  onMore: (() => void) | null;
}) {
  const router = useRouter();
  const [facts, setFacts] = useState<{ id: string; f: InspectorFacts | null } | null>(null);
  const [mode, setMode] = useState<"none" | "manual" | "reschedule">("none");
  useEffect(() => {
    let live = true;
    void shiftInspector(shift.id).then((f) => { if (live) setFacts({ id: shift.id, f }); });
    return () => { live = false; };
  }, [shift.id, shift.state]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.querySelector("[data-slot=popover-content], [role=listbox]")) onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  const f = facts?.id === shift.id ? facts.f : undefined;

  const openNote = (visitId: string) => {
    const u = new URL(window.location.href);
    u.searchParams.set("note", visitId);
    window.history.pushState(null, "", `${u.pathname}${u.search}`);
  };

  return (
    <aside className={s.inspector} aria-label="Shift details" role="complementary">
      <header className="flex items-start gap-3 border-b border-[#F2F1F0] px-5 pb-4 pt-5">
        <div className="min-w-0 flex-1">
          <div className="text-[12px] font-medium text-[#8C857D]">{dayLabel(shift.date)}</div>
          <div className="mt-0.5 truncate text-[18px] font-semibold text-[#1A1816]">{shift.personName}</div>
          <span className={cx("mt-2 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12.5px] font-semibold", STATE_TONE[shift.state])}>
            {shift.state !== "upcoming" && shift.state !== "cancelled" && <StateBadge state={shift.state} inline />}
            {STATE_LABEL[shift.state]}
          </span>
        </div>
        <button type="button" onClick={onClose} aria-label="Close details" className={cx(s.press, "inline-flex size-8 items-center justify-center rounded-lg text-[#68625A] hover:bg-[#F5F4F2] hover:text-[#1A1816]")}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><path d="M4 4l8 8M12 4l-8 8" /></svg>
        </button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        <dl className="grid grid-cols-[104px_1fr] gap-x-3 gap-y-2.5 text-[13.5px]">
          <dt className="text-[#68625A]">Client</dt><dd className="min-w-0 truncate font-medium text-[#1A1816]">{shift.personName}</dd>
          <dt className="text-[#68625A]">Caregiver</dt><dd className="min-w-0 truncate font-medium text-[#1A1816]">{shift.staffName}</dd>
          <dt className="text-[#68625A]">Service</dt>
          <dd className="min-w-0 text-[#1A1816]">
            {shift.service}
            <span className="ml-2 rounded-md bg-[#F5F4F2] px-1.5 py-0.5 text-[12px] text-[#68625A] [font-variant-numeric:tabular-nums]">{shift.code}</span>
          </dd>
          <dt className="text-[#68625A]">Scheduled</dt><dd className="text-[#1A1816] [font-variant-numeric:tabular-nums]">{fmtRange(shift.startMin, shift.endMin)}</dd>
          <dt className="text-[#68625A]">Clocked</dt>
          <dd className="text-[#1A1816] [font-variant-numeric:tabular-nums]">{f === undefined ? <span className="text-[#8C857D]">Checking…</span> : f?.actual ?? <span className={shift.state === "missed" ? "text-[#A62B2B]" : "text-[#8C857D]"}>No clock-in recorded</span>}</dd>
        </dl>

        <div className={cx("mt-4 rounded-2xl border p-3.5 text-[13px]", shift.state === "missed" ? "border-[#ECCFCF] bg-[#FBF1F1] text-[#7A2222]" : "border-[#ECEBE9] bg-white text-[#68625A]")}>
          <div className={cx("mb-0.5 font-semibold", shift.state === "missed" ? "text-[#A62B2B]" : "text-[#1A1816]")}>EVV verification</div>
          {f === undefined ? "Checking…" : !f ? "This shift is no longer on the schedule." : f.visitId
            ? <>{EVV_LABEL[f.evv ?? "pending"]}{f.manual ? ", entered manually" : f.gps ? ", GPS at clock-in" : ", no GPS at clock-in"}.</>
            : shift.state === "missed" ? "No EVV clock-in was recorded for this visit. Log it manually if it happened, or move it to a new time."
            : shift.state === "upcoming" ? "Clock-in opens when the caregiver arrives." : "Nothing recorded yet."}
        </div>

        {mode === "manual" && f?.canLogManual && <ManualForm shift={shift} facts={f} onDone={() => { setMode("none"); router.refresh(); }} onCancel={() => setMode("none")} />}
        {mode === "reschedule" && <RescheduleForm shift={shift} onDone={() => { setMode("none"); onClose(); router.refresh(); }} onCancel={() => setMode("none")} />}
        {shift.state === "missed" && f?.manualBlocked && mode === "none" && <p className="mt-3 text-[12.5px] text-[#68625A]">{f.manualBlocked}</p>}
      </div>

      {mode === "none" && (
        <footer className="flex flex-wrap gap-2 border-t border-[#F2F1F0] px-5 py-4">
          {shift.state === "missed" && canManage && (
            <>
              <button type="button" disabled={!f?.canLogManual} onClick={() => setMode("manual")} className={cx(s.press, "h-9 rounded-lg bg-[#231F1D] px-3.5 text-[13.5px] font-semibold text-white hover:bg-[#352F2C] disabled:opacity-40")}>Log manual EVV</button>
              <button type="button" onClick={() => setMode("reschedule")} className={cx(s.press, "h-9 rounded-lg border border-[#ECEBE9] bg-white px-3.5 text-[13.5px] font-medium text-[#1A1816] hover:bg-[#F7F5F2]")}>Reschedule shift</button>
            </>
          )}
          {f?.visitId && shift.state === "completed" && (
            <button type="button" onClick={() => openNote(f.visitId!)} className={cx(s.press, "h-9 rounded-lg bg-[#231F1D] px-3.5 text-[13.5px] font-semibold text-white hover:bg-[#352F2C]")}>Open note</button>
          )}
          {onMore && (shift.state === "upcoming" || shift.state === "live") && (
            <button type="button" onClick={onMore} className={cx(s.press, "h-9 rounded-lg border border-[#ECEBE9] bg-white px-3.5 text-[13.5px] font-medium text-[#1A1816] hover:bg-[#F7F5F2]")}>
              {shift.state === "live" ? "Live visit options" : "Cover, swap or cancel"}
            </button>
          )}
        </footer>
      )}
    </aside>
  );
}

const dayLabel = (iso: string) => new Intl.DateTimeFormat("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

/** The manual EVV note, cut to what the visit itself needs; the full form stays at /visits/new. */
function ManualForm({ shift, facts, onDone, onCancel }: { shift: SchedShift; facts: InspectorFacts; onDone: () => void; onCancel: () => void }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(async (prev, fd) => {
    const r = await createManualNote(prev, fd);
    if (r.ok) { toast.success(r.message ?? "Manual EVV logged."); onDone(); }
    return r;
  }, {});
  const def = facts.locations[0];
  const [loc, setLoc] = useState(def?.id ?? "typed");
  const pos = facts.locations.find((l) => l.id === loc)?.posCode ?? "12";
  const err = (k: string) => state.errors?.[k] ? <p className="mt-1 text-[12px] text-[#A62B2B]">{state.errors[k]}</p> : null;
  return (
    <form action={action} className="mt-4 space-y-3 rounded-2xl border border-[#ECEBE9] p-3.5">
      <div className="text-[13.5px] font-semibold text-[#1A1816]">Log manual EVV</div>
      <input type="hidden" name="stay" value="1" />
      <input type="hidden" name="shiftId" value={shift.id} />
      <input type="hidden" name="personId" value={shift.personId} />
      <input type="hidden" name="staffId" value={shift.staffId} />
      <input type="hidden" name="serviceAgreementId" value={shift.agreementId} />
      <input type="hidden" name="date" value={shift.date} />
      <input type="hidden" name="incidentKind" value="none" />
      <input type="hidden" name="outSame" value="on" />
      <input type="hidden" name="placeOfService" value={/^\d{2}$/.test(pos ?? "") ? pos! : "12"} />
      <div className="grid grid-cols-2 gap-2">
        <label className={LABEL}>Clock in<TimeInput name="inTime" defaultValue={hhmm(shift.startMin)} className="mt-1" aria-label="Clock in" />{err("inTime")}</label>
        <label className={LABEL}>Clock out<TimeInput name="outTime" defaultValue={hhmm(shift.endMin)} className="mt-1" aria-label="Clock out" />{err("outTime")}</label>
      </div>
      <label className={LABEL}>Where
        <Select name="inLocation" value={loc} onChange={(e) => setLoc(e.target.value)} className="mt-1">
          {facts.locations.map((l) => <option key={l.id} value={l.id}>{l.label}, {l.address}</option>)}
          <option value="typed">Type an address</option>
        </Select>
        {err("inLocation")}
      </label>
      {loc === "typed" && <label className={LABEL}>Address<input name="inAddress" className={cx(FIELD, "mt-1")} placeholder="Street, city, ZIP" /></label>}
      <label className={LABEL}>Why EVV missed it
        <Select name="reasonCategory" defaultValue="" className="mt-1">
          <option value="" disabled>Choose a reason</option>
          {MANUAL_REASONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </Select>
        {err("reasonCategory")}
      </label>
      <label className={LABEL}>How the times were confirmed<textarea name="reasonDetails" rows={2} className={cx(FIELD, "mt-1")} />{err("reasonDetails")}</label>
      <label className={LABEL}>What happened during the visit<textarea name="shiftNote" rows={3} className={cx(FIELD, "mt-1")} />{err("shiftNote")}</label>
      <p className="text-[12px] text-[#68625A]">Saved with no incident reported. Both signatures stay open: the caregiver and the client sign later, as with any manual note.</p>
      {state.message && !state.ok && <p className="text-[12.5px] text-[#A62B2B]">{state.message}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={pending} className={cx(s.press, "h-9 rounded-lg bg-[#231F1D] px-3.5 text-[13.5px] font-semibold text-white hover:bg-[#352F2C] disabled:opacity-50")}>{pending ? "Saving…" : "Save manual EVV"}</button>
        <button type="button" onClick={onCancel} className="h-9 rounded-lg px-3 text-[13.5px] font-medium text-[#68625A] hover:text-[#1A1816]">Cancel</button>
      </div>
    </form>
  );
}

/** Move a missed visit to a new day and time; it becomes a scheduled shift again. */
function RescheduleForm({ shift, onDone, onCancel }: { shift: SchedShift; onDone: () => void; onCancel: () => void }) {
  const [day, setDay] = useState(shift.date);
  const [from, setFrom] = useState(hhmm(shift.startMin));
  const [to, setTo] = useState(hhmm(shift.endMin));
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const a = fromLocalInput(`${day}T${from}`);
    let b = fromLocalInput(`${day}T${to}`);
    if (b <= a) b = new Date(b.getTime() + 86_400_000);
    start(async () => {
      const r = await rescheduleShift(shift.id, a.toISOString(), b.toISOString());
      if (!r.ok) { setMsg(r.message); return; }
      toast.success(r.message, r.warning ? { description: r.warning } : undefined);
      onDone();
    });
  };
  return (
    <form onSubmit={submit} className="mt-4 space-y-3 rounded-2xl border border-[#ECEBE9] p-3.5">
      <div className="text-[13.5px] font-semibold text-[#1A1816]">Move this visit to</div>
      <label className={LABEL}>Day<DateInput value={day} onChange={(e) => setDay(e.target.value)} required className="mt-1" aria-label="New day" /></label>
      <div className="grid grid-cols-2 gap-2">
        <label className={LABEL}>Start<TimeInput value={from} onChange={(e) => setFrom(e.target.value)} className="mt-1" aria-label="New start" /></label>
        <label className={LABEL}>End<TimeInput value={to} onChange={(e) => setTo(e.target.value)} className="mt-1" aria-label="New end" /></label>
      </div>
      {msg && <p className="text-[12.5px] text-[#A62B2B]">{msg}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={pending} className={cx(s.press, "h-9 rounded-lg bg-[#231F1D] px-3.5 text-[13.5px] font-semibold text-white hover:bg-[#352F2C] disabled:opacity-50")}>{pending ? "Moving…" : "Reschedule"}</button>
        <button type="button" onClick={onCancel} className="h-9 rounded-lg px-3 text-[13.5px] font-medium text-[#68625A] hover:text-[#1A1816]">Cancel</button>
      </div>
    </form>
  );
}
