"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { ChevronRight } from "lucide-react";
import { VoraMark, VoraPopover, VoraStatusText, type VoraState } from "@/components/assistant/vora-mark";
import { Icon } from "@/components/icons";
import { cx } from "@/components/kit";
import { prefetchNoteBytes } from "@/components/note-bytes";
import {
  assignDspCover, broadcastOpenShift, findDspCover, precheckClientSwap, precheckReschedule, rescheduleShift, restoreShift, swapShiftClient, withdrawBroadcastOffer,
  type CoverCandidate, type CoverResult, type LiveInfo, type MoveCheck, type OpenOffer, type PrecheckItem, type Scope, type Undo,
} from "./actions";
import { fmtRange, initials, weekdayPlural, type SchedShift, type Suggestion } from "./schedule-types";
import { bestMatch, fmtMoney } from "@/lib/schedule-overtime";
import { addOtSaved } from "./ot-saved";
import s from "./schedule.module.css";

/**
 * Point & Ask (Dec 12, 2026). Clicking a shift anchors a context pill to the card and a compact
 * command bar under it, both growing out of the card (transform-origin from its position). It does
 * three things, each checked on the server before anything is written: switch the client (three-
 * point pre-check), find a DSP to cover (ranked by weekly hours), and move the time. A live EVV
 * visit is locked: it can be kept, or ended at clock-out and a new shift booked after it.
 */

type Precheck = { from: string; to: string; checks: PrecheckItem[]; blocked: boolean; switchTo: string | null; canFindCover: boolean; personId: string };
type Result =
  | { kind: "precheck"; data: Precheck }
  | ({ kind: "cover" } & CoverResult)
  | { kind: "offered"; offer: OpenOffer; texted: number }
  | { kind: "series"; startMin: number; endMin: number; series: boolean; followingCount: number; from: string; to: string; client: string; caregiver: string; checks: MoveCheck[] }
  | { kind: "lock"; live: LiveInfo; targetId?: string }
  | { kind: "info"; text: string };

export interface Anchor { top: number; bottom: number; left: number; right: number }

const W = 404;

export function PointAsk({ shift, anchor, suggestions, clients, startLocked, startMove, onRevert, onClose, week }: {
  shift: SchedShift;
  /** yyyy-mm-dd the workweek on screen starts, for the header's "saved" tally. */
  week: string;
  anchor: Anchor;
  suggestions: Suggestion[];
  clients: Suggestion[];
  /** Opened by a drag on a live card: show the lock straight away. */
  startLocked?: LiveInfo | null;
  /** Opened by a drag on a recurring shift: ask "this visit only" or "all following" before saving. */
  startMove?: { startMin: number } | null;
  /** Puts a dragged card back where it was when the move is reverted or the bar closes unsaved. */
  onRevert?: () => void;
  onClose: () => void;
}) {
  const router = useRouter();
  const [state, setState] = useState<"closed" | "open">("closed");
  const [ask, setAsk] = useState<string | null>(startLocked ? "Move this visit" : startMove ? `Move to ${fmtRange(startMove.startMin, startMove.startMin + shift.endMin - shift.startMin)}` : null);
  const [result, setResult] = useState<Result | null>(startLocked ? { kind: "lock", live: startLocked } : null);
  const [text, setText] = useState("");
  const [typing, setTyping] = useState(false);
  // Set for a beat after an action lands, so the mark settles green before the panel closes.
  const [done, setDone] = useState(false);
  const [busy, start] = useTransition();
  // A keyboard close skips the exit transition (0ms); a pointer close plays the 120ms exit.
  const [instant, setInstant] = useState(false);
  // The overtime card opens straight on cover, so it reads as one tool: "Straight-time cover".
  const inOt = shift.status === "scheduled" && !shift.live && shift.overtimeHours > 0;
  const closing = useRef<number | undefined>(undefined);
  // A dragged recurring card waits here until a scope is chosen; closing without one puts it back.
  const pendingMove = useRef(Boolean(startMove));
  const revert = useRef(onRevert);

  const checkMove = (startMin: number) => start(async () => {
    const len = shift.endMin - shift.startMin, delta = (startMin - shift.startMin) * 60000;
    const r = await precheckReschedule(shift.id, new Date(Date.parse(shift.startIso) + delta).toISOString(), new Date(Date.parse(shift.endIso) + delta).toISOString());
    if ("error" in r) setResult({ kind: "info", text: r.error });
    else if ("live" in r) setResult({ kind: "lock", live: r.live });
    else setResult({ kind: "series", startMin, endMin: startMin + len, ...r });
  });

  useEffect(() => {
    const raf = requestAnimationFrame(() => setState("open"));
    if (startMove) checkMove(startMove.startMin);
    else if (inOt && !startLocked) start(async () => { const r = await findDspCover(shift.id); setResult("error" in r ? { kind: "info", text: r.error } : { kind: "cover", ...r }); });
    return () => { cancelAnimationFrame(raf); window.clearTimeout(closing.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const finish = () => { if (pendingMove.current) { pendingMove.current = false; revert.current?.(); } onClose(); };
  const close = () => { setState("closed"); window.clearTimeout(closing.current); closing.current = window.setTimeout(finish, 120); };
  useEffect(() => {
    // Esc closes at once, interrupting an opening panel from wherever it is.
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setInstant(true); setState("closed"); window.clearTimeout(closing.current); closing.current = window.setTimeout(() => { if (pendingMove.current) { pendingMove.current = false; revert.current?.(); } onClose(); }, 0); } };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const withUndo = (r: { ok?: boolean; message: string; undo?: Undo; warning?: string }, opts?: { saved?: number }) => {
    if (!r.ok) { toast.error(r.message); return; }
    pendingMove.current = false;
    const undo = r.undo;
    const saved = opts?.saved ?? 0;
    if (saved > 0) addOtSaved(week, saved);
    toast.success(r.message, {
      ...(r.warning ? { description: `Tight drive: ${r.warning}` } : {}),
      ...(undo ? { action: { label: "Undo", onClick: () => { void restoreShift(undo).then((u) => { (u.ok ? toast.success : toast.error)(u.message); if (u.ok && saved > 0) addOtSaved(week, -saved); router.refresh(); }); } } } : {}),
    });
    router.refresh();
    setDone(true);
    window.clearTimeout(closing.current);
    closing.current = window.setTimeout(close, 650);
  };
  const moveTo = (startMin: number, scope: Scope) => start(async () => {
    const delta = (startMin - shift.startMin) * 60000;
    withUndo(await rescheduleShift(shift.id, new Date(Date.parse(shift.startIso) + delta).toISOString(), new Date(Date.parse(shift.endIso) + delta).toISOString(), scope));
  });
  const offerAll = () => {
    setAsk("Offer to all eligible DSPs");
    setResult(null);
    start(async () => {
      const r = await broadcastOpenShift(shift.id);
      if (!r.ok || !r.offer) { setResult({ kind: "info", text: r.message }); return; }
      toast.success(r.message);
      router.refresh();
      setResult({ kind: "offered", offer: r.offer, texted: r.texted ?? 0 });
    });
  };
  const withdraw = (id: string) => start(async () => {
    const r = await withdrawBroadcastOffer(id);
    (r.ok ? toast.success : toast.error)(r.message);
    router.refresh();
    if (r.ok) { setAsk(null); setResult(null); }
  });
  const plural = weekdayPlural(shift.date);

  const runSwap = (target: Suggestion) => {
    setAsk(`Switch client to ${target.name}`);
    setResult(null);
    start(async () => {
      const r = await precheckClientSwap(shift.id, target.personId);
      if ("error" in r) setResult({ kind: "info", text: r.error });
      else if ("live" in r) setResult({ kind: "lock", live: r.live, targetId: target.personId });
      else setResult({ kind: "precheck", data: { ...r, personId: target.personId } });
    });
  };
  const runCover = () => {
    setAsk(inOt ? null : "Find DSP cover");
    setResult(null);
    start(async () => {
      const r = await findDspCover(shift.id);
      setResult("error" in r ? { kind: "info", text: r.error } : { kind: "cover", ...r });
    });
  };
  const runMove = (startMin: number) => {
    const len = shift.endMin - shift.startMin;
    setAsk(`Move to ${fmtRange(startMin, startMin + len).split("–")[0]}`);
    setResult(null);
    checkMove(startMin);
  };

  const submit = () => {
    const t = text.trim();
    if (!t) return;
    setText("");
    const lower = t.toLowerCase();
    if (/\b(cover|replace|fill|who can|find)\b/.test(lower)) return runCover();
    const time = /\b(?:move|start|reschedule|shift|push)\b.*?(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)?\b/.exec(lower) ?? /\b(noon)\b/.exec(lower);
    if (time && /\b(move|start|reschedule|push|to)\b/.test(lower)) {
      let h = time[1] === "noon" ? 12 : Number(time[1]); const m = Number(time[2] ?? 0); const ap = time[3];
      if (ap?.startsWith("p") && h < 12) h += 12; else if (ap?.startsWith("a") && h === 12) h = 0; else if (!ap && h >= 1 && h <= 6) h += 12;
      if (h < 24 && m < 60) return runMove(h * 60 + m);
    }
    const hit = [...clients].sort((a, b) => b.name.length - a.name.length).find((c) => lower.includes(c.name.toLowerCase()))
      ?? clients.find((c) => { const first = c.name.split(" ")[0]!.toLowerCase(); return first.length > 2 && new RegExp(`\\b${first}\\b`).test(lower); });
    if (hit) return runSwap(hit);
    setAsk(t);
    setResult({ kind: "info", text: "I can switch the client, find DSP cover, or move the time. Try “Switch client to Maren” or “Move to 2 PM”." });
  };

  // Placement: under the card, or above it when the card sits low; centred on the card, kept on screen.
  const vw = typeof window === "undefined" ? 1280 : window.innerWidth, vh = typeof window === "undefined" ? 800 : window.innerHeight;
  const cx0 = (anchor.left + anchor.right) / 2;
  const left = Math.max(12, Math.min(vw - W - 12, cx0 - W / 2));
  const below = anchor.bottom < vh * 0.56;
  const origin = `${Math.round(cx0 - left)}px ${below ? "0px" : "100%"}`;
  const pillLeft = Math.max(12, Math.min(vw - 340, cx0 - 150));
  const dayLabel = `${new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" }).format(new Date(shift.date + "T12:00:00Z"))} ${Number(shift.date.slice(8))}`;
  const others = suggestions.filter((x) => x.personId !== shift.personId).slice(0, 3);

  // Vora's state in the panel header: listening while a question is typed, thinking while the server
  // checks, review when a check holds the change (authorization, overtime, a live visit), complete
  // once an action has landed.
  const held = shift.unitsLeft != null
    || (result?.kind === "precheck" && result.data.blocked)
    || (result?.kind === "series" && result.checks.some((c) => c.state === "block"))
    || result?.kind === "lock"
    || (result?.kind === "cover" && (result.candidates.length === 0 || result.candidates.some((c) => c.nearOt)));
  const aiState: VoraState = done ? "complete" : busy ? "thinking" : typing || text.trim() ? "listening" : held && result ? "review" : "idle";
  const statusLabel = done ? "Done"
    : busy ? (ask === "Find DSP cover" || (inOt && !ask) ? "Checking orientation, hours, drive" : "Checking")
    : aiState === "listening" ? "Listening"
    : result?.kind === "cover" || inOt ? "Straight-time cover"
    : aiState === "review" ? "Needs your review"
    : "Vora";

  const pill = (
    <div
      className={cx(s.pop, s.glass, "fixed z-[60] flex h-8 items-center gap-2 rounded-full px-3 text-[13px]")}
      data-state={state}
      style={{ top: below ? anchor.top - 38 : anchor.bottom + 6, left: pillLeft, transformOrigin: `${Math.round(cx0 - pillLeft)}px ${below ? "100%" : "0px"}` }}
    >
      <Icon.calendar size={14} className="text-[#6e56cf]" />
      <span className="font-semibold text-[#1a1816]">Schedule</span>
      <span className="text-[#68625a]">{shift.personName}, {dayLabel}</span>
      {shift.live && <span className="rounded-full bg-[#EAF8F1] px-1.5 py-0.5 text-[11.5px] font-semibold text-[#156B45]">Live EVV</span>}
    </div>
  );

  const panel = (
    <div
      role="dialog"
      aria-label={`Schedule, ${shift.personName}`}
      className="fixed z-[60]"
      style={{ width: W, left, ...(below ? { top: anchor.bottom + 8 } : { bottom: vh - anchor.top + 8 }) }}
    >
    <VoraPopover open={state === "open"} origin={origin} instant={instant} className={cx(s.coverPop, "flex max-h-[min(560px,calc(100vh-24px))] flex-col overflow-hidden")}>
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#181615]/[0.07] px-3 py-2.5">
        <button type="button" onClick={close} aria-label="Close" className={cx(s.btn, "flex size-7 shrink-0 items-center justify-center rounded-full")}>✕</button>
        <span className="flex min-w-0 items-center gap-1.5 text-[12.5px] font-semibold text-[#191916]" aria-live="polite"><VoraMark size={24} state={aiState} /><VoraStatusText text={statusLabel} className="truncate" /></span>
        <span className="flex shrink-0 items-center gap-1.5">
          <kbd className={s.kbd} aria-label="Escape closes">Esc</kbd>
          <Link href={`/scheduling?shift=${shift.id}`} scroll={false} onClick={close} className={cx(s.btn, "shrink-0 rounded-full px-3 py-1 text-[12.5px] font-semibold")}>Quick Edit</Link>
        </span>
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3" aria-live="polite">
        {shift.unitsLeft != null && (
          <div className="rounded-lg bg-[#fff7ed] px-3 py-2 text-[12.5px] leading-snug text-[#7c3d0a] ring-1 ring-[#f5d6ad]">
            <b className="text-[#B45309]">Authorization renewal:</b> only {shift.unitsLeft} unit{shift.unitsLeft === 1 ? "" : "s"} left on {shift.personName.split(" ")[0]}&apos;s {shift.service} authorization. Ask the case manager for the renewal before this runs out.
          </div>
        )}
        {!ask && !(inOt && (busy || result?.kind === "cover")) && <Starters shift={shift} others={others} onSwap={runSwap} onCover={runCover} />}
        {ask && <div className="flex justify-end"><span className={cx(s.ask, "max-w-[85%] rounded-2xl rounded-br-md px-3.5 py-2 text-[13.5px] font-medium")}>{ask}</span></div>}
        {(ask || inOt) && busy && <div className="rounded-xl bg-[#f4f3f1] px-3 py-3 text-[13px] text-[#68625a]">Checking…</div>}
        {result && !busy && (
          <div className="space-y-2 rounded-xl bg-[#f4f3f1] p-2.5">
            {result.kind === "info" && <p className="px-1 text-[13px] text-[#1a1816]">{result.text}</p>}

            {result.kind === "precheck" && (<>
              <Row><span className="font-semibold">Pre-Check: {result.data.from} → {result.data.to}</span></Row>
              {result.data.checks.map((c, i) => (
                <Row key={i} icon={c.state}><span className="font-semibold">{c.label}{c.detail && !c.detail.startsWith("during") ? ":" : ""}</span> {c.detail}</Row>
              ))}
              <div className="flex flex-wrap gap-2 pt-1">
                {!result.data.blocked && !shift.seriesId && (
                  <button type="button" disabled={busy} onClick={() => start(async () => withUndo(await swapShiftClient(shift.id, result.data.personId)))} className={cx(s.btnInk, "rounded-lg px-3 py-1.5 text-[13px] font-semibold")}>
                    Confirm swap{result.data.switchTo ? ` & switch to ${result.data.switchTo}` : ""}
                  </button>
                )}
                {!result.data.blocked && shift.seriesId && (<>
                  <button type="button" disabled={busy} onClick={() => start(async () => withUndo(await swapShiftClient(shift.id, result.data.personId, "one")))} className={cx(s.btnInk, "rounded-lg px-3 py-1.5 text-[13px] font-semibold")}>This visit only</button>
                  <button type="button" disabled={busy} onClick={() => start(async () => withUndo(await swapShiftClient(shift.id, result.data.personId, "following")))} className={cx(s.btn, "rounded-lg px-3 py-1.5 text-[13px] font-semibold")}>All following {plural}</button>
                </>)}
                {result.data.canFindCover && <button type="button" onClick={runCover} className={cx(s.btnInk, "rounded-lg px-3 py-1.5 text-[13px] font-semibold")}>Find DSP cover</button>}
                <button type="button" onClick={() => { setAsk(null); setResult(null); }} className={cx(s.btn, "rounded-lg px-3 py-1.5 text-[13px] font-semibold")}>Cancel</button>
              </div>
            </>)}

            {result.kind === "cover" && (
              <CoverList
                shift={shift}
                result={result}
                busy={busy}
                onAssign={(c) => start(async () => {
                  const r = await assignDspCover(shift.id, c.staffId);
                  const saved = c.savingsDollars != null && c.savingsDollars > 0 ? c.savingsDollars : 0;
                  const slot = `${dayLabel}, ${fmtRange(shift.startMin, shift.endMin)}`;
                  withUndo(r.ok ? { ...r, message: `Assigned ${slot} to ${c.name}${saved ? `, saved ${fmtMoney(saved)}` : ""}` } : r, { saved });
                })}
                onOffer={offerAll}
                onWithdraw={(id) => withdraw(id)}
                onDone={() => { if (inOt) close(); else { setAsk(null); setResult(null); } }}
              />
            )}

            {result.kind === "series" && (<>
              {result.series && <Row><span className="font-semibold">Recurring series, every {plural.replace(/s$/, "")}</span></Row>}
              <p className="px-1 text-[13px] leading-snug text-[#1a1816]">Move <b>{result.client}</b> ({result.caregiver}) from {result.from} to <b>{result.to}</b>?</p>
              {result.checks.map((c, i) => <Row key={i} icon={c.state}><span className="font-semibold">{c.label}</span> {c.detail}</Row>)}
              <div className="flex flex-wrap gap-2 pt-1">
                {!result.checks.some((c) => c.state === "block") && (<>
                  <button type="button" disabled={busy} onClick={() => moveTo(result.startMin, "one")} className={cx(s.btnInk, "rounded-lg px-3 py-1.5 text-[13px] font-semibold")}>{result.series ? "This visit only" : "Confirm move"}</button>
                  {result.series && <button type="button" disabled={busy} onClick={() => moveTo(result.startMin, "following")} className={cx(s.btn, "rounded-lg px-3 py-1.5 text-[13px] font-semibold")}>All following {plural}</button>}
                </>)}
                <button type="button" onClick={close} className={cx(s.btn, "rounded-lg px-3 py-1.5 text-[13px] font-semibold")}>{startMove ? "Revert" : "Cancel"}</button>
              </div>
            </>)}

            {result.kind === "offered" && (<>
              <OfferCard offer={result.offer} busy={busy} onWithdraw={() => withdraw(result.offer.id)} justSent texted={result.texted} />
            </>)}

            {result.kind === "lock" && (<>
              <div className="rounded-lg bg-[#FBF1F1] px-2.5 py-2 text-[13px] font-semibold text-[#A62B2B] ring-1 ring-[#A62B2B]/20">Live EVV protected: can&apos;t swap in place</div>
              <p className="px-1 text-[13px] leading-snug text-[#1a1816]">
                <b>{result.live.staffName}</b> already clocked in with <b>{result.live.clientName}</b>{result.live.gps ? " via GPS" : ""} at {result.live.clockIn}. To protect your MN DHS HHAeXchange audit trail, live visits cannot be overwritten in place.
              </p>
              <div className="flex flex-wrap gap-2 pt-1">
                <button type="button" onClick={close} className={cx(s.btnInk, "rounded-lg px-3 py-1.5 text-[13px] font-semibold")}>Keep unchanged</button>
                <Link
                  href={endAndBookHref(shift, result.targetId)}
                  scroll={false}
                  onClick={close}
                  title={`${result.live.staffName.split(" ")[0]} ends this visit at clock-out on their phone; the new shift starts when it ends.`}
                  className={cx(s.btn, "rounded-lg px-3 py-1.5 text-[13px] font-semibold")}
                >
                  End visit & start new shift
                </Link>
              </div>
            </>)}
          </div>
        )}
      </div>

      <form onSubmit={(e) => { e.preventDefault(); submit(); }} className="shrink-0 px-3 pb-3">
        <div className="own-focus flex items-center gap-2 rounded-full bg-white py-1 pl-3.5 pr-1 ring-1 ring-[#181615]/10 focus-within:ring-2 focus-within:ring-[#6e56cf]/35">
          <input value={text} onChange={(e) => setText(e.target.value)} onFocus={() => setTyping(true)} onBlur={() => setTyping(false)} placeholder="Try another swap or ask Vora..." aria-label="Ask about this shift" className="min-w-0 flex-1 bg-transparent text-[13.5px] text-[#1a1816] outline-none placeholder:text-[#8C857D]" />
          <button type="submit" aria-label="Ask" className={cx(s.ask, "flex size-7 items-center justify-center rounded-full")}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M12 19V5M5 12l7-7 7 7" /></svg></button>
        </div>
      </form>
    </VoraPopover>
    </div>
  );

  return createPortal(<>{pill}{panel}</>, document.body);
}

/** The composer, booked for the same caregiver right after the live visit ends. */
function endAndBookHref(shift: SchedShift, targetId?: string) {
  const u = new URL(window.location.href);
  u.searchParams.set("compose", "1");
  u.searchParams.set("date", shift.date);
  u.searchParams.delete("row");
  u.searchParams.set("with", shift.staffId);
  if (targetId) u.searchParams.set("person", targetId);
  const end = shift.endMin % 1440, len = Math.max(60, shift.endMin - shift.startMin);
  const hhmm = (m: number) => `${String(Math.floor((m % 1440) / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  u.searchParams.set("start", hhmm(end));
  u.searchParams.set("end", hhmm(Math.min(end + len, 1439)));
  return `${u.pathname}${u.search}`;
}

function Starters({ shift, others, onSwap, onCover }: { shift: SchedShift; others: Suggestion[]; onSwap: (t: Suggestion) => void; onCover: () => void }) {
  if (shift.status === "completed") {
    return shift.visitId ? (
      <button type="button" onMouseEnter={() => prefetchNoteBytes(shift.visitId!)} onClick={() => { const u = new URL(window.location.href); u.searchParams.set("note", shift.visitId!); window.history.pushState(null, "", u.toString()); }} className={cx(s.btn, "w-full rounded-xl px-3 py-2.5 text-left text-[13.5px] font-semibold")}>
        Open the note
      </button>
    ) : <p className="px-1 text-[13px] text-[#68625a]">This shift is done. Its note isn&apos;t linked yet.</p>;
  }
  if (shift.status === "cancelled" || shift.status === "missed") return <p className="px-1 text-[13px] text-[#68625a]">This shift is {shift.status}. Use Quick Edit to see why or rebook it.</p>;
  const chip = cx(s.btn, "flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-[13.5px] font-medium");
  return (
    <div className="space-y-1.5">
      <p className="px-1 text-[12.5px] text-[#68625a]">{fmtRange(shift.startMin, shift.endMin)}, {shift.service}, {shift.staffName}</p>
      {!shift.live && <button type="button" onClick={onCover} className={chip}><Icon.team size={15} aria-hidden className="text-[#6e56cf]" />Find DSP cover</button>}
      {others.map((o) => (
        <button key={o.personId} type="button" onClick={() => onSwap(o)} className={chip}><SwapIcon decorative />Switch client to {o.name}</button>
      ))}
    </div>
  );
}

function OfferCard({ offer, busy, onWithdraw, justSent, texted }: { offer: OpenOffer; busy: boolean; onWithdraw: () => void; justSent?: boolean; texted?: number }) {
  return (
    <div className="space-y-2">
      <Row icon="pass"><span className="font-semibold">{justSent ? `Offer sent to ${offer.names.length} eligible DSP${offer.names.length === 1 ? "" : "s"}` : `On offer to ${offer.names.length} DSP${offer.names.length === 1 ? "" : "s"}`}</span></Row>
      <p className="px-1 text-[12.5px] leading-snug text-[#68625a]">
        {justSent ? `In-app message sent${texted ? `, and ${texted} text${texted === 1 ? "" : "s"}` : ""}. ` : ""}The first DSP to accept claims the shift automatically. Open until the shift starts.
      </p>
      <div className="flex flex-wrap gap-1.5 px-1">
        {offer.names.map((n) => <span key={n} className="inline-flex items-center gap-1 rounded-full bg-white px-2 py-0.5 text-[12px] font-semibold text-[#1a1816] ring-1 ring-[#181615]/[0.08]"><Check small />{n}</span>)}
      </div>
      <button type="button" disabled={busy} onClick={onWithdraw} className={cx(s.btn, "rounded-lg px-3 py-1.5 text-[13px] font-semibold")}>Withdraw offer</button>
    </div>
  );
}

function Row({ icon, children }: { icon?: "pass" | "switch" | "block"; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2 rounded-lg bg-white px-2.5 py-2 text-[13px] leading-snug text-[#1a1816] ring-1 ring-[#181615]/[0.06]">
      {icon === "pass" && <Check />}
      {icon === "switch" && <SwapIcon />}
      {icon === "block" && <Cross />}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

function Check({ small }: { small?: boolean }) {
  const d = small ? 13 : 18;
  return (
    <svg width={d} height={d} viewBox="0 0 18 18" aria-label="Passed" role="img" className="mt-px shrink-0">
      <circle cx="9" cy="9" r="9" fill="#EAF8F1" />
      <path d="M5.4 9.3l2.3 2.3 4.9-5" fill="none" stroke="#156B45" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
function SwapIcon({ decorative }: { decorative?: boolean }) {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" {...(decorative ? { "aria-hidden": true } : { "aria-label": "Changes", role: "img" })} className="mt-px shrink-0">
      <circle cx="9" cy="9" r="9" fill="#FCF6EC" />
      <path d="M5 7h7.5l-2-2M13 11H5.5l2 2" fill="none" stroke="#9A5B13" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
function Cross() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-label="Blocked" role="img" className="mt-px shrink-0">
      <circle cx="9" cy="9" r="9" fill="#FBF1F1" />
      <path d="M6.2 6.2l5.6 5.6M11.8 6.2l-5.6 5.6" fill="none" stroke="#A62B2B" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

/**
 * Straight-time cover (Dec 16, 2026). Eligible caregivers as a radio list, the best straight-time
 * match pre-selected when the shift is in overtime, each row with its saving, the hours it moves
 * them to, the drive, and whether their file is fully compliant. One primary button swaps.
 */
function CoverList({ shift, result, busy, onAssign, onOffer, onWithdraw, onDone }: {
  shift: SchedShift;
  result: CoverResult;
  busy: boolean;
  onAssign: (c: CoverCandidate) => void;
  onOffer: () => void;
  onWithdraw: (id: string) => void;
  onDone: () => void;
}) {
  const inOt = result.sourceOtHours > 0;
  const best = bestMatch(result.candidates.map((c) => ({ ...c, savingsDollars: c.savingsDollars ?? (c.straightTime ? 0.01 : 0), orig: c })), inOt)?.orig ?? null;
  const [chosen, setChosen] = useState<string | null>(best?.staffId ?? result.candidates[0]?.staffId ?? null);
  const [showOut, setShowOut] = useState(false);
  const pick = result.candidates.find((c) => c.staffId === chosen) ?? null;
  const hoursJump = (c: CoverCandidate) => `${Math.round(c.weekHours)}→${Math.round(c.projected)}h`;
  const unavailable = result.excludedReasons.length + result.notOnTeam;

  const onKeys = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const i = result.candidates.findIndex((c) => c.staffId === chosen);
    const n = result.candidates[(i + (e.key === "ArrowDown" ? 1 : -1) + result.candidates.length) % result.candidates.length];
    if (n) { setChosen(n.staffId); (e.currentTarget.querySelector(`[data-staff="${n.staffId}"]`) as HTMLElement | null)?.focus(); }
  };

  return (
    <>
      <div className="px-1">
        <div className="text-[13.5px] font-semibold text-[#1a1816]">{result.client}, {result.range}</div>
        <p className="text-[12.5px] leading-snug text-[#68625a]">
          {inOt
            ? <>{shift.staffName} goes {result.sourceOtHours.toFixed(1)}h past the {result.weeklyLine}h weekly line on this shift{shift.preventableOtCost != null ? <>, a <span className="font-semibold text-[#9A5B13] [font-variant-numeric:tabular-nums]">{fmtMoney(shift.preventableOtCost)}</span> overtime premium</> : ""}.</>
            : <>Oriented caregivers who are free, ranked by drive and lowest weekly hours.</>}
        </p>
      </div>
      {result.candidates.length === 0 && <Row icon="block">Nobody on {result.client}&apos;s care team is oriented and free for this window.</Row>}

      {result.candidates.length > 0 && (
        <div role="radiogroup" aria-label="Caregivers who can cover" className="space-y-1.5" onKeyDown={onKeys}>
          {result.candidates.map((c) => {
            const on = c.staffId === chosen;
            return (
              <button
                key={c.staffId}
                type="button"
                role="radio"
                aria-checked={on}
                tabIndex={on ? 0 : -1}
                data-staff={c.staffId}
                onClick={() => setChosen(c.staffId)}
                onDoubleClick={() => onAssign(c)}
                className={s.coverRow}
              >
                <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[#f1f0ee] text-[11.5px] font-semibold text-[#46413c]">{initials(c.name)}</span>
                <span className="min-w-0 flex-1">
                  {best?.staffId === c.staffId && <span className={cx(s.bestMatch, "block")}>Best match</span>}
                  <span className="flex items-center gap-2">
                    <span className="truncate text-[13.5px] font-semibold text-[#1a1816]">{c.name}</span>
                    {c.savingsDollars != null && c.savingsDollars > 0 && <span className={s.save}>Save {fmtMoney(c.savingsDollars)}</span>}
                    {c.savingsDollars != null && c.savingsDollars < 0 && <span className={s.cost}>Costs {fmtMoney(-c.savingsDollars)} more</span>}
                  </span>
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12.5px] text-[#68625a] [font-variant-numeric:tabular-nums]">
                    <span className={cx(!c.straightTime && "font-semibold text-[#9A5B13]")}>{hoursJump(c)}{!c.straightTime ? " OT" : ""}</span>
                    {c.tight ? <span className="font-semibold text-[#B45309]">{c.tight}</span> : c.away != null ? <span>{c.away} min drive</span> : null}
                    {c.compliant
                      ? <span className={s.compliant}><span className={s.compliantBox} aria-hidden><svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M2.5 6.2l2.3 2.3 4.7-5" /></svg></span>Compliant</span>
                      : <span className={s.reviewTag}>Check their file</span>}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}

      {pick && (
        <button type="button" disabled={busy} onClick={() => onAssign(pick)} className={s.swapCta}>
          {pick.savingsDollars != null && pick.savingsDollars > 0 ? `Swap to ${pick.name}, save ${fmtMoney(pick.savingsDollars)}` : `Swap to ${pick.name}`}
        </button>
      )}

      {result.offer ? (
        <OfferCard offer={result.offer} busy={busy} onWithdraw={() => onWithdraw(result.offer!.id)} />
      ) : result.eligible >= 2 && (
        <button type="button" disabled={busy} onClick={onOffer} className={cx(s.btn, "w-full rounded-lg px-3 py-1.5 text-[12.5px] font-semibold")}>Offer to all {result.eligible} eligible, first to claim</button>
      )}

      <div className="flex items-center justify-between px-1">
        {unavailable > 0
          ? <button type="button" aria-expanded={showOut} onClick={() => setShowOut((v) => !v)} className={s.unavailToggle}><span className="inline-flex items-center gap-1">{unavailable} unavailable<ChevronRight size={13} aria-hidden style={{ transform: showOut ? "rotate(90deg)" : "none", transition: "transform 160ms cubic-bezier(0.23, 1, 0.32, 1)" }} /></span></button>
          : <span />}
        <button type="button" onClick={onDone} className={cx(s.btn, "rounded-lg px-3 py-1 text-[12.5px] font-semibold")}>Close</button>
      </div>
      <div className={s.unavailList} data-open={showOut} aria-hidden={!showOut}>
        <ul className="min-h-0 overflow-hidden px-1 text-[12.5px] text-[#68625a]">
          {result.excludedReasons.map((x) => (
            <li key={x.staffId} className="flex justify-between gap-3 py-0.5"><span className="truncate text-[#1a1816]">{x.name}</span><span className="shrink-0">{x.reason}</span></li>
          ))}
          {result.notOnTeam > 0 && <li className="py-0.5">{result.notOnTeam} more not on {result.client.split(" ")[0]}&apos;s care team</li>}
        </ul>
      </div>
    </>
  );
}
