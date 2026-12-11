"use client";

import Link from "next/link";
import { useEffect } from "react";
import { prefetchNoteBytes } from "@/components/note-bytes";
import { useSearchParams } from "next/navigation";
import { useDraftShift } from "./draft-store";
import { useState } from "react";
import { Icon } from "@/components/icons";
import { cx } from "@/components/kit";
import { serviceColor } from "@/components/chart";

/**
 * The schedule grid: one row per participant, one column per day, exactly as the reference draws it.
 * The row axis is the only thing that changes between the two modes — clients down the side in
 * "Clients", caregivers in "Team" — so both come through the same component.
 */

export interface GridEvent {
  id: string;
  date: string;                 // yyyy-mm-dd in Chicago
  rowId: string;
  time: string;                 // "9:00a – 1:00p"
  title: string;                // the other participant
  service: string;
  code: string;
  /** The service's schedule colour (src/lib/schedule-colors.ts); falls back to the app-wide hue. */
  color?: string;
  status: "scheduled" | "in_progress" | "completed" | "cancelled" | "missed";
  /** The note a completed shift produced; clicking the chip opens it in place rather than the shift drawer. */
  visitId?: string | null;
}

/**
 * Fetches the notes behind the completed events on screen once the page is idle, a few at a time,
 * so opening one is instant (Sept 28, 2026). Hovering a chip fetches that one at once.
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

/** Opens the printed note over the schedule (`?note=`; `NotePreview` is mounted in the shell), the way a notes table row does. */
function openNote(visitId: string) {
  const u = new URL(window.location.href);
  u.searchParams.set("note", visitId);
  window.history.pushState(null, "", u.toString());
}

export interface GridRow {
  id: string;
  name: string;
  meta?: string;
  href: string;
  /** yyyy-mm-dd the person cannot work or be seen. Drawn as the reference's grey "Unavailable". */
  unavailable?: string[];
}

export interface GridDay {
  date: string;
  label: string;   // "Sun 6"
  today: boolean;
}

const STATUS: Record<GridEvent["status"], { chip: string; label?: string; labelCls?: string }> = {
  scheduled: { chip: "bg-[#F6F6F7]" },
  in_progress: { chip: "bg-ok-soft", label: "Live", labelCls: "text-ok" },
  completed: { chip: "bg-[#F6F6F7]", label: "Done", labelCls: "text-muted-foreground" },
  cancelled: { chip: "bg-danger-soft/60", label: "Cancelled", labelCls: "text-danger" },
  missed: { chip: "bg-warn-soft", label: "Missed", labelCls: "text-warn" },
};

/**
 * The week as a clean seven-column grid (Dec 9, 2026, the user's mockup): participants down the
 * left, days across the top with today tinted, and one quiet chip per event. A chip carries the
 * explicit time range, the other participant, the short service name (IHS w/o training, Night
 * supervision, Homemaker w/ cares) and a calm status word: Done, Live, Missed. Its left edge is the
 * service colour, so a service reads the same everywhere. No cell borders: the space does the work.
 */
export function ScheduleGrid({
  rows, days, events, emptyLabel, canCreate,
}: {
  rows: GridRow[];
  days: GridDay[];
  events: GridEvent[];
  axisLabel?: string;
  emptyLabel: string;
  canCreate: boolean;
}) {
  useWarmNotes(events);
  const [menu, setMenu] = useState<string | null>(null);
  const draft = useDraftShift();
  const sp = useSearchParams();
  const composeHref = (date: string, row: string) => { const n = new URLSearchParams(sp.toString()); n.set("compose", "1"); n.set("date", date); n.set("row", row); n.delete("shift"); return `/scheduling?${n}`; };
  const cols = `220px repeat(${days.length}, minmax(140px, 1fr))`;

  return (
    <div className="min-w-0 flex-1 overflow-auto px-6 pb-10">
      <div className="min-w-[1080px]">
        <div className="sticky top-0 z-10 grid gap-2 border-b border-line-soft bg-page py-2" style={{ gridTemplateColumns: cols }}>
          <div />
          {days.map((d) => (
            <div key={d.date} className={cx("rounded-lg py-2 text-center text-[14.5px]", d.today ? "bg-primary-soft font-semibold text-primary" : "text-muted-foreground")}>
              {d.label}{d.today && " (Today)"}
            </div>
          ))}
        </div>

        {rows.length === 0 && <p className="px-4 py-10 text-center text-[14px] text-muted-foreground">{emptyLabel}</p>}

        {rows.map((r) => (
          <div key={r.id} className="grid gap-2 border-b border-line-soft py-3" style={{ gridTemplateColumns: cols }}>
            <div className="relative pr-2 pt-1">
              <div className="flex items-start gap-1">
                <Link href={r.href} className="min-w-0 flex-1 text-[16px] font-semibold text-text-strong hover:underline">{r.name}</Link>
                <button
                  type="button"
                  onClick={() => setMenu((m) => (m === r.id ? null : r.id))}
                  aria-label={`Actions for ${r.name}`}
                  className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-hover hover:text-text-strong"
                >
                  ⋮
                </button>
              </div>
              {r.meta && <div className="mt-0.5 text-[14px] text-muted-foreground">{r.meta}</div>}
              {menu === r.id && (
                <div className="absolute left-0 top-9 z-20 w-52 rounded-lg border border-line bg-card py-1 shadow-lg">
                  {[
                    { label: "Availability", href: `${r.href}?tab=profile&section=availability` },
                    { label: "Authorized hours", href: `${r.href}?tab=overview` },
                    { label: "Bulk cancel", href: `/scheduling/bulk?row=${r.id}` },
                  ].map((a) => (
                    <Link key={a.label} href={a.href} onClick={() => setMenu(null)} className="block px-3 py-1.5 text-[14px] text-text hover:bg-hover">{a.label}</Link>
                  ))}
                </div>
              )}
            </div>

            {days.map((d) => {
              const cell = events.filter((e) => e.rowId === r.id && e.date === d.date);
              const preview = draft && draft.date === d.date && (draft.personId === r.id || draft.staffId === r.id) ? draft : null;
              const off = r.unavailable?.includes(d.date);
              return (
                <div key={d.date} className={cx("group/cell relative flex min-h-[92px] flex-col gap-2 rounded-lg", d.today && "bg-primary-soft/30 p-1")}>
                  {preview && (
                    <div className={cx("rounded-md border border-l-[3px] px-3 py-2", preview.blocked ? "border-warn border-l-warn bg-warn-soft/60" : "border-dashed border-primary border-l-primary bg-white")}>
                      <span className="flex items-baseline gap-2">
                        <span className={cx("font-[family-name:var(--font-plex-mono)] text-[13.5px]", preview.blocked ? "text-warn" : "text-text")}>{preview.time}{preview.blocked ? " Blocked" : ""}</span>
                      </span>
                      <span className="mt-0.5 block truncate text-[15px] font-semibold text-text-strong">{preview.personId === r.id ? preview.staffName : "Draft"}</span>
                      <span className="block truncate text-[14px] text-muted-foreground">New draft shift</span>
                    </div>
                  )}
                  {cell.length === 0 && !preview && <div className="flex flex-1 items-center justify-center rounded-lg bg-[#F6F6F7]/70 text-[14px] text-[#b8bcc6] group-hover/cell:hidden" title={off ? "No availability this day" : undefined}>Off</div>}
                  {cell.map((e) => {
                    const s = STATUS[e.status];
                    const chipCls = cx("block w-full rounded-md border-l-[3px] px-3 py-2 text-left transition-shadow hover:shadow-sm", s.chip);
                    const body = (<>
                      <span className="flex items-baseline gap-2">
                        <span className="font-[family-name:var(--font-plex-mono)] text-[13.5px] text-text">{e.time}</span>
                        {s.label && <span className={cx("ml-auto text-[13px] font-medium", s.labelCls)}>{s.label}</span>}
                      </span>
                      <span className={cx("mt-0.5 block truncate text-[15px] font-semibold text-text-strong", e.status === "cancelled" && "line-through")}>{e.title}</span>
                      <span className="block text-[14px] leading-snug text-muted-foreground">{e.service}</span>
                    </>);
                    const style = { borderLeftColor: e.status === "missed" ? "var(--warn)" : e.status === "in_progress" ? "var(--ok)" : e.color ?? serviceColor(e.code) };
                    return e.status === "completed" && e.visitId ? (
                      <button key={e.id} type="button" style={style} onClick={() => openNote(e.visitId!)} onMouseEnter={() => prefetchNoteBytes(e.visitId!)} title="Open the note" className={chipCls}>{body}</button>
                    ) : (
                      <Link key={e.id} href={`/scheduling?shift=${e.id}`} style={style} scroll={false} className={chipCls}>{body}</Link>
                    );
                  })}
                  {canCreate && (
                    <Link
                      href={composeHref(d.date, r.id)}
                      scroll={false}
                      aria-label={`Add an event for ${r.name} on ${d.label}`}
                      className="hidden items-center justify-center rounded-md border border-dashed border-line py-1 text-[13px] text-muted-foreground group-hover/cell:flex hover:border-primary hover:text-primary"
                    >
                      <Icon.plus size={13} />
                    </Link>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
