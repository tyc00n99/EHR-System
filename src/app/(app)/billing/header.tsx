"use client";

import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { cx } from "@/components/kit";
import { DateRangePill } from "@/components/filter-pill";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { uploadEra } from "./actions";
import { CARD, EYEBROW, LINE, MONO, Status, type Tone } from "./ui";

export interface StepSummary { n: 1 | 2 | 3; title: string; line: string; chip: string; tone: Tone }

const SUBTITLE: Record<number, string> = {
  1: "Clear pre-claim blockers, watch the DHS EVV threshold, and generate the MN-ITS 837P and payroll",
  2: "Every line w/ its 6-point pre-claim scrub. Payer: MN-ITS Medical Assistance (837P)",
  3: "Client service agreements, claim results, and CARC/RARC denial recovery",
};

export function BillingHeader({ step, steps, period, periods }: { step: number; steps: StepSummary[]; period: { value: string; end: string; label: string }; periods: { value: string; end: string; label: string }[] }) {
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  const [upload, setUpload] = useState(false);
  const href = (p: Record<string, string>) => {
    const q = new URLSearchParams(sp);
    q.delete("claim");
    for (const [k, v] of Object.entries(p)) q.set(k, v);
    return `${path}?${q}`;
  };
  return (
    <div className="mb-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[24px] font-semibold tracking-[-0.02em] text-text-strong">{step === 3 ? "Billing & Remittance Ledger" : "Billing & Pre-Claim Scrubbing"}</h1>
          <p className="mt-0.5 text-[14px] text-muted-foreground">{SUBTITLE[step]}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* Billing works a pay period at a time: any picked range lands on the period holding its first day. */}
          <DateRangePill label={period.label} align="end"
            presets={periods.slice(0, 2).map((p, i) => ({ label: i ? "Last pay period" : "This pay period", short: i ? "Last period" : "Pay period", hint: p.label, param: `period=${p.value}` }))}
            current={{ param: `period=${period.value}`, from: period.value, to: period.end }}
            onApply={(param) => { const q = new URLSearchParams(param); router.push(href({ period: q.get("period") ?? q.get("from") ?? period.value })); }} />
          <button type="button" onClick={() => setUpload(true)} className={cx("inline-flex h-9 items-center rounded-lg border bg-white px-3 text-[14px] font-medium text-text-strong hover:bg-[#f7f6f2]", LINE)}>Upload 835 ERA</button>
        </div>
      </div>
      <nav aria-label="Billing steps" className="mt-4 grid gap-2 md:grid-cols-3">
        {steps.map((s) => {
          const on = s.n === step;
          return (
            <Link key={s.n} href={href({ step: String(s.n) })} aria-current={on ? "step" : undefined}
              className={cx("flex items-center justify-between gap-3 rounded-xl border px-4 py-3 transition-colors", on ? "border-[#111827] bg-white shadow-[0_0_0_1px_#111827]" : `${LINE} bg-white hover:bg-[#f7f6f2]`)}>
              <span className="min-w-0">
                <span className={cx(EYEBROW, "block", on ? "text-[#991b1b]" : "text-muted-foreground")}>Step {s.n} — {s.title}</span>
                <span className="mt-0.5 block truncate text-[15px] font-medium text-text-strong">{s.line}</span>
              </span>
              <Status tone={s.tone} className={MONO}>{s.chip}</Status>
            </Link>
          );
        })}
      </nav>
      {upload && <UploadEra onClose={() => setUpload(false)} onDone={() => router.push(href({ step: "3" }))} />}
    </div>
  );
}

function UploadEra({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [pending, start] = useTransition();
  const form = useRef<HTMLFormElement>(null);
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent overlayClassName="bg-black/20 supports-backdrop-filter:backdrop-blur-sm" className={cx("block w-[calc(100%-2rem)] p-0 sm:max-w-[520px]", CARD)}>
        <DialogTitle className="sr-only">Upload 835 ERA</DialogTitle>
        <form ref={form} className="p-6" onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          start(async () => {
            const r = await uploadEra(fd);
            if (r.ok) { toast.success(r.message); onClose(); onDone(); } else toast.error(r.message);
          });
        }}>
          <div className="text-[19px] font-semibold text-text-strong">Upload 835 ERA</div>
          <p className="mt-1 text-[14px] text-muted-foreground">The remittance file from Waystar. Payments and denials post to the claims they name; CARC and RARC codes are kept for the denial workup.</p>
          <input name="file" type="file" required accept=".835,.txt,.edi,.x12,text/plain" className={cx("mt-4 block w-full rounded-lg border p-3 text-[14px]", LINE)} />
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" onClick={onClose} className="h-9 rounded-lg px-3 text-[14px] font-medium text-muted-foreground hover:bg-[#f7f6f2]">Cancel</button>
            <button type="submit" disabled={pending} className="h-9 rounded-lg bg-[#111827] px-4 text-[14px] font-medium text-white disabled:opacity-60">{pending ? "Posting…" : "Post remittance"}</button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
