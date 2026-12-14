"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type PointerEvent, type ReactNode } from "react";
import { Check, ChevronDown, Languages, Loader2, Mic, Volume2, X } from "lucide-react";
import { toast } from "sonner";
import { setPreferredLanguageAction } from "@/app/(app)/me/actions";
import { cx } from "@/components/kit";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useVoiceGlowStream } from "@/components/voice-glow";
import { markSpans, refusalStatement, type DictatedNote } from "@/lib/dictation";
import { DICTATION_LANGUAGES, dictationLanguage, isDictationLanguage, type DictationLanguageCode } from "@/lib/languages";

/**
 * Voice to a structured 245D note (Dec 11, 2026). One terracotta pill with a fixed height, so its
 * states never move the note below it: "Hold or tap to dictate", then "Listening 0:18" with a live
 * waveform and "Tap to insert", then "Writing the note…".
 *
 * Hold to talk (release to insert) or tap to start and tap again to insert. The clip is recorded
 * with MediaRecorder (webm, or mp4 on iOS Safari) and posted to `/api/visits/dictate`, which
 * transcribes it and rewrites it as third-person shift prose. The browser's own recognition runs
 * alongside: it is what gets sent when the server has no transcription key, and what is inserted
 * as heard when the phone is offline. The caregiver always reads and edits before signing.
 *
 * Multilingual (Dec 14, 2026): the language pill beside the mic picks what the caregiver speaks
 * (remembered on their staff record). English inserts at once, as before. Any other language is
 * never inserted silently: a "Verify before adding to note" card shows the note translated back into
 * their language (with Listen, when this device has a local voice for it), the English text that
 * goes into the record with unclear numbers and medications tinted, and up to three goals they did
 * not mention, each answerable with a short spoken follow-up, Refused or Skip. Only "Confirm & use
 * note" puts it in the textarea. Browser speech recognition is used for English only.
 */

interface Recognition {
  lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void; stop(): void; abort(): void;
}
type RecognitionCtor = new () => Recognition;
const recognitionCtor = (): RecognitionCtor | null => {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};
const mimeType = () => {
  if (typeof MediaRecorder === "undefined") return null;
  for (const t of ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/aac"]) if (MediaRecorder.isTypeSupported?.(t)) return t;
  return "";
};

const BARS = 5;
const MAX_SECONDS = 180;
const HOLD_MS = 350;

type Phase = "idle" | "listening" | "working";
type Result = Omit<DictatedNote, never> & { language: DictationLanguageCode; formatted?: boolean };
/** What the open card holds. `inserted` is true for English, whose note is already in the textarea. */
type Review = { result: Result; inserted: boolean };
type Target = { kind: "new" } | { kind: "followup"; goalId: string };
type Answer = { status: number; body: Partial<Result> & { text?: string; error?: string; fallback?: boolean } };

/** A voice on this device for the language, never a network voice (the note must not leave the phone). */
function useLocalVoice(bcp47: string): string | null {
  return useSyncExternalStore(
    (cb) => {
      if (typeof window === "undefined" || !("speechSynthesis" in window)) return () => {};
      window.speechSynthesis.addEventListener("voiceschanged", cb);
      return () => window.speechSynthesis.removeEventListener("voiceschanged", cb);
    },
    () => {
      if (!("speechSynthesis" in window)) return null;
      const want = bcp47.toLowerCase();
      const base = want.split("-")[0];
      const local = window.speechSynthesis.getVoices().filter((v) => v.localService);
      const v = local.find((x) => x.lang.toLowerCase().replace("_", "-") === want) ?? local.find((x) => x.lang.toLowerCase().split(/[-_]/)[0] === base);
      return v?.voiceURI ?? null;
    },
    () => null,
  );
}

function speak(text: string, voiceURI: string, bcp47: string) {
  const synth = window.speechSynthesis;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(text);
  const v = synth.getVoices().find((x) => x.voiceURI === voiceURI);
  if (v) u.voice = v;
  u.lang = v?.lang ?? bcp47;
  u.rate = 0.95;
  synth.speak(u);
}

export function VoiceDictationBar({ personId, onInsert, disabled, clientFirst }: { personId: string; onInsert: (text: string) => void; disabled?: boolean; clientFirst?: string }) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [seconds, setSeconds] = useState(0);
  const [live, setLive] = useState<MediaStream | null>(null);
  const [language, setLanguage] = useState<DictationLanguageCode>("en");
  const [multilingual, setMultilingual] = useState<boolean | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [busyGoal, setBusyGoal] = useState<string | null>(null);
  useVoiceGlowStream(live);
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const stream = useRef<MediaStream | null>(null);
  const rec = useRef<Recognition | null>(null);
  const heard = useRef("");
  const audioCtx = useRef<AudioContext | null>(null);
  const raf = useRef<number | null>(null);
  const tick = useRef<number | null>(null);
  const bars = useRef<(HTMLSpanElement | null)[]>([]);
  const pressedAt = useRef(0);
  const startedNow = useRef(false);
  const stopping = useRef(false);
  const cancelled = useRef(false);
  const target = useRef<Target>({ kind: "new" });
  const lang = dictationLanguage(language);
  const name = clientFirst || "The client";

  // The caregiver's saved language and whether the server can take anything but English.
  useEffect(() => {
    let live = true;
    fetch("/api/visits/dictate", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((b: { language?: string; multilingual?: boolean } | null) => {
        if (!live || !b) return;
        if (isDictationLanguage(b.language)) setLanguage(b.language);
        setMultilingual(Boolean(b.multilingual));
      })
      .catch(() => {});
    return () => { live = false; };
  }, []);

  const teardown = () => {
    if (raf.current) cancelAnimationFrame(raf.current);
    if (tick.current) window.clearInterval(tick.current);
    raf.current = tick.current = null;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    setLive(null);
    void audioCtx.current?.close().catch(() => {});
    audioCtx.current = null;
  };
  useEffect(() => () => { rec.current?.abort(); if (recorder.current?.state === "recording") recorder.current.stop(); teardown(); if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel(); }, []);

  const meter = (s: MediaStream) => {
    try {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      ctx.createMediaStreamSource(s).connect(analyser);
      audioCtx.current = ctx;
      const data = new Uint8Array(analyser.frequencyBinCount);
      const draw = () => {
        analyser.getByteFrequencyData(data);
        for (let i = 0; i < BARS; i++) {
          const v = data[2 + i * 3] / 255;
          const el = bars.current[i];
          // Transform only: the pill's box never changes size.
          if (el) el.style.transform = `scaleY(${(0.25 + v * 0.75).toFixed(3)})`;
        }
        raf.current = requestAnimationFrame(draw);
      };
      draw();
    } catch { /* the waveform is decoration */ }
  };

  const chooseLanguage = (code: string) => {
    if (!isDictationLanguage(code) || code === language) return;
    setLanguage(code);
    void setPreferredLanguageAction(code).then((r) => { if (!r.ok) toast.error(r.message); }).catch(() => {});
  };

  const start = async (to: Target = { kind: "new" }) => {
    if (phase !== "idle" || disabled) return;
    target.current = to;
    heard.current = "";
    chunks.current = [];
    stopping.current = false;
    cancelled.current = false;
    if (to.kind === "new" && review && !review.inserted) setReview(null);
    // Browser recognition is English only: other languages are never sent to an English recogniser.
    const Ctor = language === "en" ? recognitionCtor() : null;
    const type = mimeType();
    if (!Ctor && type === null) { toast.error(language === "en" ? "This browser cannot record. Type the note instead." : "This browser cannot record audio. Type the note instead."); return; }
    try {
      if (type !== null && navigator.mediaDevices?.getUserMedia) {
        const s = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.current = s;
        setLive(s);
        const r = new MediaRecorder(s, type ? { mimeType: type } : undefined);
        r.ondataavailable = (e) => { if (e.data.size) chunks.current.push(e.data); };
        r.onstop = () => { void finish(r.mimeType || type || "audio/webm"); };
        recorder.current = r;
        r.start(250);
        meter(s);
      }
    } catch {
      toast.error("The microphone is blocked. Allow it for this site in your phone's settings.");
      teardown();
      return;
    }
    if (Ctor) {
      const r = new Ctor();
      r.lang = "en-US"; r.continuous = true; r.interimResults = false;
      r.onresult = (e) => { for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) heard.current += `${e.results[i][0].transcript} `; };
      r.onerror = () => {};
      // Safari ends recognition after a pause; keep it going while we are still listening.
      r.onend = () => { if (!stopping.current && rec.current === r) { try { r.start(); } catch { /* ended */ } } };
      rec.current = r;
      try { r.start(); } catch { rec.current = null; }
    }
    setSeconds(0);
    setPhase("listening");
    let quarters = 0;
    tick.current = window.setInterval(() => {
      quarters += 1;
      const s = Math.floor(quarters / 4);
      setSeconds(s);
      if (s >= MAX_SECONDS) stop();
    }, 250);
  };

  const stop = () => {
    if (stopping.current) return;
    stopping.current = true;
    setPhase("working");
    const r = rec.current;
    rec.current = null;
    try { r?.stop(); } catch { /* already stopped */ }
    if (recorder.current && recorder.current.state === "recording") recorder.current.stop();
    else window.setTimeout(() => void finish(null), 400); // recognition only: give it a beat to land its last words
    if (raf.current) cancelAnimationFrame(raf.current);
    if (tick.current) window.clearInterval(tick.current);
  };

  /** Stop listening and throw the clip away. */
  const cancel = () => {
    cancelled.current = true;
    stop();
  };

  const send = async (fields: { audio?: Blob; text?: string; appendTo?: string }): Promise<Answer> => {
    const form = new FormData();
    form.set("personId", personId);
    form.set("language", language);
    if (fields.audio) form.set("audio", fields.audio, `dictation.${fields.audio.type.includes("mp4") || fields.audio.type.includes("aac") ? "m4a" : "webm"}`);
    if (fields.text) form.set("text", fields.text);
    if (fields.appendTo) form.set("appendTo", fields.appendTo);
    const res = await fetch("/api/visits/dictate", { method: "POST", body: form, cache: "no-store" });
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Answer["body"] };
  };

  const asResult = (b: Answer["body"]): Result => ({
    englishNote: b.englishNote ?? b.text ?? "",
    backTranslation: b.backTranslation ?? "",
    addressedGoalIds: b.addressedGoalIds ?? [],
    unmentionedGoals: b.unmentionedGoals ?? [],
    uncertainSpans: b.uncertainSpans ?? [],
    language: isDictationLanguage(b.language) ? b.language : language,
    formatted: b.formatted,
  });

  /** A new answer arrives. English goes straight into the note; anything else waits for the caregiver. */
  const land = (r: Result, to: Target) => {
    const followUpGoal = to.kind === "followup" ? to.goalId : null;
    if (r.language === "en") {
      onInsert(r.englishNote);
      const prev = review?.inserted ? review.result : null;
      // Keep the chips still open from the last dictation, minus the one just answered.
      const goals = followUpGoal && prev ? prev.unmentionedGoals.filter((g) => g.goalId !== followUpGoal) : r.unmentionedGoals;
      const spans = followUpGoal && prev ? [...prev.uncertainSpans, ...r.uncertainSpans] : r.uncertainSpans;
      const next = { ...r, unmentionedGoals: goals, uncertainSpans: spans };
      setReview(goals.length || spans.length ? { result: next, inserted: true } : null);
      toast.message(r.formatted ? "Added to the note. Read it before you sign." : "Added as heard. Read it before you sign.");
      return;
    }
    const goals = followUpGoal ? r.unmentionedGoals.filter((g) => g.goalId !== followUpGoal) : r.unmentionedGoals;
    setReview({ result: { ...r, unmentionedGoals: goals }, inserted: false });
  };

  const finish = async (type: string | null) => {
    teardown();
    recorder.current = null;
    const to = target.current;
    const spoken = heard.current.trim();
    const blob = type && chunks.current.length ? new Blob(chunks.current, { type: type.split(";")[0] }) : null;
    chunks.current = [];
    const idle = () => { setPhase("idle"); setBusyGoal(null); };
    if (cancelled.current) { cancelled.current = false; return idle(); }
    const appendTo = to.kind === "followup" && review && !review.inserted ? review.result.englishNote : undefined;
    if (language !== "en") {
      if (!navigator.onLine) { idle(); toast.error(`Dictating in ${lang.nativeLabel} needs a connection. Type the note, or try again once you are back online.`); return; }
      try {
        const r = await send({ audio: blob ?? undefined, appendTo });
        idle();
        if (r.status === 200 && (r.body.englishNote || r.body.text)) return land(asResult(r.body), to);
        toast.error(r.body.error ?? "The recording could not be written up. Try again.");
      } catch {
        idle();
        toast.error("The connection dropped. Nothing was added. Try again.");
      }
      return;
    }
    const asHeard = (note?: string) => {
      idle();
      if (spoken) { land({ englishNote: spoken, backTranslation: "", addressedGoalIds: [], unmentionedGoals: [], uncertainSpans: [], language: "en", formatted: false }, to); if (note) toast.message(note); }
      else toast.error(note ?? "Nothing was heard. Try again a little closer to the phone.");
    };
    if (!navigator.onLine) return asHeard(spoken ? "You are offline, so it was not tidied." : "Offline, and this browser could not transcribe on the phone. Type the note instead.");
    try {
      let r = blob && blob.size ? await send({ audio: blob }) : await send({ text: spoken });
      if (r.status === 501 && r.body.fallback && spoken) r = await send({ text: spoken });
      if (r.status === 200 && (r.body.englishNote || r.body.text)) { idle(); return land(asResult(r.body), to); }
      return asHeard(r.body.error);
    } catch {
      return asHeard(spoken ? "The connection dropped before it was tidied." : undefined);
    }
  };

  const refuse = async (goalId: string, goalTitle: string) => {
    const sentence = refusalStatement(name, goalTitle);
    if (!review) return;
    if (review.inserted) {
      onInsert(sentence);
      const goals = review.result.unmentionedGoals.filter((g) => g.goalId !== goalId);
      setReview(goals.length || review.result.uncertainSpans.length ? { ...review, result: { ...review.result, unmentionedGoals: goals } } : null);
      return;
    }
    setBusyGoal(goalId);
    try {
      const r = await send({ text: sentence, appendTo: review.result.englishNote });
      if (r.status === 200 && r.body.englishNote) land(asResult(r.body), { kind: "followup", goalId });
      else toast.error(r.body.error ?? "That could not be added. Try again.");
    } catch {
      toast.error("The connection dropped. Try again.");
    } finally {
      setBusyGoal(null);
    }
  };

  const skip = (goalId: string) => {
    if (!review) return;
    const goals = review.result.unmentionedGoals.filter((g) => g.goalId !== goalId);
    if (review.inserted && !goals.length && !review.result.uncertainSpans.length) return setReview(null);
    setReview({ ...review, result: { ...review.result, unmentionedGoals: goals } });
  };

  const confirm = () => {
    if (!review) return;
    onInsert(review.result.englishNote);
    setReview(null);
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    toast.message("Added to the note. Read it once more before you sign.");
  };

  const onPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    pressedAt.current = Date.now();
    startedNow.current = phase === "idle";
    if (phase === "idle") void start();
  };
  const onPointerUp = () => {
    const held = Date.now() - pressedAt.current;
    // Hold to talk: releasing a long press inserts. A tap that started listening leaves it running.
    if (phase === "listening" && (!startedNow.current || held >= HOLD_MS)) stop();
    else if (startedNow.current && held >= HOLD_MS) window.setTimeout(() => { if (recorder.current || rec.current) stop(); }, 0);
    startedNow.current = false;
  };

  const mm = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  const verifying = Boolean(review && !review.inserted);
  const following = phase !== "idle" && busyGoal !== null;
  const doneLabel = language === "en" ? "Tap to insert" : "Tap to finish";
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-stretch gap-2">
        <LanguagePill value={language} onChange={chooseLanguage} disabled={phase !== "idle"} multilingual={multilingual} />
        <button
          type="button"
          disabled={disabled || phase === "working"}
          onPointerDown={onPointerDown}
          onPointerUp={onPointerUp}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (phase === "idle") void start(); else if (phase === "listening") stop(); } }}
          aria-label={phase === "listening" ? `Listening in ${lang.nativeLabel}, ${mm}. ${doneLabel}` : phase === "working" ? "Writing the note" : verifying ? "Record again" : "Hold or tap to dictate"}
          aria-live="polite"
          className={cx(
            "press flex h-12 min-w-0 flex-1 select-none items-center gap-3 rounded-[14px] px-4 text-left text-[15px] font-medium [touch-action:manipulation] active:scale-[0.97] motion-reduce:active:scale-100 [transition:transform_120ms_var(--ease-out)]",
            "bg-primary-soft text-clay-text disabled:opacity-70",
          )}
        >
          {phase === "listening" ? (
            <>
              <span aria-hidden className="dsp-rec-dot size-2 shrink-0 rounded-full bg-clay" />
              <span aria-hidden className="flex h-5 shrink-0 items-center gap-[3px]">
                {Array.from({ length: BARS }, (_, i) => (
                  <span key={i} ref={(el) => { bars.current[i] = el; }} className="block h-5 w-[3px] origin-center rounded-full bg-clay [transform:scaleY(.3)]" />
                ))}
              </span>
              <span className="min-w-0 truncate">{following ? "Follow-up" : "Listening"}{language !== "en" && <span className="font-normal"> in {lang.nativeLabel}</span>} <span className="tabular-nums">{mm}</span></span>
              <span className="ml-auto shrink-0 text-[14px]">{doneLabel}</span>
            </>
          ) : phase === "working" ? (
            <><Loader2 aria-hidden className="size-[18px] shrink-0 animate-spin" /><span>{language === "en" ? "Writing the note…" : "Writing and translating…"}</span></>
          ) : (
            <><Mic aria-hidden className="size-[18px] shrink-0" /><span className="truncate">{verifying ? "Record again" : "Hold or tap to dictate"}</span></>
          )}
        </button>
        {phase === "listening" && (
          <button type="button" onClick={cancel} aria-label="Cancel recording" className="press flex size-12 shrink-0 items-center justify-center rounded-[14px] bg-panel text-muted-foreground active:scale-[0.97] motion-reduce:active:scale-100">
            <X className="size-5" aria-hidden />
          </button>
        )}
      </div>
      {review && (
        <ReviewCard
          review={review}
          busy={phase !== "idle"}
          busyGoal={busyGoal}
          onConfirm={confirm}
          onRerecord={() => { setReview(null); void start(); }}
          onDiscard={() => { setReview(null); if ("speechSynthesis" in window) window.speechSynthesis.cancel(); }}
          onFollowUp={(goalId) => { setBusyGoal(goalId); void start({ kind: "followup", goalId }); }}
          onRefuse={(id, title) => void refuse(id, title)}
          onSkip={skip}
          onDismiss={() => setReview(null)}
        />
      )}
    </div>
  );
}

function LanguagePill({ value, onChange, disabled, multilingual }: { value: DictationLanguageCode; onChange: (code: string) => void; disabled?: boolean; multilingual: boolean | null }) {
  const current = dictationLanguage(value);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled}
        aria-label={`Dictation language: ${current.englishName}. Change`}
        className="press flex h-12 max-w-[42%] shrink-0 items-center gap-1.5 rounded-[14px] bg-panel px-3 text-[15px] font-medium text-text-strong active:scale-[0.97] motion-reduce:active:scale-100 disabled:opacity-60 data-[popup-open]:bg-hover"
      >
        <Languages className="size-[17px] shrink-0 text-muted-foreground" aria-hidden />
        <span className="truncate" lang={current.bcp47}>{current.nativeLabel}</span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-auto min-w-60">
        <DropdownMenuGroup>
          <DropdownMenuLabel>I am speaking</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={value} onValueChange={(v) => onChange(String(v))}>
            {DICTATION_LANGUAGES.map((l) => {
              const off = l.code !== "en" && multilingual === false;
              return (
                <DropdownMenuRadioItem key={l.code} value={l.code} disabled={off} className="min-h-11 text-[15px]">
                  <span lang={l.bcp47}>{l.nativeLabel}</span>
                  <span className="ml-auto pl-4 text-[13px] text-muted-foreground">{off ? "Not set up" : l.code === "en" ? "" : l.englishName}</span>
                </DropdownMenuRadioItem>
              );
            })}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ReviewCard({ review, busy, busyGoal, onConfirm, onRerecord, onDiscard, onFollowUp, onRefuse, onSkip, onDismiss }: {
  review: Review; busy: boolean; busyGoal: string | null;
  onConfirm: () => void; onRerecord: () => void; onDiscard: () => void;
  onFollowUp: (goalId: string) => void; onRefuse: (goalId: string, title: string) => void; onSkip: (goalId: string) => void; onDismiss: () => void;
}) {
  const { result, inserted } = review;
  const lang = dictationLanguage(result.language);
  const voice = useLocalVoice(lang.bcp47);
  const native = result.language !== "en";
  const parts = markSpans(result.englishNote, result.uncertainSpans.map((u) => u.phrase));
  return (
    <section
      aria-label={inserted ? "Check the note" : "Verify before adding to note"}
      className="animate-in fade-in-0 slide-in-from-bottom-1 duration-200 ease-out motion-reduce:slide-in-from-bottom-0 rounded-[16px] bg-card p-4 shadow-card"
    >
      {!inserted && (
        <>
          <div className="flex items-center justify-between gap-2">
            <div className="text-[13px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">Verify before adding to note</div>
            {voice && result.backTranslation && (
              <button type="button" onClick={() => speak(result.backTranslation, voice, lang.bcp47)} className="press inline-flex h-9 items-center gap-1.5 rounded-full bg-panel px-3 text-[14px] font-medium text-text-strong active:scale-[0.97] motion-reduce:active:scale-100">
                <Volume2 className="size-4" aria-hidden />Listen
              </button>
            )}
          </div>
          <p lang={lang.bcp47} className="mt-2 text-[16px] leading-[1.55] text-text-strong [text-wrap:pretty]">{result.backTranslation}</p>
          <div className="mt-3 text-[13px] font-medium text-muted-foreground">Goes into the record in English</div>
        </>
      )}
      {(!inserted || result.uncertainSpans.length > 0) && (
        <div className={cx("rounded-[12px] bg-sidebar px-3.5 py-3", !inserted && "mt-1.5")}>
          {inserted && <div className="mb-1 text-[13px] font-medium text-muted-foreground">Check these words in the note</div>}
          {!inserted && (
            <p lang="en" className="text-[15px] leading-[1.55] text-text [text-wrap:pretty]">
              {parts.map((p, i) => p.flagged ? <mark key={i} className="rounded-[4px] bg-warn-soft px-0.5 text-warn">{p.text}</mark> : <span key={i}>{p.text}</span>)}
            </p>
          )}
          {result.uncertainSpans.length > 0 && (
            <ul className={cx("space-y-1.5", !inserted && "mt-2.5")}>
              {result.uncertainSpans.map((u, i) => (
                <li key={i} className="text-[14px] leading-[1.45]">
                  <span className="rounded-[4px] bg-warn-soft px-1 font-medium text-warn">{u.phrase}</span>
                  {u.reasonNative && <span lang={lang.bcp47} className="ml-1.5 text-text">{u.reasonNative}</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {result.unmentionedGoals.length > 0 && (
        <div className="mt-3">
          <div className="text-[13px] font-medium text-muted-foreground">Not mentioned yet</div>
          <ul className="mt-1.5 space-y-2">
            {result.unmentionedGoals.map((g) => (
              <li key={g.goalId} className="rounded-[12px] bg-panel px-3.5 py-3">
                <p lang={lang.bcp47} className="text-[15px] leading-[1.45] text-text-strong [text-wrap:pretty]">{native ? g.promptNative : g.promptEnglish}</p>
                {native && g.promptEnglish && <p lang="en" className="mt-0.5 text-[13px] leading-[1.4] text-muted-foreground">{g.promptEnglish}</p>}
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <ChipButton onClick={() => onFollowUp(g.goalId)} disabled={busy || busyGoal !== null}>
                    {busyGoal === g.goalId && busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Mic className="size-3.5" aria-hidden />}Speak follow-up
                  </ChipButton>
                  <ChipButton onClick={() => onRefuse(g.goalId, g.goalTitle)} disabled={busy || busyGoal !== null}>
                    {busyGoal === g.goalId && !busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}Refused
                  </ChipButton>
                  <ChipButton onClick={() => onSkip(g.goalId)} disabled={busyGoal === g.goalId} quiet>Skip</ChipButton>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
      {!inserted ? (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button type="button" onClick={onConfirm} disabled={busy || busyGoal !== null} className="press inline-flex h-11 flex-1 items-center justify-center gap-1.5 rounded-[12px] bg-primary px-4 text-[15px] font-medium text-primary-foreground active:scale-[0.97] motion-reduce:active:scale-100 disabled:opacity-60">
            <Check className="size-4" aria-hidden />Confirm &amp; use note
          </button>
          <button type="button" onClick={onRerecord} disabled={busy} className="press inline-flex h-11 items-center rounded-[12px] bg-panel px-3.5 text-[15px] font-medium text-text-strong active:scale-[0.97] motion-reduce:active:scale-100 disabled:opacity-60">Re-record</button>
          <button type="button" onClick={onDiscard} disabled={busy} className="press inline-flex h-11 items-center rounded-[12px] px-3 text-[15px] font-medium text-muted-foreground active:scale-[0.97] motion-reduce:active:scale-100 disabled:opacity-60">Discard</button>
        </div>
      ) : (
        <div className="mt-3 flex justify-end">
          <button type="button" onClick={onDismiss} className="press inline-flex h-9 items-center rounded-full px-3 text-[14px] font-medium text-muted-foreground">Done</button>
        </div>
      )}
    </section>
  );
}

function ChipButton({ children, onClick, disabled, quiet }: { children: ReactNode; onClick: () => void; disabled?: boolean; quiet?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cx(
        "press inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[14px] font-medium active:scale-[0.97] motion-reduce:active:scale-100 disabled:opacity-50",
        quiet ? "text-muted-foreground" : "bg-card text-text-strong shadow-card",
        "[@media(hover:hover)_and_(pointer:fine)]:hover:bg-hover",
      )}
    >
      {children}
    </button>
  );
}
