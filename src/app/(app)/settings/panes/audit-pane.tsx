"use client";

import { Search, X } from "lucide-react";
import { useMemo, useState } from "react";
import { FIELD, SelectInput, SplitRow, cx } from "../ui";

export interface AuditRow { id: string; when: string; actor: string | null; action: string; table: string; record: string; changed: string }

const KINDS: { key: string; label: string; actions: string[] }[] = [
  { key: "all", label: "All activity", actions: [] },
  { key: "changes", label: "Changes", actions: ["insert", "update", "delete", "approve"] },
  { key: "reveal", label: "Reveals (SSN, signing codes)", actions: ["reveal"] },
  { key: "view", label: "Record views", actions: ["view"] },
  { key: "export", label: "Exports", actions: ["export"] },
  { key: "login", label: "Sign-ins and sign-outs", actions: ["login", "logout"] },
];

const TONE: Record<string, string> = {
  insert: "bg-[var(--st-green-soft)] text-[var(--st-green)]",
  delete: "bg-[var(--st-danger-soft)] text-[var(--st-danger)]",
  reveal: "bg-[var(--st-warn-soft)] text-[var(--st-warn)]",
  export: "bg-[var(--st-warn-soft)] text-[var(--st-warn)]",
};

/** Settings, Audit log (Dec 14, 2026): the newest 300 entries, filtered in place by text and kind. */
export function AuditPane({ rows }: { rows: AuditRow[] }) {
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("all");
  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const acts = KINDS.find((k) => k.key === kind)?.actions ?? [];
    return rows.filter((r) => {
      if (acts.length && !acts.includes(r.action)) return false;
      if (!words.length) return true;
      const hay = `${r.when} ${r.actor ?? "system"} ${r.action} ${r.table} ${r.record} ${r.changed}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }, [rows, q, kind]);

  return (
    <SplitRow id="audit-log" wide last title="Audit log"
      description={<>Newest first, the last {rows.length} entries. Shows which fields changed, never their values.</>}>
      <div className="mb-3 flex flex-col gap-2 sm:flex-row">
        <div className="relative min-w-0 flex-1">
          <Search size={15} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--st-hint)]" />
          <input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter the audit log" placeholder="Filter by person, table, record or field…" className={cx(FIELD, "pl-9 pr-9")} />
          {q && <button type="button" aria-label="Clear filter" onClick={() => setQ("")} className="absolute right-2 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-[var(--st-hint)] hover:text-[var(--st-ink)]"><X size={14} /></button>}
        </div>
        <div className="sm:w-[240px]">
          <SelectInput aria-label="Kind of activity" value={kind} onChange={(e) => setKind(e.target.value)}>
            {KINDS.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}
          </SelectInput>
        </div>
      </div>
      <p className="mb-2 text-[13px] text-[var(--st-ink2)]" aria-live="polite"><span className="st-mono">{shown.length}</span> of <span className="st-mono">{rows.length}</span> entries</p>
      {shown.length === 0 ? (
        <div className="rounded-xl bg-[var(--st-canvas)] px-4 py-6 text-center text-[13.5px] text-[var(--st-ink2)] ring-1 ring-inset ring-[var(--st-line)]">{rows.length === 0 ? "Nothing recorded yet." : "No entry matches this filter."}</div>
      ) : (
        <div className="overflow-hidden rounded-xl ring-1 ring-inset ring-[var(--st-line)]">
          <div className="hidden grid-cols-[170px_minmax(0,1.2fr)_92px_minmax(0,1fr)_84px_minmax(0,1.3fr)] gap-3 bg-[var(--st-canvas)] px-4 py-2 text-[12px] font-semibold uppercase tracking-[0.05em] text-[var(--st-ink2)] md:grid">
            <span>When</span><span>Who</span><span>Action</span><span>Table</span><span>Record</span><span>Changed fields</span>
          </div>
          <ul>
            {shown.map((r) => (
              <li key={r.id} className="grid gap-x-3 gap-y-1 border-t border-[var(--st-line)] px-4 py-2.5 text-[13.5px] first:border-t-0 md:grid-cols-[170px_minmax(0,1.2fr)_92px_minmax(0,1fr)_84px_minmax(0,1.3fr)] md:items-center md:first:border-t">
                <span className="st-mono whitespace-nowrap text-[var(--st-ink2)]">{r.when}</span>
                <span className="min-w-0 truncate text-[var(--st-ink)]">{r.actor ?? <span className="text-[var(--st-hint)]">system</span>}</span>
                <span><span className={cx("inline-flex h-[22px] items-center rounded-md px-2 text-[12.5px] font-medium", TONE[r.action] ?? "bg-[var(--st-canvas)] text-[var(--st-ink2)] ring-1 ring-inset ring-[var(--st-line)]")}>{r.action}</span></span>
                <span className="min-w-0 truncate font-mono text-[13px] text-[var(--st-ink)]">{r.table}</span>
                <span className="st-mono font-mono text-[13px] text-[var(--st-ink2)]">{r.record}</span>
                <span className="min-w-0 break-words text-[13px] text-[var(--st-ink2)]">{r.changed}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </SplitRow>
  );
}
