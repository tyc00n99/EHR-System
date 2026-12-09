"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { cx } from "@/components/kit";
import { bestMatch, fingerprint, overlapRanges, segments, WARN_PCT, type Fingerprint } from "@/lib/note-similarity";
import { auditMatch } from "../record-actions";

/**
 * Audit Protection in the service record (Dec 9, 2026). Scores the narrative against the
 * caregiver's recent notes as they type (fingerprints only), marks the overlapping phrases in
 * place, and once the score reaches 75% asks the server for the matched note so it can be shown
 * beside a prompt for one specific detail from today.
 */

export interface AuditBaseline { id: string; fp: Fingerprint }
export interface AuditMatchNote { id: string; date: string; author: string; text: string }

const MARK = "rounded-[2px] bg-warn-soft underline decoration-warn/70 decoration-[1.5px] underline-offset-[3px]";

export function useAuditProtection(visitId: string, note: string, baselines: AuditBaseline[]) {
  const local = useMemo(() => (note.trim() && baselines.length ? bestMatch(note, baselines) : null), [note, baselines]);
  const pct = local?.pct ?? 0;
  const warn = pct >= WARN_PCT;
  const ranges = useMemo(() => (warn && local ? overlapRanges(note, local.match.fp) : []), [warn, local, note]);
  const [fetched, setFetched] = useState<{ key: string; match: AuditMatchNote | null } | null>(null);
  const key = warn && local ? local.match.id : "";
  useEffect(() => {
    if (!key) return;
    const t = setTimeout(() => {
      void auditMatch(visitId, note).then((r) => setFetched({ key, match: r.match ?? null }));
    }, 500);
    return () => clearTimeout(t);
    // The matched note only changes when the best baseline changes; the text is read once per match.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, visitId]);
  const match = fetched && fetched.key === key ? fetched.match : null;
  return { pct, warn, ranges, match };
}

/** A textarea with the overlapping phrases marked behind it, scroll-locked to the text. */
export function MarkedTextarea({ value, onChange, ranges, warn, className, ...rest }: {
  value: string; onChange: (v: string) => void; ranges: [number, number][]; warn: boolean; className?: string; name?: string; placeholder?: string;
}) {
  const back = useRef<HTMLDivElement>(null);
  const shared = "whitespace-pre-wrap break-words px-3 py-2 text-[15px] leading-6 [overflow-wrap:anywhere]";
  return (
    <div className={cx("relative rounded-[10px] border bg-white transition-colors", warn ? "border-warn ring-4 ring-warn-soft" : "border-line focus-within:border-primary", className)}>
      <div ref={back} aria-hidden className={cx(shared, "pointer-events-none absolute inset-0 overflow-hidden text-transparent")}>
        {segments(value, ranges).map((s, i) => (s.hit ? <mark key={i} className={cx(MARK, "text-transparent")}>{s.text}</mark> : <span key={i}>{s.text}</span>))}
        {"\n"}
      </div>
      <textarea
        {...rest}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onScroll={(e) => { if (back.current) back.current.scrollTop = e.currentTarget.scrollTop; }}
        className={cx(shared, "own-focus relative block min-h-28 w-full resize-y bg-transparent text-text outline-none placeholder:text-hint")}
      />
    </div>
  );
}

export function Marked({ text, ranges }: { text: string; ranges: [number, number][] }) {
  return <>{segments(text, ranges).map((s, i) => (s.hit ? <mark key={i} className={cx(MARK, "text-text")}>{s.text}</mark> : <span key={i}>{s.text}</span>))}</>;
}

/** The card under the narrative: the matched note on the left, what to add on the right. */
export function AuditAlert({ pct, match, note, personFirst, visitDay }: { pct: number; match: AuditMatchNote | null; note: string; personFirst: string; visitDay: string }) {
  const ranges = useMemo(() => (match ? overlapRanges(match.text, fingerprint(note)) : []), [match, note]);
  const shortDate = match ? match.date.replace(/, \d{4}$/, "") : "an earlier";
  return (
    <div role="alert" className="mt-3 rounded-xl border border-warn/50 border-l-[3px] border-l-warn bg-[#f7f6f2] px-4 py-3.5">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="min-w-0 flex-1 text-[15px] font-semibold text-text-strong">Matches {shortDate} note closely ({pct}% text overlap) — add one specific detail from today</span>
        <span className="text-[13px] font-semibold text-warn">Audit protection triggered</span>
      </div>
      <p className="mt-1 text-[14px] text-muted-foreground">Identical shift notes across dates put claims at risk during audits. Add today&apos;s conversation, task variation, or how {personFirst} responded.</p>
      <div className="mt-3 grid gap-4 border-t border-line-soft pt-3 md:grid-cols-2">
        <div className="min-w-0">
          <div className="text-[12.5px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">{match ? `${match.date}${match.author ? ` (${match.author})` : ""}` : "Matched note"}</div>
          <p className="mt-1.5 text-[14px] leading-6 text-text">{match ? <Marked text={match.text} ranges={ranges} /> : "Loading the matched note"}</p>
        </div>
        <div className="min-w-0">
          <div className="text-[12.5px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Suggested detail to add today ({visitDay})</div>
          <p className="mt-1.5 text-[14px] leading-6 text-muted-foreground">Write one thing only today could hold: something {personFirst} said in their own words, a task done another way than usual, or how {personFirst} responded to the prompt or support you gave.</p>
        </div>
      </div>
    </div>
  );
}
