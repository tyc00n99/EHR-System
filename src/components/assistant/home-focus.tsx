"use client";

import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { assignDspCover } from "@/app/(app)/scheduling/actions";
import type { HomeBrief } from "@/lib/home-focus";

/**
 * The Ambient Focus Strip under the Home composer (2A-3, Dec 14, 2026): one frosted card with the
 * single most urgent thing today, the cover Vora's scheduler matched, and one obsidian action. Then
 * the quiet micro-pills, each a link to the list that holds them. Nothing here writes on its own:
 * Assign runs `assignDspCover`, which re-checks eligibility, the guardrail and clashes, and is audited.
 */
export function HomeFocusStrip({ brief, canSchedule }: { brief: HomeBrief; canSchedule: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [done, setDone] = useState<string | null>(null);
  const f = brief.focus;

  const assign = () => {
    if (!f?.candidate) return;
    const c = f.candidate;
    start(async () => {
      const r = await assignDspCover(f.shiftId, c.staffId);
      if (!r.ok) { toast.error(r.message); return; }
      setDone(r.message);
      router.refresh();
    });
  };

  const second = !f ? null : f.candidate
    ? <>Vora matched <b className="font-semibold text-[#1A1816]">{f.candidate.name}</b>, {num(f.candidate.weekHours)}h this week, oriented{f.candidate.away != null ? `, ${f.candidate.away}m away` : ""}</>
    : f.reason === "late" ? <>Started with nobody clocked in. Call the caregiver or find cover.</>
    : <>No oriented caregiver is free in this window. Offer it or widen the care team.</>;

  return (
    <div className="mt-5 flex w-full flex-col items-center gap-3.5">
      {f && (
        <div className="home-focus flex w-full flex-col gap-3 rounded-[20px] px-5 py-4 sm:flex-row sm:items-center sm:gap-4">
          <div className="home-swap min-w-0 flex-1" data-swapping={pending ? "" : undefined}>
            {done ? (
              <p className="text-[0.9375rem] font-medium text-[#1A1816]">{done}</p>
            ) : (
              <>
                <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[0.9375rem] font-semibold leading-snug text-[#1A1816]">
                  <span className="rounded-md bg-[#FCF1DF] px-2 py-0.5 text-[0.875rem] font-medium text-[#9A5B13] [font-variant-numeric:tabular-nums]">{f.when}</span>
                  <span className="min-w-0">{f.client}, {f.shift} {f.reason === "late" ? "is late, no clock-in" : "needs DSP cover"}</span>
                </p>
                <p className="mt-1 text-[0.875rem] leading-snug text-[#68625A] [font-variant-numeric:tabular-nums]">{second}</p>
              </>
            )}
          </div>
          {!done && (
            <div className="flex shrink-0 items-center gap-2">
              <Link href={f.optionsHref} className="home-ghost inline-flex h-9 items-center rounded-full px-4 text-[0.875rem] font-medium text-[#1A1816]">View options</Link>
              {canSchedule && f.candidate && (
                <button type="button" onClick={assign} disabled={pending} className="home-obsidian inline-flex h-9 items-center gap-2 rounded-full bg-[#1A1816] pl-3.5 pr-4 text-[0.875rem] font-medium text-white disabled:opacity-80">
                  <span aria-hidden className="size-1.5 rounded-full bg-[#FF501B]" />
                  {pending ? "Assigning…" : <>Assign {f.candidate.first} <ArrowRight className="size-3.5" aria-hidden /></>}
                </button>
              )}
            </div>
          )}
        </div>
      )}
      {brief.pills.length > 0 && (
        <nav aria-label="Also today" className="flex flex-wrap justify-center gap-2">
          {brief.pills.map((p) => (
            <Link key={p.key} href={p.href} className="home-micro inline-flex h-8 items-center gap-2 rounded-full px-3.5 text-[0.8125rem] font-medium text-[#46413C] [font-variant-numeric:tabular-nums]">
              <span aria-hidden className={`size-1.5 rounded-full ${p.tone === "warn" ? "bg-[#E0A13A]" : p.tone === "ok" ? "bg-[#2F9E62]" : "bg-[#D23B3B]"}`} />
              {p.label}
            </Link>
          ))}
        </nav>
      )}
    </div>
  );
}

const num = (n: number) => (Math.round(n * 10) / 10).toFixed(1);
