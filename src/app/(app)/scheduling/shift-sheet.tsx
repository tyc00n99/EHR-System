"use client";

import Link from "next/link";
import { useActionState, useMemo, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { X } from "lucide-react";
import { toast } from "sonner";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Button, Field, FormError, Select, Textarea, cx } from "@/components/kit";
import type { ActionState } from "@/lib/validation";
import { RunwayRow } from "./runway-row";
import { broadcastOpenShift, cancelShift, createShifts, markMissed, rescheduleShift, restoreShift } from "./actions";
import s from "./schedule.module.css";
import { fromLocalInput } from "@/lib/format";
import { DateInput } from "@/components/date-input";
import { TimeInput } from "@/components/time-input";


function useClose(params: string[]) {
  const router = useRouter(); const pathname = usePathname(); const sp = useSearchParams();
  return () => { const n = new URLSearchParams(sp.toString()); params.forEach((p) => n.delete(p)); router.replace(n.size ? `${pathname}?${n}` : pathname, { scroll: false }); };
}

const DAYS: [number, string][] = [[0, "Sun"], [1, "Mon"], [2, "Tue"], [3, "Wed"], [4, "Thu"], [5, "Fri"], [6, "Sat"]];

type SheetShift = {
  id: string; status: string; start: string; end: string; note: string | null; seriesId: string | null;
  client: string; personId: string; staff: string; staffId: string; service: string; agreementNumber: string; visitId: string | null;
  code: string; units: number; driveMins: number | null; future: boolean;
};

const timeOnly = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" });
const dayOnly = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "America/Chicago" });
/** "12:30–3:30 PM": the end carries the meridiem, the start only when it differs; whole hours drop ":00". */
function span(a: Date, b: Date) {
  const pa = timeOnly.formatToParts(a), pb = timeOnly.formatToParts(b);
  const part = (p: Intl.DateTimeFormatPart[], k: string) => p.find((x) => x.type === k)?.value ?? "";
  const clock = (p: Intl.DateTimeFormatPart[]) => `${part(p, "hour")}${part(p, "minute") === "00" ? "" : `:${part(p, "minute")}`}`;
  const ma = part(pa, "dayPeriod"), mb = part(pb, "dayPeriod");
  return ma === mb ? `${clock(pa)}–${clock(pb)} ${mb}` : `${clock(pa)} ${ma}–${clock(pb)} ${mb}`;
}

const STATUS: Record<string, { label: string; tone?: "warn" | "muted" }> = {
  scheduled: { label: "Scheduled" }, in_progress: { label: "Live now" }, completed: { label: "Done", tone: "muted" },
  cancelled: { label: "Cancelled", tone: "muted" }, missed: { label: "Missed", tone: "warn" },
};

/**
 * The shift drawer (Dec 14, 2026, Option 1W, Tycoon's reference 03). A white header with an
 * uppercase eyebrow, the client's name and a bordered close button; status and drive chips; one
 * facts card; then the actions. Cancelling asks inline, inside the drawer, never with the
 * browser's confirm(). The drawer slides on the iOS curve and can be interrupted mid-slide.
 */
export function ShiftSheet({ shift, office }: { shift: SheetShift; office: boolean }) {
  const close = useClose(["shift"]);
  const router = useRouter();
  const [pending, start] = useTransition();
  const [confirm, setConfirm] = useState<null | "one" | "series">(null);
  const run = (fn: () => Promise<ActionState>) => start(async () => { const r = await fn(); toast[r.errors ? "error" : "success"](r.message ?? "Done"); if (!r.errors) close(); });
  const offer = () => start(async () => {
    const r = await broadcastOpenShift(shift.id);
    (r.ok ? toast.success : toast.error)(r.message);
    if (r.ok) router.refresh();
  });
  const startAt = new Date(shift.start), endAt = new Date(shift.end);
  const hours = ((endAt.getTime() - startAt.getTime()) / 3_600_000).toFixed(1);
  const st = STATUS[shift.status] ?? { label: shift.status.replace("_", " ") };
  const eyebrow = shift.status === "completed" ? "Completed visit" : shift.status === "in_progress" ? "Live visit" : shift.status === "cancelled" ? "Cancelled visit" : shift.status === "missed" ? "Missed visit" : "Scheduled visit";
  return (
    <Sheet open onOpenChange={(o) => { if (!o) close(); }}>
      <SheetContent side="right" className={cx(s.drawer, "w-full gap-0 bg-white p-0 data-[side=right]:sm:max-w-[440px]")} showCloseButton={false}>
        <SheetTitle className="sr-only">{eyebrow}, {shift.client}</SheetTitle>
        <div className={s.drawerHead}>
          <div className="min-w-0 flex-1">
            <div className={s.eyebrow}>{eyebrow}</div>
            <div className={cx(s.drawerTitle, "truncate")}>{shift.client}</div>
          </div>
          <button type="button" onClick={close} aria-label="Close" className={cx(s.press, s.closeBtn)}><X className="size-[18px]" /></button>
        </div>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5 text-[14px]">
          <div className="flex flex-wrap gap-2">
            <span className={cx(s.chip, s.chipStatus)} data-tone={st.tone}>{st.label}</span>
            {shift.driveMins != null && <span className={s.chip}>{shift.driveMins} min drive from previous</span>}
            {shift.seriesId && <span className={s.chip}>Repeats weekly</span>}
          </div>
          <dl className={s.facts}>
            <div className={s.fact}><dt>Date</dt><dd>{dayOnly.format(startAt)}</dd></div>
            <div className={s.fact}><dt>Time</dt><dd className="font-semibold">{span(startAt, endAt)} <span className="font-normal text-[#68625a]">({hours} h)</span></dd></div>
            <div className={s.fact}><dt>Caregiver</dt><dd><Link href={`/staff/${shift.staffId}`} className={s.factLink}>{shift.staff}</Link></dd></div>
            <div className={s.fact}><dt>Client</dt><dd><Link href={`/clients/${shift.personId}`} className={s.factLink}>{shift.client}</Link></dd></div>
            <div className={s.fact}><dt>Service</dt><dd>{shift.service}</dd></div>
            <div className={s.fact}><dt>Code and units</dt><dd><span className="font-[family-name:var(--font-plex-mono)]">{shift.code}</span>, {shift.units} units</dd></div>
            <div className={s.fact}><dt>Authorization</dt><dd>{/^SA\b/i.test(shift.agreementNumber) ? "" : "SA "}<span className="font-[family-name:var(--font-plex-mono)]">{shift.agreementNumber}</span></dd></div>
            {shift.note && <div className={s.fact}><dt>Note</dt><dd className="max-w-[240px] whitespace-pre-line">{shift.note}</dd></div>}
            <div className={s.fact}><dt>Visit</dt><dd>{shift.visitId ? <Link href={`/visits/${shift.visitId}`} className={s.factLink}>Open the service record</Link> : <span className="text-[#68625a]">Not clocked in yet</span>}</dd></div>
          </dl>
          {office && shift.status === "scheduled" && (
            <div className="space-y-3 border-t border-[#e5e3df] pt-5">
              {confirm ? (
                <div className={s.confirm} role="alertdialog" aria-labelledby="cancel-q" aria-describedby="cancel-d">
                  <div id="cancel-q" className={s.confirmTitle}>{confirm === "series" ? "Cancel this and every later visit in the series?" : "Cancel this visit?"}</div>
                  <p id="cancel-d" className={s.confirmBody}>It stays on the schedule in red and can be rebooked. Nothing is deleted.</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" autoFocus disabled={pending} onClick={() => run(() => cancelShift(shift.id, confirm))} className={cx(s.press, s.btnDanger)}>{pending ? "Cancelling" : confirm === "series" ? "Cancel series" : "Cancel visit"}</button>
                    <button type="button" disabled={pending} onClick={() => setConfirm(null)} className={cx(s.press, s.btnLine, "!h-9")}>Keep it</button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <button type="button" disabled={pending} onClick={() => setConfirm("one")} className={cx(s.press, s.btnLine)}>Cancel shift</button>
                  {shift.seriesId && <button type="button" disabled={pending} onClick={() => setConfirm("series")} className={cx(s.press, s.btnLine)}>Cancel series</button>}
                  {shift.future && <button type="button" disabled={pending} onClick={offer} className={cx(s.press, s.btnLine)}>Offer to another caregiver</button>}
                  {endAt < new Date() && <button type="button" disabled={pending} onClick={() => run(() => markMissed(shift.id))} className={cx(s.press, s.btnLine, "!text-[#a62b2b]")}>Mark missed</button>}
                </div>
              )}
            </div>
          )}
          {office && shift.status === "scheduled" && <QuickTimes shift={shift} onDone={close} />}
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** Quick Edit's times (Dec 12, 2026): the same server check as drag-to-reschedule, with Undo. */
function QuickTimes({ shift, onDone }: { shift: { id: string; start: string; end: string }; onDone: () => void }) {
  const router = useRouter();
  const local = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso)).replace(", ", "T");
  const [date, setDate] = useState(local(shift.start).slice(0, 10));
  const [from, setFrom] = useState(local(shift.start).slice(11, 16));
  const [to, setTo] = useState(local(shift.end).slice(11, 16));
  const [pending, start] = useTransition();
  const save = () => start(async () => {
    const a = fromLocalInput(`${date}T${from}`);
    let b = fromLocalInput(`${date}T${to}`);
    if (b <= a) b = new Date(b.getTime() + 86_400_000);
    const r = await rescheduleShift(shift.id, a.toISOString(), b.toISOString());
    if (!r.ok) { toast.error(r.message); return; }
    const undo = r.undo;
    toast.success(r.message, undo ? { action: { label: "Undo", onClick: () => { void restoreShift(undo).then((u) => { (u.ok ? toast.success : toast.error)(u.message); router.refresh(); }); } } } : undefined);
    router.refresh();
    onDone();
  });
  return (
    <div className="space-y-2 border-t border-line-soft pt-4">
      <div className="text-[13px] font-medium text-text">Change the time</div>
      <div className="grid grid-cols-3 gap-2">
        <DateInput name="qdate" value={date} onChange={(e) => setDate(e.target.value)} />
        <TimeInput name="qstart" value={from} onChange={(e) => setFrom(e.target.value)} />
        <TimeInput name="qend" value={to} onChange={(e) => setTo(e.target.value)} />
      </div>
      <Button className="h-8" disabled={pending} onClick={save}>{pending ? "Saving…" : "Save time"}</Button>
    </div>
  );
}

export function NewShiftSheet({ defaultDate, staff, agreements }: { defaultDate: string; staff: { id: string; name: string }[]; agreements: { id: string; personId: string; personName: string; label: string }[] }) {
  const close = useClose(["new", "date"]);
  const [state, submit, pending] = useActionState(async (p: ActionState, fd: FormData) => { const r = await createShifts(p, fd); if (r.message && !r.errors) { toast.success(r.message); close(); } return r; }, {});
  const people = useMemo(() => Array.from(new Map(agreements.map((a) => [a.personId, a.personName])).entries()), [agreements]);
  const [personId, setPersonId] = useState(people[0]?.[0] ?? "");
  const [weekdays, setWeekdays] = useState<number[]>([]);
  const options = agreements.filter((a) => a.personId === personId);
  const [agreementId, setAgreementId] = useState("");
  const agreement = options.find((a) => a.id === agreementId) ?? options[0];
  const [date, setDate] = useState(defaultDate);
  const [from, setFrom] = useState("09:00");
  const [to, setTo] = useState("12:00");
  const [weeks, setWeeks] = useState("1");
  const e = state.errors ?? {};
  return (
    <Sheet open onOpenChange={(o) => { if (!o) close(); }}>
      <SheetContent side="right" className={cx(s.drawer, "w-full gap-0 bg-white p-0 data-[side=right]:sm:max-w-[440px]")} showCloseButton={false}>
        <SheetTitle className="sr-only">New shift</SheetTitle>
        <div className={s.drawerHead}>
          <div className="min-w-0 flex-1"><div className={s.eyebrow}>Schedule</div><div className={s.drawerTitle}>New shift</div></div>
          <button type="button" onClick={close} aria-label="Close" className={cx(s.press, s.closeBtn)}><X className="size-[18px]" /></button>
        </div>
        <form action={submit} className="space-y-4 px-5 py-5">
          <FormError message={state.errors ? state.message : state.message} />
          <Field label="Client" error={e.personId}><Select name="personId" value={personId} onChange={(ev) => { setPersonId(ev.target.value); setAgreementId(""); }}>{people.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</Select></Field>
          <Field label="Service" error={e.serviceAgreementId} hint={options.length > 1 ? "This client is authorized for more than one service. Pick the one this shift delivers." : "From the client's active authorization."}><Select name="serviceAgreementId" value={agreement?.id ?? ""} onChange={(ev) => setAgreementId(ev.target.value)}>{options.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</Select></Field>
          <Field label="Caregiver" error={e.staffId} hint="Must be assigned, oriented to this client, and current on compliance."><Select name="staffId" defaultValue="">{staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Date" error={e.date}><DateInput name="date" value={date} onChange={(ev) => setDate(ev.target.value)} required /></Field>
            <Field label="Start" error={e.start}><TimeInput name="start" value={from} onChange={(ev) => setFrom(ev.target.value)} required /></Field>
            <Field label="End" error={e.end}><TimeInput name="end" value={to} onChange={(ev) => setTo(ev.target.value)} required /></Field>
          </div>
          <div>
            <span className="mb-1.5 block text-[13px] font-medium text-text">Days of the week</span>
            <div className="flex flex-wrap gap-1.5">
              {DAYS.map(([n, label]) => {
                const on = weekdays.includes(n);
                return (
                  <label key={n} className={cx("cursor-pointer select-none rounded-full border px-3 py-1.5 text-[13px] font-medium", on ? "border-primary bg-primary-soft text-primary" : "border-line bg-page text-text hover:bg-hover")}>
                    <input type="checkbox" name="weekdays[]" value={n} checked={on} onChange={() => setWeekdays((cur) => (cur.includes(n) ? cur.filter((x) => x !== n) : [...cur, n]))} className="sr-only" />
                    {label}
                  </label>
                );
              })}
            </div>
            <p className="mt-1.5 text-[13px] text-muted-foreground">{weekdays.length === 0 ? "Leave these clear to use the day of the date above." : `Every ${[...weekdays].sort((a, b) => a - b).map((n) => DAYS[n][1]).join(", ")}, for the number of weeks below.`}</p>
          </div>
          <Field label="How many weeks" error={e.repeatWeeks} hint="Stops at the agreement end date. Skips any slot where the caregiver is already booked."><Select name="repeatWeeks" value={weeks} onChange={(ev) => setWeeks(ev.target.value)}>{[1, 2, 4, 8, 12, 26].map((n) => <option key={n} value={n}>{n === 1 ? "Just this week" : `${n} weeks`}</option>)}</Select></Field>
          <RunwayRow agreementId={agreement?.id ?? ""} date={date} start={from} end={to} repeatWeeks={Number(weeks)} weekdays={weekdays} />
          <Field label="Note for the caregiver" error={e.note}><Textarea name="note" className="min-h-14" /></Field>
          <div className="flex gap-2"><Button type="submit" disabled={pending}>{pending ? "Scheduling…" : "Schedule"}</Button><Button type="button" variant="ghost" onClick={close}>Cancel</Button></div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
