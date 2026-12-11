"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition, type ReactNode } from "react";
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

export type BillingTab = "queue" | "sent" | "denials" | "paid";

/**
 * Billing (Dec 10, 2026, the user's hairline-free spec): Queue | Sent | Denials | Paid, one date
 * pill, a ⋯ menu for the backup 837P and CSVs, and one Submit button for every payer. The URL holds
 * only the tab and the dates; the open row lives in the page, so no name or PMI reaches a URL.
 */
export function BillingWorkspaceView({ tab, ws, range, presets, waystar }: {
  tab: BillingTab;
  ws: BillingWorkspace;
  range: { from: string; to: string; param: string };
  presets: DatePreset[];
  waystar: { ok: boolean; mock: boolean; problem: string | null };
}) {
  const router = useRouter();
  const [confirm, setConfirm] = useState<null | "clearinghouse" | "download">(null);
  const [upload, setUpload] = useState(false);
  const dates = range.param;
  const href = (t: BillingTab) => `/billing?tab=${t}&${dates}`;
  const ready = ws.queue.filter((r) => r.ready && !r.excluded);
  const readyTotal = ready.reduce((n, r) => n + r.amountCents, 0);
  const p = ws.pipeline;
  const tabs: [BillingTab, string][] = [["queue", "Queue"], ["sent", "Sent"], ["denials", `Denials (${p.deniedCount})`], ["paid", "Paid"]];

  return (
    <div data-full-bleed className={cx("-mx-4 -mb-28 -mt-5 flex min-h-full flex-1 flex-col px-4 pb-28 pt-5 md:-mx-8 md:-mt-6 md:px-8 md:pt-6", CANVAS)}>
      <header className="mb-[18px] flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-[26px] font-semibold tracking-[-0.02em] text-[#1A1816]">Billing</h1>
        <nav aria-label="Billing views" className="flex max-w-full gap-0.5 overflow-x-auto rounded-[10px] bg-[#EEEEEF] p-[3px]">
          {tabs.map(([key, label]) => (
            <Link key={key} href={href(key)} aria-current={tab === key ? "page" : undefined}
              className={cx("whitespace-nowrap rounded-[8px] px-3 py-1.5 text-[13px] transition-colors", tab === key ? "bg-white font-semibold text-[#1A1816] shadow-[0_1px_3px_rgba(15,23,42,0.08)]" : "font-medium text-[#68625A] hover:text-[#1A1816]")}>
              {label}
            </Link>
          ))}
        </nav>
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
          <Link href="/settings?tab=integrations" title={waystar.problem ?? undefined} className={cx(PRIMARY, "bg-[#8C857D] hover:bg-[#68625A]")}>
            Set up Waystar to submit
          </Link>
        )}
      </header>

      <div className="mb-[18px] grid grid-cols-1 gap-3.5 md:grid-cols-3">
        <Stage n="01" title="Ready to submit" href={href("queue")} on={tab === "queue"}
          figure={<span>{money(p.readyCents)}</span>}
          line={`${p.readyCount} clean line${p.readyCount === 1 ? "" : "s"}`}
          pill={p.heldCount ? <span className="rounded-[7px] bg-[#FBF1F1] px-2 py-0.5 text-[12.5px] font-medium text-[#A62B2B]">{p.heldCount} held ({money(p.heldCents)})</span> : null} />
        <Stage n="02" title="Sent via Waystar" href={href("sent")} on={tab === "sent"}
          figure={money(p.inflightCents)}
          line={p.latestBatch ? `Batch ${p.latestBatch.startsWith("#") ? p.latestBatch : `#B-${p.latestBatch}`}` : "Nothing in flight"}
          pill={p.awaiting277 ? <span className="inline-flex items-center gap-1 rounded-[7px] bg-[#FCF6EC] px-2 py-0.5 text-[12.5px] font-medium text-[#9A5B13]"><span aria-hidden className="size-1.5 rounded-full bg-current" />Awaiting 277CA</span> : null} />
        <Stage n="03" title="835 remittance" href={href(p.deniedCount ? "denials" : "paid")} on={tab === "denials" || tab === "paid"}
          figure={money(p.paid30Cents)}
          line="Paid 30d"
          pill={p.deniedCount ? <span className="rounded-[7px] bg-[#FBF1F1] px-2 py-0.5 text-[12.5px] font-medium text-[#A62B2B]">✕ {p.deniedCount} Denied</span> : null} />
      </div>

      {tab === "queue" && <QueueTab rows={ws.queue} />}
      {tab === "sent" && <SentTab rows={ws.sent} canPoll={waystar.ok && !waystar.mock} />}
      {tab === "denials" && <DenialsTab rows={ws.denials} canResend={waystar.ok} />}
      {tab === "paid" && <PaidTab rows={ws.paid} />}

      <SubmitDialog method={confirm} onClose={() => setConfirm(null)} count={ready.length} total={readyTotal} visitIds={ready.map((r) => r.visitId)} mock={waystar.mock} />
      <UploadDialog open={upload} onClose={() => setUpload(false)} />
    </div>
  );
}

function Stage({ n, title, href, on, figure, line, pill }: { n: string; title: string; href: string; on: boolean; figure: ReactNode; line: string; pill: ReactNode }) {
  return (
    <Link href={href} aria-current={on ? "page" : undefined} className={cx(CARD, "block px-5 py-4 transition-shadow hover:shadow-[0_2px_8px_rgba(15,23,42,0.06)]", on && "ring-2 ring-[#B85A3F]/20")}>
      <div className={cx(KICKER, "text-[#68625A]")}><span className={MONO}>{n}</span> {title}</div>
      <div className={cx(MONO, "mt-2 text-[24px] font-semibold tracking-[-0.01em] text-[#1A1816]")}>{figure}</div>
      <div className="mt-1.5 flex min-h-6 flex-wrap items-center gap-2 text-[13px] text-[#68625A]">
        <span>{line}</span>{pill}
      </div>
    </Link>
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
