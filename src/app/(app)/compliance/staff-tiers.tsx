"use client";

import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { cx } from "@/components/kit";
import { exceptionLabel, exceptions, meterTicks, staffTier, type HubCell, type StaffTier } from "@/lib/compliance-hub";

export interface TierRow {
  id: string; name: string; fullName: string; title: string; hired: string; verified: string | null;
  fraction: { ok: number; total: number }; file: HubCell[];
  flags: { id: string; kind: string }[]; dmHref: string | null;
}

const TIERS: { key: StaffTier; label: string; aside: string }[] = [
  { key: "green", label: "100% compliant", aside: "" },
  { key: "amber", label: "Due within 30 days", aside: "Upcoming renewals" },
  { key: "red", label: "Action required (late / missing)", aside: "Licensing exposure" },
];

/**
 * 3A-1 (Dec 14, 2026, Tycoon's workspace kit): the 13-item personnel matrix grouped green, amber,
 * red, each row a 13-tick meter. An exception row opens a resolution shelf under it, indented with
 * an L-shaped connector. Groups and shelves collapse on grid-template-rows (0fr to 1fr) plus
 * opacity, never display:none, so a second click mid-animation reverses it.
 * Nothing here writes: every pill opens the audited form or list where the fix is recorded.
 */
export function StaffTiers({ rows, startCollapsed, onOpenFile }: { rows: TierRow[]; startCollapsed: boolean; onOpenFile: (id: string) => void }) {
  const [greenOpen, setGreenOpen] = useState(!startCollapsed);
  const [shelf, setShelf] = useState<string | null>(() => rows.find((r) => staffTier(r.file) === "red")?.id ?? null);
  const grouped = TIERS.map((t) => ({ ...t, rows: rows.filter((r) => staffTier(r.file) === t.key) }));

  if (!rows.length) return <p className="px-6 py-10 text-center text-[0.9375rem] text-[var(--cp-ink2)]">No active staff match.</p>;

  return (
    <div role="table" aria-label="245D personnel files" className="cp3-table overflow-hidden rounded-2xl border border-[var(--cp-line)] bg-[var(--cp-sheet)]">
      <div role="row" className="cp3-grid cp3-head">
        <span role="columnheader">Staff member</span>
        <span role="columnheader">13-tick 245D meter</span>
        <span role="columnheader" className="max-md:hidden">Exception status</span>
        <span role="columnheader" className="max-lg:hidden">Last verified</span>
        <span role="columnheader" className="text-right">Score</span>
      </div>
      {grouped.map((g) => g.rows.length > 0 && (
        <div key={g.key} role="rowgroup" data-tier={g.key}>
          <div className="cp3-tier flex items-center gap-2 px-6" data-tier={g.key}>
            <span aria-hidden className="cp3-tier-dot size-2.5 rounded-full" />
            <span className="cp3-tier-label">{g.label}, {g.rows.length} staff</span>
            <span className="ml-auto">
              {g.key === "green"
                ? <button type="button" aria-expanded={greenOpen} onClick={() => setGreenOpen((o) => !o)} className="cp3-tier-label cp3-press inline-flex items-center gap-1 normal-case tracking-normal">
                    {greenOpen ? "Collapse" : "Expand"}<ChevronDown aria-hidden className={cx("size-3.5 transition-transform duration-200", greenOpen && "rotate-180")} />
                  </button>
                : <span className="cp3-tier-aside">{g.aside}</span>}
            </span>
          </div>
          <div className="cp3-collapse" data-open={g.key !== "green" || greenOpen ? "" : undefined} inert={g.key === "green" && !greenOpen ? true : undefined}>
            <div className="min-h-0">
              {g.rows.map((r) => <Row key={r.id} r={r} tier={g.key} open={shelf === r.id} onToggle={() => setShelf((s) => (s === r.id ? null : r.id))} onOpenFile={onOpenFile} />)}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

function Row({ r, tier, open, onToggle, onOpenFile }: { r: TierRow; tier: StaffTier; open: boolean; onToggle: () => void; onOpenFile: (id: string) => void }) {
  const ex = exceptions(r.file);
  const worst = ex[0];
  const ticks = meterTicks(r.file);
  const actionable = tier !== "green";
  const shelfId = `shelf-${r.id}`;
  return (
    <div role="row" className="cp3-row">
      <div className={cx("cp3-grid cp3-cells", actionable && "cursor-pointer")} onClick={actionable ? onToggle : undefined}>
        <span role="cell" className="min-w-0">
          <button type="button" onClick={(e) => { e.stopPropagation(); onOpenFile(r.id); }} className="block max-w-full truncate text-left text-[0.9375rem] font-semibold text-[var(--cp-ink)] hover:underline">{r.fullName}</button>
          <span className="block truncate text-[0.8125rem] text-[var(--cp-ink2)] cp-num">{[r.title, r.hired].filter(Boolean).join(", ")}</span>
        </span>
        <span role="cell">
          <button type="button" aria-label={`${r.fraction.ok} of ${r.fraction.total} items current${actionable ? ", show what needs doing" : ""}`} aria-expanded={actionable ? open : undefined} aria-controls={actionable ? shelfId : undefined}
            onClick={(e) => { e.stopPropagation(); if (actionable) onToggle(); }} disabled={!actionable} className="cp3-meter flex items-center gap-[3px] disabled:cursor-default">
            {ticks.map((t, i) => <span key={i} aria-hidden className="cp3-tick" data-t={t} data-tier={tier} />)}
          </button>
        </span>
        <span role="cell" className="max-md:hidden">
          {worst ? <span className="cp3-badge" data-tone={tier}>{exceptionLabel(worst)}</span> : <span className="cp3-badge" data-tone="green">100% current</span>}
        </span>
        <span role="cell" className="text-[0.875rem] text-[var(--cp-ink2)] cp-num max-lg:hidden">{r.verified ?? (r.file.some((c) => c.status === "pending") ? "Pending DHS" : "Not recorded")}</span>
        <span role="cell" className={cx("text-right text-[0.9375rem] font-semibold cp-num", tier === "green" ? "text-[var(--cp-green)]" : "text-[var(--cp-ink)]")}>{r.fraction.ok} / {r.fraction.total}</span>
      </div>
      {actionable && (
        <div id={shelfId} className="cp3-collapse" data-open={open ? "" : undefined} inert={!open ? true : undefined}>
          <div className="min-h-0">
            <div className="cp3-shelf-wrap">
              <span aria-hidden className="cp3-elbow" />
              <div className="cp3-shelf" data-tier={tier}>
                {ex.map((c) => (
                  <div key={c.key} className="flex flex-col gap-2.5 py-1.5 sm:flex-row sm:items-center sm:gap-4">
                    <div className="min-w-0 flex-1">
                      <p className="text-[0.9375rem] font-semibold text-[var(--cp-ink)] cp-num">{shelfTitle(c)}</p>
                      <p className="mt-0.5 text-[0.8125rem] text-[var(--cp-ink2)] cp-num">
                        {c.cite}
                        {r.flags.length > 0 && <>, also has <b className="font-semibold text-[var(--cp-ink)]">{r.flags.length} note audit {r.flags.length === 1 ? "flag" : "flags"}</b>{r.flags.some((f) => f.kind === "mobile_sync_conflict") ? " (offline diff)" : ""}</>}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-wrap gap-2">
                      {r.flags[0] && <Link href={`/compliance?view=notes&task=${r.flags[0].id}`} className="cp3-pill cp3-press">View note diff</Link>}
                      {r.dmHref && <Link href={r.dmHref} className="cp3-pill cp3-press">Ask {r.fullName.split(" ")[0]} for the PDF</Link>}
                      <Link href={`/staff/${r.id}?tab=compliance&item=${c.key}&record=1`} className="cp3-pill cp3-pill-dark cp3-press">{c.status === "missing" || c.status === "undocumented" ? "Attach PDF" : "Log renewal PDF"}</Link>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const dayFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
function shelfTitle(c: HubCell) {
  const due = c.due ? dayFmt.format(new Date(`${c.due}T12:00:00Z`)) : null;
  if (c.status === "overdue") return `${c.label}, expired ${due} (${Math.abs(c.days ?? 0)} ${Math.abs(c.days ?? 0) === 1 ? "day" : "days"} overdue)`;
  if (c.status === "missing") return `${c.label}, not on file`;
  if (c.status === "undocumented") return `${c.label}, recorded with no PDF attached`;
  if (c.status === "pending") return `${c.label}, waiting on the DHS determination`;
  return `${c.label}, due ${due} (in ${c.days} ${c.days === 1 ? "day" : "days"})`;
}
