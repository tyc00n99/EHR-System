"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Icon } from "@/components/icons";
import { DateInput } from "@/components/date-input";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { labelForCode } from "@/lib/hcpcs";
import { renewalStanding, RENEWAL_GRACE_DAYS } from "@/lib/renewal-bridge";
import type { BridgeNote } from "@/lib/renewal-bridge-server";
import { applyRenewal, clearRenewalPending, markRenewalPending, writeOffBridgeNotes } from "./renewal-actions";

/**
 * Renewal-pending bridge on the Overview (Dec 14, 2026). Counties renew late and backdate, so an
 * agency keeps serving after an agreement ends. These controls record the request, show how long
 * the bridge has left, move the gap's notes onto the renewal when it arrives, and list the notes
 * no authorization covers for write-off or appeal.
 */

const day = (iso: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));
const short = (iso: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));

export interface BridgeAgreementLite {
  id: string; agreementNumber: string; serviceCode: string; modifiers: string[]; startDate: string; endDate: string; status: string;
  renewalRequestedOn?: string | null;
}

const sameLine = (a: BridgeAgreementLite, b: BridgeAgreementLite) =>
  a.serviceCode === b.serviceCode && [...a.modifiers].sort().join(" ") === [...b.modifiers].sort().join(" ");

const btn = "inline-flex h-7 items-center gap-1.5 rounded-full border border-line bg-card px-3 text-[12.5px] font-medium text-text-strong hover:bg-hover disabled:opacity-50";
const primary = "inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-4 text-[14px] font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50";

/** The "Mark renewal requested" form, shown inside the renewal draft window and on its own. */
export function MarkRequestedForm({ personId, agreementId, today, onDone }: { personId: string; agreementId: string; today: string; onDone?: () => void }) {
  const router = useRouter();
  const [on, setOn] = useState(today);
  const [note, setNote] = useState("");
  const [pending, start] = useTransition();
  const save = () => start(async () => {
    const r = await markRenewalPending(personId, agreementId, on, note);
    if (r.ok) { toast.success(r.message); onDone?.(); router.refresh(); } else toast.error(r.message);
  });
  return (
    <div className="rounded-[10px] border border-line px-4 py-3">
      <div className="text-[14px] font-medium text-text-strong">Sent it? Mark the renewal as requested</div>
      <p className="mt-0.5 text-[13px] text-muted-foreground">Care can then continue {RENEWAL_GRACE_DAYS} days past the end date while the county catches up. Those notes wait at billing until the renewal is entered.</p>
      <div className="mt-2.5 flex flex-wrap items-end gap-2">
        <label className="text-[12.5px] text-muted-foreground">Asked the county on
          <DateInput value={on} onChange={(e) => setOn(e.target.value)} max={today} className="mt-1 w-40" aria-label="Date the county was asked" />
        </label>
        <label className="min-w-[200px] flex-1 text-[12.5px] text-muted-foreground">Note (optional)
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="Case manager, how you sent it" className="mt-1 h-9 w-full rounded-[10px] border border-line bg-card px-3 text-[14px] text-text outline-none focus:border-primary" />
        </label>
        <button type="button" onClick={save} disabled={pending || !on} className={primary}>{pending ? "Saving…" : "Mark requested"}</button>
      </div>
    </div>
  );
}

/** Under an agreement row while its renewal is pending: how long the bridge has, and "Renewal received". */
export function RenewalPendingBar({ personId, agreement, siblings, today, onEdit, onAdd }: {
  personId: string; agreement: BridgeAgreementLite; siblings: BridgeAgreementLite[]; today: string;
  onEdit: () => void; onAdd: () => void;
}) {
  const [open, setOpen] = useState(false);
  const s = renewalStanding(agreement, today);
  if (!s.pending) return null;
  const tone = s.tone === "danger" ? "bg-danger-soft text-danger" : s.tone === "warn" ? "bg-warn-soft text-warn" : "bg-panel text-text";
  const left = s.bridgeDaysLeft! < 0 ? `bridge ended ${short(s.bridgeEnd!)}` : `care allowed through ${short(s.bridgeEnd!)}`;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[12.5px] font-medium ${tone}`}>
        Renewal pending since {short(s.requestedOn!)}, {left}{s.followUpDue ? `, ${s.daysWaiting} days waiting` : ""}
      </span>
      <button type="button" onClick={() => setOpen(true)} className={btn}><Icon.check size={13} /> Renewal received</button>
      {open && <RenewalReceivedDialog personId={personId} agreement={agreement} candidates={siblings.filter((b) => b.id !== agreement.id && b.status === "active" && sameLine(b, agreement))} onClose={() => setOpen(false)} onEdit={() => { setOpen(false); onEdit(); }} onAdd={() => { setOpen(false); onAdd(); }} />}
    </div>
  );
}

function RenewalReceivedDialog({ personId, agreement, candidates, onClose, onEdit, onAdd }: {
  personId: string; agreement: BridgeAgreementLite; candidates: BridgeAgreementLite[]; onClose: () => void; onEdit: () => void; onAdd: () => void;
}) {
  const router = useRouter();
  const [to, setTo] = useState(candidates.length === 1 ? candidates[0].id : "");
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<{ ok: boolean; message: string }>) => start(async () => {
    const r = await fn();
    if (r.ok) { toast.success(r.message); onClose(); router.refresh(); } else toast.error(r.message);
  });
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent showCloseButton={false} overlayClassName="bg-black/20 supports-backdrop-filter:backdrop-blur-sm" className="block w-[calc(100%-2rem)] p-0 sm:max-w-none md:w-[600px]">
        <DialogTitle className="sr-only">Renewal received</DialogTitle>
        <div className="flex items-center gap-3 border-b border-line px-6 py-4">
          <div className="min-w-0">
            <div className="text-[19px] font-semibold text-text-strong">Renewal received</div>
            <div className="mt-0.5 text-[13px] text-muted-foreground">{labelForCode(agreement.serviceCode, agreement.modifiers)}, SA {agreement.agreementNumber}</div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="ml-auto flex size-8 shrink-0 items-center justify-center rounded-lg border border-line text-muted-foreground hover:bg-hover hover:text-text-strong"><Icon.plus size={17} className="rotate-45" /></button>
        </div>
        <div className="space-y-4 px-6 py-5 text-[14px]">
          <div>
            <div className="font-medium text-text-strong">Did the county extend this agreement?</div>
            <p className="mt-0.5 text-[13px] text-muted-foreground">Edit its end date and units. Saving a later end date closes the renewal on its own.</p>
            <button type="button" onClick={onEdit} className={`${btn} mt-2`}>Edit this authorization</button>
          </div>
          <div className="border-t border-line-soft pt-4">
            <div className="font-medium text-text-strong">Or send a new agreement?</div>
            {candidates.length ? (
              <>
                <p className="mt-0.5 text-[13px] text-muted-foreground">The notes and booked shifts from the gap move onto it, so they bill against the backdated dates. Notes already on a claim stay put.</p>
                <div className="mt-2 space-y-1.5">
                  {candidates.map((c) => (
                    <label key={c.id} className="flex cursor-pointer items-center gap-2.5 rounded-[10px] border border-line px-3 py-2 hover:bg-hover">
                      <input type="radio" name="renewal-to" checked={to === c.id} onChange={() => setTo(c.id)} className="size-4 accent-[var(--primary)]" />
                      <span className="min-w-0">SA <span className="ident">{c.agreementNumber}</span><span className="text-muted-foreground">, {day(c.startDate)} to {day(c.endDate)}</span></span>
                    </label>
                  ))}
                </div>
                <button type="button" disabled={!to || pending} onClick={() => run(() => applyRenewal(personId, agreement.id, to))} className={`${primary} mt-3`}>{pending ? "Moving…" : "Move notes onto the renewal"}</button>
              </>
            ) : (
              <>
                <p className="mt-0.5 text-[13px] text-muted-foreground">Add it first, for the same service and modifiers. Then come back here to move the gap&apos;s notes onto it.</p>
                <button type="button" onClick={onAdd} className={`${btn} mt-2`}>+ Add authorization</button>
              </>
            )}
          </div>
          <div className="flex items-center border-t border-line-soft pt-4">
            <button type="button" disabled={pending} onClick={() => run(() => clearRenewalPending(personId, agreement.id))} className="text-[13px] text-muted-foreground hover:text-text-strong hover:underline">The request was withdrawn. Close the renewal without moving anything</button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

const REASON: Record<BridgeNote["reason"], string> = { after_end: "After the end date", before_start: "Before the start date", over_units: "Past the authorized units" };

/** Notes no authorization covers: waiting on a renewal, or ready to write off or appeal. */
export function BridgeNotesFold({ personId, notes, pendingRenewal, canBill }: { personId: string; notes: BridgeNote[]; pendingRenewal: boolean; canBill: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [confirm, setConfirm] = useState(false);
  const open = notes.filter((n) => !n.writtenOff && !n.locked);
  if (!notes.length) return null;
  const units = notes.reduce((n, v) => n + v.uncoveredUnits, 0);
  const status = (n: BridgeNote) => n.locked ? "On a claim" : n.writtenOff ? "Written off" : pendingRenewal ? "Waiting on the renewal" : "Write off or appeal";
  const writeOff = () => start(async () => {
    const r = await writeOffBridgeNotes(personId, open.map((n) => n.id));
    setConfirm(false);
    if (r.ok) { toast.success(r.message); router.refresh(); } else toast.error(r.message);
  });
  return (
    <details className="group mt-1 rounded-[10px] border border-line-soft">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-[13px] text-text">
        <Icon.chevronRight size={13} className="transition-transform group-open:rotate-90" />
        {/* One span so the flex gap cannot put a space before the separator (Dec 17, 2026). */}
        <span><span className="font-medium text-text-strong">{notes.length} note{notes.length === 1 ? "" : "s"} outside this authorization</span><span className="tabular-nums text-muted-foreground"> · {units.toLocaleString("en-US")} units</span></span>
        {!pendingRenewal && open.length > 0 && <span className="ml-auto rounded-full bg-warn-soft px-2 py-0.5 text-[12px] font-medium text-warn">Needs a decision</span>}
      </summary>
      <div className="border-t border-line-soft px-3 py-2">
        <div className="grid grid-cols-[92px_minmax(0,1fr)_70px_auto] gap-x-3 gap-y-1.5 text-[13px]">
          {notes.map((n) => (
            <div key={n.id} className="contents">
              <span className="tabular-nums text-text-strong">{short(n.date)}</span>
              <span className="min-w-0 truncate text-text">{n.caregiver}<span className="text-muted-foreground">, {REASON[n.reason]}</span></span>
              <span className="text-right tabular-nums text-text">{n.uncoveredUnits}u</span>
              <span className="text-right text-muted-foreground">{status(n)}</span>
            </div>
          ))}
        </div>
        {!pendingRenewal && canBill && open.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line-soft pt-2.5 text-[13px]">
            {confirm ? (
              <>
                <span className="text-text">Write off {open.length} note{open.length === 1 ? "" : "s"}? They stay on the record and leave the claim queue.</span>
                <button type="button" disabled={pending} onClick={writeOff} className={btn}>{pending ? "Writing off…" : "Write off"}</button>
                <button type="button" onClick={() => setConfirm(false)} className="text-muted-foreground hover:text-text-strong">Cancel</button>
              </>
            ) : (
              <>
                <span className="text-muted-foreground">No renewal covers these. Appeal with the county, or write them off.</span>
                <button type="button" onClick={() => setConfirm(true)} className={`${btn} ml-auto`}>Write off {open.length}</button>
              </>
            )}
          </div>
        )}
      </div>
    </details>
  );
}
