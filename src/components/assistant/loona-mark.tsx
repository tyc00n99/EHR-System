"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { cx } from "@/components/kit";

/**
 * Loona, the EVVora AI mark (Dec 12, 2026): a Minnesota common loon with EVVora's terracotta breast
 * swoosh and the golden North Star. Paths come from the Loona v2 mockup (viewBox 0 0 120 120).
 *
 * Two optical weights, like SF Symbols: "sm" (24px and under) draws one bold collar band, one wing
 * dot and a larger star and beak; "lg" draws the three-stripe collar, three wing spots, blush and a
 * catchlight. Motion only ever touches transform and opacity:
 * - idle: still.
 * - listening: a steady 5° head tilt and a slightly larger star (CSS, 180ms), never per keystroke.
 * - thinking: the whole mark drifts around its spot, over four coprime WAAPI loops (the "lake glide");
 *   reduced motion gets a star opacity pulse.
 * - approved: one nod and one star pop, then still.
 * Leaving any running animation settles from the live matrix over 240ms, so nothing snaps.
 * Only one mark on screen should ever be "thinking": the answer's byline.
 */
export type LoonaState = "idle" | "listening" | "thinking" | "approved";

const EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)";
const EASE_IO = "cubic-bezier(0.77, 0, 0.175, 1)";
const SETTLE_MS = 240;

type Layers = { root: SVGSVGElement | null; hullX: SVGGElement | null; hullY: SVGGElement | null; head: SVGGElement | null; star: SVGPathElement | null; ripple: SVGPathElement | null };

export function LoonaMark({ size = 20, state = "idle", optical, dark = false, className }: {
  size?: number;
  state?: LoonaState;
  optical?: "sm" | "lg";
  dark?: boolean;
  className?: string;
}) {
  const o = optical ?? (size <= 24 ? "sm" : "lg");
  const sm = o === "sm";

  const root = useRef<SVGSVGElement>(null);
  const hullX = useRef<SVGGElement>(null);
  const hullY = useRef<SVGGElement>(null);
  const head = useRef<SVGGElement>(null);
  const star = useRef<SVGPathElement>(null);
  const ripple = useRef<SVGPathElement>(null);
  const running = useRef(new Map<Element, Animation[]>());

  useLayoutEffect(() => {
    const layers: Layers = { root: root.current, hullX: hullX.current, hullY: hullY.current, head: head.current, star: star.current, ripple: ripple.current };
    const map = running.current;
    for (const el of Object.values(layers)) if (el) settle(el, map);
    if (typeof Element === "undefined" || !layers.star || typeof layers.star.animate !== "function") return;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    play(state, layers, map, reduced);
  }, [state]);

  // Unmounting mid-loop: drop the loops (the element is going away, so no settle is needed).
  useLayoutEffect(() => {
    const map = running.current;
    return () => { for (const list of map.values()) list.forEach((a) => a.cancel()); map.clear(); };
  }, []);

  const hull = dark ? "#FAF6F0" : "#231F1D";
  const collarBg = dark ? "#231F1D" : "#FAF6F0";
  const collarTick = dark ? "#FAF6F0" : "#231F1D";
  const wingDots = dark ? "#231F1D" : "#FAF6F0";
  const beak = dark ? "#D9CEC2" : "#443D39";
  const rippleInk = dark ? "#7BA89C" : "#6E998D";

  return (
    <svg ref={root} aria-hidden data-optical={o} data-state={state} width={size} height={size} viewBox="0 0 120 120"
      className={cx("loona-svg shrink-0", `loona-${state}`, className)}>
      <path ref={ripple} className="loona-ripple" d="M18 99 Q56 106 94 99" fill="none" stroke={rippleInk} strokeWidth={sm ? 5.2 : 4.5} strokeLinecap="round" />
      <path ref={star} className="loona-star" fill="#E2A246"
        d={sm ? "M100 7 L103.6 17 L113.5 20.5 L103.6 24 L100 34 L96.4 24 L86.5 20.5 L96.4 17 Z" : "M100 9 L103 17.5 L111.5 20.5 L103 23.5 L100 32 L97 23.5 L88.5 20.5 L97 17.5 Z"} />
      <g ref={hullX} className="loona-hull-x">
        <g ref={hullY} className="loona-hull-y">
          <path d="M14 68 L28 63 C36 52, 54 48, 72 52 C86 55, 92 68, 88 85 C86 90, 80 93, 70 93 L28 93 C18 93, 12 81, 14 68 Z" fill={hull} />
          <path d="M72 53 C84 57, 91 71, 88 85 C86 90, 80 93, 71 93 C76 80, 77 67, 72 53 Z" fill="#B85A3F" />
          {sm ? (
            <circle cx="43.5" cy="74" r="5" fill={wingDots} />
          ) : (
            <>
              <circle cx="38" cy="70" r="3.4" fill={wingDots} />
              <circle cx="49" cy="70" r="3.4" fill={wingDots} />
              <circle cx="43.5" cy="79" r="3.4" fill={wingDots} />
            </>
          )}
          <g ref={head} className="loona-head">
            <path d="M51 39 L48 61 L83 61 L80 39 Z" fill={hull} />
            <circle cx="66" cy="37" r="19" fill={hull} />
            {sm ? (
              <path d="M49 51 Q66 57.5 83 51 L84 58.5 Q66 65 48 58.5 Z" fill={collarBg} />
            ) : (
              <>
                <path d="M50 51 Q66 57 82 51 L83 58 Q66 64 49 58 Z" fill={collarBg} />
                <path d="M57 52.5 V59 M66 54 V60.5 M75 52.5 V59" stroke={collarTick} strokeWidth={2.6} strokeLinecap="round" />
              </>
            )}
            <path d={sm ? "M81 31 Q98 33 107 39 Q97 44 81 43 Z" : "M82 32 Q96 34 104 39 Q95 43 82 42 Z"} fill={beak} />
            {sm ? (
              dark ? <circle cx="72" cy="33" r="3.8" fill="#231F1D" /> : <><circle cx="72" cy="33" r="4.5" fill="#FFFFFF" /><circle cx="72.8" cy="33" r="2.7" fill="#231F1D" /></>
            ) : dark ? (
              <><circle cx="72" cy="33" r="3.6" fill="#231F1D" /><circle cx="73.2" cy="31.8" r="1.2" fill="#FFFFFF" /><circle cx="67.5" cy="41.5" r="3.5" fill="#E08269" opacity={0.82} /></>
            ) : (
              <><circle cx="72" cy="33" r="4" fill="#FFFFFF" /><circle cx="72.8" cy="33" r="2.5" fill="#231F1D" /><circle cx="73.8" cy="31.8" r="1" fill="#FFFFFF" /><circle cx="67.5" cy="41.5" r="3.5" fill="#E08269" opacity={0.78} /></>
            )}
          </g>
        </g>
      </g>
    </svg>
  );
}

/**
 * Cancel a layer's running animations without a jump: read the live transform and opacity first,
 * cancel, then animate from that pose to whatever the layer now rests at. The end keyframe is left
 * implicit so it tracks the underlying value, including a CSS transition the new state started.
 */
function settle(el: Element, map: Map<Element, Animation[]>) {
  const list = map.get(el);
  if (!list) return;
  const live = getComputedStyle(el);
  const from = { transform: live.transform, opacity: live.opacity };
  list.forEach((a) => a.cancel());
  map.delete(el);
  if (typeof el.animate !== "function") return;
  const s = el.animate([{ ...from, offset: 0 }], { duration: SETTLE_MS, easing: EASE_OUT });
  s.onfinish = () => s.cancel();
}

function track(map: Map<Element, Animation[]>, el: Element, a: Animation) {
  map.set(el, [...(map.get(el) ?? []), a]);
  if (a.effect?.getTiming().iterations !== Infinity) a.onfinish = () => { a.cancel(); map.delete(el); };
}

function play(state: LoonaState, { root, hullX, hullY, head, star, ripple }: Layers, map: Map<Element, Animation[]>, reduced: boolean) {
  if (state === "thinking") {
    if (reduced) {
      if (star) track(map, star, star.animate([{ opacity: 0.45 }, { opacity: 1 }], { duration: 1300, iterations: Infinity, direction: "alternate", easing: "ease-in-out" }));
      return;
    }
    // The whole bird drifts around its spot (Dec 13, 2026, Tycoon: no pill, "the icon itself
    // floats around"): an uneven loop so it wanders rather than swings, settled on exit.
    if (root) track(map, root, root.animate([
      { transform: "translate(0px, 0px) rotate(0deg)" },
      { transform: "translate(5px, -4px) rotate(5deg)" },
      { transform: "translate(1px, -7px) rotate(-2deg)" },
      { transform: "translate(-5px, -3px) rotate(-6deg)" },
      { transform: "translate(-3px, 2px) rotate(2deg)" },
      { transform: "translate(0px, 0px) rotate(0deg)" },
    ], { duration: 3400, iterations: Infinity, easing: "ease-in-out" }));
    if (hullX) track(map, hullX, hullX.animate([{ transform: "translateX(-3px)" }, { transform: "translateX(3px)" }], { duration: 2400, iterations: Infinity, direction: "alternate", easing: EASE_IO }));
    if (hullY) track(map, hullY, hullY.animate([{ transform: "translateY(0px) rotate(-1.4deg)" }, { transform: "translateY(-3px) rotate(1.4deg)" }], { duration: 1600, iterations: Infinity, direction: "alternate", easing: EASE_IO }));
    if (star) track(map, star, star.animate([
      { transform: "rotate(0deg) scale(0.94)", opacity: 0.9 },
      { transform: "rotate(180deg) scale(1.14)", opacity: 1 },
      { transform: "rotate(360deg) scale(0.94)", opacity: 0.9 },
    ], { duration: 2600, iterations: Infinity, easing: "linear" }));
    if (ripple) track(map, ripple, ripple.animate([{ transform: "scaleX(0.92)", opacity: 0.6 }, { transform: "scaleX(1.06)", opacity: 1 }], { duration: 1600, iterations: Infinity, direction: "alternate", easing: EASE_IO }));
    return;
  }
  if (state === "approved" && !reduced) {
    if (head) track(map, head, head.animate([{ transform: "rotate(0deg)" }, { transform: "rotate(9deg) translateY(1.8px)" }, { transform: "rotate(0deg)" }], { duration: 360, easing: EASE_OUT }));
    if (star) track(map, star, star.animate([
      { transform: "scale(1) rotate(0deg)", opacity: 1 },
      { transform: "scale(1.36) rotate(45deg)", opacity: 1 },
      { transform: "scale(1) rotate(90deg)", opacity: 0.9 },
    ], { duration: 420, easing: EASE_OUT }));
  }
}

/**
 * Plays Loona's "approved" nod once, on a mark that is otherwise idle (Agent 2.0, Dec 12, 2026):
 * call `nod()` after an Approve or Save succeeds, and pass `approved ? "approved" : "idle"` as the
 * mark's state. The state drops back to idle after the nod and star pop have finished, so pressing
 * Approve again nods again.
 */
export function useLoonaNod(): [approved: boolean, nod: () => void] {
  const [approved, setApproved] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const nod = useCallback(() => {
    window.clearTimeout(timer.current);
    setApproved(false);
    // One frame at idle first, so a second approval in a row starts a fresh nod.
    timer.current = window.setTimeout(() => {
      setApproved(true);
      timer.current = window.setTimeout(() => setApproved(false), 520);
    }, 16);
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return [approved, nod];
}
