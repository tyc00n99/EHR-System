"use client";

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { RotateCcw } from "lucide-react";
import { useReducedMotion } from "motion/react";
import { Button } from "@/components/arc/button/button";
import { useDemoDialog } from "./demo-dialog";
import styles from "./billing-stopwatch-race.module.css";

interface VisitLine {
  line: number;
  date: string;
  labelDate: string;
  units: number;
  amount: string;
}

const VISITS: VisitLine[] = Array.from({ length: 20 }, (_, i) => {
  const units = [16, 12, 14, 10][i % 4]!;
  return {
    line: i + 1,
    date: `11/${String(i + 1).padStart(2, "0")}/2026`,
    labelDate: `Nov ${i + 1}`,
    units,
    amount: (units * 8).toFixed(2),
  };
});

interface MnCue {
  start: number;
  ms: number;
  target: HTMLElement | null;
  typing?: string;
  click?: boolean;
  status: string;
  onEnter?: () => void;
  onExit?: () => void;
}

interface EvCue {
  start: number;
  ms: number;
  target: HTMLElement | null;
  click?: boolean;
  onEnter?: () => void;
  onExit?: () => void;
}

const EV_START = 16500;
const EV_DONE_OFFSET = 4800;
const EV_HOLD = 1700;
const TOTAL_DURATION = EV_START + EV_DONE_OFFSET + EV_HOLD; // 23000ms

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v));
}

function fmtClock(ms: number) {
  const s = ms / 1000;
  return `0:${s < 10 ? "0" : ""}${s.toFixed(1)}`;
}

function fmtBar(ms: number) {
  return `0:${String(Math.floor(ms / 1000)).padStart(2, "0")}`;
}

function createSpringRunner(panelEl: HTMLElement, pointerEl: HTMLElement, ringEl: HTMLElement, reduced: () => boolean) {
  const omega = (2 * Math.PI) / 0.36;
  const s = { x: 160, y: 120, vx: 0, vy: 0, tx: 160, ty: 120, lit: null as HTMLElement | null, lastClickKey: "" };
  let activeTarget: HTMLElement | null = null;

  return {
    cache(target: HTMLElement | null) {
      activeTarget = target;
      if (!target || !target.isConnected) return;
      const base = panelEl.getBoundingClientRect();
      const box = target.getBoundingClientRect();
      if (base.width > 0 && box.width > 0) {
        s.tx = box.left - base.left + box.width * 0.72;
        s.ty = box.top - base.top + box.height * 0.68;
      }
    },
    recache() {
      this.cache(activeTarget);
    },
    step(dtSec: number) {
      const dt = Math.min(0.032, dtSec);
      const ax = -omega * omega * (s.x - s.tx) - 2 * omega * s.vx;
      const ay = -omega * omega * (s.y - s.ty) - 2 * omega * s.vy;
      s.vx += ax * dt;
      s.vy += ay * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
    },
    snap() {
      s.x = s.tx;
      s.y = s.ty;
      s.vx = 0;
      s.vy = 0;
    },
    draw(visible: boolean, scale: number, clickKey: string) {
      pointerEl.hidden = !visible || reduced();
      pointerEl.style.transform = `translate3d(${s.x.toFixed(1)}px, ${s.y.toFixed(1)}px, 0) scale(${scale})`;
      if (clickKey && s.lastClickKey !== clickKey && !reduced()) {
        s.lastClickKey = clickKey;
        ringEl.style.left = `${s.tx - 18}px`;
        ringEl.style.top = `${s.ty - 18}px`;
        if (ringEl.animate) {
          ringEl.animate(
            [
              { transform: "scale(0.3)", opacity: 0.9 },
              { transform: "scale(1.45)", opacity: 0 },
            ],
            { duration: 340, easing: "cubic-bezier(0.23, 1, 0.32, 1)", fill: "forwards" },
          );
        }
      }
    },
    setLit(el: HTMLElement | null, cls: string) {
      if (s.lit === el) return;
      if (s.lit) s.lit.classList.remove(cls);
      s.lit = el;
      if (s.lit) s.lit.classList.add(cls);
    },
    resetClick() {
      s.lastClickKey = "";
    },
  };
}

export function BillingStopwatchRace({ id = "billing-race" }: { id?: string }) {
  const { openDemo } = useDemoDialog();
  const reducedMotion = useReducedMotion() ?? false;
  const reducedRef = useRef(reducedMotion);

  useEffect(() => {
    reducedRef.current = reducedMotion;
  }, [reducedMotion]);

  const [rate, setRate] = useState(1);
  const rateRef = useRef(1);

  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const mnSceneRef = useRef<HTMLDivElement>(null);
  const evSceneRef = useRef<HTMLDivElement>(null);

  // Scoreboard + controls refs updated directly at 60fps without React re-render churn
  const cardMnRef = useRef<HTMLButtonElement>(null);
  const cardEvWrapRef = useRef<HTMLDivElement>(null);
  const mnClockRef = useRef<HTMLElement>(null);
  const mnStatusRef = useRef<HTMLSpanElement>(null);
  const evClockRef = useRef<HTMLElement>(null);
  const evStatusRef = useRef<HTMLSpanElement>(null);
  const demoBtnWrapRef = useRef<HTMLDivElement>(null);
  const playBtnRef = useRef<HTMLButtonElement>(null);
  const scrubRef = useRef<HTMLDivElement>(null);
  const progressRef = useRef<HTMLDivElement>(null);
  const knobRef = useRef<HTMLDivElement>(null);
  const timeRef = useRef<HTMLSpanElement>(null);
  const ticksRef = useRef<HTMLDivElement>(null);

  // MN-ITS DOM refs
  const mnPointerRef = useRef<HTMLDivElement>(null);
  const mnRingRef = useRef<HTMLDivElement>(null);
  const mnHeaderBadgeRef = useRef<HTMLSpanElement>(null);
  const mnFormViewRef = useRef<HTMLDivElement>(null);
  const mnListViewRef = useRef<HTMLDivElement>(null);
  const mnFormLineTagRef = useRef<HTMLSpanElement>(null);
  const mnSavedBadgeRef = useRef<HTMLSpanElement>(null);
  const mnSavedTbodyRef = useRef<HTMLTableSectionElement>(null);
  const mnLeftWarnRef = useRef<HTMLDivElement>(null);
  const mnFromRef = useRef<HTMLElement>(null);
  const mnToRef = useRef<HTMLElement>(null);
  const mnPosTrigRef = useRef<HTMLDivElement>(null);
  const mnPosValRef = useRef<HTMLSpanElement>(null);
  const mnPosMenuRef = useRef<HTMLDivElement>(null);
  const mnPosOpt12Ref = useRef<HTMLDivElement>(null);
  const mnProcRef = useRef<HTMLElement>(null);
  const mnM1Ref = useRef<HTMLElement>(null);
  const mnM2Ref = useRef<HTMLElement>(null);
  const mnDxRef = useRef<HTMLElement>(null);
  const mnChgRef = useRef<HTMLElement>(null);
  const mnSaveBtnRef = useRef<HTMLSpanElement>(null);
  const mnAddBtnRef = useRef<HTMLSpanElement>(null);

  // EVVora DOM refs
  const evPointerRef = useRef<HTMLDivElement>(null);
  const evRingRef = useRef<HTMLDivElement>(null);
  const evTabQueueRef = useRef<HTMLSpanElement>(null);
  const evTabSentRef = useRef<HTMLSpanElement>(null);
  const evSubmitBtnRef = useRef<HTMLButtonElement>(null);
  const evSt1Ref = useRef<HTMLDivElement>(null);
  const evSt2Ref = useRef<HTMLDivElement>(null);
  const evSt1FigRef = useRef<HTMLDivElement>(null);
  const evSt1SubRef = useRef<HTMLDivElement>(null);
  const evSt2FigRef = useRef<HTMLDivElement>(null);
  const evSt2SubRef = useRef<HTMLDivElement>(null);
  const evSt2PillRef = useRef<HTMLSpanElement>(null);
  const evQueueCardRef = useRef<HTMLDivElement>(null);
  const evSentCardRef = useRef<HTMLDivElement>(null);
  const evModalRef = useRef<HTMLDivElement>(null);
  const evAttestChkRef = useRef<HTMLInputElement>(null);
  const evModalConfirmRef = useRef<HTMLButtonElement>(null);

  // Playback controller API exposed to JSX handlers
  const controllerRef = useRef<{
    togglePlay: () => void;
    restart: () => void;
    jumpTo: (ms: number) => void;
    scrubToRatio: (ratio: number) => void;
    stopForScrub: () => void;
  } | null>(null);

  const scrubbingRef = useRef(false);

  useEffect(() => {
    const stageEl = stageRef.current;
    const mnScene = mnSceneRef.current;
    const evScene = evSceneRef.current;
    const mnPointer = mnPointerRef.current;
    const mnRing = mnRingRef.current;
    const evPointer = evPointerRef.current;
    const evRing = evRingRef.current;
    if (!stageEl || !mnScene || !evScene || !mnPointer || !mnRing || !evPointer || !evRing) return;

    const mnRefs = {
      from: mnFromRef.current,
      to: mnToRef.current,
      posTrig: mnPosTrigRef.current,
      posVal: mnPosValRef.current,
      posMenu: mnPosMenuRef.current,
      posOpt12: mnPosOpt12Ref.current,
      proc: mnProcRef.current,
      m1: mnM1Ref.current,
      m2: mnM2Ref.current,
      dx: mnDxRef.current,
      chg: mnChgRef.current,
      save: mnSaveBtnRef.current,
      add: mnAddBtnRef.current,
    };

    const valBoxes = [mnRefs.from, mnRefs.to, mnRefs.proc, mnRefs.m1, mnRefs.m2, mnRefs.dx, mnRefs.chg];

    function clearMnForm() {
      valBoxes.forEach((box) => {
        if (box) box.textContent = "\u00a0";
      });
      if (mnRefs.posVal) mnRefs.posVal.textContent = "\u00a0";
      mnRefs.posMenu?.classList.remove(styles.mnPosMenuOpen);
      mnRefs.posOpt12?.classList.remove(styles.mnPosOptHi);
    }

    function renderMnSavedRows(count: number) {
      if (mnSavedTbodyRef.current) {
        mnSavedTbodyRef.current.innerHTML = VISITS.slice(0, count)
          .map(
            (v) =>
              `<tr><td>${v.line}</td><td>${v.date}</td><td>${v.date}</td><td>H2014</td><td>UC U3</td><td style="text-align:right">${v.amount}</td><td style="text-align:center">12</td><td><span class="${styles.mnBtn}" style="padding:1px 6px">Edit</span></td></tr>`,
          )
          .join("");
      }
      if (mnSavedBadgeRef.current) mnSavedBadgeRef.current.textContent = `${count} / 20 lines`;
      if (mnLeftWarnRef.current) mnLeftWarnRef.current.classList.toggle("hidden", count < 2);
    }

    function setMnView(view: "form" | "list", lineNum: number) {
      mnFormViewRef.current?.classList.toggle("hidden", view !== "form");
      mnListViewRef.current?.classList.toggle("hidden", view !== "list");
      if (view === "form") {
        if (mnFormLineTagRef.current) mnFormLineTagRef.current.textContent = `Entering Line ${lineNum}`;
        if (mnHeaderBadgeRef.current) mnHeaderBadgeRef.current.textContent = `Line ${lineNum} of 20`;
      } else {
        if (mnHeaderBadgeRef.current) mnHeaderBadgeRef.current.textContent = "Saved Lines";
      }
    }

    const mnCues: MnCue[] = [];
    let mnDur = 0;
    function addMnCue(ms: number, target: HTMLElement | null, cfg: Omit<MnCue, "start" | "ms" | "target">) {
      mnCues.push({ start: mnDur, ms, target, ...cfg });
      mnDur += ms;
    }

    function pushLineCues(lineNum: number, dateStr: string, chargeStr: string) {
      addMnCue(950, mnRefs.from, {
        typing: dateStr,
        click: true,
        status: `Line ${lineNum} of 20 · Keying Date From`,
        onEnter: () => {
          setMnView("form", lineNum);
          clearMnForm();
        },
      });
      addMnCue(850, mnRefs.to, { typing: dateStr, click: true, status: `Line ${lineNum} of 20 · Keying Date To` });
      addMnCue(650, mnRefs.posTrig, {
        click: true,
        status: `Line ${lineNum} of 20 · Opening POS dropdown`,
        onEnter: () => {
          mnRefs.posMenu?.classList.add(styles.mnPosMenuOpen);
          mnRefs.posOpt12?.classList.remove(styles.mnPosOptHi);
        },
      });
      addMnCue(750, mnRefs.posOpt12, {
        click: true,
        status: `Line ${lineNum} of 20 · Selecting 12 — Home`,
        onEnter: () => {
          mnRefs.posOpt12?.classList.add(styles.mnPosOptHi);
        },
        onExit: () => {
          if (mnRefs.posVal) mnRefs.posVal.textContent = "12 — Home";
          mnRefs.posMenu?.classList.remove(styles.mnPosMenuOpen);
        },
      });
      addMnCue(800, mnRefs.proc, { typing: "H2014", click: true, status: `Line ${lineNum} of 20 · Keying Procedure Code` });
      addMnCue(620, mnRefs.m1, { typing: "UC", click: true, status: `Line ${lineNum} of 20 · Modifier 1` });
      addMnCue(620, mnRefs.m2, { typing: "U3", click: true, status: `Line ${lineNum} of 20 · Modifier 2` });
      addMnCue(600, mnRefs.dx, { typing: "1", click: true, status: `Line ${lineNum} of 20 · Diagnosis Pointer` });
      addMnCue(820, mnRefs.chg, { typing: chargeStr, click: true, status: `Line ${lineNum} of 20 · Line Charge` });
      addMnCue(800, mnRefs.save, {
        click: true,
        status: `Line ${lineNum} of 20 · Saving line`,
        onExit: () => {
          setMnView("list", lineNum);
          renderMnSavedRows(lineNum);
        },
      });
    }

    pushLineCues(1, "11/01/2026", "128.00");
    addMnCue(1000, mnRefs.add, {
      click: true,
      status: "1 / 20 lines saved · Clicking ADD for Line 2",
      onEnter: () => {
        setMnView("list", 1);
        renderMnSavedRows(1);
      },
    });
    pushLineCues(2, "11/02/2026", "96.00");
    addMnCue(580, null, {
      status: "2 / 20 lines done · ~35 min for all 20",
      onEnter: () => {
        setMnView("list", 2);
        renderMnSavedRows(2);
      },
    });

    function setEvState(state: "queue" | "sent") {
      const sent = state === "sent";
      evQueueCardRef.current?.classList.toggle("hidden", sent);
      evSentCardRef.current?.classList.toggle("hidden", !sent);
      evTabQueueRef.current?.classList.toggle(styles.evSegTabOn, !sent);
      evTabSentRef.current?.classList.toggle(styles.evSegTabOn, sent);
      evSt1Ref.current?.classList.toggle(styles.evStageActive, !sent);
      evSt2Ref.current?.classList.toggle(styles.evStageActive, sent);
      if (evSt1FigRef.current) evSt1FigRef.current.textContent = sent ? "$0.00" : "$2,080.00";
      if (evSt1SubRef.current) evSt1SubRef.current.textContent = sent ? "0 clean lines" : "20 clean lines";
      if (evSt2FigRef.current) evSt2FigRef.current.textContent = sent ? "$2,080.00" : "$0.00";
      if (evSt2SubRef.current) evSt2SubRef.current.textContent = sent ? "Batch #B-4821" : "Nothing in flight";
      evSt2PillRef.current?.classList.toggle("hidden", !sent);
      if (evSubmitBtnRef.current) evSubmitBtnRef.current.disabled = sent;
    }

    const evCues: EvCue[] = [
      {
        start: 0,
        ms: 1000,
        target: null,
        click: false,
        onEnter: () => {
          evModalRef.current?.classList.remove(styles.evModalOpen);
          if (evAttestChkRef.current) evAttestChkRef.current.checked = false;
          setEvState("queue");
        },
      },
      {
        start: 1000,
        ms: 1000,
        target: evSubmitBtnRef.current,
        click: true,
        onEnter: () => {
          evModalRef.current?.classList.remove(styles.evModalOpen);
          setEvState("queue");
        },
      },
      {
        start: 2000,
        ms: 1400,
        target: evAttestChkRef.current,
        click: true,
        onEnter: () => {
          evModalRef.current?.classList.add(styles.evModalOpen);
          if (evAttestChkRef.current) evAttestChkRef.current.checked = false;
        },
        onExit: () => {
          if (evAttestChkRef.current) evAttestChkRef.current.checked = true;
        },
      },
      {
        start: 3400,
        ms: 1400,
        target: evModalConfirmRef.current,
        click: true,
        onEnter: () => {
          evModalRef.current?.classList.add(styles.evModalOpen);
          if (evAttestChkRef.current) evAttestChkRef.current.checked = true;
        },
        onExit: () => {
          evModalRef.current?.classList.remove(styles.evModalOpen);
          setEvState("sent");
        },
      },
    ];

    if (ticksRef.current) {
      ticksRef.current.innerHTML = [
        { r: (mnCues[9]?.start ?? 7460) / TOTAL_DURATION, label: "MN-ITS Line 1 Saved" },
        { r: EV_START / TOTAL_DURATION, label: "Switch to EVVora" },
        { r: (EV_START + EV_DONE_OFFSET) / TOTAL_DURATION, label: "EVVora Done (0:04.8)" },
      ]
        .map((t) => `<span class="${styles.scrubTick}" title="${t.label}" style="left:${(t.r * 100).toFixed(2)}%"></span>`)
        .join("");
    }

    const mnRunner = createSpringRunner(mnScene, mnPointer, mnRing, () => reducedRef.current);
    const evRunner = createSpringRunner(evScene, evPointer, evRing, () => reducedRef.current);

    const ro = new ResizeObserver(() => {
      mnRunner.recache();
      evRunner.recache();
    });
    ro.observe(stageEl);

    let elapsed = 0;
    let playing = false;
    let userPaused = false;
    let startedOnce = false;
    let raf = 0;
    let lastTs = 0;
    let lastMnIdx = -1;
    let lastEvIdx = -1;
    let currentAct = -1;

    function applyTimeline(targetMs: number, instant: boolean) {
      elapsed = clamp(targetMs, 0, TOTAL_DURATION);
      const inEvvora = elapsed >= EV_START;
      const act = inEvvora ? 1 : 0;

      if (act !== currentAct) {
        currentAct = act;
        mnScene?.classList.toggle(styles.stageSceneActive, !inEvvora);
        evScene?.classList.toggle(styles.stageSceneActive, inEvvora);
        cardMnRef.current?.classList.toggle(styles.scoreCardActive, !inEvvora);
        cardEvWrapRef.current?.classList.toggle(styles.scoreCardActive, inEvvora);
      }

      const mnMs = Math.min(elapsed, mnDur);
      let mnIdx = mnCues.findIndex((c) => mnMs >= c.start && mnMs < c.start + c.ms);
      if (mnIdx < 0) mnIdx = mnCues.length - 1;

      if (instant || mnIdx < lastMnIdx || lastMnIdx < 0) {
        clearMnForm();
        setMnView("form", 1);
        for (let i = 0; i < mnIdx; i++) {
          const c = mnCues[i]!;
          c.onEnter?.();
          if (c.typing && c.target) c.target.textContent = c.typing;
          c.onExit?.();
        }
        mnCues[mnIdx]!.onEnter?.();
        mnRunner.cache(mnCues[mnIdx]!.target);
        if (instant) mnRunner.snap();
      } else if (mnIdx > lastMnIdx) {
        for (let i = lastMnIdx; i < mnIdx; i++) {
          const c = mnCues[i]!;
          if (c.typing && c.target) c.target.textContent = c.typing;
          c.onExit?.();
          mnCues[i + 1]?.onEnter?.();
        }
        mnRunner.cache(mnCues[mnIdx]!.target);
      }
      lastMnIdx = mnIdx;

      const mc = mnCues[mnIdx]!;
      const mLocal = mnMs - mc.start;
      if (mc.typing && mc.target) {
        const delay = Math.min(240, mc.ms * 0.25);
        const cnt = Math.floor(mc.typing.length * clamp((mLocal - delay) / Math.max(1, mc.ms - delay - 40), 0, 1));
        mc.target.textContent = mc.typing.slice(0, cnt) || "\u00a0";
        mc.target.classList.add(styles.mnTypingCaret);
      }
      valBoxes.forEach((b) => {
        if (b && (!mc.typing || b !== mc.target)) b.classList.remove(styles.mnTypingCaret);
      });
      const mnPulse = Boolean(!inEvvora && mc.click && mLocal > mc.ms * 0.3 && mLocal < mc.ms * 0.55);
      mnRunner.setLit(!inEvvora && mc.target ? mc.target : null, styles.mnLit);
      mnRunner.draw(!inEvvora && Boolean(mc.target), mnPulse ? 0.91 : 1, mnPulse && !instant ? `mn-${mnIdx}` : "");

      const evMs = Math.max(0, elapsed - EV_START);
      const evDone = evMs >= EV_DONE_OFFSET;
      if (!inEvvora) {
        evModalRef.current?.classList.remove(styles.evModalOpen);
        if (evAttestChkRef.current) evAttestChkRef.current.checked = false;
        setEvState("queue");
        evRunner.setLit(null, styles.evLit);
        evRunner.draw(false, 1, "");
        lastEvIdx = -1;
      } else if (evDone) {
        evModalRef.current?.classList.remove(styles.evModalOpen);
        setEvState("sent");
        evRunner.setLit(null, styles.evLit);
        evRunner.draw(false, 1, "");
        lastEvIdx = -1;
      } else {
        let evIdx = evCues.findIndex((c) => evMs >= c.start && evMs < c.start + c.ms);
        if (evIdx < 0) evIdx = evCues.length - 1;
        if (instant || evIdx < lastEvIdx || lastEvIdx < 0) {
          for (let i = 0; i < evIdx; i++) {
            evCues[i]!.onEnter?.();
            evCues[i]!.onExit?.();
          }
          evCues[evIdx]!.onEnter?.();
          evRunner.cache(evCues[evIdx]!.target);
          if (instant) evRunner.snap();
        } else if (evIdx > lastEvIdx) {
          for (let i = lastEvIdx; i < evIdx; i++) {
            evCues[i]!.onExit?.();
            evCues[i + 1]?.onEnter?.();
          }
          evRunner.cache(evCues[evIdx]!.target);
        }
        const ec = evCues[evIdx]!;
        const eLocal = evMs - ec.start;
        const evPulse = Boolean(ec.click && eLocal > ec.ms * 0.55 && eLocal < ec.ms * 0.85);
        if (evPulse && ec.target === evAttestChkRef.current && evAttestChkRef.current) evAttestChkRef.current.checked = true;
        evRunner.setLit(ec.target, styles.evLit);
        evRunner.draw(Boolean(ec.target), evPulse ? 0.91 : 1, evPulse && !instant ? `ev-${evIdx}` : "");
        lastEvIdx = evIdx;
      }

      if (mnClockRef.current) mnClockRef.current.textContent = fmtClock(mnMs);
      if (mnStatusRef.current) {
        mnStatusRef.current.textContent = inEvvora ? "2 of 20 lines · ~35 min for all 20" : mc.status;
      }
      if (evClockRef.current) evClockRef.current.textContent = fmtClock(Math.min(EV_DONE_OFFSET, evMs));
      if (evStatusRef.current) {
        evStatusRef.current.textContent = !inEvvora
          ? "Up next · 20 clean lines ready"
          : evDone
            ? "All 20 claims sent · 2 clicks"
            : evMs >= 2000
              ? "Attesting 20 clean lines…"
              : "Reviewing 20 clean lines…";
      }
      demoBtnWrapRef.current?.classList.toggle("hidden", !evDone);

      const ratio = elapsed / TOTAL_DURATION;
      if (progressRef.current) progressRef.current.style.transform = `scaleX(${ratio})`;
      if (knobRef.current) knobRef.current.style.left = `${ratio * 100}%`;
      scrubRef.current?.setAttribute("aria-valuenow", String(Math.round(ratio * 100)));
      if (timeRef.current) timeRef.current.textContent = `${fmtBar(elapsed)} / ${fmtBar(TOTAL_DURATION)}`;
      if (playBtnRef.current) {
        playBtnRef.current.textContent =
          elapsed >= TOTAL_DURATION ? "↻ Replay" : playing ? "Ⅱ Pause" : elapsed > 0 ? "▶ Resume" : "▶ Start";
      }
    }

    function tick(now: number) {
      raf = 0;
      const rawDt = Math.min(60, now - lastTs);
      lastTs = now;
      if (!reducedRef.current) {
        const dtSec = (rawDt / 1000) * Math.max(0.5, rateRef.current);
        mnRunner.step(dtSec);
        evRunner.step(dtSec);
      }
      applyTimeline(elapsed + rawDt * rateRef.current, false);
      if (elapsed >= TOTAL_DURATION) {
        playing = false;
        applyTimeline(TOTAL_DURATION, false);
        return;
      }
      if (playing) raf = requestAnimationFrame(tick);
    }

    function syncLoop() {
      cancelAnimationFrame(raf);
      raf = 0;
      if (playing) {
        lastTs = performance.now();
        raf = requestAnimationFrame(tick);
      }
      applyTimeline(elapsed, false);
    }

    function restart() {
      elapsed = 0;
      lastMnIdx = -1;
      lastEvIdx = -1;
      currentAct = -1;
      mnRunner.resetClick();
      evRunner.resetClick();
      playing = true;
      userPaused = false;
      applyTimeline(0, true);
      syncLoop();
    }

    controllerRef.current = {
      togglePlay() {
        if (elapsed >= TOTAL_DURATION) {
          restart();
          return;
        }
        playing = !playing;
        userPaused = !playing;
        startedOnce = true;
        syncLoop();
      },
      restart() {
        startedOnce = true;
        restart();
      },
      jumpTo(ms: number) {
        startedOnce = true;
        playing = !reducedRef.current;
        userPaused = false;
        applyTimeline(ms, true);
        syncLoop();
      },
      scrubToRatio(ratio: number) {
        startedOnce = true;
        applyTimeline(ratio * TOTAL_DURATION, true);
      },
      stopForScrub() {
        playing = false;
        userPaused = true;
        cancelAnimationFrame(raf);
      },
    };

    // Initial deterministic paint on mount
    applyTimeline(reducedRef.current ? EV_START + EV_DONE_OFFSET : 0, true);

    // Pause automatically when scrolled offscreen; auto-play once when scrolled into view (unless reduced motion)
    const io = new IntersectionObserver(
      ([entry]) => {
        if (!entry) return;
        if (entry.isIntersecting) {
          if (!startedOnce && !reducedRef.current) {
            startedOnce = true;
            restart();
          } else if (playing) {
            lastTs = performance.now();
            if (!raf) raf = requestAnimationFrame(tick);
          } else if (!userPaused && elapsed > 0 && elapsed < TOTAL_DURATION && !reducedRef.current) {
            playing = true;
            syncLoop();
          }
        } else {
          cancelAnimationFrame(raf);
          raf = 0;
        }
      },
      { threshold: 0.2 },
    );
    if (rootRef.current) io.observe(rootRef.current);

    return () => {
      cancelAnimationFrame(raf);
      io.disconnect();
      ro.disconnect();
    };
  }, []);

  const scrubRatio = (e: ReactPointerEvent<HTMLDivElement>) => {
    const rect = scrubRef.current?.getBoundingClientRect();
    if (!rect) return 0;
    return clamp((e.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
  };

  const setPlaybackRate = (next: number) => {
    rateRef.current = next;
    setRate(next);
  };

  return (
    <section id={id} ref={rootRef} className={`${styles.studio} space-y-4`}>
      {/* Scoreboard & Controls */}
      <div className="evvora-card p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center rounded-full bg-[#FDF2EE] px-2.5 py-0.5 text-xs font-semibold text-[#8F3F29]">
                MN&#8209;ITS vs. EVVora
              </span>
              <span className="text-xs text-[#68625A]">
                Full-screen sequential walkthrough &middot; Click either stopwatch card to jump
              </span>
            </div>
            <h2 className="evvora-display text-2xl sm:text-[28px] font-medium tracking-[-0.02em] text-[#1A1816] mt-1.5 leading-[1.15]">
              MN&#8209;ITS takes 0:16.5 just for 2 lines — EVVora sends all 20 in 0:04.8.
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-[#8C857D] mr-1">Speed:</span>
            {[
              { val: 0.25, label: "0.25×" },
              { val: 1, label: "1×" },
              { val: 1.5, label: "1.5×" },
            ].map((opt) => (
              <button
                key={opt.val}
                type="button"
                aria-pressed={rate === opt.val}
                onClick={() => setPlaybackRate(opt.val)}
                className={`evvora-pressable rounded-lg px-2.5 py-1 font-medium border ${
                  rate === opt.val
                    ? "border-[#231F1D] bg-[#231F1D] text-white"
                    : "border-[#ECEBE9] bg-white text-[#46413C] hover:bg-[#F6F6F7]"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Head-to-Head Clickable Stopwatch Cards */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5 pt-3 border-t border-[#F2F1F0] text-xs">
          <button
            ref={cardMnRef}
            type="button"
            onClick={() => controllerRef.current?.jumpTo(0)}
            className={`${styles.scoreCard} ${styles.scoreCardActive} flex items-center justify-between gap-2 rounded-xl bg-[#F6F6F7] px-3.5 py-2.5 border-0`}
          >
            <span className="min-w-0 truncate">
              <strong className="text-[#205496]">01 &middot; MN&#8209;ITS Manual</strong>{" "}
              <span ref={mnStatusRef} className="text-[#68625A]">
                Line 1 of 20 &middot; Keying Date From
              </span>
            </span>
            <strong ref={mnClockRef} className="font-mono text-base text-[#A62B2B] shrink-0">
              0:00.0
            </strong>
          </button>

          <div
            ref={cardEvWrapRef}
            className={`${styles.scoreCard} flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#FDF2EE] px-3.5 py-2.5`}
          >
            <button
              type="button"
              onClick={() => controllerRef.current?.jumpTo(EV_START)}
              className="flex-1 min-w-0 flex items-center justify-between gap-2 bg-transparent border-0 p-0 text-left cursor-pointer"
            >
              <span className="min-w-0 truncate">
                <strong className="text-[#1A1816]">02 &middot; EVVora</strong>{" "}
                <span ref={evStatusRef} className="text-[#8F3F29]">
                  Up next &middot; 20 clean lines ready
                </span>
              </span>
              <strong ref={evClockRef} className="font-mono text-base text-[#8F3F29] shrink-0">
                0:00.0
              </strong>
            </button>
            <div ref={demoBtnWrapRef} className="hidden">
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => openDemo("Watched MN-ITS vs. EVVora stopwatch race")}
                className="!h-7 !min-h-7 !rounded-[8px] !bg-[#231F1D] !border-[#231F1D] !px-3 !text-xs !text-white"
              >
                Book a demo — under 1 min &rarr;
              </Button>
            </div>
          </div>
        </div>

        {/* Frosted Scrubbable Playback Bar */}
        <div className={`${styles.frostedBar} rounded-xl px-3 py-2 flex items-center gap-2.5 text-xs`}>
          <button
            ref={playBtnRef}
            type="button"
            onClick={() => controllerRef.current?.togglePlay()}
            className="evvora-pressable rounded-lg px-2.5 py-1 font-semibold text-[#8F3F29] hover:bg-[#FDF2EE] min-w-[84px] text-left"
          >
            ▶ Start
          </button>
          <button
            type="button"
            onClick={() => controllerRef.current?.restart()}
            aria-label="Replay walkthrough"
            className="evvora-pressable inline-flex items-center justify-center rounded-lg p-1.5 text-[#8F3F29] hover:bg-[#FDF2EE]"
          >
            <RotateCcw className="size-3.5" aria-hidden="true" />
          </button>
          <div
            ref={scrubRef}
            className={styles.scrubTrack}
            role="slider"
            aria-label="Showcase timeline"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={0}
            tabIndex={0}
            onPointerDown={(e) => {
              scrubbingRef.current = true;
              controllerRef.current?.stopForScrub();
              scrubRef.current?.classList.add(styles.scrubDragging);
              e.currentTarget.setPointerCapture(e.pointerId);
              controllerRef.current?.scrubToRatio(scrubRatio(e));
            }}
            onPointerMove={(e) => {
              if (scrubbingRef.current) controllerRef.current?.scrubToRatio(scrubRatio(e));
            }}
            onPointerUp={() => {
              scrubbingRef.current = false;
              scrubRef.current?.classList.remove(styles.scrubDragging);
            }}
            onPointerCancel={() => {
              scrubbingRef.current = false;
              scrubRef.current?.classList.remove(styles.scrubDragging);
            }}
          >
            <div className={styles.scrubRail}>
              <div ref={progressRef} className={styles.scrubFill} />
            </div>
            <div ref={ticksRef} className="pointer-events-none absolute inset-0" />
            <div ref={knobRef} className={styles.scrubKnob} />
          </div>
          <span ref={timeRef} className="font-mono text-xs text-[#68625A] whitespace-nowrap">
            0:00 / 0:23
          </span>
        </div>
      </div>

      {/* Locked-Height Full-Screen Sequential Stage */}
      <div ref={stageRef} className={styles.stageStack}>
        {/* ACT 1: FULL-WIDTH REAL MN-ITS PORTAL */}
        <div
          ref={mnSceneRef}
          className={`${styles.stageScene} ${styles.mnScene} ${styles.stageSceneActive} ${styles.mnUi} relative rounded-[16px] overflow-hidden shadow-[0_0_0_1px_rgba(24,22,21,0.08),0_18px_42px_-20px_rgba(24,22,21,0.16)] flex flex-col`}
        >
          <div ref={mnRingRef} className={`${styles.simRing} ${styles.mnRing}`} />
          <div ref={mnPointerRef} className={styles.simPointer} aria-hidden="true">
            <svg width="28" height="32" viewBox="0 0 34 38">
              <path d="M2 2L30 19L17 21L10 33Z" stroke="#ffffff" strokeWidth="3" strokeLinejoin="round" fill="#205be4" />
            </svg>
          </div>

          <div className={styles.mnBrand}>
            <strong>MN-ITS</strong> Minnesota Health Care Programs
          </div>
          <div className={styles.mnBlue}>
            <span>Claim Entry</span>
            <span ref={mnHeaderBadgeRef}>Line 1 of 20</span>
          </div>
          <div className={styles.mnTitle}>Professional (837P)</div>

          <div className={`${styles.mnLayout} flex-1`}>
            <div className={styles.mnBody}>
              <div className={styles.mnHeading}>
                Claim Services <span>* Required field</span>
              </div>
              <div className={styles.mnSummary}>
                <span>
                  Billing Provider &nbsp; <b>Northstar Home Supports</b>
                </span>
                <span>
                  Subscriber &nbsp; <b>Alex M.</b>
                </span>
              </div>

              <div ref={mnFormViewRef}>
                <div className={styles.mnHeading} style={{ fontSize: 14 }}>
                  Services{" "}
                  <span ref={mnFormLineTagRef} className={styles.mnLineBadge}>
                    Entering Line 1
                  </span>
                </div>
                <div className={styles.mnGrid}>
                  <div className={styles.mnField}>
                    Date of Service (From)<sup>*</sup>
                    <b ref={mnFromRef} className={styles.mnValBox}>
                      &nbsp;
                    </b>
                  </div>
                  <div className={styles.mnField}>
                    Date of Service (To)
                    <b ref={mnToRef} className={styles.mnValBox}>
                      &nbsp;
                    </b>
                  </div>
                  <div className={styles.mnField}>
                    Place of Service<sup>*</sup>
                    <div className={styles.mnPosWrap}>
                      <div ref={mnPosTrigRef} className={styles.mnSelectBox}>
                        <span ref={mnPosValRef}>&nbsp;</span>
                        <span className={styles.mnSelectArrow} aria-hidden="true">
                          ▾
                        </span>
                      </div>
                      <div ref={mnPosMenuRef} className={styles.mnPosMenu} role="listbox" aria-label="Place of Service">
                        <div className={styles.mnPosOpt}>03 &mdash; School</div>
                        <div className={styles.mnPosOpt}>11 &mdash; Office</div>
                        <div ref={mnPosOpt12Ref} className={styles.mnPosOpt}>
                          12 &mdash; Home
                        </div>
                        <div className={styles.mnPosOpt}>99 &mdash; Other Place of Service</div>
                      </div>
                    </div>
                  </div>
                  <div />
                  <div className={styles.mnField}>
                    Procedure Code<sup>*</sup>
                    <b ref={mnProcRef} className={styles.mnValBox}>
                      &nbsp;
                    </b>
                  </div>
                  <div className={styles.mnMods}>
                    Procedure Code Modifiers
                    <div className={styles.mnModsRow}>
                      <span>
                        1st{" "}
                        <b ref={mnM1Ref} className={styles.mnValBox}>
                          &nbsp;
                        </b>
                      </span>
                      <span>
                        2nd{" "}
                        <b ref={mnM2Ref} className={styles.mnValBox}>
                          &nbsp;
                        </b>
                      </span>
                      <span>
                        3rd <b className={styles.mnValBox}>&nbsp;</b>
                      </span>
                      <span>
                        4th <b className={styles.mnValBox}>&nbsp;</b>
                      </span>
                    </div>
                  </div>
                  <div className={styles.mnField}>
                    Diagnosis Pointer(s)<sup>*</sup>
                    <b ref={mnDxRef} className={styles.mnValBox}>
                      &nbsp;
                    </b>
                  </div>
                  <div />
                  <div className={styles.mnField}>
                    Line Item Charge Amount<sup>*</sup>
                    <b ref={mnChgRef} className={styles.mnValBox}>
                      &nbsp;
                    </b>
                  </div>
                </div>
                <div className={styles.mnFold}>Other Payer</div>
                <div className={styles.mnFold}>Situational Services</div>
                <div className={styles.mnFold}>Situational Ambulance Information</div>
                <div className={styles.mnFold}>Other Providers</div>
                <div className={styles.mnActions}>
                  <span ref={mnSaveBtnRef} className={styles.mnBtn}>
                    Save/View Line(s)
                  </span>
                  <span className={styles.mnBtn}>Copy</span>
                  <span className={styles.mnBtn}>Delete</span>
                </div>
              </div>

              <div ref={mnListViewRef} className="hidden space-y-3">
                <div className={styles.mnHeading} style={{ fontSize: 14 }}>
                  Services{" "}
                  <span ref={mnSavedBadgeRef} className={styles.mnLineBadge}>
                    1 / 20 lines
                  </span>
                </div>
                <div className={styles.mnTableWrap}>
                  <table>
                    <thead>
                      <tr>
                        <th>Line</th>
                        <th>From</th>
                        <th>To</th>
                        <th>Proc</th>
                        <th>Mod</th>
                        <th>Charges</th>
                        <th>POS</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody ref={mnSavedTbodyRef} />
                  </table>
                </div>
                <div
                  ref={mnLeftWarnRef}
                  className="hidden rounded bg-[#fff7ed] border border-[#fed7aa] p-2.5 text-[#9a3412] text-xs font-bold text-center"
                >
                  2 / 20 lines done in 0:16.5 &middot; 18 visits (144 fields) still left &mdash; Now watch EVVora &rarr;
                </div>
                <div className={styles.mnActions}>
                  <span ref={mnAddBtnRef} className={styles.mnBtn}>
                    ADD
                  </span>
                </div>
                <div className={styles.mnNav}>
                  <span className={styles.mnBtn}>Back</span>
                  <span className={styles.mnBtn}>Cancel</span>
                  <span className={styles.mnBtn}>Submit</span>
                  <span className={styles.mnBtn}>Validate</span>
                </div>
              </div>
            </div>

            <aside className={styles.mnSide}>
              <b>Application Progress</b>
              <div>
                Billing Provider <u>Edit</u>
              </div>
              <div>
                Subscriber <u>Edit</u>
              </div>
              <div>
                Claim Information <u>Edit</u>
              </div>
              <div>
                COB <u>Edit</u>
              </div>
              <div>Claim Services</div>
              <strong>Related Links</strong>
              <u>MN-ITS User Manual</u>
              <u>Provider Website</u>
              <u>Electronic Claim Attachments</u>
              <u>MHCP Payment Claim Calendars</u>
              <u>Fee Schedule</u>
              <u>Provider Training</u>
            </aside>
          </div>
        </div>

        {/* ACT 2: FULL-WIDTH REAL EVVORA OPTION 1W BILLING WORKSPACE */}
        <div
          ref={evSceneRef}
          className={`${styles.stageScene} ${styles.evScene} ${styles.evApp} relative rounded-[16px] overflow-hidden shadow-[0_0_0_1px_rgba(24,22,21,0.08),0_18px_42px_-20px_rgba(24,22,21,0.16)] flex flex-col`}
        >
          <div ref={evRingRef} className={`${styles.simRing} ${styles.evRing}`} />
          <div ref={evPointerRef} className={styles.simPointer} aria-hidden="true">
            <svg width="28" height="32" viewBox="0 0 34 38">
              <path d="M2 2L30 19L17 21L10 33Z" stroke="#ffffff" strokeWidth="3" strokeLinejoin="round" fill="#231F1D" />
            </svg>
          </div>

          {/* Exact Slim App Strip (center is EMPTY on /billing) */}
          <div className={styles.evStrip}>
            <div className={styles.evHomeLink}>
              <span className={styles.evHomeIcon}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 10.5L12 3l9 7.5V21h-6v-6H9v6H3z" />
                </svg>
              </span>
              <span>Northstar Home Supports</span>
            </div>
            <div className="flex items-center gap-2.5">
              <span className="p-1.5 rounded-lg text-[#1A1816]" aria-hidden="true">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <circle cx="12" cy="12" r="3" />
                  <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9c.26.6.85 1 1.51 1H21a2 2 0 0 1 0 4h-.09c-.66 0-1.25.4-1.51 1z" />
                </svg>
              </span>
              <span className={styles.evAvatar}>DW</span>
            </div>
          </div>

          {/* Real BillingWorkspaceView */}
          <div className="p-4 sm:p-6 space-y-4 flex-1 pb-16 min-w-0">
            <div className="flex flex-wrap items-center gap-3 min-w-0">
              <h3 className="evvora-display text-[28px] font-medium leading-[1.12] tracking-[-0.02em] text-[#1A1816] mr-auto m-0">
                Billing
              </h3>
              <nav className={styles.evSegNav} aria-label="Billing tabs">
                <span ref={evTabQueueRef} className={`${styles.evSegTab} ${styles.evSegTabOn}`}>
                  Queue
                </span>
                <span ref={evTabSentRef} className={styles.evSegTab}>
                  Sent
                </span>
                <span className={styles.evSegTab}>Denials (0)</span>
                <span className={styles.evSegTab}>Paid</span>
              </nav>
              <span className={styles.evDatePill}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="opacity-70">
                  <rect x="3" y="4" width="18" height="18" rx="2" />
                  <path d="M16 2v4M8 2v4M3 10h18" />
                </svg>
                <span>Nov 1 &ndash; 20, 2026</span>
                <span className="opacity-60">&#8964;</span>
              </span>
              <span className={styles.evBtnMore} aria-hidden="true">
                &hellip;
              </span>
              <button ref={evSubmitBtnRef} type="button" className={`${styles.evBtnPrimary} max-w-full truncate`}>
                Submit 20 via Waystar ($2,080.00)
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
              <div ref={evSt1Ref} className={`${styles.evCard} ${styles.evStageActive} px-5 py-4`}>
                <div className={styles.evKicker}>
                  <span className="font-mono">01</span> Ready to submit
                </div>
                <div ref={evSt1FigRef} className="font-mono text-[24px] font-semibold text-[#1A1816] mt-1.5">
                  $2,080.00
                </div>
                <div ref={evSt1SubRef} className="text-[13px] text-[#68625A] mt-1">
                  20 clean lines
                </div>
              </div>
              <div ref={evSt2Ref} className={`${styles.evCard} px-5 py-4`}>
                <div className={styles.evKicker}>
                  <span className="font-mono">02</span> Sent via Waystar
                </div>
                <div ref={evSt2FigRef} className="font-mono text-[24px] font-semibold text-[#1A1816] mt-1.5">
                  $0.00
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[13px] text-[#68625A] mt-1">
                  <span ref={evSt2SubRef}>Nothing in flight</span>
                  <span ref={evSt2PillRef} className={`hidden ${styles.evPillWarn}`}>
                    <span className="w-1.5 h-1.5 rounded-full bg-current" />
                    Awaiting 277CA
                  </span>
                </div>
              </div>
              <div className={`${styles.evCard} px-5 py-4`}>
                <div className={styles.evKicker}>
                  <span className="font-mono">03</span> 835 remittance
                </div>
                <div className="font-mono text-[24px] font-semibold text-[#1A1816] mt-1.5">$0.00</div>
                <div className="text-[13px] text-[#68625A] mt-1">Paid 30d</div>
              </div>
            </div>

            {/* Real Queue Card */}
            <div ref={evQueueCardRef} className={`${styles.evCard} p-3 sm:p-4 space-y-2.5`}>
              <div className="flex gap-2 overflow-x-auto pb-1">
                <span className={styles.evChip}>Needs attention (0)</span>
                <span className={`${styles.evChip} ${styles.evChipOn}`}>All 20</span>
                <span className={`${styles.evChip} font-mono`}>H2014</span>
              </div>
              <div className={styles.evTableWrap}>
                <table className={styles.evTable} aria-label="Claim queue">
                  <thead>
                    <tr>
                      <th className="hidden sm:table-cell">Date</th>
                      <th>Client</th>
                      <th className="hidden md:table-cell">Service</th>
                      <th style={{ textAlign: "right" }}>Units / Amount</th>
                      <th className="hidden sm:table-cell">EVV</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {VISITS.map((v) => (
                      <tr key={v.line} className={styles.evPillRow}>
                        <td className="hidden sm:table-cell font-mono text-[#46413C] whitespace-nowrap">{v.labelDate}</td>
                        <td>
                          <div className="font-medium text-[#1A1816]">Alex M.</div>
                          <div className="font-mono text-xs text-[#8C857D]">
                            <span className="sm:hidden">{v.labelDate} | </span>12345678
                          </div>
                        </td>
                        <td className="hidden md:table-cell">
                          <div className="text-[#1A1816] whitespace-nowrap">IHS with training, 1:1</div>
                          <div className="font-mono text-xs text-[#8C857D]">H2014 UC U3</div>
                        </td>
                        <td className="font-mono text-right whitespace-nowrap">
                          <div className="text-[#1A1816]">${v.amount}</div>
                          <div className="text-xs text-[#8C857D]">{v.units} u</div>
                        </td>
                        <td className={`hidden sm:table-cell ${styles.evQuiet}`}>Verified</td>
                        <td className={styles.evQuiet}>Ready</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Real Sent Card */}
            <div ref={evSentCardRef} className={`hidden ${styles.evCard} p-3 sm:p-4 space-y-2.5`}>
              <div className="flex justify-end">
                <span className={`${styles.evBtnTonal} text-xs`}>&#8635; Poll Waystar</span>
              </div>
              <div className={styles.evTableWrap}>
                <table className={styles.evTable} aria-label="Claims in flight">
                  <thead>
                    <tr>
                      <th className="hidden sm:table-cell">Sent</th>
                      <th>Client</th>
                      <th className="hidden md:table-cell">Service</th>
                      <th style={{ textAlign: "right" }}>Amount</th>
                      <th className="hidden sm:table-cell">Payer</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className={styles.evPillRow}>
                      <td className="hidden sm:table-cell font-mono text-[#46413C]">
                        Nov 21
                        <div className="text-xs text-[#8C857D]">#B-4821</div>
                      </td>
                      <td>
                        <div className="font-medium text-[#1A1816]">Alex M.</div>
                        <div className="font-mono text-xs text-[#8C857D]">12345678</div>
                      </td>
                      <td className="hidden md:table-cell">
                        <div className="text-[#1A1816]">IHS with training, 1:1</div>
                        <div className="font-mono text-xs text-[#8C857D]">H2014 UC U3</div>
                      </td>
                      <td className="font-mono text-right text-[#1A1816]">$2,080.00</td>
                      <td className="hidden sm:table-cell text-[#46413C]">MN-ITS</td>
                      <td>
                        <span className={styles.evPillWarn}>
                          <span className="w-1.5 h-1.5 rounded-full bg-current" />
                          Awaiting 277CA
                        </span>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* CornerHub */}
          <div className={styles.evCornerHub} aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <rect x="2" y="5" width="20" height="14" rx="2" />
              <path d="M2 10h20" />
            </svg>
          </div>

          {/* Submit via Waystar Attestation Dialog */}
          <div ref={evModalRef} className={styles.evModalWrap}>
            <div className={`${styles.evModalCard} space-y-3`}>
              <h4 className="text-[18px] font-semibold text-[#1A1816] m-0">Submit via Waystar</h4>
              <div className={`${styles.evWell} px-4 py-3 font-mono text-xs space-y-1`}>
                <div className="flex justify-between">
                  <span className="text-[#46413C]">Lines</span>
                  <span className="font-semibold text-[#1A1816]">20</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#46413C]">Total</span>
                  <span className="font-semibold text-[#1A1816]">$2,080.00</span>
                </div>
              </div>
              <label className="flex items-start gap-2.5 text-xs leading-relaxed text-[#1A1816]">
                <input ref={evAttestChkRef} type="checkbox" readOnly className="mt-0.5 size-4 accent-[#1A1816]" />
                <span>I reviewed these lines and attest the services were delivered as documented.</span>
              </label>
              <div className="flex justify-end gap-2 pt-1">
                <span className={styles.evBtnTonal}>Cancel</span>
                <button ref={evModalConfirmRef} type="button" className={styles.evBtnPrimary}>
                  Submit 20
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
