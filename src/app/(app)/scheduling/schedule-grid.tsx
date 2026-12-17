"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { MoreVertical } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { prefetchNoteBytes } from "@/components/note-bytes";
import { cx } from "@/components/kit";
import { fmtElapsed, fmtRange, fmtSpan, fmtTime, hourLabel, hours1, LOW_UNITS, type SchedRow, type SchedShift } from "./schedule-types";
import { fmtMoneyShort } from "@/lib/schedule-overtime";
import type { TipHandlers } from "./shift-tip";
import s from "./schedule.module.css";

/**
 * The two schedule views (Dec 12, 2026 redesign).
 *
 * Day: a swimlane per caregiver (or client), hours across the top, today's hours and the
 * workweek's total in the rail with a 3px meter that turns amber at 38 hours. Scheduled cards drag
 * sideways in 15-minute steps with a live time pill; past the window's edges they resist like a
 * rubber band. A live EVV card resists too and opens the lock instead of moving.
 *
 * Week (Dec 14, 2026, Tycoon's "10 of 10" references): a participant by day grid. Rows are the
 * caseload in Clients and the roster in Team, cells hold that day's cards in start order, and in
 * Team the drive between two consecutive visits sits in the gap. Empty cells stay empty until
 * hovered, when a dashed "+ Add shift" fades in.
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

/** A scheduled shift past the weekly overtime line: "$62 OT", or "2.5h OT" when dollars are hidden. */
const otLabel = (sh: SchedShift) => (sh.status !== "scheduled" || sh.overtimeHours <= 0 ? null : sh.preventableOtCost != null ? `${fmtMoneyShort(sh.preventableOtCost)} OT` : `${hours1(sh.overtimeHours)}h OT`);
const otAria = (sh: SchedShift) => { const l = otLabel(sh); return l ? `, ${sh.overtimeHours} overtime hours${sh.preventableOtCost != null ? `, ${fmtMoneyShort(sh.preventableOtCost)} premium` : ""}` : ""; };

/**
 * Weekly hours against the agency's overtime line: a 3px track whose fill scales from the left
 * (transform only, 280ms), espresso at straight time, amber past the line.
 */
export function CapacityBar({ hours, line, label }: { hours: number; line: number; label: string }) {
  const scale = Math.max(0, Math.min(1, hours / line));
  return (
    <div className={s.capTrack} role="meter" aria-valuemin={0} aria-valuemax={line} aria-valuenow={Math.round(hours * 10) / 10} aria-label={label}>
      <div className={s.capFill} data-over={hours > line} style={{ transform: `scaleX(${scale})` }} />
    </div>
  );
}

const TONE: Record<string, string> = { lavender: s.tLavender, sky: s.tSky, sand: s.tSand, sage: s.tSage, stone: s.tStone, amber: s.respite, slate: s.other };
const catClass = (sh: SchedShift) => (sh.open && sh.state === "upcoming" ? s.open : TONE[sh.tone] ?? s.other);

/** "Missed, IHS w/o training": the state leads on a missed card, so it reads without the colour. */
const serviceLine = (sh: SchedShift) => (sh.state === "missed" ? `Missed, ${sh.service}` : sh.service);
const stateAria = (sh: SchedShift) => (sh.state === "completed" ? ", completed" : sh.state === "missed" ? ", missed" : sh.state === "live" ? ", live now" : sh.state === "cancelled" ? ", cancelled" : "");

/**
 * The 16px corner badge: a sage circle with a drawn check for Completed, a red circle with a drawn
 * cross for Missed, a pulsing sage dot for Live. Upcoming and cancelled carry none. SVG only.
 */
export function StateBadge({ state, inline = false }: { state: SchedShift["state"]; inline?: boolean }) {
  if (state === "completed") {
    return (
      <span className={cx(s.badge, inline && s.badgeInline, s.badgeDone)} role="img" aria-label="Completed">
        <svg width="9" height="9" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M3.5 8.5 6.5 11.5 12.5 4.5" /></svg>
      </span>
    );
  }
  if (state === "missed") {
    return (
      <span className={cx(s.badge, inline && s.badgeInline, s.badgeMissed)} role="img" aria-label="Missed">
        <svg width="9" height="9" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" /></svg>
      </span>
    );
  }
  if (state === "live") {
    return (
      <span className={cx(s.badge, inline && s.badgeInline, s.badgeLive)} role="img" aria-label="Live">
        <span className={s.liveRing} aria-hidden /><span className={s.liveCore} aria-hidden />
      </span>
    );
  }
  return null;
}

/** Flags that are not the state: open, offered, units running out, overtime. Never in the corner. */
function Flags({ sh }: { sh: SchedShift }) {
  const ot = otLabel(sh);
  const items = [
    sh.open && sh.state === "upcoming" ? <span key="open" className={cx(s.pill, s.pillOpen)}>Open</span> : null,
    sh.offered != null ? <span key="off" className={cx(s.pill, s.pillOffer)}>{sh.offered} offer{sh.offered === 1 ? "" : "s"}</span> : null,
    sh.unitsLeft != null && sh.state !== "completed" ? <span key="u" className={cx(s.pill, s.pillUnits)}>{sh.unitsLeft}u left</span> : null,
    ot ? <span key="ot" className={cx(s.pill, s.pillOt)}>{ot}</span> : null,
    sh.status === "cancelled" ? <span key="c" className={cx(s.pill, s.pillCancelled)}>Cancelled</span> : null,
  ].filter(Boolean);
  return items.length ? <span className={s.flags}>{items}</span> : null;
}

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

const ROW_LANE = 68;

export function DayTimeline({
  rows, shifts, group, filter, startHour, endHour, isToday, nowMin, selectedId, canManage, onPick, onMove, onLiveDrag, tip, weeklyLine,
}: {
  weeklyLine: number;
  rows: SchedRow[];
  shifts: SchedShift[];
  group: "staff" | "client";
  filter: "all" | "missed" | "live" | "open";
  startHour: number;
  endHour: number;
  isToday: boolean;
  nowMin: number;
  selectedId: string | null;
  canManage: boolean;
  onPick: (p: Pick) => void;
  onMove: (shift: SchedShift, startMin: number, el?: HTMLElement) => void;
  onLiveDrag: (p: Pick) => void;
  tip: TipHandlers;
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
            {filter === "live" ? "Nobody is clocked in right now." : filter === "missed" ? "No missed visits on this day." : filter === "open" ? "Every shift has a DSP." : "Nothing scheduled for this day."}
          </p>
        )}

        <div className="relative">
          {lanesRows.map((r) => {
            const mine = openLane ? shifts : shifts.filter((x) => (group === "staff" ? x.staffId : x.personId) === r.id);
            const { at, count } = lanes(mine);
            const amber = r.weekHours >= weeklyLine - 2;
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
                          {hours1(r.todayHours)}h today, <span className={cx(amber && "font-semibold text-[#9A5B13]")}>{hours1(r.weekHours)}h/{weeklyLine}h</span>
                        </div>
                        {group === "staff" && <div className="mt-1"><CapacityBar hours={r.weekHours} line={weeklyLine} label={`${r.name}, weekly hours`} /></div>}
                      </div>
                    </>
                  )}
                </div>
                <div className="relative" style={{ height: count * ROW_LANE + 8 }}>
                  {grid}
                  {!openLane && group === "staff" && mine.filter((sh) => sh.driveIn?.tight).map((sh) => {
                    const gap = sh.driveIn!.gapMins;
                    const mid = Math.max(startHour * 60, Math.min(endHour * 60, sh.startMin - gap / 2));
                    return (
                      <span key={`drive-${sh.id}`} className={s.drivePill} style={{ left: `${pct(mid)}%`, top: 4 + (at.get(sh.id) ?? 0) * ROW_LANE + (gap >= 45 ? (ROW_LANE - 8) / 2 : ROW_LANE - 9) }} aria-label={`About ${sh.driveIn!.mins} minutes of driving, ${gap} minutes between visits`}>
                        <CarIcon />{sh.driveIn!.mins} min drive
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
                      tip={tip}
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

function DayCard({ shift, title, left, width, top, span, minStart, maxEnd, selected, draggable, onPick, onMove, onLiveDrag, tip }: {
  shift: SchedShift; title: string; left: number; width: number; top: number; span: number; minStart: number; maxEnd: number;
  selected: boolean; draggable: boolean;
  onPick: (p: Pick) => void; onMove: (shift: SchedShift, startMin: number, el?: HTMLElement) => void; onLiveDrag?: (p: Pick) => void;
  tip: TipHandlers;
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
      data-state={shift.state}
      data-badge={shift.state !== "upcoming" && shift.state !== "cancelled"}
      onPointerDown={onDown}
      onPointerMove={onMoveEv}
      onPointerUp={(e) => { suppress.current = Boolean(drag.current?.moved); onUp(e); }}
      onPointerCancel={() => { drag.current = null; setDx(0); setPreview(null); }}
      onClick={() => { if (suppress.current) { suppress.current = false; return; } onClick(); }}
      onMouseEnter={(e) => { if (shift.visitId) prefetchNoteBytes(shift.visitId); if (!dragging) tip.enter(shift, e.currentTarget, title); }}
      onMouseLeave={tip.leave}
      onFocus={(e) => tip.enter(shift, e.currentTarget, title)}
      onBlur={tip.leave}
      aria-label={`${title}, ${fmtRange(shift.startMin, shift.endMin)}, ${shift.service}${stateAria(shift)}${shift.open ? ", needs a DSP" : ""}${shift.unitsLeft != null ? `, ${shift.unitsLeft} units left` : ""}${shift.offered != null ? `, offered to ${shift.offered}` : ""}${otAria(shift)}`}
      className={cx(s.card, catClass(shift))}
      style={{ left: `${left}%`, width: `calc(${Math.max(width, 2)}% - 4px)`, top, height: ROW_LANE - 8, transform: dx ? `translateX(${dx}px)` : undefined, transition: dragging ? "none" : undefined }}
    >
      {preview != null && <span className={s.dragPill}>{fmtRange(preview, preview + len)}</span>}
      <StateBadge state={shift.state} />
      <span className={s.stTop}><span className={s.stTime}>{fmtRange(shift.startMin, shift.endMin)}</span></span>
      <span className={s.cardTitle}>{title}</span>
      <span className={cx(s.cardMeta, s.svcLine)}>{serviceLine(shift)}</span>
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

export interface WeekDay { date: string; weekday: string; day: number; dow: number; today: boolean; dayHref: string }

export function WeekGrid({ days, rows, shifts, group, nowMin, selectedId, canManage, composeHref, onPick, tip, weeklyLine }: {
  weeklyLine: number;
  days: WeekDay[];
  rows: SchedRow[];
  shifts: SchedShift[];
  group: "staff" | "client";
  nowMin: number;
  selectedId: string | null;
  canManage: boolean;
  composeHref: (row: string, day: string) => string;
  onPick: (p: Pick) => void;
  tip: TipHandlers;
}) {
  useWarmNotes(shifts);
  const cols = `minmax(190px, 240px) repeat(${days.length}, minmax(118px, 1fr))`;
  const key = group === "staff" ? "staffId" : "personId";
  return (
    <div className="min-w-0 flex-1 overflow-auto px-1 pb-24">
      <div className="min-w-[1020px]">
        <div className={cx(s.chrome, "grid")} style={{ gridTemplateColumns: cols }}>
          <div />
          {days.map((d) => (
            <Link key={d.date} href={d.dayHref} scroll={false} data-today={d.today} aria-label={`${d.weekday} ${d.day}${d.today ? ", today" : ""}, open the day`} className={s.wkHead}>
              {d.weekday}
              {d.today ? <span className={s.todayBadge}>{d.day}</span> : <span>{d.day}</span>}
            </Link>
          ))}
        </div>

        {rows.length === 0 && <p className="px-6 py-16 text-center text-[14px] text-[#68625a]">Nothing matches for this week.</p>}

        {rows.map((r) => {
          const mine = shifts.filter((x) => x[key] === r.id);
          const amber = r.weekHours >= weeklyLine - 2;
          const low = r.auth ? r.auth.left < LOW_UNITS : false;
          return (
            <div key={r.id} className={cx(s.wkRow, "grid")} style={{ gridTemplateColumns: cols }}>
              <div className={s.rail}>
                <div className="flex items-start gap-2">
                  <Link href={r.href} className={cx(s.railName, "min-w-0 flex-1 truncate")}>{r.name}</Link>
                  <RowMenu row={r} group={group} canManage={canManage} composeHref={composeHref(r.id, days.find((d) => d.today)?.date ?? days[0]?.date ?? "")} />
                </div>
                <div className={s.railSub}>
                  {group === "staff"
                    ? <><span className={cx(amber && "font-semibold text-[#9a5b13]")}>{hours1(r.weekHours)}h</span> of {weeklyLine}h this week</>
                    : <>{hours1(r.weekHours)}h scheduled this week</>}
                </div>
                {group === "staff" && <div className="mt-1.5"><CapacityBar hours={r.weekHours} line={weeklyLine} label={`${r.name}, weekly hours`} /></div>}
                {group === "client" && r.auth && (
                  <>
                    <div className={s.meterHead} data-low={low}><span>Auth units</span><span>{r.auth.left}u left</span></div>
                    <div className={s.meter} data-low={low} role="meter" aria-valuemin={0} aria-valuemax={r.auth.total} aria-valuenow={r.auth.left} aria-label={`${r.name}, authorized units left`}>
                      <div className={s.meterFill} style={{ width: `${Math.max(2, Math.min(100, (r.auth.left / r.auth.total) * 100))}%` }} />
                    </div>
                  </>
                )}
              </div>
              {days.map((d) => {
                const list = mine.filter((x) => x.date === d.date).sort((a, b) => a.startMin - b.startMin);
                const unavailable = r.availDays != null && !r.availDays.includes(d.dow);
                return (
                  <div key={d.date} className={s.cell} data-today={d.today} data-unavailable={unavailable && !list.length}>
                    <div className={cx(s.cellStack, "relative")}>
                      {list.map((sh, i) => (
                        <div key={sh.id} className="contents">
                          {group === "staff" && i > 0 && sh.driveIn && list[i - 1]!.personId !== sh.personId && (
                            <div className={s.gap}>
                              <span className={s.gapPill} data-tight={sh.driveIn.tight} aria-label={`About ${sh.driveIn.mins} minutes of driving, ${sh.driveIn.gapMins} minutes between visits`}>
                                <ClockIcon />{sh.driveIn.mins} min drive
                              </span>
                            </div>
                          )}
                          <WeekCard shift={sh} title={group === "staff" ? sh.personName : sh.staffName} nowMin={nowMin} selected={selectedId === sh.id} onPick={onPick} tip={tip} />
                        </div>
                      ))}
                    </div>
                    {canManage ? (
                      <Link href={composeHref(r.id, d.date)} scroll={false} className={s.addShift} data-filled={list.length > 0} aria-label={`Add a shift for ${r.name} on ${d.weekday} ${d.day}${unavailable ? ", marked unavailable that day" : ""}`}>
                        {unavailable && !list.length ? <>Unavailable, add anyway</> : <><PlusIcon />Add shift</>}
                      </Link>
                    ) : unavailable && !list.length ? <span className={s.unavailable}>Unavailable</span> : null}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function WeekCard({ shift: sh, title, nowMin, selected, onPick, tip }: { shift: SchedShift; title: string; nowMin: number; selected: boolean; onPick: (p: Pick) => void; tip: TipHandlers }) {
  const liveFor = sh.state === "live" && sh.liveSinceMin != null ? fmtElapsed((nowMin - sh.liveSinceMin + 1440) % 1440) : null;
  return (
    <button
      type="button"
      data-selected={selected}
      data-cancelled={sh.status === "cancelled"}
      data-state={sh.state}
      data-badge={sh.state !== "upcoming" && sh.state !== "cancelled"}
      onClick={(e) => { tip.leave(); onPick({ shift: sh, el: e.currentTarget }); }}
      onMouseEnter={(e) => { if (sh.visitId) prefetchNoteBytes(sh.visitId); tip.enter(sh, e.currentTarget, title); }}
      onMouseLeave={tip.leave}
      onFocus={(e) => tip.enter(sh, e.currentTarget, title)}
      onBlur={tip.leave}
      aria-label={`${title}, ${fmtSpan(sh.startMin, sh.endMin)}, ${sh.service}${stateAria(sh)}${sh.open ? ", needs a DSP" : ""}${sh.unitsLeft != null ? `, ${sh.unitsLeft} units left` : ""}${sh.offered != null ? `, offered to ${sh.offered}` : ""}${otAria(sh)}`}
      className={cx(s.card, s.wcard, catClass(sh))}
    >
      <StateBadge state={sh.state} />
      <span className={s.wcardTop}>
        <span className={s.wtime}>{fmtSpan(sh.startMin, sh.endMin)}</span>
        {sh.state === "live" && <span className={s.liveLabel}>Live{liveFor ? `, ${liveFor}` : ""}</span>}
      </span>
      <span className={s.cardTitle}>{title}</span>
      <span className={cx(s.cardMeta, s.clamp2, s.svcLine)} title={serviceLine(sh)}>{serviceLine(sh)}</span>
      <Flags sh={sh} />
    </button>
  );
}

function RowMenu({ row, group, canManage, composeHref }: { row: SchedRow; group: "staff" | "client"; canManage: boolean; composeHref: string }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<button type="button" aria-label={`Actions for ${row.name}`} className={cx(s.press, s.kebab)} />}>
        <MoreVertical size={16} aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className={cx(s.rowMenu, "w-auto min-w-48")}>
        <DropdownMenuItem render={<Link href={row.href} />}>{group === "staff" ? "Open team record" : "Open client chart"}</DropdownMenuItem>
        {canManage && <DropdownMenuItem render={<Link href={composeHref} scroll={false} />}>Schedule a visit</DropdownMenuItem>}
        {group === "client" && <DropdownMenuItem render={<Link href={`/clients/${row.id}?tab=overview#authorizations`} />}>Authorizations</DropdownMenuItem>}
        {group === "staff" && <DropdownMenuItem render={<Link href={`/staff/${row.id}?tab=compliance`} />}>Compliance</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ClockIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}
