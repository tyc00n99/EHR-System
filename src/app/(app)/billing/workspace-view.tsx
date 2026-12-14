"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type MouseEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { MoreHorizontal } from "lucide-react";
import { DateRangePill, fmtDateRange, type DatePreset } from "@/components/filter-pill";
import { cx } from "@/components/kit";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { BillingWorkspace } from "@/billing/workspace";
import { submitReady, uploadEra } from "./actions";
import { CANVAS, CARD, KICKER, MONO, PRIMARY, TONAL, money } from "./parts";
import { QueueTab } from "./queue";
import { SentTab } from "./sent";
import { DenialsTab } from "./denials";
import { PaidTab } from "./paid";
import { isPlainClick, parseBillingTab, switchBillingTab, type BillingTab } from "@/lib/billing-nav";

export type { BillingTab };

const KEY_TAB: Record<string, BillingTab> = { "1": "queue", "2": "sent", "3": "denials", "4": "paid" };
const HEADING: Record<BillingTab, string> = { queue: "Waystar Queue", sent: "Sent Claims", denials: "Denied & Rejected", paid: "Paid Remittances" };
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Billing (Dec 10, 2026, the user's hairline-free spec; Dec 13 the sidebar took over stage
 * switching): one stage at a time, named in the heading, one date pill, a ⋯ menu for the backup
 * 837P and CSVs, and one Submit button for every payer. The stage is read from the URL, so the
 * sidebar, the stage cards and the 1 to 4 keys switch it in place with history.pushState. The URL
 * holds only the stage and the dates; the open row lives in the page, so no name or PMI reaches a URL.
 */
export function BillingWorkspaceView({ ws, range, presets, waystar }: {
  ws: BillingWorkspace;
  range: { from: string; to: string; param: string };
  presets: DatePreset[];
  waystar: { ok: boolean; mock: boolean; problem: string | null };
}) {
  const router = useRouter();
  const tab = parseBillingTab(useSearchParams().get("tab"));
  const [confirm, setConfirm] = useState<null | "clearinghouse" | "download">(null);
  const [upload, setUpload] = useState(false);
  const dates = range.param;
  const href = (t: BillingTab) => `/billing?tab=${t}&${dates}`;
  const ready = ws.queue.filter((r) => r.ready && !r.excluded);
  const readyTotal = ready.reduce((n, r) => n + r.amountCents, 0);
  const p = ws.pipeline;
  const dialogOpen = confirm !== null || upload;

  // 1 to 4 switch stages at once (Queue, Sent, Denied, Paid). Typing, modifiers and open dialogs pass through.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.repeat) return;
      const t = KEY_TAB[e.key];
      if (!t || dialogOpen) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || el.closest("input, textarea, select, [role='dialog'], [role='menu'], [role='listbox']"))) return;
      if (document.querySelector("[role='dialog']")) return;
      e.preventDefault();
      switchBillingTab(t, { instant: true });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dialogOpen]);

  const go = (t: BillingTab) => (e: MouseEvent) => { if (isPlainClick(e) && switchBillingTab(t)) e.preventDefault(); };
  const deniedRows = ws.denials.filter((d) => d.status.tone === "danger");
  const deniedCents = deniedRows.reduce((n, d) => n + d.deniedCents, 0);
  const subtitle: Record<BillingTab, string> = {
    queue: (p.readyCount ? `${plural(p.readyCount, "clean line")} ready to submit (${money(p.readyCents)})` : "Nothing ready to submit yet")
      + (p.heldCount ? `, ${plural(p.heldCount, "held line")} ${p.heldCount === 1 ? "needs" : "need"} attention` : ""),
    sent: ws.sent.length
      ? `${plural(ws.sent.length, "claim")} in flight at Waystar (${money(p.inflightCents)})${p.awaiting277 ? `, ${p.awaiting277} awaiting 277CA` : ""}`
      : "Nothing in flight at Waystar",
    denials: deniedRows.length
      ? `${plural(deniedRows.length, "claim")} denied on 835 remittance (${money(deniedCents)}), ready to correct and resend`
      : "No denied or rejected claims in this range",
    paid: `${money(p.paid30Cents)} paid in the last 30 days${ws.paid.length ? `, ${plural(ws.paid.length, "remittance")} in this range` : ""}`,
  };

  return (
    <div data-full-bleed className={cx("-mx-4 -mb-28 -mt-5 flex min-h-full flex-1 flex-col px-4 pb-28 pt-5 md:-mx-8 md:-mt-6 md:px-8 md:pt-6", CANVAS)}>
      <header className="mb-[18px] flex flex-wrap items-start gap-3">
        <div className="mr-auto min-w-0">
          <h1 className="text-[26px] font-semibold leading-[1.15] tracking-[-0.02em] text-[#1A1816]" style={{ fontFamily: "var(--font-sans)" }}>{HEADING[tab]}</h1>
          <p className="mt-1 text-[14px] text-[#68625A] [font-variant-numeric:tabular-nums]">{subtitle[tab]}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
        <DateRangePill label={fmtDateRange(range.from, range.to)} align="end" presets={presets} current={range}
          onApply={(param) => router.push(`/billing?tab=${tab}&${param}`)} />
        <DropdownMenu>
          <DropdownMenuTrigger render={<button type="button" aria-label="More billing actions" className={cx(TONAL, "w-9 bg-white px-0 shadow-[0_1px_2px_rgba(15,23,42,0.04)] hover:bg-[#fbfaf8]")} />}>
            <MoreHorizontal size={16} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuItem disabled={!ready.length} onClick={() => setConfirm("download")}>Download 837P (Backup)</DropdownMenuItem>
            <DropdownMenuItem render={<a href={`/billing/export.csv?${dates}`} />}>Export CSV</DropdownMenuItem>
            <DropdownMenuItem render={<a href={`/billing/remittances.csv?${dates}`} />}>Remittance CSV</DropdownMenuItem>
            <DropdownMenuItem onClick={() => setUpload(true)}>Upload 835</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {waystar.ok ? (
          <button type="button" disabled={!ready.length} onClick={() => setConfirm("clearinghouse")} className={PRIMARY}>
            Submit {ready.length} via Waystar ({money(readyTotal)})
          </button>
        ) : (
          <Link href="/settings?tab=waystar" title={waystar.problem ?? undefined} className={cx(PRIMARY, "bg-[#8C857D] hover:bg-[#68625A]")}>
            Set up Waystar to submit
          </Link>
        )}
        </div>
      </header>

      <div className="mb-[18px] grid grid-cols-1 gap-3.5 md:grid-cols-3">
        <Stage n="01" title="Ready to submit" href={href("queue")} onClick={go("queue")} on={tab === "queue"}
          figure={<span>{money(p.readyCents)}</span>}
          line={`${p.readyCount} clean line${p.readyCount === 1 ? "" : "s"}`}
          pill={p.heldCount ? <span className="rounded-[7px] bg-[#FBF1F1] px-2 py-0.5 text-[12.5px] font-medium text-[#A62B2B]">{p.heldCount} held ({money(p.heldCents)})</span> : null} />
        <Stage n="02" title="Sent via Waystar" href={href("sent")} onClick={go("sent")} on={tab === "sent"}
          figure={money(p.inflightCents)}
          line={p.latestBatch ? `Batch ${p.latestBatch.startsWith("#") ? p.latestBatch : `#B-${p.latestBatch}`}` : "Nothing in flight"}
          pill={p.awaiting277 ? <span className="inline-flex items-center gap-1 rounded-[7px] bg-[#FCF6EC] px-2 py-0.5 text-[12.5px] font-medium text-[#9A5B13]"><span aria-hidden className="size-1.5 rounded-full bg-current" />Awaiting 277CA</span> : null} />
        {/* Split target: the card opens Paid, its denied pill opens Denied. */}
        <Stage n="03" title="835 remittance" href={href("paid")} onClick={go("paid")} on={tab === "paid"} alert={tab === "denials"}
          figure={money(p.paid30Cents)}
          line="Paid 30d"
          pill={p.deniedCount ? (
            <Link href={href("denials")} aria-current={tab === "denials" ? "page" : undefined}
              onClick={(e) => { e.stopPropagation(); go("denials")(e); }}
              className={cx("psb-tap pointer-events-auto relative z-[1] rounded-[7px] bg-[#FBF1F1] px-2 py-0.5 text-[12.5px] font-medium text-[#A62B2B] outline-none focus-visible:ring-2 focus-visible:ring-[#A62B2B]/50",
                tab === "denials" && "ring-2 ring-[#A62B2B]")}>
              ✕ {p.deniedCount} Denied
            </Link>
          ) : null} />
      </div>

      {tab === "queue" && <QueueTab rows={ws.queue} shield={ws.shield} />}
      {tab === "sent" && <SentTab rows={ws.sent} canPoll={waystar.ok && !waystar.mock} />}
      {tab === "denials" && <DenialsTab rows={ws.denials} canResend={waystar.ok} />}
      {tab === "paid" && <PaidTab rows={ws.paid} />}

      <SubmitDialog method={confirm} onClose={() => setConfirm(null)} count={ready.length} total={readyTotal} visitIds={ready.map((r) => r.visitId)} mock={waystar.mock} />
      <UploadDialog open={upload} onClose={() => setUpload(false)} />
    </div>
  );
}

function Stage({ n, title, href, onClick, on, alert = false, figure, line, pill }: { n: string; title: string; href: string; onClick: (e: MouseEvent) => void; on: boolean; alert?: boolean; figure: ReactNode; line: string; pill: ReactNode }) {
  // A stretched link covers the card, so the pill inside can be a link of its own without nesting.
  return (
    <div className={cx(CARD, "bill-stage relative px-5 py-4 transition-shadow", on ? "ring-2 ring-[#2F6B4F]" : alert ? "ring-1 ring-[#A62B2B]/30" : "bill-stage-hover")}>
      <Link href={href} onClick={onClick} aria-current={on ? "page" : undefined} aria-label={`${title}${on ? ", open" : ""}`}
        className="bill-stage-link absolute inset-0 rounded-[14px] outline-none focus-visible:ring-2 focus-visible:ring-[#2F6B4F]/50" />
      <div className="pointer-events-none relative">
        <div className={cx(KICKER, "text-[#68625A]")}><span className={MONO}>{n}</span> {title}</div>
        <div className={cx(MONO, "mt-2 text-[24px] font-semibold tracking-[-0.01em] text-[#1A1816]")}>{figure}</div>
        <div className="mt-1.5 flex min-h-6 flex-wrap items-center gap-2 text-[13px] text-[#68625A]">
          <span>{line}</span>{pill}
        </div>
      </div>
    </div>
  );
}

function SubmitDialog({ method, onClose, count, total, visitIds, mock }: { method: null | "clearinghouse" | "download"; onClose: () => void; count: number; total: number; visitIds: string[]; mock: boolean }) {
  const router = useRouter();
  const [attested, setAttested] = useState(false);
  const [busy, start] = useTransition();
  const go = () => start(async () => {
    const r = await submitReady(visitIds, attested, method ?? "clearinghouse");
    if (!r.ok) { toast.error(r.problems[0] ?? "Nothing was sent."); return; }
    toast.success(r.message);
    if (method === "download" && r.batchId) {
      // A file download, not a page: hand the browser a link so the screen stays where it is.
      const a = document.createElement("a");
      a.href = `/billing/batches/${r.batchId}/837`;
      a.click();
    }
    setAttested(false);
    onClose();
    router.refresh();
  });
  return (
    <Dialog open={method !== null} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-[440px] rounded-[16px] border-0 bg-white p-6 sm:max-w-[440px]" showCloseButton={false}>
        <DialogTitle className="text-[18px] font-semibold text-[#1A1816]">{method === "download" ? "Download 837P" : mock ? "Submit to the mock clearinghouse" : "Submit via Waystar"}</DialogTitle>
        <div className={cx("mt-3 rounded-[12px] bg-[#F6F6F7] px-4 py-3", MONO)}>
          <div className="flex justify-between text-[14px]"><span className="text-[#46413C]">Lines</span><span className="font-semibold text-[#1A1816]">{count}</span></div>
          <div className="mt-1 flex justify-between text-[14px]"><span className="text-[#46413C]">Total</span><span className="font-semibold text-[#1A1816]">{money(total)}</span></div>
        </div>
        <label className="mt-4 flex items-start gap-2.5 text-[13.5px] leading-[1.45] text-[#1A1816]">
          <input type="checkbox" checked={attested} onChange={(e) => setAttested(e.target.checked)} className="mt-0.5 size-4 accent-[#1A1816]" />
          I reviewed these lines and attest the services were delivered as documented.
        </label>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} className={TONAL}>Cancel</button>
          <button type="button" disabled={!attested || busy} onClick={go} className={PRIMARY}>{busy ? "Working…" : method === "download" ? "Download" : `Submit ${count}`}</button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function UploadDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const [busy, start] = useTransition();
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-[440px] rounded-[16px] border-0 bg-white p-6 sm:max-w-[440px]" showCloseButton={false}>
        <DialogTitle className="text-[18px] font-semibold text-[#1A1816]">Upload 835</DialogTitle>
        <form ref={form} className="mt-4" onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          start(async () => {
            const r = await uploadEra(fd);
            if (r.ok) { toast.success(r.message); onClose(); router.refresh(); } else toast.error(r.message);
          });
        }}>
          <input name="file" type="file" required accept=".835,.txt,.edi,.x12" className="block w-full rounded-[10px] bg-[#F6F6F7] p-3 text-[13.5px]" />
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" onClick={onClose} className={TONAL}>Cancel</button>
            <button type="submit" disabled={busy} className={PRIMARY}>{busy ? "Reading…" : "Upload"}</button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
