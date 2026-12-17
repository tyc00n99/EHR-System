"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Badge, cx } from "@/components/kit";
import Link from "next/link";
import { MarginSection } from "@/components/chart";
import { authorizationPace } from "@/lib/auth-pace";
import { Icon } from "@/components/icons";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { labelForCode } from "@/lib/hcpcs";
import { fmtDate, fmtDateNum, fmtMoney } from "@/lib/format";
import { createAgreement, extractAgreement, saveReviewedAgreement, updateAgreement } from "../actions";
import { AgreementEditForm } from "./agreements/[agreementId]/edit-form";
import { AgreementForm } from "./agreements/new/agreement-form";
import { AgreementArchiveButton, AgreementStatusButton } from "./agreement-status";
import { renewalDue, type RenewalInput } from "@/lib/renewal-draft";
import { RenewalDraftButton } from "./renewal-draft";
import { BridgeNotesFold, RenewalPendingBar } from "./renewal-bridge-ui";
import type { BridgeNote } from "@/lib/renewal-bridge-server";

export interface AuthorizationItem {
  id: string; agreementNumber: string; serviceCode: string; modifiers: string[]; authorizedUnits: number; unitsUsed: number;
  unitRate: string; startDate: string; endDate: string; authorizingCounty: string; status: string; documentPath: string | null; documentName: string | null;
  /** Units on booked, not-yet-worked shifts; filled on the Overview for the renewal draft. */
  scheduledUnits?: number;
  priorUnitsUsed?: number;
  /** Renewal pending with the county since this date (Dec 14, 2026); opens the bridge. */
  renewalRequestedOn?: string | null;
  /** Completed notes this authorization does not cover; filled on the Overview. */
  bridgeNotes?: BridgeNote[];
}

/** What the renewal draft needs about the client and agency (Dec 14, 2026). */
export interface RenewalContext { agency: string; client: RenewalInput["client"] }

/**
 * The Overview's authorizations card. Everything happens on this page (user, 2026-09-18): a row opens
 * the agreement in a centred window for editing, and "Add" opens the new-agreement form the same way.
 *
 * Each row (Dec 9, 2026): a thin bar of units used with a tick at today, then the units left with
 * their hours beside them in brackets (4 units = 1 hour). Only a row that will run out before its
 * end date turns red.
 */
/** 15-minute units as hours: 923 → "~231 h", 8 → "2 h". */
function fmtUnitHours(units: number) {
  const h = units / 4;
  return Number.isInteger(h) ? `${h.toLocaleString()} h` : `~${Math.round(h).toLocaleString()} h`;
}

export function AuthorizationsPanel({ personId, manage, defaultCounty, aiReady, items, today, renewal, canBill = false }: { personId: string; manage: boolean; defaultCounty: string; aiReady: boolean; items: AuthorizationItem[]; today: string; renewal?: RenewalContext; canBill?: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState<string | null>(null);
  const done = () => { setOpen(null); router.refresh(); };
  const current = items.find((a) => a.id === open);
  const ends = [...new Set(items.map((a) => a.endDate))];
  // Arriving on `#authorizations` (a Needs attention link, or a redirect after saving) scrolls here and
  // rings the card briefly. A client-side navigation does not update `:target`, so the class is set here.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const mark = () => {
      if (window.location.hash !== "#authorizations" || !box.current) return;
      box.current.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
      box.current.classList.add("is-target");
      clearTimeout(timer);
      timer = setTimeout(() => box.current?.classList.remove("is-target"), 1800);
    };
    mark();
    window.addEventListener("hashchange", mark);
    return () => { window.removeEventListener("hashchange", mark); clearTimeout(timer); };
  }, []);

  const cols = "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-5 gap-y-2 md:grid-cols-[minmax(0,1fr)_minmax(200px,320px)_170px]";
  const row = (a: AuthorizationItem) => {
    const pace = authorizationPace(a, today);
    const fill = pace.tone === "hot" || isLow(pace.unitsLeft, a.authorizedUnits) ? "bg-danger" : "bg-[#231F1D]";
    return (
      <>
        <span className="min-w-0">
          <span className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="truncate text-[14px] font-medium text-text-strong">{labelForCode(a.serviceCode, a.modifiers)}</span>
            <span className="ident text-[12px] text-muted-foreground">{a.serviceCode}{a.modifiers.length ? " " + a.modifiers.join(" ") : ""}</span>
            <PaceChip left={pace.unitsLeft} authorized={a.authorizedUnits} hot={pace.tone === "hot"} />
          </span>
          <span className="block text-[12.5px] text-muted-foreground">{/^sa\b/i.test(a.agreementNumber) ? "" : "SA "}<span className="ident">{/^sa\b/i.test(a.agreementNumber) ? a.agreementNumber : `#${a.agreementNumber}`}</span>{a.authorizingCounty ? ` · ${a.authorizingCounty} County` : ""}{ends.length > 1 ? ` · thru ${fmtDateNum(a.endDate)}` : ""}</span>
        </span>
        <span className="col-span-2 row-start-2 md:col-span-1 md:row-start-auto">
          <span className="relative block h-1.5 rounded-full bg-panel" aria-label={`${Math.round(pace.used * 100)}% of units used, ${Math.round(pace.elapsed * 100)}% of the time passed`}>
            <span className={cx("absolute inset-y-0 left-0 rounded-full", fill)} style={{ width: `${Math.min(100, pace.used * 100)}%` }} />
            {pace.elapsed > 0 && pace.elapsed < 1 && <span className="absolute -top-1 h-3.5 w-0.5 rounded-sm bg-text-strong" style={{ left: `${pace.elapsed * 100}%` }} />}
          </span>
          <span className="mt-1.5 flex justify-between text-[12.5px] tabular-nums text-muted-foreground"><span>{a.unitsUsed.toLocaleString()} of {a.authorizedUnits.toLocaleString()} used</span><span>{Math.round(pace.used * 100)}%</span></span>
        </span>
        {/* One face for every row (Dec 17, 2026): Geist with tabular figures, so "0 units (0 h)" sits over "206 units (~52 h)". */}
        <span className="col-start-2 row-start-1 whitespace-nowrap text-right text-[14px] tabular-nums md:col-start-auto md:row-start-auto md:text-left"><span className={cx("font-semibold", pace.unitsLeft <= 0 ? "text-danger" : "text-text-strong")}>{pace.unitsLeft.toLocaleString()} units</span> <span className="font-normal text-muted-foreground">({fmtUnitHours(pace.unitsLeft)})</span></span>
      </>
    );
  };
  const rowCls = cx(cols, "w-full border-t border-line-soft py-3 text-left first:border-t-0");

  return (
    <>
      {/* `#authorizations` is where Needs attention's "View authorization" lands; the ring marks it on arrival. */}
      <div ref={box} id="authorizations" tabIndex={-1} className="hash-target mb-3">
      <MarginSection label="Authorizations" action={<span className="flex gap-4">{manage && <button type="button" onClick={() => setOpen("new")} className="hover:underline">+ Add authorization</button>}<Link href={`/clients/${personId}?tab=authorizations`} className="hover:underline">All agreements →</Link></span>}>
        {items.length === 0 ? (
          <p className="py-2 text-[14px] text-muted-foreground">No active authorization. Notes cannot be recorded until one exists.</p>
        ) : (
          <div>
            <div className={cx(cols, "hidden border-b border-line pb-2 text-[12.5px] text-muted-foreground md:grid")}><span>Service</span><span>{ends.length === 1 ? `Used, through ${fmtDate(ends[0])}` : "Used"}</span><span>Units left</span></div>
            {items.map((a) => {
              const line = manage
                ? <button type="button" onClick={() => setOpen(a.id)} className={cx(rowCls, "cursor-pointer hover:bg-sidebar")}>{row(a)}</button>
                : <div className={rowCls}>{row(a)}</div>;
              // Running out early or ending within 45 days: offer the county renewal draft under the row.
              const pendingRenewal = Boolean(a.renewalRequestedOn);
              const due = manage && renewal && a.status === "active" && (pendingRenewal || renewalDue(a, today));
              const notes = a.bridgeNotes ?? [];
              return (
                <div key={a.id} className="border-t border-line-soft first:border-t-0 [&>*:first-child]:border-t-0">
                  {line}
                  {(due || notes.length > 0) && (
                    <div className="-mt-1 space-y-2 pb-3">
                      {due && (
                        <div className="flex flex-wrap items-center gap-2">
                          {/* While the county is late, the bridge says how long care can continue (Dec 14, 2026). */}
                          {pendingRenewal && <RenewalPendingBar personId={personId} agreement={a} siblings={items} today={today} onEdit={() => setOpen(a.id)} onAdd={() => setOpen("new")} />}
                          <RenewalDraftButton personId={personId} agreementId={a.id} pendingRenewal={pendingRenewal} input={{
                            agency: renewal.agency, client: renewal.client, today,
                            agreement: { agreementNumber: a.agreementNumber, serviceCode: a.serviceCode, modifiers: a.modifiers, serviceLabel: labelForCode(a.serviceCode, a.modifiers), startDate: a.startDate, endDate: a.endDate, authorizedUnits: a.authorizedUnits, unitsUsed: a.unitsUsed, scheduledUnits: a.scheduledUnits ?? 0 },
                          }} />
                        </div>
                      )}
                      {manage && <BridgeNotesFold personId={personId} notes={notes} pendingRenewal={pendingRenewal} canBill={canBill} />}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </MarginSection>
      </div>

      {/* A centred window (user, Sept 22, 2026), the service record's shape, rather than a right-hand sheet. */}
      {open && <AgreementDialog personId={personId} item={current} defaultCounty={defaultCounty} aiReady={aiReady} onClose={() => setOpen(null)} onSaved={done} />}
    </>
  );
}

/** Low at 15% left or under 4 units (one hour of service). */
const isLow = (left: number, authorized: number) => left > 0 && (left < 4 || left / Math.max(1, authorized) <= 0.15);

/** The one word that says how an authorization is doing: low, running out early, or on pace. */
function PaceChip({ left, authorized, hot }: { left: number; authorized: number; hot: boolean }) {
  if (left <= 0) return <span className="rounded-[6px] bg-danger-soft px-1.5 py-px text-[12px] font-medium text-danger">No units left</span>;
  if (isLow(left, authorized)) return <span className="rounded-[6px] bg-danger-soft px-1.5 py-px text-[12px] font-medium text-danger">Low, {left.toLocaleString()}u left</span>;
  if (hot) return <span className="rounded-[6px] bg-warn-soft px-1.5 py-px text-[12px] font-medium text-warn">Runs out early</span>;
  return <span className="text-[12px] text-muted-foreground">On pace</span>;
}

/**
 * The one authorization window: the new-agreement form when `item` is absent, otherwise the edit form
 * with status and archive. Centred over a blurred page wherever it opens — Overview rows, the Profile's
 * Authorizations cards and its Add link — so managing an authorization never leaves the record
 * (user, Sept 29, 2026).
 */
export function AgreementDialog({ personId, item: current, defaultCounty, aiReady, onClose, onSaved }: { personId: string; item?: AuthorizationItem; defaultCounty: string; aiReady: boolean; onClose: () => void; onSaved: () => void }) {
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent showCloseButton={false} overlayClassName="bg-black/20 supports-backdrop-filter:backdrop-blur-sm" className="block max-h-[calc(100vh-3rem)] w-[calc(100%-2rem)] overflow-y-auto p-0 sm:max-w-[880px]">
        <DialogTitle className="sr-only">{current ? `Agreement ${current.agreementNumber}` : "New service agreement"}</DialogTitle>
        <div className="flex items-center gap-3 border-b border-line px-6 py-4">
          <div className="min-w-0">
            <div className="text-[19px] font-semibold text-text-strong">{current ? labelForCode(current.serviceCode, current.modifiers) : "New service agreement"}</div>
            {current && (
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted-foreground">
                <span className="ident">{current.agreementNumber}</span><span>|</span>
                <span className="ident">{current.unitsUsed.toLocaleString()} of {current.authorizedUnits.toLocaleString()} units used</span><span>|</span>
                <span>{fmtDate(current.startDate)} – {fmtDate(current.endDate)}</span><span>|</span>
                <span>{fmtMoney(current.unitRate)} / unit</span>
                <Badge tone={current.status === "active" ? "ok" : current.status === "cancelled" ? "danger" : "neutral"}>{current.status}</Badge>
                {current.documentPath && <a href={`/agreements/${current.id}/document`} target="_blank" rel="noreferrer" className="text-primary hover:underline">{current.documentName ?? "Letter PDF"}</a>}
              </div>
            )}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="ml-auto flex size-8 shrink-0 items-center justify-center rounded-lg border border-line text-muted-foreground hover:bg-hover hover:text-text-strong"><Icon.plus size={17} className="rotate-45" /></button>
        </div>
        <div className="px-6 py-5">
          {current ? (
            <>
              <AgreementEditForm
                key={current.id}
                action={updateAgreement.bind(null, current.id, personId)}
                defaults={{ agreementNumber: current.agreementNumber, serviceCode: current.serviceCode, modifiers: current.modifiers, authorizedUnits: current.authorizedUnits, unitRate: current.unitRate, startDate: current.startDate, endDate: current.endDate, authorizingCounty: current.authorizingCounty, status: current.status }}
                cancelHref={`/clients/${personId}`}
                onSaved={onSaved}
                onCancel={onClose}
              />
              <div className="mt-6 flex flex-wrap items-center gap-4 border-t border-line-soft pt-4 text-[13px]">
                <span className="text-muted-foreground">Every change is kept in the history.</span>
                <span className="ml-auto flex gap-4"><AgreementStatusButton id={current.id} personId={personId} status={current.status} />{current.status !== "active" && <AgreementArchiveButton id={current.id} personId={personId} archived={false} />}</span>
              </div>
            </>
          ) : (
            <AgreementForm action={createAgreement.bind(null, personId)} extract={extractAgreement.bind(null, personId)} saveReviewed={saveReviewedAgreement.bind(null, personId)} cancelHref={`/clients/${personId}`} defaultCounty={defaultCounty} aiReady={aiReady} onSaved={onSaved} onCancel={onClose} />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Opens the authorization window in place: `item` edits that agreement, no `item` adds a new one. */
export function AuthorizationOpener({ personId, item, defaultCounty, aiReady, className, children }: { personId: string; item?: AuthorizationItem; defaultCounty: string; aiReady: boolean; className?: string; children: ReactNode }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={cx("text-left text-primary hover:underline", className)}>{children}</button>
      {open && <AgreementDialog personId={personId} item={item} defaultCounty={defaultCounty} aiReady={aiReady} onClose={() => setOpen(false)} onSaved={() => { setOpen(false); router.refresh(); }} />}
    </>
  );
}
