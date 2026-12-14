"use client";

import { useActionState, useEffect, useMemo, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { X } from "lucide-react";
import { toast } from "sonner";
import { cx, Select } from "@/components/kit";
import { DateInput } from "@/components/date-input";
import { TimeInput } from "@/components/time-input";
import type { ActionState } from "@/lib/validation";
import type { GuardrailCheck } from "@/lib/shift-guardrail";
import { checkShiftDraft, createShifts } from "./actions";
import { EligibilityCard } from "./eligibility-card";
import { setDraftShift } from "./draft-store";
import { RunwayRow } from "./runway-row";
import type { Runway } from "@/lib/auth-runway";

/**
 * "Schedule shift", the drawer beside the grid (Dec 9, 2026, the user's mockup). Every change to
 * client, service, time or caregiver re-runs the 245D eligibility check; a blocker turns the
 * caregiver field red, draws the draft as Blocked in its grid cell, offers a cleared replacement
 * from the care team, and keeps Publish disabled. `createShifts` repeats the check on the server.
 */

type Result = Awaited<ReturnType<typeof checkShiftDraft>>;

const LABEL = "mb-1.5 block text-[14px] font-medium text-muted-foreground";
const shortTime = (hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); const s = `${h % 12 === 0 ? 12 : h % 12}${m ? `:${String(m).padStart(2, "0")}` : ""}`; return { s, ap: h < 12 ? "a" : "p" }; };
const range = (a: string, b: string) => { const x = shortTime(a), y = shortTime(b); return x.ap === y.ap ? `${x.s}–${y.s}${y.ap}` : `${x.s}${x.ap}–${y.s}${y.ap}`; };

export function ShiftComposer({ clients, staff, agreements, defaultDate, defaultPerson, defaultStaff, defaultStart = "08:00", defaultEnd = "12:00", today }: {
  clients: { id: string; name: string; meta: string }[];
  staff: { id: string; name: string; title: string }[];
  agreements: { id: string; personId: string; label: string; short: string }[];
  defaultDate: string; defaultPerson: string; defaultStaff: string; defaultStart?: string; defaultEnd?: string; today: string;
}) {
  const router = useRouter(); const pathname = usePathname(); const sp = useSearchParams();
  const close = () => { setDraftShift(null); const n = new URLSearchParams(sp.toString()); ["compose", "row", "with", "start", "end"].forEach((k) => n.delete(k)); router.replace(n.size ? `${pathname}?${n}` : pathname, { scroll: false }); };
  const [personId, setPersonId] = useState(defaultPerson || clients[0]?.id || "");
  const forClient = useMemo(() => agreements.filter((a) => a.personId === personId), [agreements, personId]);
  const [agreementId, setAgreementId] = useState("");
  const agreement = forClient.find((a) => a.id === agreementId) ?? forClient[0];
  const [date, setDate] = useState(defaultDate);
  const [start, setStart] = useState(defaultStart);
  const [end, setEnd] = useState(defaultEnd);
  const [staffId, setStaffId] = useState(defaultStaff);
  const [result, setResult] = useState<{ key: string; r: Result } | null>(null);
  const [checking, startCheck] = useTransition();
  const [bump, setBump] = useState(0);
  const [runway, setRunway] = useState<Runway | null>(null);
  const [overrun, setOverrun] = useState(false);
  const overrunHeld = Boolean(runway?.exceedsUnits) && !overrun;
  const key = [staffId, personId, date, start, end, bump].join("|");

  useEffect(() => {
    if (!staffId || !personId || !date || !start || !end) return;
    const t = setTimeout(() => startCheck(async () => { const r = await checkShiftDraft({ staffId, personId, date, start, end }); setResult({ key, r }); }), 150);
    return () => clearTimeout(t);
  }, [key, staffId, personId, date, start, end]);

  const current = result && result.key === key ? result.r : null;
  const blocked = Boolean(current?.blocked);
  const ready = Boolean(staffId && personId && agreement && date && start && end);
  const staffName = staff.find((s) => s.id === staffId)?.name ?? "";

  useEffect(() => {
    setDraftShift(ready ? { personId, staffId, staffName, date, time: range(start, end), blocked } : null);
  }, [ready, personId, staffId, staffName, date, start, end, blocked]);
  useEffect(() => () => setDraftShift(null), []);

  const [state, submit, pending] = useActionState(async (p: ActionState, fd: FormData) => {
    const r = await createShifts(p, fd);
    if (r.ok) { toast.success(r.message ?? "Shift published."); close(); } else if (r.message) toast.error(r.message);
    return r;
  }, {});

  const checks: GuardrailCheck[] | null = current?.checks ?? null;
  return (
    <aside className="flex w-full shrink-0 flex-col border-l border-[#e5e3df] bg-white lg:w-[420px]">
      <form action={submit} className="flex min-h-0 flex-1 flex-col">
        <input type="hidden" name="repeatWeeks" value="1" />
        <input type="hidden" name="serviceAgreementId" value={agreement?.id ?? ""} />
        <div className="flex items-center px-5 pb-3 pt-5">
          <h2 className="mr-auto text-[21px]">Schedule shift</h2>
          <button type="button" onClick={close} aria-label="Close" className="flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-hover hover:text-text-strong"><X className="size-4" /></button>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-4">
          <div>
            <span className={LABEL}>Client</span>
            <Select name="personId" value={personId} onChange={(e) => { setPersonId(e.target.value); setAgreementId(""); }}>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.name}{c.meta ? ` (${c.meta})` : ""}</option>)}
            </Select>
          </div>
          <div>
            <span className={LABEL}>Service &amp; Time</span>
            <div className="grid gap-2 rounded-[10px] border border-line bg-white p-2">
              <Select value={agreement?.id ?? ""} onChange={(e) => setAgreementId(e.target.value)} disabled={!forClient.length} className="border-0">
                {forClient.length ? forClient.map((a) => <option key={a.id} value={a.id}>{a.label}</option>) : <option value="">No active authorization</option>}
              </Select>
              <DateInput name="date" value={date} onChange={(e) => setDate(e.target.value)} />
              <div className="grid grid-cols-2 gap-2">
                <TimeInput name="start" value={start} onChange={(e) => setStart(e.target.value)} />
                <TimeInput name="end" value={end} onChange={(e) => setEnd(e.target.value)} />
              </div>
            </div>
            <RunwayRow agreementId={agreement?.id ?? ""} date={date} start={start} end={end} override={overrun} onOverrideChange={setOverrun} onRunway={setRunway} className="mt-2" />
            {state.errors?.serviceAgreementId && <p className="mt-1 text-[13px] text-danger">{state.errors.serviceAgreementId}</p>}
            {state.errors?.end && <p className="mt-1 text-[13px] text-danger">{state.errors.end}</p>}
          </div>
          <div>
            <span className={LABEL}>Caregiver</span>
            <div className={cx("relative rounded-[10px]", blocked && "[&_button]:!border-danger [&_button]:!bg-danger-soft/40 [&_button]:pr-32")}>
              <Select name="staffId" value={staffId} onChange={(e) => setStaffId(e.target.value)}>
                <option value="">Choose a caregiver</option>
                {staff.map((s) => <option key={s.id} value={s.id}>{s.name}{s.title ? `, ${s.title}` : ""}</option>)}
              </Select>
              {blocked && <span className="pointer-events-none absolute right-11 top-1/2 -translate-y-1/2 text-[14px] font-medium text-danger">Not eligible</span>}
            </div>
            {state.errors?.staffId && <p className="mt-1 text-[13px] text-danger">{state.errors.staffId}</p>}
          </div>
          <EligibilityCard checks={staffId ? checks : null} staffId={staffId} personId={personId} loading={checking} today={today} onRecorded={() => setBump((n) => n + 1)} />
          <div>
            <span className={LABEL}>Note for the caregiver</span>
            <textarea name="note" rows={2} className="w-full rounded-[10px] border border-line bg-white px-3 py-2 text-[14.5px] outline-none focus:border-primary" />
          </div>
        </div>
        <div className="space-y-2 border-t border-line-soft px-5 py-4">
          {current?.suggestion && (blocked || current.pending) && (
            <button type="button" onClick={() => setStaffId(current.suggestion!.staffId)} className="flex h-11 w-full items-center justify-center rounded-lg border border-primary bg-white text-[15px] font-medium text-primary hover:bg-primary-soft">
              Switch to {current.suggestion.name} (Cleared, {current.suggestion.hours}h/{current.suggestion.cap}h)
            </button>
          )}
          {blocked && !current?.suggestion && <p className="text-[13.5px] text-muted-foreground">No one else on this client&apos;s care team is cleared for this time.</p>}
          <button type="submit" disabled={!ready || pending || blocked || checking || !current || overrunHeld} className="flex h-11 w-full items-center justify-center rounded-lg bg-text-strong text-[15px] font-medium text-white hover:bg-text-strong/90 disabled:bg-gray-400 disabled:text-white/90">
            {pending ? "Publishing" : blocked ? "Publish shift (resolve blocker)" : overrunHeld ? "Publish shift (over authorization)" : "Publish shift"}
          </button>
        </div>
      </form>
    </aside>
  );
}
