"use client";

import { ArrowRight, RefreshCw, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { testAllIntegrationsAction, testIntegrationAction, type TestResult } from "./integration-actions";
import { SERVICES, type ServiceKey } from "./sections";
import type { ServiceStatus } from "./service-status";
import { Dot, cx } from "./ui";

type Cell = ServiceStatus & { latencyMs?: number | null; mode?: TestResult["mode"] };

/** What the cell and popover show beside the name: a measured time only when a request really went out. */
export function probeReadout(c: Cell): string | null {
  if (c.mode === "live" && c.latencyMs != null) return `${c.latencyMs} ms`;
  if (c.mode === "mock") return "Mock";
  if (c.mode === "local") return "Local check";
  return null;
}

/**
 * The page header and the one-row connection ribbon (Dec 14, 2026): Waystar, HHAeXchange,
 * QuickBooks and Twilio SMS. Test runs the read-only connection probe in place (nothing in the row changes height),
 * and opens a small popover anchored to the cell with the one-line result, Retest and Configure.
 */
export function ConnectionRibbon({ group, title, initial }: { group: string; title: string; initial: Record<ServiceKey, ServiceStatus> }) {
  const [cells, setCells] = useState<Record<ServiceKey, Cell>>(initial);
  const [busy, setBusy] = useState<Set<ServiceKey>>(new Set());
  const [open, setOpen] = useState<ServiceKey | null>(null);
  const [, start] = useTransition();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(null); };
    const onDown = (e: PointerEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(null); };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => { document.removeEventListener("keydown", onKey); document.removeEventListener("pointerdown", onDown); };
  }, [open]);

  const run = (keys: ServiceKey[]) => {
    setBusy((b) => new Set([...b, ...keys]));
    start(async () => {
      // Server actions run one at a time from the browser, so Test all is a single action that runs
      // the four probes together on the server.
      const results: Partial<Record<ServiceKey, TestResult>> = keys.length > 1 ? await testAllIntegrationsAction() : { [keys[0]]: await testIntegrationAction(keys[0]) };
      setCells((c) => { const next = { ...c }; keys.forEach((k) => { const r = results[k]; if (r) next[k] = r; }); return next; });
      setBusy((b) => { const n = new Set(b); keys.forEach((k) => n.delete(k)); return n; });
    });
  };

  return (
    <div className="relative z-20">
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[var(--st-green)]">{group}</div>
          <h1 className="mt-1 truncate" style={{ fontFamily: "var(--font-sans)", fontSize: 26, lineHeight: "32px", fontWeight: 600, letterSpacing: "-0.02em", color: "var(--st-ink)" }}>{title}</h1>
        </div>
        <button type="button" onClick={() => run(SERVICES.map((s) => s.key))} disabled={busy.size > 0}
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-[var(--st-sheet)] px-3 text-[13.5px] font-medium text-[var(--st-ink)] ring-1 ring-inset ring-[var(--st-line2)] transition-[background-color,transform] duration-150 hover:bg-[var(--st-canvas)] active:scale-[0.97] disabled:opacity-60">
          <RefreshCw size={14} className={busy.size === SERVICES.length ? "motion-safe:animate-spin" : ""} />Test all
        </button>
      </div>
      <div ref={ref} className="mt-4 grid grid-cols-1 rounded-xl bg-[var(--st-sheet)] ring-1 ring-inset ring-[var(--st-line)] sm:grid-cols-2 xl:grid-cols-4">
        {SERVICES.map((s, i) => {
          const c = cells[s.key];
          const pending = busy.has(s.key);
          const value = probeReadout(c) ?? c.label;
          return (
            <div key={s.key} className={cx("relative flex min-h-[46px] min-w-0 items-center gap-1.5 border-[var(--st-line)] px-3 xl:px-2.5", EDGES[i], open === s.key && "bg-[var(--st-canvas)]")}>
              <button type="button" onClick={() => { setOpen(s.key); run([s.key]); }} aria-expanded={open === s.key} className="flex min-w-0 flex-1 items-center gap-1.5 text-left">
                <Dot tone={c.tone} />
                <span className="shrink-0 text-[14px] font-semibold xl:text-[13.5px] text-[var(--st-ink)]">{s.label}</span>
                <span className={cx("st-mono min-w-0 truncate whitespace-nowrap text-[13px] xl:text-[12.5px] transition-opacity duration-150", pending && "opacity-40", c.tone === "ok" ? "text-[var(--st-green)]" : c.tone === "warn" ? "text-[var(--st-warn)]" : "text-[var(--st-ink2)]")}>{value}</span>
              </button>
              <button type="button" onClick={() => { setOpen(s.key); run([s.key]); }} disabled={pending}
                className="h-7 shrink-0 rounded-md bg-[var(--st-sheet)] px-2.5 xl:px-2 text-[13px] font-medium text-[var(--st-ink)] ring-1 ring-inset ring-[var(--st-line2)] transition-[background-color,transform] duration-150 hover:bg-[var(--st-canvas)] active:scale-[0.97] disabled:opacity-60">Test</button>
              {open === s.key && <Popover cell={c} pending={pending} index={i} name={s.long} section={s.section} onClose={() => setOpen(null)} onRetest={() => run([s.key])} />}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Hairlines between cells for one, two and four columns. */
const EDGES = ["", "border-t sm:border-t-0 sm:border-l", "border-t xl:border-t-0 xl:border-l", "border-t sm:border-l xl:border-t-0"];

const ALIGN = ["sm:left-0 sm:right-auto origin-top-left", "sm:left-auto sm:right-0 sm:origin-top-right xl:left-0 xl:right-auto xl:origin-top-left", "sm:left-0 sm:right-auto sm:origin-top-left xl:left-auto xl:right-0 xl:origin-top-right", "sm:left-auto sm:right-0 sm:origin-top-right"];

function Popover({ cell, pending, index, name, section, onClose, onRetest }: { cell: Cell; pending: boolean; index: number; name: string; section: string; onClose: () => void; onRetest: () => void }) {
  return (
    <div role="dialog" aria-label={`${name} check`} className={cx("st-pop absolute left-0 right-0 top-[calc(100%+6px)] z-30 rounded-xl bg-[var(--st-sheet)] p-3 shadow-[0_12px_32px_rgba(26,24,22,0.14)] ring-1 ring-[var(--st-line2)] sm:w-[324px]", ALIGN[index])}>
      <div className="flex items-center gap-2">
        <Dot tone={cell.tone} />
        <span className="text-[14px] font-semibold text-[var(--st-ink)]">{name}</span>
        {probeReadout(cell) && <span className={cx("st-mono text-[12.5px] tabular-nums", cell.mode !== "live" ? "text-[var(--st-ink2)]" : cell.tone === "ok" ? "text-[var(--st-green)]" : cell.tone === "warn" ? "text-[var(--st-warn)]" : "text-[var(--st-ink2)]")}>{probeReadout(cell)}</span>}
        <button type="button" onClick={onClose} aria-label="Close" className="ml-auto flex size-6 items-center justify-center rounded-md text-[var(--st-hint)] hover:bg-[var(--st-canvas)] hover:text-[var(--st-ink)]"><X size={14} /></button>
      </div>
      <p className={cx("mt-1.5 text-[13px] leading-[1.45] text-[var(--st-ink)] transition-opacity duration-150", pending && "opacity-50")}>{pending ? "Checking…" : cell.summary}</p>
      <div className="mt-2.5 flex items-center justify-between border-t border-[var(--st-line)] pt-2">
        <button type="button" onClick={onRetest} disabled={pending} className="text-[13px] text-[var(--st-ink2)] hover:text-[var(--st-ink)] disabled:opacity-50">Retest</button>
        <Link href={`/settings?tab=${section}`} onClick={onClose} className="inline-flex items-center gap-1 text-[13px] font-medium text-[var(--st-green)] hover:underline">Configure <ArrowRight size={13} /></Link>
      </div>
    </div>
  );
}
