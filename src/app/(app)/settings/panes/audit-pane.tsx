"use client";

import { ChevronRight, Download, Search, X } from "lucide-react";
import { useMemo, useState, useTransition } from "react";
import { auditDiff, type AuditDiffField } from "../actions";
import { FIELD, SelectInput, cx } from "../ui";

export interface AuditRow { id: string; at: string; when: string; actor: string | null; action: string; table: string; record: string; changed: string }

const EVENTS: { key: string; label: string; test: (r: AuditRow) => boolean }[] = [
  { key: "all", label: "All events", test: () => true },
  { key: "ssn", label: "SSN Reveals", test: (r) => r.action === "reveal" && r.table === "staff" },
  { key: "update", label: "Updates", test: (r) => r.action === "update" },
  { key: "insert", label: "Inserts", test: (r) => r.action === "insert" },
  { key: "login", label: "Logins", test: (r) => r.action === "login" || r.action === "logout" },
];
const SPANS: { key: string; label: string; ms: number }[] = [
  { key: "1", label: "Last 24h", ms: 864e5 },
  { key: "7", label: "Last 7 days", ms: 7 * 864e5 },
  { key: "30", label: "Last 30 days", ms: 30 * 864e5 },
  { key: "all", label: "All time", ms: 0 },
];

const TONE: Record<string, string> = {
  insert: "bg-[var(--st-green-soft)] text-[var(--st-green)]",
  delete: "bg-[var(--st-danger-soft)] text-[var(--st-danger)]",
  reveal: "bg-[var(--st-warn-soft)] text-[var(--st-warn)]",
  export: "bg-[var(--st-warn-soft)] text-[var(--st-warn)]",
};

const VERB: Record<string, string> = { insert: "Added", update: "Changed", delete: "Removed", reveal: "Revealed", view: "Viewed", export: "Exported", login: "Signed in", logout: "Signed out", approve: "Approved" };
const thing = (t: string) => t.replace(/_/g, " ");
function titleFor(r: AuditRow) {
  if (r.action === "reveal" && r.table === "staff") return "Revealed a staff SSN";
  if (r.action === "login" || r.action === "logout") return VERB[r.action];
  const base = `${VERB[r.action] ?? r.action} ${thing(r.table)}`;
  return r.changed ? `${base}: ${r.changed}` : base;
}

const csvCell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/**
 * Settings, Audit log (Dec 14, 2026, Tycoon's screenshot 5): the newest 300 entries, filtered in place
 * by event, time and text. A row opens its Before and After, loaded from the server on demand so the
 * page itself never carries a value. Export CSV writes what is on screen, field names only.
 */
export function AuditPane({ rows, now }: { rows: AuditRow[]; now: number }) {
  const [q, setQ] = useState("");
  const [ev, setEv] = useState("all");
  const [span, setSpan] = useState("30");
  const [open, setOpen] = useState<string | null>(null);
  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const test = EVENTS.find((e) => e.key === ev)?.test ?? (() => true);
    const ms = SPANS.find((s) => s.key === span)?.ms ?? 0;
    return rows.filter((r) => {
      if (!test(r)) return false;
      if (ms && now - Date.parse(r.at) > ms) return false;
      if (!words.length) return true;
      const hay = `${r.actor ?? "system"} ${r.table} ${r.record} ${r.changed}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }, [rows, q, ev, span, now]);

  const exportCsv = () => {
    const lines = [["When", "Who", "Action", "Table", "Record", "Changed fields"].join(",")];
    for (const r of shown) lines.push([r.at, r.actor ?? "system", r.action, r.table, r.record, r.changed].map(csvCell).join(","));
    const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url; a.download = `audit-log-${new Date(now).toISOString().slice(0, 10)}.csv`; a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section id="audit-log" className="scroll-mt-24 py-5">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Event">
          {EVENTS.map((e) => (
            <button key={e.key} type="button" aria-pressed={ev === e.key} onClick={() => setEv(e.key)} className={cx("st-press h-8 rounded-full px-3 text-[13.5px] ring-1 ring-inset transition-colors duration-150", ev === e.key ? "bg-[var(--st-green-soft)] text-[var(--st-green)] ring-[var(--st-ok-ring)]" : "st-hov-line text-[var(--st-ink2)] ring-[var(--st-line2)]")}>{e.label}</button>
          ))}
        </div>
      </div>
      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <div className="relative min-w-0 flex-1">
          <Search size={15} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--st-hint)]" />
          <input data-st-slash value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") { setQ(""); e.currentTarget.blur(); } }} aria-label="Search by person or table" placeholder="Search by person or table" className={cx(FIELD, "pl-9 pr-9")} />
          {q ? <button type="button" aria-label="Clear search" onClick={() => setQ("")} className="absolute right-2 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-[var(--st-hint)]"><X size={14} /></button>
            : <kbd className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 rounded border border-[var(--st-line2)] px-1.5 text-[12px] text-[var(--st-hint)]">/</kbd>}
        </div>
        <div className="sm:w-[180px]">
          <SelectInput aria-label="Time range" value={span} onChange={(e) => setSpan(e.target.value)}>
            {SPANS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
          </SelectInput>
        </div>
        <button type="button" onClick={exportCsv} disabled={!shown.length} className="st-press st-hov-line inline-flex h-10 items-center justify-center gap-1.5 rounded-lg px-3 text-[14px] font-medium text-[var(--st-ink)] ring-1 ring-inset ring-[var(--st-line2)] disabled:opacity-50"><Download size={15} aria-hidden /> Export CSV</button>
      </div>
      <p className="mb-2 mt-3 text-[13px] text-[var(--st-ink2)]" aria-live="polite"><span className="st-mono">{shown.length}</span> of <span className="st-mono">{rows.length}</span> entries, newest first</p>
      {shown.length === 0 ? (
        <div className="rounded-xl bg-[var(--st-canvas)] px-4 py-6 text-center text-[13.5px] text-[var(--st-ink2)] ring-1 ring-inset ring-[var(--st-line)]">{rows.length === 0 ? "Nothing recorded yet." : "No entry matches these filters."}</div>
      ) : (
        <ul className="overflow-hidden rounded-xl ring-1 ring-inset ring-[var(--st-line)]">
          {shown.map((r) => <Entry key={r.id} row={r} open={open === r.id} onToggle={() => setOpen(open === r.id ? null : r.id)} />)}
        </ul>
      )}
    </section>
  );
}

function Entry({ row: r, open, onToggle }: { row: AuditRow; open: boolean; onToggle: () => void }) {
  const [diff, setDiff] = useState<AuditDiffField[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [instant, setInstant] = useState(false);
  const canExpand = r.action === "update" || r.action === "insert" || r.action === "delete";
  const toggle = (keyboard: boolean) => {
    setInstant(keyboard);
    if (!open && canExpand && !diff) start(async () => {
      const res = await auditDiff(r.id);
      if ("error" in res) setErr(res.error); else setDiff(res.fields);
    });
    onToggle();
  };
  return (
    <li className="border-t border-[var(--st-line)] first:border-t-0">
      <button type="button" aria-expanded={canExpand ? open : undefined} disabled={!canExpand}
        onClick={(e) => toggle(e.detail === 0)}
        className="st-hov flex w-full items-start gap-3 px-4 py-3 text-left disabled:cursor-default">
        <span className={cx("mt-0.5 inline-flex h-[22px] shrink-0 items-center rounded-md px-2 text-[11.5px] font-semibold uppercase tracking-[0.05em]", TONE[r.action] ?? "bg-[var(--st-canvas)] text-[var(--st-ink2)] ring-1 ring-inset ring-[var(--st-line)]")}>{r.action}</span>
        <span className="min-w-0 flex-1">
          <span className="block break-words text-[14px] font-medium text-[var(--st-ink)]">{titleFor(r)}</span>
          <span className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[13px] text-[var(--st-ink2)]">
            <span className="st-mono whitespace-nowrap">{r.when}</span>
            <span className="min-w-0 break-all">{r.actor ?? "system"}</span>
            <span className="st-mono">{r.table}{r.record ? ` (${r.record})` : ""}</span>
          </span>
        </span>
        {canExpand && <ChevronRight size={16} aria-hidden className={cx("st-chevron mt-1 shrink-0 text-[var(--st-hint)]", open && "rotate-90")} data-instant={instant || undefined} />}
      </button>
      {canExpand && (
        <div className="st-expand" data-open={open} data-instant={instant || undefined}>
          <div>
            <div className="px-4 pb-4">
              {pending && !diff ? <p className="text-[13px] text-[var(--st-ink2)]">Loading…</p>
                : err ? <p className="text-[13px] text-[var(--st-danger)]">{err}</p>
                : diff && diff.length === 0 ? <p className="text-[13px] text-[var(--st-ink2)]">No field changed.</p>
                : diff && (
                  <div className="grid gap-2 md:grid-cols-2">
                    {(["before", "after"] as const).map((side) => (
                      <div key={side} className="min-w-0 rounded-lg bg-[var(--st-canvas)] p-3 ring-1 ring-inset ring-[var(--st-line)]">
                        <div className="mb-1.5 text-[12px] font-semibold uppercase tracking-[0.06em] text-[var(--st-hint)]">{side === "before" ? "Before" : "After"}</div>
                        <dl className="space-y-1">
                          {diff.map((f) => (
                            <div key={f.field} className="grid grid-cols-[minmax(0,140px)_minmax(0,1fr)] gap-2 text-[13px]">
                              <dt className="st-mono truncate text-[var(--st-ink2)]">{f.field}</dt>
                              <dd className={cx("st-mono min-w-0 break-words", side === "after" && f.before !== f.after ? "text-[var(--st-green)]" : "text-[var(--st-ink)]")}>{f[side] ?? <span className="text-[var(--st-hint)]">empty</span>}</dd>
                            </div>
                          ))}
                        </dl>
                      </div>
                    ))}
                  </div>
                )}
            </div>
          </div>
        </div>
      )}
    </li>
  );
}
