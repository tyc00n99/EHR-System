"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { cx } from "@/components/kit";
import { DateInput } from "@/components/date-input";
import type { GuardrailCheck } from "@/lib/shift-guardrail";
import { recordOrientation } from "./actions";

const MARK = { ok: "✓", blocker: "✕", pending: "!" } as const;
const TONE = { ok: "text-ok", blocker: "text-danger", pending: "text-warn" } as const;

/** The 245D eligibility check, on a stone surface, one row per check. */
export function EligibilityCard({ checks, staffId, personId, loading, today, onRecorded }: {
  checks: GuardrailCheck[] | null; staffId: string; personId: string; loading: boolean; today: string; onRecorded: () => void;
}) {
  const [recording, setRecording] = useState(false);
  const [date, setDate] = useState(today);
  const [pending, start] = useTransition();
  const save = () => start(async () => {
    const r = await recordOrientation(staffId, personId, date);
    if (r.ok) { toast.success(r.message); setRecording(false); onRecorded(); } else toast.error(r.message);
  });
  return (
    <div className="rounded-xl border border-line-soft bg-white p-4">
      <div className="flex items-center justify-between text-[12.5px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
        <span>245D eligibility check</span>
        {loading && <span className="normal-case tracking-normal">Checking</span>}
      </div>
      {!checks ? <p className="mt-2 text-[14px] text-muted-foreground">Choose a client, service, time and caregiver.</p> : (
        <ul className="mt-2 divide-y divide-line-soft">
          {checks.map((c) => (
            <li key={c.key} className="py-2.5 first:pt-1 last:pb-0">
              <div className="flex items-baseline gap-2">
                <span className={cx("min-w-0 flex-1 text-[15px] font-medium", TONE[c.state])}><span aria-hidden className="mr-1.5">{MARK[c.state]}</span>{c.label}</span>
                <span className={cx("shrink-0 text-[14px] font-medium", TONE[c.state])}>{c.status}</span>
              </div>
              <div className="mt-0.5 flex items-start gap-2">
                <p className="min-w-0 flex-1 text-[14px] leading-5 text-text">{c.detail}</p>
                {c.key === "orientation" && c.state !== "ok" && !recording && (
                  <button type="button" onClick={() => setRecording(true)} className="shrink-0 text-[14px] font-medium text-primary hover:underline">Record ›</button>
                )}
              </div>
              {c.key === "orientation" && recording && (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <span className="text-[13.5px] text-muted-foreground">Oriented on</span>
                  <DateInput value={date} onChange={(e) => setDate(e.target.value)} className="w-40" />
                  <button type="button" disabled={pending} onClick={save} className="h-9 rounded-lg bg-text-strong px-3 text-[14px] font-medium text-white disabled:opacity-60">Save</button>
                  <button type="button" onClick={() => setRecording(false)} className="h-9 px-2 text-[14px] text-muted-foreground hover:text-text-strong">Cancel</button>
                  <span className="w-full text-[13px] text-muted-foreground">You are recorded as the signer.</span>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
