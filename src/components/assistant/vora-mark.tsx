"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import "./vora-ink.css";

/**
 * Vora, the EVVora assistant's mark (Dec 14, 2026, Tycoon's Vora Enterprise Kit): two ink strokes and
 * a signal-orange pulse. Only the pulse moves, on an interruptible critically damped spring read from
 * its live pose, so a state change mid-motion never snaps.
 * - idle: still. Persistent chrome (the sidebar trigger) only ever uses idle.
 * - listening: the pulse breathes taller and shorter.
 * - thinking: the pulse turns and dips.
 * - complete / approved: the pulse settles short and turns green.
 * - review: two beats in amber, then still.
 * At 24px and under the strokes switch to the kit's "Small" optical weights.
 * Only one mark on screen should ever be "thinking": the answer's byline.
 */
export type VoraState = "idle" | "listening" | "thinking" | "complete" | "approved" | "review";

export interface VoraMarkProps {
  size?: number;
  state?: VoraState;
  /** Ivory strokes, for dark surfaces. */
  reverse?: boolean;
  className?: string;
  label?: string;
}

type Channel = { val: number; vel: number };

/** One step of a critically damped spring (damping 1.0, response about 0.35s). */
function stepSpring(ch: Channel, target: number, dt: number, omega = 14) {
  const force = -omega * omega * (ch.val - target);
  const damp = -2 * omega * ch.vel;
  ch.vel += (force + damp) * dt;
  ch.val += ch.vel * dt;
}

export function VoraMark({ size = 20, state = "idle", reverse = false, className = "", label }: VoraMarkProps) {
  const pose = state === "approved" ? "complete" : state;
  const small = size <= 24;
  const leg = reverse ? "var(--vora-warm-ivory, #F8F6EF)" : "var(--vora-ink, #191916)";
  const legWidth = small ? 21 : 22;
  const pulseWidth = small ? 14 : 12;

  const pulseRef = useRef<SVGPathElement | null>(null);
  const springs = useRef({ sy: { val: 1, vel: 0 }, ty: { val: 0, vel: 0 }, rot: { val: 0, vel: 0 }, sc: { val: 1, vel: 0 } });

  useEffect(() => {
    const el = pulseRef.current;
    if (!el || typeof window === "undefined") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      el.style.transform = pose === "listening" ? "scaleY(1.32)" : pose === "thinking" ? "rotate(90deg)" : pose === "complete" ? "scaleY(0.56)" : "none";
      return;
    }
    const startedAt = performance.now();
    let last = startedAt;
    let raf = 0;
    const tick = (now: number) => {
      const dt = Math.min(0.032, Math.max(0.001, (now - last) / 1000));
      last = now;
      const t = (now - startedAt) / 1000;
      let sy = 1, ty = 0, rot = 0, sc = 1;
      if (pose === "listening") sy = 1 + Math.sin(t * 5.2) * 0.34;
      else if (pose === "thinking") {
        const wave = 0.5 - 0.5 * Math.cos(((t * 0.72) % 1) * Math.PI * 2);
        ty = wave * 4;
        rot = wave * 180;
      } else if (pose === "complete") sy = 0.56;
      else if (pose === "review" && t < 0.88) sc = 1 + Math.max(0, Math.sin((t / 0.44) * Math.PI * 2)) * 0.22;

      const s = springs.current;
      stepSpring(s.sy, sy, dt, 16);
      stepSpring(s.ty, ty, dt, 15);
      stepSpring(s.rot, rot, dt, 13);
      stepSpring(s.sc, sc, dt, 18);
      el.style.transform = `translateY(${s.ty.val.toFixed(2)}px) rotate(${s.rot.val.toFixed(1)}deg) scale(${s.sc.val.toFixed(3)}) scaleY(${s.sy.val.toFixed(3)})`;

      const settled = pose !== "listening" && pose !== "thinking" && (pose !== "review" || t >= 0.95)
        && Math.abs(s.sy.val - sy) < 0.002 && Math.abs(s.ty.val - ty) < 0.01
        && Math.abs(s.rot.val - rot) < 0.05 && Math.abs(s.sc.val - sc) < 0.002;
      if (!settled) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [pose]);

  return (
    <svg
      viewBox="0 0 100 100"
      width={size}
      height={size}
      className={`vora-ink ${className}`.trim()}
      data-state={pose}
      aria-hidden={label ? undefined : true}
      role={label ? "img" : undefined}
      aria-label={label}
    >
      <path d="M15 23L35 67" fill="none" stroke={leg} strokeWidth={legWidth} strokeLinecap="round" />
      <path d="M85 23L60 78" fill="none" stroke={leg} strokeWidth={legWidth} strokeLinecap="round" />
      <path ref={pulseRef} className="pulse" d="M49 20L49 32" fill="none" stroke="var(--vora-signal-orange, #FF501B)" strokeWidth={pulseWidth} strokeLinecap="round" />
    </svg>
  );
}

/** Status text that crossfades through a 2px blur (160ms) when its words change. */
export function VoraStatusText({ text, className = "" }: { text: string; className?: string }) {
  const [shown, setShown] = useState(text);
  const swapping = text !== shown;
  useEffect(() => {
    if (text === shown) return;
    const id = window.setTimeout(() => setShown(text), 85);
    return () => window.clearTimeout(id);
  }, [text, shown]);
  return <span className={`vora-status-text ${className}`.trim()} data-swapping={swapping ? "true" : "false"}>{shown}</span>;
}

/** A surface that grows from its trigger: 220ms in from 95%, 150ms out, frosted behind. */
export function VoraPopover({ open, origin = "0% 10%", className = "", instant = false, children }: { open: boolean; origin?: string; className?: string; /** Skip the transition (a keyboard close). */ instant?: boolean; children: ReactNode }) {
  return (
    <div className={`vora-popover-surface ${className}`.trim()} data-open={open ? "true" : "false"} data-instant={instant ? "true" : undefined} style={{ ["--vora-origin" as string]: origin }} aria-hidden={!open}>
      {children}
    </div>
  );
}

/**
 * Plays the mark's "approved" settle once, on a mark that is otherwise idle: call `nod()` after an
 * Approve or Save succeeds, and pass `approved ? "approved" : "idle"` as the state. It drops back to
 * idle after the pulse has settled, so approving again nods again. Success only, never on a failure.
 */
export function useVoraNod(): [approved: boolean, nod: () => void] {
  const [approved, setApproved] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const nod = useCallback(() => {
    window.clearTimeout(timer.current);
    setApproved(false);
    // One frame at idle first, so a second approval in a row starts a fresh settle.
    timer.current = window.setTimeout(() => {
      setApproved(true);
      timer.current = window.setTimeout(() => setApproved(false), 900);
    }, 16);
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return [approved, nod];
}
