"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { VoraMark, VoraPopover, VoraStatusText, type VoraState } from "@/components/assistant/vora-mark";
import { Icon } from "@/components/icons";
import { cx } from "@/components/kit";
import { prefetchNoteBytes } from "@/components/note-bytes";
import {
  assignDspCover, broadcastOpenShift, findDspCover, precheckClientSwap, precheckReschedule, rescheduleShift, restoreShift, swapShiftClient, withdrawBroadcastOffer,
  type CoverCandidate, type LiveInfo, type MoveCheck, type OpenOffer, type PrecheckItem, type Scope, type Undo,
} from "./actions";
import { fmtRange, initials, weekdayPlural, type SchedShift, type Suggestion } from "./schedule-types";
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
  | { kind: "cover"; client: string; range: string; candidates: CoverCandidate[]; eligible: number; excluded: number; offer: OpenOffer | null }
  | { kind: "offered"; offer: OpenOffer; texted: number }
  | { kind: "series"; startMin: number; endMin: number; series: boolean; followingCount: number; from: string; to: string; client: string; caregiver: string; checks: MoveCheck[] }
  | { kind: "lock"; live: LiveInfo; targetId?: string }
  | { kind: "info"; text: string };

export interface Anchor { top: number; bottom: number; left: number; right: number }

const W = 404;

export function PointAsk({ shift, anchor, suggestions, clients, startLocked, startMove, onRevert, onClose }: {
  shift: SchedShift;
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
    return () => { cancelAnimationFrame(raf); window.clearTimeout(closing.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const finish = () => { if (pendingMove.current) { pendingMove.current = false; revert.current?.(); } onClose(); };
  const close = () => { setState("closed"); closing.current = window.setTimeout(finish, 150); };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setState("closed"); closing.current = window.setTimeout(() => { if (pendingMove.current) { pendingMove.current = false; revert.current?.(); } onClose(); }, 150); } };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const withUndo = (r: { ok?: boolean; message: string; undo?: Undo; warning?: string }) => {
    if (!r.ok) { toast.error(r.message); return; }
    pendingMove.current = false;
    const undo = r.undo;
    toast.success(r.message, {
      ...(r.warning ? { description: `Tight drive: ${r.warning}` } : {}),
      ...(undo ? { action: { label: "Undo", onClick: () => { void restoreShift(undo).then((u) => { (u.ok ? toast.success : toast.error)(u.message); router.refresh(); }); } } } : {}),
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
    setAsk("Find DSP cover");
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
    : busy ? (ask === "Find DSP cover" ? "Checking orientation, hours, drive" : "Checking")
    : aiState === "listening" ? "Listening"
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
    <VoraPopover open={state === "open"} origin={origin} className="flex max-h-[min(560px,calc(100vh-24px))] flex-col overflow-hidden">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#181615]/[0.07] px-3 py-2.5">
        <button type="button" onClick={close} aria-label="Close" className={cx(s.btn, "flex size-7 shrink-0 items-center justify-center rounded-full")}>✕</button>
        <span className="flex min-w-0 items-center gap-1.5 text-[12.5px] font-semibold text-[#191916]" aria-live="polite"><VoraMark size={24} state={aiState} /><VoraStatusText text={statusLabel} className="truncate" /></span>
        <Link href={`/scheduling?shift=${shift.id}`} scroll={false} onClick={close} className={cx(s.btn, "shrink-0 rounded-full px-3 py-1 text-[12.5px] font-semibold")}>Quick Edit</Link>
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3" aria-live="polite">
        {shift.unitsLeft != null && (
          <div className="rounded-lg bg-[#fff7ed] px-3 py-2 text-[12.5px] leading-snug text-[#7c3d0a] ring-1 ring-[#f5d6ad]">
            <b className="text-[#B45309]">Authorization renewal:</b> only {shift.unitsLeft} unit{shift.unitsLeft === 1 ? "" : "s"} left on {shift.personName.split(" ")[0]}&apos;s {shift.service} authorization. Ask the case manager for the renewal before this runs out.
          </div>
        )}
        {!ask && <Starters shift={shift} others={others} onSwap={runSwap} onCover={runCover} />}
        {ask && <div className="flex justify-end"><span className={cx(s.ask, "max-w-[85%] rounded-2xl rounded-br-md px-3.5 py-2 text-[13.5px] font-medium")}>{ask}</span></div>}
        {ask && busy && <div className="rounded-xl bg-[#f4f3f1] px-3 py-3 text-[13px] text-[#68625a]">Checking…</div>}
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

            {result.kind === "cover" && (<>
              <Row icon="pass"><span className="font-semibold">DSP Cover, {result.client} ({result.range})</span></Row>
              <p className="px-1 text-[12.5px] text-[#68625a]">Ranked by orientation & training, drive-time buffer, and lowest weekly hours{result.excluded ? ` (${result.excluded} unoriented or busy excluded)` : ""}.</p>
              {result.candidates.length === 0 && <Row icon="block">Nobody on {result.client}&apos;s care team is oriented and free for this window.</Row>}
              {result.offer ? (
                <OfferCard offer={result.offer} busy={busy} onWithdraw={() => withdraw(result.offer!.id)} />
              ) : result.eligible >= 2 && (
                <div className="flex items-center gap-3 rounded-lg bg-[#f4f1ff] px-3 py-2.5 ring-1 ring-[#ded6fb]">
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-semibold text-[#1a1816]">First-to-claim shift offer</div>
                    <div className="text-[12px] leading-snug text-[#5a4f96]">In-app message, plus a text when texting is on. The first DSP to accept gets it.</div>
                  </div>
                  <button type="button" disabled={busy} onClick={offerAll} className={cx(s.ask, "shrink-0 rounded-lg px-3 py-1.5 text-[12.5px] font-semibold")}>Offer to all {result.eligible} eligible DSPs</button>
                </div>
              )}
              {result.candidates.map((c) => (
                <div key={c.staffId} className="flex items-center gap-2.5 rounded-lg bg-white px-2.5 py-2 ring-1 ring-[#181615]/[0.06]">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[#f1f0ee] text-[11.5px] font-semibold text-[#46413c]">{initials(c.name)}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-[13.5px] font-semibold text-[#1a1816]">{c.name}{c.nearOt && <span className="rounded bg-[#FCF6EC] px-1.5 py-px text-[11px] font-semibold text-[#9A5B13]">Near 40h OT</span>}</div>
                    <div className="flex items-center gap-1.5 text-[12.5px] text-[#68625a] [font-variant-numeric:tabular-nums]">
                      <span className="inline-flex items-center gap-1 font-semibold text-[#156B45]"><Check small />Oriented</span>
                      {c.tight ? <span className="rounded-full bg-[#fff7ed] px-1.5 py-px text-[11.5px] font-semibold text-[#B45309] ring-1 ring-[#f5d6ad]">{c.tight}</span>
                        : c.away != null ? <span className="font-semibold text-[#156B45]">~{c.away} min away</span> : <span>Free {result.range}</span>}
                      <span>{c.weekHours.toFixed(1)}h/wk</span>
                    </div>
                  </div>
                  <button type="button" disabled={busy} onClick={() => start(async () => withUndo(await assignDspCover(shift.id, c.staffId)))} className={cx(s.btnInk, "rounded-lg px-3 py-1.5 text-[13px] font-semibold")}>Assign</button>
                </div>
              ))}
              <button type="button" onClick={() => { setAsk(null); setResult(null); }} className={cx(s.btn, "rounded-lg px-3 py-1.5 text-[13px] font-semibold")}>Close</button>
            </>)}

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
