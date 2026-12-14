"use client";

import { Check, X } from "lucide-react";
import { useState, useTransition, type ReactNode } from "react";
import { testIntegrationAction, type TestResult } from "./integration-actions";
import type { ServiceKey } from "./sections";
import { probeReadout } from "./connection-ribbon";
import type { ServiceStatus } from "./service-status";
import { GreenButton, Pill, cx } from "./ui";

/**
 * The compact connection strip at the top of a connected-service pane (Dec 14, 2026): name, status,
 * a line on what it does, facts, then one result line with "Show checks". Test re-runs the same
 * check the ribbon runs.
 */
export function ConnStrip({ service, title, initial, description, meta, actions, extra }: { service: ServiceKey; title: string; initial: ServiceStatus; description: ReactNode; meta?: ReactNode; actions?: ReactNode; extra?: ReactNode }) {
  const [result, setResult] = useState<ServiceStatus | TestResult>(initial);
  const readout = probeReadout(result);
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const tone = result.tone === "ok" ? "ok" : result.tone === "warn" ? "warn" : "neutral";
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <div className="text-[15px] font-semibold text-[var(--st-ink)]">{title}</div>
          <Pill tone={tone} dot>{result.tone === "ok" ? "Verified" : result.label}</Pill>
        </div>
        <div className="flex flex-wrap gap-2">
          {actions}
          <GreenButton type="button" disabled={pending} onClick={() => start(async () => setResult(await testIntegrationAction(service)))}>{pending ? "Testing…" : "Test connection"}</GreenButton>
        </div>
      </div>
      <p className="mt-1.5 max-w-[65ch] text-[13.5px] leading-[1.45] text-[var(--st-ink2)]">{description}</p>
      {meta && <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 border-t border-[var(--st-line)] pt-3 text-[13px] text-[var(--st-ink2)]">{meta}</div>}
      <div className={cx("mt-3 rounded-xl ring-1 ring-inset", result.tone === "ok" ? "bg-[var(--st-green-soft)] ring-[var(--st-ok-ring)]" : result.tone === "warn" ? "bg-[var(--st-warn-soft)] ring-[var(--st-warn-ring)]" : "bg-[var(--st-canvas)] ring-[var(--st-line)]")}>
        <div className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2">
          {result.tone === "ok" ? <Check size={15} className="shrink-0 text-[var(--st-green)]" /> : <X size={15} className={cx("shrink-0", result.tone === "warn" ? "text-[var(--st-warn)]" : "text-[var(--st-hint)]")} />}
          <span className={cx("min-w-0 flex-1 text-[13.5px] font-medium", result.tone === "ok" ? "text-[var(--st-green)]" : result.tone === "warn" ? "text-[var(--st-warn)]" : "text-[var(--st-ink2)]")}>{result.summary}</span>
          {readout && <span className="st-mono text-[12.5px] tabular-nums text-[var(--st-ink2)]">{readout}</span>}
          <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="text-[13px] font-medium text-[var(--st-green)] hover:underline">{open ? "Hide checks" : "Show checks"}</button>
        </div>
        {open && (
          <div className="st-pop origin-top border-t border-black/5 px-3.5 py-2.5">
            <ul className="space-y-1">
              {result.checks.map((c) => (
                <li key={c.label} className="flex items-center gap-2 text-[13px] text-[var(--st-ink)]">
                  {c.ok ? <Check size={13} className="shrink-0 text-[var(--st-green)]" /> : <X size={13} className={cx("shrink-0", c.warn ? "text-[var(--st-warn)]" : "text-[var(--st-danger)]")} />}<span className="st-mono">{c.label}</span>
                </li>
              ))}
            </ul>
            {extra}
          </div>
        )}
      </div>
    </div>
  );
}
