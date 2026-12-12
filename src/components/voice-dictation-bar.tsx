"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import { Loader2, Mic } from "lucide-react";
import { toast } from "sonner";
import { cx } from "@/components/kit";
import { useVoiceGlowStream } from "@/components/voice-glow";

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

export function VoiceDictationBar({ personId, onInsert, disabled }: { personId: string; onInsert: (text: string) => void; disabled?: boolean }) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [seconds, setSeconds] = useState(0);
  const [live, setLive] = useState<MediaStream | null>(null);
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
  useEffect(() => () => { rec.current?.abort(); if (recorder.current?.state === "recording") recorder.current.stop(); teardown(); }, []);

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

  const start = async () => {
    if (phase !== "idle" || disabled) return;
    heard.current = "";
    chunks.current = [];
    stopping.current = false;
    const Ctor = recognitionCtor();
    const type = mimeType();
    if (!Ctor && type === null) { toast.error("This browser cannot record. Type the note instead."); return; }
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

  const finish = async (type: string | null) => {
    teardown();
    recorder.current = null;
    const spoken = heard.current.trim();
    const blob = type && chunks.current.length ? new Blob(chunks.current, { type: type.split(";")[0] }) : null;
    chunks.current = [];
    const done = (text: string | null, note?: string) => {
      setPhase("idle");
      if (text) { onInsert(text); if (note) toast.message(note); }
      else toast.error(note ?? "Nothing was heard. Try again a little closer to the phone.");
    };
    if (!navigator.onLine) return done(spoken || null, spoken ? "Added as heard. You are offline, so it was not tidied." : "Offline, and this browser could not transcribe on the phone. Type the note instead.");
    const send = async (fields: { audio?: Blob; text?: string }) => {
      const form = new FormData();
      form.set("personId", personId);
      if (fields.audio) form.set("audio", fields.audio, `dictation.${fields.audio.type.includes("mp4") || fields.audio.type.includes("aac") ? "m4a" : "webm"}`);
      if (fields.text) form.set("text", fields.text);
      const res = await fetch("/api/visits/dictate", { method: "POST", body: form, cache: "no-store" });
      return { status: res.status, body: (await res.json().catch(() => ({}))) as { text?: string; error?: string; fallback?: boolean; formatted?: boolean } };
    };
    try {
      let r = blob && blob.size ? await send({ audio: blob }) : await send({ text: spoken });
      if (r.status === 501 && r.body.fallback && spoken) r = await send({ text: spoken });
      if (r.status === 200 && r.body.text) return done(r.body.text, r.body.formatted ? "Added to the note. Read it before you sign." : "Added as heard. Read it before you sign.");
      return done(spoken || null, r.body.error);
    } catch {
      return done(spoken || null, spoken ? "Added as heard. The connection dropped before it was tidied." : undefined);
    }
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
  return (
    <button
      type="button"
      disabled={disabled || phase === "working"}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (phase === "idle") void start(); else if (phase === "listening") stop(); } }}
      aria-label={phase === "listening" ? `Listening, ${mm}. Tap to insert` : phase === "working" ? "Writing the note" : "Hold or tap to dictate"}
      aria-live="polite"
      className={cx(
        "press flex h-12 w-full select-none items-center gap-3 rounded-[14px] px-4 text-left text-[15px] font-medium [touch-action:manipulation]",
        "bg-[#FDF2EE] text-[#8F3F29] disabled:opacity-70",
      )}
    >
      {phase === "listening" ? (
        <>
          <span aria-hidden className="dsp-rec-dot size-2 shrink-0 rounded-full bg-[#B85A3F]" />
          <span aria-hidden className="flex h-5 shrink-0 items-center gap-[3px]">
            {Array.from({ length: BARS }, (_, i) => (
              <span key={i} ref={(el) => { bars.current[i] = el; }} className="block h-5 w-[3px] origin-center rounded-full bg-[#B85A3F] [transform:scaleY(.3)]" />
            ))}
          </span>
          <span className="tabular-nums">Listening {mm}</span>
          <span className="ml-auto">Tap to insert</span>
        </>
      ) : phase === "working" ? (
        <><Loader2 aria-hidden className="size-[18px] shrink-0 animate-spin" /><span>Writing the note…</span></>
      ) : (
        <><Mic aria-hidden className="size-[18px] shrink-0" /><span>Hold or tap to dictate</span></>
      )}
    </button>
  );
}
