"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { rescheduleShift, restoreShift, shiftLiveStatus, type LiveInfo } from "./actions";
import { PointAsk, type Anchor } from "./point-ask";
import { DayTimeline, WeekGrid, type Pick, type WeekDay } from "./schedule-grid";
import { ShiftTip, useShiftTip } from "./shift-tip";
import { ShiftInspector } from "./shift-inspector";
import type { SchedRow, SchedShift, Suggestion } from "./schedule-types";

/**
 * Holds what the schedule's two views share: the shift Point & Ask is open on, moves that have been
 * sent but not yet come back from the server (drawn where they were dropped), and the clock.
 */
export function ScheduleBoard(props: {
  view: "daily" | "weekly";
  group: "staff" | "client";
  filter: "all" | "missed" | "live" | "open";
  date: string;
  today: string;
  nowMin: number;
  startHour: number;
  endHour: number;
  rows: SchedRow[];
  /** The agency's weekly overtime line, in hours. */
  weeklyLine: number;
  /** yyyy-mm-dd the workweek on screen starts (the header's saved-overtime tally). */
  week: string;
  weekDays: WeekDay[];
  shifts: SchedShift[];
  suggestions: Record<string, Suggestion[]>;
  clients: Suggestion[];
  canManage: boolean;
  /** The compose link for the page as it stands; a cell adds its row and day. */
  composeBase: string;
}) {
  const router = useRouter();
  const [picked, setPicked] = useState<{ shift: SchedShift; anchor: Anchor; locked: LiveInfo | null; move?: { startMin: number } } | null>(null);
  // Moves in flight, keyed by shift and by the start the server still reports, so a fresh render drops them.
  // The card the inspector is open on (Dec 17, 2026): a click opens it; Point & Ask is one step further.
  const [inspect, setInspect] = useState<{ id: string; el: HTMLElement } | null>(null);
  const [moved, setMoved] = useState<Record<string, { from: string; startMin: number }>>({});
  const [, start] = useTransition();
  const [now, setNow] = useState(props.nowMin);
  const { tip, handlers: tipHandlers } = useShiftTip();
  useEffect(() => {
    const t = window.setInterval(() => {
      const p = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
      setNow(Number(p.find((x) => x.type === "hour")?.value ?? 0) * 60 + Number(p.find((x) => x.type === "minute")?.value ?? 0));
    }, 30_000);
    return () => window.clearInterval(t);
  }, []);

  const shifts = props.shifts.map((sh) => {
    const m = moved[sh.id];
    if (!m || m.from !== sh.startIso) return sh;
    const d = m.startMin - sh.startMin;
    return { ...sh, startMin: sh.startMin + d, endMin: sh.endMin + d };
  });

  const anchorOf = (el: HTMLElement): Anchor => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; };
  const onPick = ({ shift, el }: Pick) => {
    if (!props.canManage) { router.push(`/scheduling?shift=${shift.id}`, { scroll: false }); return; }
    setPicked(null);
    setInspect({ id: shift.id, el });
  };
  const inspected = inspect ? shifts.find((x) => x.id === inspect.id) ?? null : null;
  const openMore = () => {
    if (!inspect || !inspected) return;
    const el = inspect.el;
    setInspect(null);
    if (inspected.state === "live") { onLiveDrag({ shift: inspected, el }); return; }
    setPicked({ shift: inspected, anchor: anchorOf(el), locked: null });
  };
  const onLiveDrag = ({ shift, el }: Pick) => {
    const anchor = anchorOf(el);
    start(async () => {
      const live = await shiftLiveStatus(shift.id);
      setPicked({ shift, anchor, locked: live ?? { staffName: shift.staffName, clientName: shift.personName, clockIn: "", gps: false, visitId: shift.visitId ?? "" } });
    });
  };
  const unmove = (id: string) => setMoved((m) => { const n = { ...m }; delete n[id]; return n; });
  const onMove = (shift: SchedShift, startMin: number, el?: HTMLElement) => {
    const delta = (startMin - shift.startMin) * 60000;
    setPicked(null);
    setMoved((m) => ({ ...m, [shift.id]: { from: shift.startIso, startMin } }));
    // A recurring shift asks first: this visit only, or every following one. The card waits where it was dropped.
    if (shift.seriesId && el) {
      setPicked({ shift, anchor: anchorOf(el), locked: null, move: { startMin } });
      return;
    }
    start(async () => {
      const r = await rescheduleShift(shift.id, new Date(Date.parse(shift.startIso) + delta).toISOString(), new Date(Date.parse(shift.endIso) + delta).toISOString());
      if (!r.ok) {
        unmove(shift.id);
        toast.error(r.message);
        return;
      }
      const undo = r.undo;
      toast.success(r.message, {
        ...(r.warning ? { description: `Tight drive: ${r.warning}` } : {}),
        ...(undo ? { action: { label: "Undo", onClick: () => { void restoreShift(undo).then((u) => { (u.ok ? toast.success : toast.error)(u.message); router.refresh(); }); } } } : {}),
      });
      router.refresh();
    });
  };

  // Closing on scroll keeps the bar from floating away from its card.
  useEffect(() => {
    if (!picked) return;
    const close = (e: Event) => { const t = e.target as HTMLElement | null; if (t?.closest?.("[role=dialog]")) return; setPicked(null); };
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => { window.removeEventListener("scroll", close, true); window.removeEventListener("resize", close); };
  }, [picked]);

  return (
    <>
      {props.view === "daily" ? (
        <DayTimeline
          rows={props.rows}
          shifts={shifts}
          group={props.group}
          filter={props.filter}
          startHour={props.startHour}
          endHour={props.endHour}
          isToday={props.date === props.today}
          nowMin={now}
          selectedId={picked?.shift.id ?? inspect?.id ?? null}
          canManage={props.canManage}
          onPick={onPick}
          onMove={onMove}
          onLiveDrag={onLiveDrag}
          tip={tipHandlers}
          weeklyLine={props.weeklyLine}
        />
      ) : (
        <WeekGrid
          days={props.weekDays}
          rows={props.rows}
          shifts={shifts}
          group={props.group}
          nowMin={now}
          selectedId={picked?.shift.id ?? inspect?.id ?? null}
          canManage={props.canManage}
          composeHref={(row, day) => { const u = new URLSearchParams(props.composeBase.split("?")[1] ?? ""); u.set("row", row); u.set("date", day); return `/scheduling?${u}`; }}
          onPick={onPick}
          tip={tipHandlers}
          weeklyLine={props.weeklyLine}
        />
      )}
      <ShiftTip tip={tip} nowMin={now} />
      {inspected && (
        <ShiftInspector
          key={inspected.id}
          shift={inspected}
          canManage={props.canManage}
          onClose={() => setInspect(null)}
          onMore={inspected.state === "upcoming" || inspected.state === "live" ? openMore : null}
        />
      )}
      {picked && (
        <PointAsk
          key={picked.shift.id + (picked.locked ? ":lock" : "") + (picked.move ? `:move${picked.move.startMin}` : "")}
          shift={picked.shift}
          anchor={picked.anchor}
          suggestions={props.suggestions[picked.shift.staffId] ?? []}
          clients={props.clients}
          startLocked={picked.locked}
          startMove={picked.move ?? null}
          week={props.week}
          onRevert={() => unmove(picked.shift.id)}
          onClose={() => setPicked(null)}
        />
      )}
    </>
  );
}
