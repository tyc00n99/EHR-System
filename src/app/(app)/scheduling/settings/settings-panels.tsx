"use client";

import { useActionState, useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { Icon } from "@/components/icons";
import { cx, Select } from "@/components/kit";
import { serviceColor } from "@/components/chart";
import { saveCalendarSettings, saveCancellationReason, setCancellationReasonActive, setOrientationBlocks } from "../actions";

const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const SOFT = "bg-[#F6F6F7]";
const hourLabel = (h: number) => (h === 24 ? "Midnight" : `${h % 12 === 0 ? 12 : h % 12}:00 ${h < 12 ? "AM" : "PM"}`);

/** One group of the sheet: title and a line of explanation on the left, the controls on the right. */
export function SettingsRow({ title, hint, last, children }: { title: string; hint: string; last?: boolean; children: React.ReactNode }) {
  return (
    <section className={cx("grid gap-4 py-6 md:grid-cols-[300px_minmax(0,1fr)]", !last && "border-b border-line-soft")}>
      <div>
        <div className="text-[16.5px] font-semibold text-text-strong">{title}</div>
        <p className="mt-1 text-[14.5px] text-muted-foreground">{hint}</p>
      </div>
      <div>{children}</div>
    </section>
  );
}

export function CalendarSettings({ startHour, endHour, days, defaultView }: { startHour: number; endHour: number; days: number[]; defaultView: "daily" | "weekly" | "monthly" }) {
  const [state, action] = useActionState(saveCalendarSettings, {});
  const [on, setOn] = useState<number[]>(days);

  useEffect(() => {
    if (!state.message) return;
    if (state.ok) toast.success(state.message);
    else toast.error(state.message);
  }, [state]);

  return (
    <form id="calendar-settings" action={action} className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2.5">
        <label className="sr-only" htmlFor="from-hour">Start</label>
        <Select id="from-hour" name="scheduleStartHour" defaultValue={startHour} className="w-[170px]">
          {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>Start: {hourLabel(h)}</option>)}
        </Select>
        <label className="sr-only" htmlFor="to-hour">End</label>
        <Select id="to-hour" name="scheduleEndHour" defaultValue={endHour} className="w-[170px]">
          {Array.from({ length: 25 }, (_, h) => <option key={h} value={h}>End: {hourLabel(h)}</option>)}
        </Select>
      </div>
      {state.errors?.scheduleEndHour && <p className="-mt-2 text-[13px] text-danger">{state.errors.scheduleEndHour}</p>}

      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Days shown">
        {DOW.map((d, i) => {
          const set = on.includes(i);
          return (
            <button
              key={d}
              type="button"
              aria-pressed={set}
              onClick={() => setOn((v) => (set ? v.filter((x) => x !== i) : [...v, i]))}
              className={cx("h-10 rounded-lg px-3.5 text-[14.5px] font-medium transition-colors", set ? "bg-primary-soft text-primary" : cx(SOFT, "text-hint line-through"))}
            >
              {d}
            </button>
          );
        })}
      </div>
      {on.map((d) => <input key={d} type="hidden" name="days[]" value={d} />)}
      {state.errors?.days && <p className="-mt-2 text-[13px] text-danger">{state.errors.days}</p>}

      {/* The default view is chosen from the schedule's own Day / Week / Month switch; it rides along unchanged. */}
      <input type="hidden" name="defaultView" value={defaultView} />
    </form>
  );
}

export function CancellationReasons({ reasons }: { reasons: { id: string; label: string; active: boolean }[] }) {
  const [state, action, pending] = useActionState(saveCancellationReason, {});
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [switching, startSwitch] = useTransition();

  useEffect(() => {
    if (!state.message) return;
    if (state.ok) toast.success(state.message);
    else toast.error(state.message);
  }, [state]);

  const close = () => { setEditing(null); setAdding(false); };

  const active = reasons.filter((r) => r.active);
  const retired = reasons.filter((r) => !r.active);
  const toggle = (r: { id: string; label: string; active: boolean }) => startSwitch(async () => { const res = await setCancellationReasonActive(r.id, !r.active); if (res.message) toast.message(res.message); });

  return (
    <div>
      {/* Removable chips (Dec 9, 2026 mockup). The × retires a reason rather than deleting it, so a
          shift already cancelled for that reason still reads back; retired ones can be restored. */}
      <ul className="flex flex-wrap gap-2" aria-label="Cancellation reasons">
        {active.map((r) => (
          <li key={r.id} className={cx("flex h-10 items-center gap-1 rounded-lg pl-3.5 pr-1.5", SOFT)}>
            {editing === r.id ? (
              <form action={action} onSubmit={close} className="flex items-center gap-1.5">
                <input type="hidden" name="id" value={r.id} />
                <input name="label" defaultValue={r.label} autoFocus aria-label="Reason" className="h-8 w-48 rounded-md border border-line bg-card px-2 text-[14.5px] outline-none focus:border-primary" onKeyDown={(ev) => { if (ev.key === "Escape") setEditing(null); }} />
                <button disabled={pending} className="h-8 rounded-md bg-primary px-2.5 text-[13.5px] font-medium text-primary-foreground">Save</button>
              </form>
            ) : (
              <>
                <button type="button" onClick={() => setEditing(r.id)} title="Rename" className="text-[15px] text-text-strong">{r.label}</button>
                <button type="button" disabled={switching} onClick={() => toggle(r)} aria-label={`Remove ${r.label}`} className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-hover hover:text-text-strong disabled:opacity-60">×</button>
              </>
            )}
          </li>
        ))}
        {active.length === 0 && !adding && <li className="text-[14.5px] text-muted-foreground">No reasons yet. Add one so a cancelled shift says why.</li>}
        {adding && (
          <li className="flex h-10 items-center rounded-lg border border-primary px-1.5">
            <form action={action} onSubmit={close} className="flex items-center gap-1.5">
              <input name="label" placeholder="Reason" autoFocus aria-label="New cancellation reason" className="h-8 w-56 bg-transparent px-2 text-[14.5px] outline-none" onKeyDown={(ev) => { if (ev.key === "Escape") setAdding(false); }} />
              <button disabled={pending} className="h-8 rounded-md bg-primary px-2.5 text-[13.5px] font-medium text-primary-foreground">Add</button>
              <button type="button" onClick={() => setAdding(false)} className="h-8 px-2 text-[13.5px] text-muted-foreground hover:text-text-strong">Cancel</button>
            </form>
          </li>
        )}
      </ul>
      {!adding && (
        <button type="button" onClick={() => setAdding(true)} className="mt-3 flex items-center gap-1 text-[14.5px] font-medium text-primary hover:underline">
          <Icon.plus size={14} />Add cancellation reason
        </button>
      )}
      {retired.length > 0 && (
        <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13.5px] text-muted-foreground">
          Removed:
          {retired.map((r) => <button key={r.id} type="button" disabled={switching} onClick={() => toggle(r)} title="Restore" className="underline-offset-2 hover:text-text-strong hover:underline">{r.label}</button>)}
        </p>
      )}
    </div>
  );
}

export function EventTypes({ services }: { services: { code: string; key: string; label: string; clients: number; color?: string }[] }) {
  if (services.length === 0) return <p className="text-[14.5px] text-muted-foreground">No active service agreements yet. Event types appear here once a client has one.</p>;
  return (
    <ul className="grid gap-1.5">
      {services.map((s) => (
        <li key={s.key} className={cx("flex items-center gap-3 rounded-lg px-4 py-3", SOFT)}>
          <span aria-hidden className="size-3 shrink-0 rounded-full" style={{ background: s.color ?? serviceColor(s.key) }} />
          <span className="text-[15px] font-semibold text-text-strong">{s.label}</span>
          <span className="font-[family-name:var(--font-plex-mono)] text-[14px] text-muted-foreground">{s.key}</span>
          <span className="ml-auto text-[14px] text-muted-foreground">{s.clients} active client{s.clients === 1 ? "" : "s"}</span>
        </li>
      ))}
    </ul>
  );
}

/** Whether a caregiver with no orientation to the client can still be published (shows Pending). */
export function OrientationSetting({ blocks }: { blocks: boolean }) {
  const [on, setOn] = useState(blocks);
  const [pending, start] = useTransition();
  return (
    <div className={cx("flex items-center gap-3 rounded-lg px-3.5 py-3", SOFT)}>
      <div className="min-w-0 flex-1">
        <div className="text-[15px] text-text-strong">Missing client orientation blocks publishing</div>
        <div className="text-[13.5px] text-muted-foreground">{on ? "A caregiver must be oriented to the client before a shift can publish." : "The check shows as Pending and the shift publishes. Record the orientation before the visit."}</div>
      </div>
      <button
        type="button" role="switch" aria-checked={on} aria-label="Missing client orientation blocks publishing" disabled={pending}
        onClick={() => start(async () => { const next = !on; setOn(next); const r = await setOrientationBlocks(next); toast.message(r.message); })}
        className={cx("relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-60", on ? "bg-primary" : "bg-gray-300")}
      >
        <span className={cx("absolute top-0.5 size-5 rounded-full bg-white shadow transition-transform duration-150", on ? "left-0.5 translate-x-5" : "left-0.5")} />
      </button>
    </div>
  );
}
