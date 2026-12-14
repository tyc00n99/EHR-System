"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { fmtElapsed, fmtSpan, type SchedShift } from "./schedule-types";
import s from "./schedule.module.css";

/**
 * The espresso tooltip over a shift card (Dec 14, 2026). It replaces the browser's `title`, which
 * is slow, unstyled and cannot carry the facts a scheduler scans for. The warm-up rule: the first
 * hover waits a beat and grows in over 140ms; moving to a neighbouring card within 400ms of the
 * last one closing shows the next at once, with no delay and no animation.
 */

const OPEN_DELAY = 320;
const SKIP_WINDOW = 400;

interface Tip { shift: SchedShift; rect: DOMRect; instant: boolean; title: string }

export interface TipHandlers {
  enter: (shift: SchedShift, el: HTMLElement, title: string) => void;
  leave: () => void;
}

export function useShiftTip() {
  const [tip, setTip] = useState<Tip | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const lastClose = useRef(0);
  const shown = useRef(false);

  const enter = useCallback((shift: SchedShift, el: HTMLElement, title: string) => {
    window.clearTimeout(timer.current);
    const warm = shown.current || performance.now() - lastClose.current < SKIP_WINDOW;
    if (warm) {
      shown.current = true;
      setTip({ shift, rect: el.getBoundingClientRect(), instant: true, title });
      return;
    }
    timer.current = window.setTimeout(() => {
      shown.current = true;
      setTip({ shift, rect: el.getBoundingClientRect(), instant: false, title });
    }, OPEN_DELAY);
  }, []);

  const leave = useCallback(() => {
    window.clearTimeout(timer.current);
    if (shown.current) lastClose.current = performance.now();
    shown.current = false;
    setTip(null);
  }, []);

  useEffect(() => {
    if (!tip) return;
    const hide = () => leave();
    window.addEventListener("scroll", hide, true);
    window.addEventListener("pointerdown", hide, true);
    return () => { window.removeEventListener("scroll", hide, true); window.removeEventListener("pointerdown", hide, true); };
  }, [tip, leave]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  return { tip, handlers: { enter, leave } as TipHandlers };
}

export function ShiftTip({ tip, nowMin }: { tip: Tip | null; nowMin: number }) {
  if (!tip || typeof document === "undefined") return null;
  const { shift: sh, rect } = tip;
  const W = 280;
  const vw = window.innerWidth, vh = window.innerHeight;
  const left = Math.max(10, Math.min(vw - W - 10, rect.left + rect.width / 2 - W / 2));
  const below = rect.bottom + 180 < vh;
  const elapsed = sh.live && sh.liveSinceMin != null ? ((nowMin - sh.liveSinceMin + 1440) % 1440) : null;
  return createPortal(
    <div
      role="tooltip"
      className={s.tip}
      data-instant={tip.instant}
      data-side={below ? "bottom" : "top"}
      style={{ left, width: W, ...(below ? { top: rect.bottom + 8 } : { bottom: vh - rect.top + 8 }) }}
    >
      <div className={s.tipTitle}>{sh.personName}</div>
      <div className={s.tipLine}>with <b>{sh.staffName}</b></div>
      <div className={s.tipLine}>{fmtSpan(sh.startMin, sh.endMin)}, {sh.service}</div>
      <div className={s.tipLine}>Code <b>{sh.code}</b>{sh.authLeft != null ? <>, <b>{sh.authLeft}</b> authorized unit{sh.authLeft === 1 ? "" : "s"} left</> : null}</div>
      {elapsed != null && <div className={s.tipLine}>Live, clocked in for <b>{fmtElapsed(elapsed)}</b></div>}
      {sh.driveIn && (
        <div className={sh.driveIn.tight ? s.tipWarn : s.tipLine}>
          About {sh.driveIn.mins} min drive from the previous visit{sh.driveIn.tight ? `, only ${sh.driveIn.gapMins} min between` : ""}
        </div>
      )}
      {sh.open && <div className={s.tipWarn}>Needs a DSP: the booked caregiver can no longer work it</div>}
      {sh.offered != null && <div className={s.tipLine}>Offered to {sh.offered} caregiver{sh.offered === 1 ? "" : "s"}, first to claim gets it</div>}
      {sh.unitsLeft != null && <div className={s.tipWarn}>Authorization nearly used up</div>}
    </div>,
    document.body,
  );
}
