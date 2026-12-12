"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { prefetchNoteBytes } from "@/components/note-bytes";
import { cx } from "@/components/kit";
import { fmtRange, fmtTime, hourLabel, hours1, NEAR_CAP, WEEK_CAP, type SchedRow, type SchedShift } from "./schedule-types";
import s from "./schedule.module.css";

/**
 * The two schedule views (Dec 12, 2026 redesign).
 *
 * Day: a swimlane per caregiver (or client), hours across the top, today's hours and the
 * workweek's total in the rail with a 3px meter that turns amber at 38 hours. Scheduled cards drag
 * sideways in 15-minute steps with a live time pill; past the window's edges they resist like a
 * rubber band. A live EVV card resists too and opens the lock instead of moving.
 *
 * Week: seven columns of time. Where more than two shifts overlap, the first two show and a
 * "+N more" pill opens the whole band in start order.
 */

/**
 * Fetches the notes behind the completed shifts on screen once the page is idle, a few at a time,
 * so opening one is instant (Sept 28, 2026). Hovering a card fetches that one at once.
 */
export function useWarmNotes(events: { status: string; visitId?: string | null }[]) {
  const ids = events.filter((e) => e.status === "completed" && e.visitId).map((e) => e.visitId!).join(",");
  useEffect(() => {
    if (!ids) return;
    const list = ids.split(",");
    let i = 0, stop = false;
    const next = () => { if (stop || i >= list.length) return; prefetchNoteBytes(list[i++]); window.setTimeout(next, 400); };
    const idle = (window as Window & { requestIdleCallback?: (cb: () => void) => number }).requestIdleCallback;
    const handle = idle ? idle(next) : window.setTimeout(next, 1500);
    return () => { stop = true; if (!idle) window.clearTimeout(handle); };
  }, [ids]);
}

export interface Pick { shift: SchedShift; el: HTMLElement }

const CAT: Record<string, string> = { ihs: s.ihs, hm: s.hm, respite: s.respite, other: s.other };
const catClass = (sh: SchedShift) => (sh.open ? s.open : CAT[sh.category] ?? s.other);

/** Greedy lanes for overlapping shifts in one row. */
function lanes(list: SchedShift[]) {
  const ends: number[] = [];
  const at = new Map<string, number>();
  for (const sh of [...list].sort((a, b) => a.startMin - b.startMin)) {
    let lane = ends.findIndex((e) => e <= sh.startMin);
    if (lane === -1) { lane = ends.length; ends.push(0); }
    ends[lane] = sh.endMin;
    at.set(sh.id, lane);
  }
  return { at, count: Math.max(1, ends.length) };
}

/** Apple-style resistance: the further past the edge, the less it gives. */
const rubber = (x: number, d = 110) => Math.sign(x) * (1 - 1 / ((Math.abs(x) * 0.55) / d + 1)) * d;

const ROW_LANE = 58;

export function DayTimeline({
  rows, shifts, group, filter, startHour, endHour, isToday, nowMin, selectedId, canManage, onPick, onMove, onLiveDrag,
}: {
  rows: SchedRow[];
  shifts: SchedShift[];
  group: "staff" | "client";
  filter: "all" | "open" | "live";
  startHour: number;
  endHour: number;
  isToday: boolean;
  nowMin: number;
  selectedId: string | null;
  canManage: boolean;
  onPick: (p: Pick) => void;
  onMove: (shift: SchedShift, startMin: number, el?: HTMLElement) => void;
  onLiveDrag: (p: Pick) => void;
}) {
  useWarmNotes(shifts);
  const span = (endHour - startHour) * 60;
  const pct = (m: number) => ((m - startHour * 60) / span) * 100;
  const hours = Array.from({ length: endHour - startHour + 1 }, (_, i) => startHour + i);
  const openLane = filter === "open";
  const lanesRows = openLane
    ? [{ id: "open", name: "Open Shifts", initials: "!", href: "", todayHours: 0, weekHours: 0 } as SchedRow]
    : rows;
  const showNow = isToday && nowMin >= startHour * 60 && nowMin <= endHour * 60;

  const grid = (
    <div className="pointer-events-none absolute inset-0">
      {hours.map((h) => <div key={h} className="absolute inset-y-0 w-px bg-[#181615]/[0.06]" style={{ left: `${pct(h * 60)}%` }} />)}
    </div>
  );

  return (
    <div className="min-w-0 flex-1 overflow-auto pb-24">
      <div className="min-w-[1080px]">
        <div className={cx(s.chrome, "grid grid-cols-[180px_1fr]")}>
          <div className="flex h-9 items-center justify-between border-r border-[#181615]/[0.07] px-3 text-[11.5px] font-semibold uppercase tracking-[0.06em] text-[#8C857D]">
            <span>{openLane ? "Open" : group === "staff" ? "Staff" : "Client"}</span><span>{openLane ? "Needs DSP" : "Hours"}</span>
          </div>
          <div className="relative h-9">
            {hours.slice(1, -1).map((h) => (
              <span key={h} className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 text-[12px] font-medium text-[#68625a] [font-variant-numeric:tabular-nums]" style={{ left: `${pct(h * 60)}%` }}>{hourLabel(h)}</span>
            ))}
            {showNow && <span className={s.nowPill} style={{ left: `${pct(nowMin)}%` }}>{fmtTime(nowMin).replace(/ [AP]M$/, "")}</span>}
          </div>
        </div>

        {lanesRows.length === 0 && (
          <p className="px-6 py-16 text-center text-[14px] text-[#68625a]">
            {filter === "live" ? "Nobody is clocked in right now." : filter === "open" ? "Every shift has a DSP." : "Nothing scheduled for this day."}
          </p>
        )}

        <div className="relative">
          {lanesRows.map((r) => {
            const mine = openLane ? shifts : shifts.filter((x) => (group === "staff" ? x.staffId : x.personId) === r.id);
            const { at, count } = lanes(mine);
            const amber = r.weekHours >= NEAR_CAP;
            return (
              <div key={r.id} className={cx("grid grid-cols-[180px_1fr] border-b border-[#181615]/[0.06]", openLane && "bg-[#FFF8F6]")}>
                <div className="flex items-center gap-2.5 border-r border-[#181615]/[0.07] px-3 py-2">
                  {openLane ? (
                    <>
                      <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-[#FBE5E1] text-[12px] font-bold text-[#A62B2B]">!</span>
                      <div className="min-w-0"><div className="text-[13.5px] font-semibold text-[#1a1816]">Open Shifts</div><div className="text-[12.5px] text-[#68625a]">{mine.length} unassigned</div></div>
                    </>
                  ) : (
                    <>
                      <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-[#f1f0ee] text-[11px] font-semibold text-[#46413c]">{r.initials}</span>
                      <div className="min-w-0 flex-1">
                        <Link href={r.href} className="block truncate text-[13.5px] font-semibold text-[#1a1816] hover:underline">{r.name}</Link>
                        <div className="text-[12.5px] text-[#68625a] [font-variant-numeric:tabular-nums]">
                          {hours1(r.todayHours)}h today, <span className={cx(amber && "font-semibold text-[#B45309]")}>{Math.round(r.weekHours)}h/{WEEK_CAP}h</span>
                        </div>
                        <div className="mt-1 h-[3px] w-full overflow-hidden rounded-full bg-[#181615]/[0.07]" role="meter" aria-valuemin={0} aria-valuemax={WEEK_CAP} aria-valuenow={Math.round(r.weekHours)} aria-label={`${r.name}, weekly hours`}>
                          <div className={cx("h-full rounded-full", amber ? "bg-[#B45309]" : "bg-[#231F1D]")} style={{ width: `${Math.min(100, (r.weekHours / WEEK_CAP) * 100)}%` }} />
                        </div>
                      </div>
                    </>
                  )}
                </div>
                <div className="relative" style={{ height: count * ROW_LANE + 8 }}>
                  {grid}
                  {!openLane && group === "staff" && mine.filter((sh) => sh.driveIn).map((sh) => {
                    const gap = sh.driveIn!.gapMins;
                    const mid = Math.max(startHour * 60, Math.min(endHour * 60, sh.startMin - gap / 2));
                    return (
                      <span key={`drive-${sh.id}`} className={s.drivePill} style={{ left: `${pct(mid)}%`, top: 4 + (at.get(sh.id) ?? 0) * ROW_LANE + (gap >= 45 ? (ROW_LANE - 8) / 2 : ROW_LANE - 9) }} title={`About ${sh.driveIn!.mins} minutes of driving, ${gap} minutes between visits`}>
                        <CarIcon />~{sh.driveIn!.mins}m drive
                      </span>
                    );
                  })}
                  {mine.map((sh) => (
                    <DayCard
                      key={sh.id}
                      shift={sh}
                      title={openLane || group === "staff" ? sh.personName : sh.staffName}
                      left={pct(sh.startMin)}
                      width={pct(Math.min(sh.endMin, endHour * 60)) - pct(Math.max(sh.startMin, startHour * 60))}
                      top={4 + (at.get(sh.id) ?? 0) * ROW_LANE}
                      span={span}
                      minStart={startHour * 60}
                      maxEnd={endHour * 60}
                      selected={selectedId === sh.id}
                      draggable={canManage && sh.status === "scheduled" && !sh.live}
                      onPick={onPick}
                      onMove={onMove}
                      onLiveDrag={canManage && sh.live ? onLiveDrag : undefined}
                    />
                  ))}
                </div>
              </div>
            );
          })}
          {showNow && lanesRows.length > 0 && (
            <div className="pointer-events-none absolute inset-y-0 left-[180px] right-0">
              <div className={s.nowLine} style={{ left: `${pct(nowMin)}%` }} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function DayCard({ shift, title, left, width, top, span, minStart, maxEnd, selected, draggable, onPick, onMove, onLiveDrag }: {
  shift: SchedShift; title: string; left: number; width: number; top: number; span: number; minStart: number; maxEnd: number;
  selected: boolean; draggable: boolean;
  onPick: (p: Pick) => void; onMove: (shift: SchedShift, startMin: number, el?: HTMLElement) => void; onLiveDrag?: (p: Pick) => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const drag = useRef<{ x: number; id: number; pxPerMin: number; moved: boolean } | null>(null);
  const [dx, setDx] = useState(0);
  const [preview, setPreview] = useState<number | null>(null);
  const len = shift.endMin - shift.startMin;

  const onDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || (!draggable && !onLiveDrag)) return;
    const lane = ref.current?.parentElement;
    if (!lane) return;
    drag.current = { x: e.clientX, id: e.pointerId, pxPerMin: lane.clientWidth / span, moved: false };
  };
  const onMoveEv = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const raw = e.clientX - d.x;
    if (!d.moved) {
      if (Math.abs(raw) < 5) return;
      d.moved = true;
      ref.current?.setPointerCapture(e.pointerId);
    }
    if (!draggable) { setDx(rubber(raw, 26)); return; }
    const want = shift.startMin + raw / d.pxPerMin;
    const lo = minStart, hi = maxEnd - len;
    if (want < lo) { setDx((lo - shift.startMin) * d.pxPerMin + rubber((want - lo) * d.pxPerMin)); setPreview(lo); return; }
    if (want > hi) { setDx((hi - shift.startMin) * d.pxPerMin + rubber((want - hi) * d.pxPerMin)); setPreview(hi); return; }
    const snapped = Math.round(want / 15) * 15;
    setDx((snapped - shift.startMin) * d.pxPerMin);
    setPreview(snapped);
  };
  const onUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.id !== e.pointerId || !d.moved) return;
    if (ref.current?.hasPointerCapture(e.pointerId)) ref.current.releasePointerCapture(e.pointerId);
    const target = preview;
    setDx(0);
    setPreview(null);
    if (!draggable) { if (onLiveDrag && ref.current) onLiveDrag({ shift, el: ref.current }); return; }
    if (target != null && target !== shift.startMin) onMove(shift, target, ref.current ?? undefined);
  };
  // A drag swallows the click that follows it; a plain click opens Point & Ask.
  const onClick = () => { if (ref.current) onPick({ shift, el: ref.current }); };
  const suppress = useRef(false);

  const dragging = preview != null || dx !== 0;
  return (
    <button
      ref={ref}
      type="button"
      data-selected={selected}
      data-dragging={dragging}
      data-cancelled={shift.status === "cancelled"}
      data-pill={shift.offered != null || shift.unitsLeft != null}
      onPointerDown={onDown}
      onPointerMove={onMoveEv}
      onPointerUp={(e) => { suppress.current = Boolean(drag.current?.moved); onUp(e); }}
      onPointerCancel={() => { drag.current = null; setDx(0); setPreview(null); }}
      onClick={() => { if (suppress.current) { suppress.current = false; return; } onClick(); }}
      onMouseEnter={() => { if (shift.status === "completed" && shift.visitId) prefetchNoteBytes(shift.visitId); }}
      aria-label={`${title}, ${fmtRange(shift.startMin, shift.endMin)}, ${shift.service}${shift.live ? ", live EVV" : ""}${shift.open ? ", needs a DSP" : ""}${shift.unitsLeft != null ? `, ${shift.unitsLeft} units left` : ""}${shift.offered != null ? `, offered to ${shift.offered}` : ""}`}
      className={cx(s.card, catClass(shift))}
      style={{ left: `${left}%`, width: `calc(${Math.max(width, 2)}% - 4px)`, top, height: ROW_LANE - 8, transform: dx ? `translateX(${dx}px)` : undefined, transition: dragging ? "none" : undefined }}
    >
      {preview != null && <span className={s.dragPill}>{fmtRange(preview, preview + len)}</span>}
      <span className={s.cardTitle}>{title}</span>
      <span className={s.cardMeta}>{fmtRange(shift.startMin, shift.endMin)}, {shift.service}</span>
      {shift.offered != null ? <span className={cx(s.cornerPill, s.offerPill)}>Offered ({shift.offered})</span>
        : shift.unitsLeft != null ? <span className={cx(s.cornerPill, s.unitsPill)} title="Authorization almost used up">{shift.unitsLeft}u left</span>
        : shift.live ? <span className={s.live} aria-hidden /> : null}
    </button>
  );
}

function CarIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M5 17h14M6 17v2M18 17v2M4 13l2-5a2 2 0 0 1 1.9-1.4h8.2A2 2 0 0 1 18 8l2 5v4H4z" /><circle cx="8" cy="14" r="1" /><circle cx="16" cy="14" r="1" />
    </svg>
  );
}

/* ------------------------------------------------------------------ Week */

export interface WeekDay { date: string; weekday: string; day: number; today: boolean; dayHref: string }

const HOUR_PX = 58;

/** Clusters of shifts that overlap one another, in start order. */
function clusters(list: SchedShift[]) {
  const out: SchedShift[][] = [];
  let cur: SchedShift[] = [], end = -1;
  for (const sh of [...list].sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin)) {
    if (cur.length && sh.startMin >= end) { out.push(cur); cur = []; end = -1; }
    cur.push(sh);
    end = Math.max(end, sh.endMin);
  }
  if (cur.length) out.push(cur);
  return out;
}

const partOfDay = (m: number) => (m < 720 ? "Morning" : m < 1020 ? "Afternoon" : "Evening");

export function WeekStack({ days, shifts, startHour, endHour, nowMin, selectedId, onPick }: {
  days: WeekDay[];
  shifts: SchedShift[];
  startHour: number;
  endHour: number;
  nowMin: number;
  selectedId: string | null;
  onPick: (p: Pick) => void;
}) {
  useWarmNotes(shifts);
  const [stack, setStack] = useState<{ band: string; list: SchedShift[]; day: WeekDay; total: number; rect: DOMRect } | null>(null);
  const hours = Array.from({ length: endHour - startHour }, (_, i) => startHour + i);
  const y = (m: number) => ((Math.max(m, startHour * 60) - startHour * 60) / 60) * HOUR_PX;
  const height = (endHour - startHour) * HOUR_PX;
  const cols = `56px repeat(${days.length}, minmax(130px, 1fr))`;

  return (
    <div className="min-w-0 flex-1 overflow-auto pb-24">
      <div className="min-w-[1000px]">
        <div className={cx(s.chrome, "grid")} style={{ gridTemplateColumns: cols }}>
          <div className="flex h-10 items-end justify-center pb-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#8C857D]">CST</div>
          {days.map((d) => {
            const n = shifts.filter((x) => x.date === d.date).length;
            return (
              <Link key={d.date} href={d.dayHref} scroll={false} className="flex h-10 items-center justify-center gap-1.5 text-[13.5px] font-semibold text-[#46413c] hover:text-[#1a1816]">
                {d.weekday}
                {d.today ? <span className="flex size-6 items-center justify-center rounded-full bg-[#e5484d] text-[12px] text-white">{d.day}</span> : <span>{d.day}</span>}
                {d.today && n > 0 && <span className="rounded-full bg-[#f1f0ee] px-1.5 text-[11.5px] font-semibold text-[#68625a] [font-variant-numeric:tabular-nums]">{n}</span>}
              </Link>
            );
          })}
        </div>

        <div className="relative grid" style={{ gridTemplateColumns: cols }}>
          <div className="relative" style={{ height }}>
            {hours.map((h) => <span key={h} className="absolute right-2 -translate-y-1/2 text-[11.5px] font-medium text-[#8C857D] [font-variant-numeric:tabular-nums]" style={{ top: (h - startHour) * HOUR_PX }}>{h === startHour ? "" : hourLabel(h)}</span>)}
          </div>
          {days.map((d) => {
            const mine = shifts.filter((x) => x.date === d.date);
            return (
              <div key={d.date} className={cx("relative border-l border-[#181615]/[0.06]", d.today && "bg-[#fbfaf8]")} style={{ height }}>
                {hours.map((h) => <div key={h} className="absolute inset-x-0 h-px bg-[#181615]/[0.05]" style={{ top: (h - startHour) * HOUR_PX }} />)}
                {d.today && nowMin >= startHour * 60 && nowMin <= endHour * 60 && (
                  <div className="pointer-events-none absolute inset-x-0 z-[1] h-[1.5px] bg-[#e5484d]" style={{ top: y(nowMin) }}><span className="absolute -left-1 -top-[3px] size-2 rounded-full bg-[#e5484d]" /></div>
                )}
                {clusters(mine).map((band, bi) => {
                  const lanesOf = lanes(band);
                  const crowded = band.length > 2;
                  const shown = crowded ? band.slice(0, 2) : band;
                  const nLanes = crowded ? 2 : lanesOf.count;
                  const bandEnd = Math.max(...shown.map((x) => x.endMin));
                  const key = `${d.date}-${bi}`;
                  return (
                    <div key={key}>
                      {shown.map((sh, i) => {
                        const lane = crowded ? i : lanesOf.at.get(sh.id) ?? 0;
                        const top = y(sh.startMin), h = Math.max(30, y(Math.min(sh.endMin, endHour * 60)) - top - 3);
                        const narrow = nLanes > 1;
                        return (
                          <button
                            key={sh.id}
                            type="button"
                            data-selected={selectedId === sh.id}
                            data-cancelled={sh.status === "cancelled"}
                            onClick={(e) => onPick({ shift: sh, el: e.currentTarget })}
                            onMouseEnter={() => { if (sh.status === "completed" && sh.visitId) prefetchNoteBytes(sh.visitId); }}
                            aria-label={`${sh.personName}, ${fmtRange(sh.startMin, sh.endMin)}, ${sh.service}, ${sh.staffName}${sh.live ? ", live EVV" : ""}`}
                            className={cx(s.card, catClass(sh), "!justify-start")}
                            style={{ top, height: h, left: `calc(${(lane / nLanes) * 100}% + 4px)`, width: `calc(${100 / nLanes}% - 8px)` }}
                          >
                            <span className={s.cardTitle}>{sh.personName}</span>
                            <span className={s.cardMeta}>{narrow ? fmtTime(sh.startMin).replace(":00", "").replace(" AM", "a").replace(" PM", "p") : `${fmtRange(sh.startMin, sh.endMin)}, ${sh.service}`}</span>
                            <span className={s.cardMeta}>{narrow ? sh.service : sh.staffName}</span>
                            {sh.live && <span className={s.live} aria-hidden />}
                          </button>
                        );
                      })}
                      {crowded && (
                        <button
                          type="button"
                          onClick={(e) => setStack({ band: key, list: band, day: d, total: mine.length, rect: e.currentTarget.getBoundingClientRect() })}
                          aria-expanded={stack?.band === key}
                          className={cx(s.btn, "absolute inset-x-1 z-[3] flex h-7 items-center justify-between rounded-lg px-2.5 text-[12.5px] font-semibold")}
                          style={{ top: Math.min(y(bandEnd) + 2, height - 30) }}
                        >
                          <span>+{band.length - 2} more</span><span className="font-medium text-[#68625a]">{band.length} total</span>
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
      {stack && <StackPopover list={stack.list} day={stack.day} total={stack.total} rect={stack.rect} onClose={() => setStack(null)} onPick={(sh, el) => { setStack(null); onPick({ shift: sh, el }); }} />}
    </div>
  );
}

function StackPopover({ list, day, total, rect, onClose, onPick }: { list: SchedShift[]; day: WeekDay; total: number; rect: DOMRect; onClose: () => void; onPick: (sh: SchedShift, el: HTMLElement) => void }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const raf = requestAnimationFrame(() => setOpen(true));
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => { cancelAnimationFrame(raf); document.removeEventListener("keydown", onKey); };
  }, [onClose]);
  const sorted = [...list].sort((a, b) => a.startMin - b.startMin);
  const vw = window.innerWidth, vh = window.innerHeight;
  const W = 310;
  const left = Math.max(12, Math.min(vw - W - 12, rect.left + rect.width / 2 - W / 2));
  const below = rect.bottom < vh * 0.6;
  return (
    <>
      <div className="fixed inset-0 z-[55]" onClick={onClose} aria-hidden />
      <div
        role="dialog"
        aria-label={`${day.weekday} ${day.day}, ${list.length} shifts`}
        className={cx(s.pop, s.glass, "fixed z-[56] flex max-h-[min(440px,calc(100vh-24px))] flex-col overflow-hidden rounded-xl")}
        data-state={open ? "open" : "closed"}
        style={{ width: W, left, transformOrigin: `${Math.round(rect.left + rect.width / 2 - left)}px ${below ? "0px" : "100%"}`, ...(below ? { top: rect.bottom + 6 } : { bottom: vh - rect.top + 6 }) }}
      >
        <div className="flex shrink-0 items-center justify-between px-3 py-2.5">
          <span className="text-[13.5px] font-semibold text-[#1a1816]">{day.weekday} {day.day} {partOfDay(sorted[0]!.startMin)} ({list.length} shifts)</span>
          <button type="button" onClick={onClose} aria-label="Close" className={cx(s.btn, "flex size-6 items-center justify-center rounded-full text-[12px]")}>✕</button>
        </div>
        <div className="min-h-0 flex-1 space-y-1 overflow-y-auto px-2 pb-2">
          {sorted.map((sh) => (
            <button
              key={sh.id}
              type="button"
              onClick={(e) => onPick(sh, e.currentTarget)}
              className={cx(s.card, catClass(sh), "!relative !block w-full !py-2")}
            >
              <span className="flex items-baseline justify-between gap-2">
                <span className={s.cardTitle}>{sh.personName}</span>
                <span className="shrink-0 text-[12.5px] font-semibold text-[#1a1816] [font-variant-numeric:tabular-nums]">{fmtRange(sh.startMin, sh.endMin)}</span>
              </span>
              <span className={cx(s.cardMeta, "block")}>{sh.staffName}, {sh.service}{sh.live ? ", Live EVV" : ""}</span>
            </button>
          ))}
        </div>
        <div className="shrink-0 p-2">
          <Link href={day.dayHref} scroll={false} className={cx(s.btnInk, "flex h-9 items-center justify-center rounded-lg text-[13.5px] font-semibold")}>Open all {total} in Day Timeline</Link>
        </div>
      </div>
    </>
  );
}
