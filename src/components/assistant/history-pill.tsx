"use client";

import { useState, useTransition } from "react";
import { usePathname } from "next/navigation";
import { ArrowLeft, Check, Clock, Copy, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { deleteHistory, listHistory, openHistory, type HistoryEntry } from "@/app/(app)/assistant/actions";

/**
 * The History pill in the top strip (Dec 10, 2026): on the home workspace only. It opens a
 * slide-over of the EVVora AI summaries this person saved, newest first. Titles load when the
 * panel opens; a summary's text loads (and is audited) only when it is opened.
 */
export function HistoryPill() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<HistoryEntry[] | null>(null);
  const [shown, setShown] = useState<{ id: string; title: string; body: string; createdAt: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, start] = useTransition();
  if (pathname !== "/") return null;

  const load = () => start(async () => { setItems(await listHistory()); });
  const view = (id: string) => start(async () => { const r = await openHistory(id); if (r) setShown({ id, ...r }); else toast.error("That summary is gone."); });
  const remove = (id: string) => start(async () => { const r = await deleteHistory(id); if (r.ok) { setShown(null); setItems((cur) => cur?.filter((i) => i.id !== id) ?? null); toast.success(r.message); } else toast.error(r.message); });
  const when = (iso: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" }).format(new Date(iso));

  return (
    <>
      <button type="button" onClick={() => { setOpen(true); setShown(null); load(); }} className="inline-flex h-8 items-center gap-1.5 rounded-full bg-white/80 px-3 text-[13px] font-medium text-[#46413C] shadow-[0_1px_2px_rgba(17,24,39,0.06)] hover:bg-white hover:text-[#1A1816]">
        <Clock className="size-3.5" />History
      </button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right" className="w-full gap-0 bg-[#fbfaf7] p-0 data-[side=right]:sm:max-w-[460px]">
          <div className="flex items-center gap-2 px-6 pb-3 pt-6">
            {shown && <button type="button" aria-label="Back to History" onClick={() => setShown(null)} className="-ml-2 flex size-8 items-center justify-center rounded-full text-[#68625A] hover:bg-black/5 hover:text-[#1A1816]"><ArrowLeft className="size-4" /></button>}
            <SheetTitle className="text-[17px] font-semibold text-[#1A1816]">{shown ? "Saved summary" : "History"}</SheetTitle>
            {pending && <Loader2 className="size-4 animate-spin text-[#8C857D]" />}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-8">
            {shown ? (
              <div>
                <div className="font-display [font-optical-sizing:auto] font-medium text-[22px] leading-tight tracking-[-0.01em] text-[#1A1816]">{shown.title}</div>
                <div className="mt-1 text-[13px] text-[#68625A]">Saved {when(shown.createdAt)}</div>
                <pre className="mt-5 whitespace-pre-wrap font-sans text-[14.5px] leading-7 text-[#1A1816]">{shown.body}</pre>
                <div className="mt-6 flex gap-2">
                  <button type="button" onClick={() => navigator.clipboard.writeText(shown.body).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1800); })} className="inline-flex h-8 items-center gap-1.5 rounded-full bg-white px-3.5 text-[13.5px] font-medium text-[#1A1816] shadow-[0_1px_2px_rgba(17,24,39,0.06)]">
                    {copied ? <><Check className="size-3.5 text-[#8F3F29]" />Copied</> : <><Copy className="size-3.5 text-[#68625A]" />Copy summary</>}
                  </button>
                  <button type="button" onClick={() => remove(shown.id)} className="inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[13.5px] font-medium text-[#68625A] hover:bg-black/5 hover:text-[#b42318]"><Trash2 className="size-3.5" />Remove</button>
                </div>
              </div>
            ) : items === null ? null : items.length === 0 ? (
              <p className="pt-2 text-[14px] leading-6 text-[#68625A]">Nothing saved yet. Press Save summary under an answer and it appears here.</p>
            ) : (
              <ul className="space-y-1">
                {items.map((i) => (
                  <li key={i.id}>
                    <button type="button" onClick={() => view(i.id)} className="w-full rounded-[12px] px-3 py-2.5 text-left hover:bg-white">
                      <span className="line-clamp-2 block text-[14.5px] font-medium text-[#1A1816]">{i.title}</span>
                      <span className="mt-0.5 block text-[13px] text-[#68625A]">{when(i.createdAt)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
