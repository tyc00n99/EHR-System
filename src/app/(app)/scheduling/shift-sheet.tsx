"use client";

import Link from "next/link";
import { useActionState, useMemo, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { X } from "lucide-react";
import { toast } from "sonner";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Badge, Button, Field, FormError, Select, Textarea, cx } from "@/components/kit";
import type { ActionState } from "@/lib/validation";
import { cancelShift, createShifts, markMissed, rescheduleShift, restoreShift } from "./actions";
import { fromLocalInput } from "@/lib/format";
import { DateInput } from "@/components/date-input";
import { TimeInput } from "@/components/time-input";

const fmt = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Chicago" });

function useClose(params: string[]) {
  const router = useRouter(); const pathname = usePathname(); const sp = useSearchParams();
  return () => { const n = new URLSearchParams(sp.toString()); params.forEach((p) => n.delete(p)); router.replace(n.size ? `${pathname}?${n}` : pathname, { scroll: false }); };
}

const DAYS: [number, string][] = [[0, "Sun"], [1, "Mon"], [2, "Tue"], [3, "Wed"], [4, "Thu"], [5, "Fri"], [6, "Sat"]];

export function ShiftSheet({ shift, office }: { shift: { id: string; status: string; start: string; end: string; note: string | null; seriesId: string | null; client: string; personId: string; staff: string; staffId: string; service: string; agreementNumber: string; visitId: string | null }; office: boolean }) {
  const close = useClose(["shift"]);
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<ActionState>) => start(async () => { const r = await fn(); toast[r.errors ? "error" : "success"](r.message ?? "Done"); if (!r.errors) close(); });
  const hours = ((new Date(shift.end).getTime() - new Date(shift.start).getTime()) / 3_600_000).toFixed(1);
  return (
    <Sheet open onOpenChange={(o) => { if (!o) close(); }}>
      <SheetContent side="right" className="w-full p-0 sm:max-w-md" showCloseButton={false}>
        <SheetTitle className="sr-only">Shift</SheetTitle>
        <div className="flex items-center gap-3 bg-nav px-5 py-3 text-white"><div className="min-w-0 flex-1"><div className="text-[13px] font-medium uppercase tracking-[0.08em] text-white/60">Shift</div><div className="truncate text-[15px] font-semibold">{shift.client}</div></div><button onClick={close} aria-label="Close" className="flex h-8 w-8 items-center justify-center rounded-md text-white/80 hover:bg-white/10"><X className="size-4" /></button></div>
        <div className="space-y-4 px-5 py-5 text-[13px]">
          <div className="flex flex-wrap gap-1"><Badge tone={shift.status === "completed" ? "ok" : shift.status === "cancelled" ? "neutral" : shift.status === "missed" ? "danger" : shift.status === "in_progress" ? "accent" : "accent"}>{shift.status.replace("_", " ")}</Badge>{shift.seriesId && <Badge>repeats weekly</Badge>}</div>
          <dl className="space-y-2">
            <div className="flex gap-3"><dt className="w-24 text-muted-foreground">When</dt><dd className="font-medium text-text-strong">{fmt.format(new Date(shift.start))} – {new Intl.DateTimeFormat("en-US", { timeStyle: "short", timeZone: "America/Chicago" }).format(new Date(shift.end))} <span className="font-normal text-muted-foreground">{hours} h</span></dd></div>
            <div className="flex gap-3"><dt className="w-24 text-muted-foreground">Caregiver</dt><dd><Link href={`/staff/${shift.staffId}`} className="text-primary hover:underline">{shift.staff}</Link></dd></div>
            <div className="flex gap-3"><dt className="w-24 text-muted-foreground">Client</dt><dd><Link href={`/clients/${shift.personId}`} className="text-primary hover:underline">{shift.client}</Link></dd></div>
            <div className="flex gap-3"><dt className="w-24 text-muted-foreground">Service</dt><dd>{shift.service} <span className="text-muted-foreground">SA {shift.agreementNumber}</span></dd></div>
            {shift.note && <div className="flex gap-3"><dt className="w-24 text-muted-foreground">Note</dt><dd>{shift.note}</dd></div>}
            <div className="flex gap-3"><dt className="w-24 text-muted-foreground">Visit</dt><dd>{shift.visitId ? <Link href={`/visits/${shift.visitId}`} className="text-primary hover:underline">Open the service record</Link> : <span className="text-muted-foreground">Not clocked in yet</span>}</dd></div>
          </dl>
          {office && shift.status === "scheduled" && <QuickTimes shift={shift} onDone={close} />}
          {office && shift.status === "scheduled" && (
            <div className="flex flex-wrap gap-2 border-t border-line-soft pt-4">
              <Button variant="outline" className="h-8" disabled={pending} onClick={() => { if (confirm("Cancel this shift?")) run(() => cancelShift(shift.id, "one")); }}>Cancel shift</Button>
              {shift.seriesId && <Button variant="outline" className="h-8" disabled={pending} onClick={() => { if (confirm("Cancel this and all later shifts in the series?")) run(() => cancelShift(shift.id, "series")); }}>Cancel series</Button>}
              {new Date(shift.end) < new Date() && <Button variant="danger" className="h-8" disabled={pending} onClick={() => run(() => markMissed(shift.id))}>Mark missed</Button>}
            </div>
          )}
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
  const e = state.errors ?? {};
  return (
    <Sheet open onOpenChange={(o) => { if (!o) close(); }}>
      <SheetContent side="right" className="w-full p-0 sm:max-w-md" showCloseButton={false}>
        <SheetTitle className="sr-only">New shift</SheetTitle>
        <div className="flex items-center gap-3 bg-nav px-5 py-3 text-white"><div className="flex-1 text-[15px] font-semibold">New shift</div><button onClick={close} aria-label="Close" className="flex h-8 w-8 items-center justify-center rounded-md text-white/80 hover:bg-white/10"><X className="size-4" /></button></div>
        <form action={submit} className="space-y-4 px-5 py-5">
          <FormError message={state.errors ? state.message : state.message} />
          <Field label="Client" error={e.personId}><Select name="personId" value={personId} onChange={(ev) => setPersonId(ev.target.value)}>{people.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</Select></Field>
          <Field label="Service" error={e.serviceAgreementId} hint={options.length > 1 ? "This client is authorized for more than one service. Pick the one this shift delivers." : "From the client's active authorization."}><Select name="serviceAgreementId" key={personId} defaultValue={options[0]?.id ?? ""}>{options.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</Select></Field>
          <Field label="Caregiver" error={e.staffId} hint="Must be assigned, oriented to this client, and current on compliance."><Select name="staffId" defaultValue="">{staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Date" error={e.date}><DateInput name="date" defaultValue={defaultDate} required /></Field>
            <Field label="Start" error={e.start}><TimeInput name="start" defaultValue="09:00" required /></Field>
            <Field label="End" error={e.end}><TimeInput name="end" defaultValue="12:00" required /></Field>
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
          <Field label="How many weeks" error={e.repeatWeeks} hint="Stops at the agreement end date. Skips any slot where the caregiver is already booked."><Select name="repeatWeeks" defaultValue="1">{[1, 2, 4, 8, 12, 26].map((n) => <option key={n} value={n}>{n === 1 ? "Just this week" : `${n} weeks`}</option>)}</Select></Field>
          <Field label="Note for the caregiver" error={e.note}><Textarea name="note" className="min-h-14" /></Field>
          <div className="flex gap-2"><Button type="submit" disabled={pending}>{pending ? "Scheduling…" : "Schedule"}</Button><Button type="button" variant="ghost" onClick={close}>Cancel</Button></div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
