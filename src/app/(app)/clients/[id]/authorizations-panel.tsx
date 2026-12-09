"use client";

import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Badge, cx } from "@/components/kit";
import Link from "next/link";
import { InfoTip } from "../../evv/info-tip";
import { MarginSection } from "@/components/chart";
import { authorizationPace } from "@/lib/auth-pace";
import { Icon } from "@/components/icons";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { labelForCode } from "@/lib/hcpcs";
import { fmtDate, fmtDateNum, fmtMoney } from "@/lib/format";
import { createAgreement, extractAgreement, updateAgreement } from "../actions";
import { AgreementEditForm } from "./agreements/[agreementId]/edit-form";
import { AgreementForm } from "./agreements/new/agreement-form";
import { AgreementArchiveButton, AgreementStatusButton } from "./agreement-status";

export interface AuthorizationItem {
  id: string; agreementNumber: string; serviceCode: string; modifiers: string[]; authorizedUnits: number; unitsUsed: number;
  unitRate: string; startDate: string; endDate: string; authorizingCounty: string; status: string; documentPath: string | null; documentName: string | null;
}

/**
 * The Overview's authorizations card. Everything happens on this page (user, 2026-09-18): a row opens
 * the agreement in a centred window for editing, and "Add" opens the new-agreement form the same way.
 *
 * Each row says whether the hours will last (Dec 9, 2026): a thin bar of units used with a tick at
 * today, the hours left, and a pace label. Only a row that will run out before its end date turns
 * red; hours going unused are said in grey (user, Dec 9: "I don't want too much colors").
 */
export function AuthorizationsPanel({ personId, manage, defaultCounty, aiReady, items, today }: { personId: string; manage: boolean; defaultCounty: string; aiReady: boolean; items: AuthorizationItem[]; today: string }) {
  const router = useRouter();
  const [open, setOpen] = useState<string | null>(null);
  const done = () => { setOpen(null); router.refresh(); };
  const current = items.find((a) => a.id === open);
  const ends = [...new Set(items.map((a) => a.endDate))];

  const cols = "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-5 gap-y-2 md:grid-cols-[minmax(0,1fr)_minmax(160px,240px)_110px_175px]";
  const row = (a: AuthorizationItem) => {
    const pace = authorizationPace(a, today);
    const fill = pace.tone === "hot" ? "bg-danger" : "bg-primary";
    return (
      <>
        <span className="min-w-0">
          <span className="block truncate text-[14px] font-medium text-text-strong">{labelForCode(a.serviceCode, a.modifiers)}</span>
          <span className="ident block text-[12.5px] text-muted-foreground">{a.serviceCode}{a.modifiers.length ? " " + a.modifiers.join(" ") : ""}{ends.length > 1 ? ` · through ${fmtDateNum(a.endDate)}` : ""}</span>
        </span>
        <span className="col-span-2 row-start-2 md:col-span-1 md:row-start-auto">
          <span className="relative block h-1.5 rounded-full bg-panel" aria-label={`${Math.round(pace.used * 100)}% of units used, ${Math.round(pace.elapsed * 100)}% of the time passed`}>
            <span className={cx("absolute inset-y-0 left-0 rounded-full", fill)} style={{ width: `${Math.min(100, pace.used * 100)}%` }} />
            {pace.elapsed > 0 && pace.elapsed < 1 && <span className="absolute -top-1 h-3.5 w-0.5 rounded-sm bg-text-strong" style={{ left: `${pace.elapsed * 100}%` }} />}
          </span>
          <span className="ident mt-1.5 flex justify-between text-[12.5px] text-muted-foreground"><span>{a.unitsUsed.toLocaleString()} of {a.authorizedUnits.toLocaleString()} used</span><span>{Math.round(pace.used * 100)}%</span></span>
        </span>
        <span className="ident hidden text-[14px] font-medium text-text-strong md:block">{pace.unitsLeft.toLocaleString()} units</span>
        <span className={cx("col-start-2 row-start-1 text-right text-[13.5px] font-medium md:col-start-auto md:row-start-auto", pace.tone === "hot" ? "text-danger" : pace.tone === "ok" ? "text-ok" : pace.tone === "low" ? "text-warn" : "text-muted-foreground")}>{pace.label}</span>
      </>
    );
  };
  const rowCls = cx(cols, "w-full border-t border-line-soft py-3 text-left first:border-t-0");

  return (
    <>
      <MarginSection label="Authorizations" action={manage && <span className="flex gap-4"><button type="button" onClick={() => setOpen("new")} className="hover:underline">+ Add</button><Link href={`/clients/${personId}?tab=profile&section=authorizations`} className="hover:underline">Manage →</Link></span>}>
        {items.length === 0 ? (
          <p className="py-2 text-[14px] text-muted-foreground">No active authorization. Notes cannot be recorded until one exists.</p>
        ) : (
          <div>
            <div className={cx(cols, "hidden border-b border-line pb-2 text-[12.5px] text-muted-foreground md:grid")}><span>Service</span><span>{ends.length === 1 ? `Used · through ${fmtDate(ends[0])}` : "Used"}</span><span>Units left</span><span className="flex items-center justify-end gap-1">At this pace<InfoTip label="What at this pace means" text="Where this authorization ends up if units keep being used at the same daily rate as so far. On pace: it lasts to the end date. Runs out: the units are gone before the end date, so ask the county for more. Units unused: units that will be left over when it ends. The black tick on the bar marks how much of the time has passed." /></span></div>
            {items.map((a) => manage
              ? <button key={a.id} type="button" onClick={() => setOpen(a.id)} className={cx(rowCls, "cursor-pointer hover:bg-sidebar")}>{row(a)}</button>
              : <div key={a.id} className={rowCls}>{row(a)}</div>)}
          </div>
        )}
      </MarginSection>

      {/* A centred window (user, Sept 22, 2026), the service record's shape, rather than a right-hand sheet. */}
      {open && <AgreementDialog personId={personId} item={current} defaultCounty={defaultCounty} aiReady={aiReady} onClose={() => setOpen(null)} onSaved={done} />}
    </>
  );
}

/**
 * The one authorization window: the new-agreement form when `item` is absent, otherwise the edit form
 * with status and archive. Centred over a blurred page wherever it opens — Overview rows, the Profile's
 * Authorizations cards and its Add link — so managing an authorization never leaves the record
 * (user, Sept 29, 2026).
 */
function AgreementDialog({ personId, item: current, defaultCounty, aiReady, onClose, onSaved }: { personId: string; item?: AuthorizationItem; defaultCounty: string; aiReady: boolean; onClose: () => void; onSaved: () => void }) {
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent showCloseButton={false} overlayClassName="bg-black/20 supports-backdrop-filter:backdrop-blur-sm" className="block max-h-[calc(100vh-3rem)] w-[calc(100%-2rem)] overflow-y-auto p-0 sm:max-w-[880px]">
        <DialogTitle className="sr-only">{current ? `Agreement ${current.agreementNumber}` : "New service agreement"}</DialogTitle>
        <div className="flex items-center gap-3 border-b border-line px-6 py-4">
          <div className="min-w-0">
            <div className="text-[19px] font-semibold text-text-strong">{current ? labelForCode(current.serviceCode, current.modifiers) : "New service agreement"}</div>
            {current && (
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted-foreground">
                <span className="ident">{current.agreementNumber}</span><span>·</span>
                <span className="ident">{current.unitsUsed.toLocaleString()} of {current.authorizedUnits.toLocaleString()} units used</span><span>·</span>
                <span>{fmtDate(current.startDate)} – {fmtDate(current.endDate)}</span><span>·</span>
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
            <AgreementForm action={createAgreement.bind(null, personId)} extract={extractAgreement.bind(null, personId)} cancelHref={`/clients/${personId}`} defaultCounty={defaultCounty} aiReady={aiReady} onSaved={onSaved} onCancel={onClose} />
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
