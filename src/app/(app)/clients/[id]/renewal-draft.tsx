"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Icon } from "@/components/icons";
import { DownloadButton } from "@/components/download-button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { buildRenewalDraft, type RenewalInput } from "@/lib/renewal-draft";
import { MarkRequestedForm } from "./renewal-bridge-ui";

/**
 * "Draft renewal request" (Dec 14, 2026): the county case manager summary for one authorization,
 * every figure from the record. The coordinator can change the units requested; the email draft
 * and the PDF both follow that number. Nothing is sent from here.
 */
export function RenewalDraftButton({ personId, agreementId, input, pendingRenewal = false }: { personId: string; agreementId: string; input: Omit<RenewalInput, "requestedUnits">; pendingRenewal?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="inline-flex h-7 items-center gap-1.5 rounded-full border border-line bg-card px-3 text-[12.5px] font-medium text-text-strong hover:bg-hover">
        <Icon.doc size={13} /> {pendingRenewal ? "Renewal request" : "Draft renewal request"}
      </button>
      {open && <RenewalDraftDialog personId={personId} agreementId={agreementId} input={input} pendingRenewal={pendingRenewal} onClose={() => setOpen(false)} />}
    </>
  );
}

function RenewalDraftDialog({ personId, agreementId, input, pendingRenewal, onClose }: { personId: string; agreementId: string; input: Omit<RenewalInput, "requestedUnits">; pendingRenewal: boolean; onClose: () => void }) {
  const initial = useMemo(() => buildRenewalDraft(input), [input]);
  const [units, setUnits] = useState(initial.recommendedUnits != null ? String(initial.recommendedUnits) : "");
  const requested = Number(units) > 0 ? Math.round(Number(units)) : null;
  const draft = useMemo(() => buildRenewalDraft({ ...input, requestedUnits: requested }), [input, requested]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`Subject: ${draft.subject}\n\n${draft.body}`);
      toast.success("Email draft copied. Send it through encrypted or county-approved email.");
    } catch {
      toast.error("Could not copy. Select the text and copy it by hand.");
    }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent showCloseButton={false} overlayClassName="bg-black/20 supports-backdrop-filter:backdrop-blur-sm" className="block max-h-[calc(100vh-3rem)] w-[calc(100%-2rem)] overflow-y-auto p-0 sm:max-w-none md:w-[720px]">
        <DialogTitle className="sr-only">Renewal request for {input.client.name}</DialogTitle>
        <div className="flex items-center gap-3 border-b border-line px-6 py-4">
          <div className="min-w-0">
            <div className="text-[19px] font-semibold text-text-strong">Renewal request</div>
            <div className="mt-0.5 text-[13px] text-muted-foreground">For the county case manager. Built from this record; check it before you send.</div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="ml-auto flex size-8 shrink-0 items-center justify-center rounded-lg border border-line text-muted-foreground hover:bg-hover hover:text-text-strong"><Icon.plus size={17} className="rotate-45" /></button>
        </div>
        <div className="space-y-5 px-6 py-5">
          <dl className="grid grid-cols-[180px_minmax(0,1fr)] gap-x-4 gap-y-2 text-[14px]">
            {draft.rows.filter((r) => r.label !== "Requested units").map((r) => (
              <div key={r.label} className="contents">
                <dt className="text-muted-foreground">{r.label}</dt>
                <dd className="min-w-0 break-words font-medium text-text-strong tabular-nums">{r.value}</dd>
              </div>
            ))}
            <dt className="pt-2 text-muted-foreground">Requested units</dt>
            <dd className="flex flex-wrap items-center gap-2">
              <input type="number" inputMode="numeric" min={1} value={units} onChange={(e) => setUnits(e.target.value)} aria-label="Units to request" className="h-9 w-28 rounded-[10px] border border-line bg-card px-3 text-[14px] tabular-nums outline-none focus:border-primary" />
              <span className="text-[13px] text-muted-foreground tabular-nums">
                {draft.recommendedUnits != null ? `Recommended ${draft.recommendedUnits.toLocaleString("en-US")}, the actual burn rate plus 10%` : "No usage yet to recommend from"}
              </span>
            </dd>
          </dl>
          <div>
            <div className="mb-1.5 text-[13px] font-medium text-text">Email draft</div>
            <pre className="max-h-64 overflow-y-auto whitespace-pre-wrap rounded-[10px] border border-line bg-panel px-4 py-3 font-sans text-[13.5px] leading-6 text-text">{`Subject: ${draft.subject}\n\n${draft.body}`}</pre>
          </div>
          <p className="rounded-[10px] bg-warn-soft px-3 py-2 text-[13px] text-warn">This draft names the client and their PMI. Send it only through encrypted or county-approved email, never plain email or text.</p>
          {!pendingRenewal && <MarkRequestedForm personId={personId} agreementId={agreementId} today={input.today} onDone={onClose} />}
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={copy} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-4 text-[14px] font-medium text-primary-foreground hover:bg-primary-hover">Copy email draft</button>
            <DownloadButton variant="outline" icon="doc" href={`/clients/${personId}/agreements/${agreementId}/renewal.pdf${requested ? `?units=${requested}` : ""}`}>Download renewal PDF</DownloadButton>
            <button type="button" onClick={onClose} className="ml-auto text-[14px] text-muted-foreground hover:text-text-strong">Close</button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
