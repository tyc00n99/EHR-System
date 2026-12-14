"use client";

/**
 * Voice in Messages (Dec 10, 2026, rebuilt to Tycoon's spec): two ways to talk instead of type.
 *
 * - Dictate (tap the mic): live waveform bars inside the message pill, ✓ to stop, and the words
 *   land in the message box, punctuated, ready to fix or send.
 * - Voice note ("Send as voice note" while recording): the recording goes out as a playable
 *   bubble with its transcript folded beneath it, after the sender checks the words.
 *
 * Words come from `/api/messages/transcribe` (Deepgram Nova-3 Medical, server-side, behind the
 * agency's BAA) when the server has a key. Without one the browser transcribes: on the device in
 * Chrome (`processLocally`), else the browser's own recognition. Browser recognition only runs
 * when the server cannot transcribe, so audio is never sent to two places.
 */
import { Check, ChevronDown, Languages, Loader2, Mic, Pause, Play, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { cx } from "@/components/kit";
import { useVoiceGlowStream } from "@/components/voice-glow";

const MAX_SECONDS = 180;
const BARS = 28;

/* ---------- browser speech recognition, typed by hand ---------- */

interface RecognitionResultList { length: number; [i: number]: { isFinal: boolean; 0: { transcript: string } } }
interface Recognition {
  lang: string; continuous: boolean; interimResults: boolean; processLocally?: boolean;
  onresult: ((e: { resultIndex: number; results: RecognitionResultList }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void; stop(): void; abort(): void;
}
interface RecognitionCtor {
  new (): Recognition;
  available?: (o: { langs: string[]; processLocally: boolean }) => Promise<string>;
  install?: (o: { langs: string[]; processLocally: boolean }) => Promise<boolean>;
}

async function recognizer(): Promise<Recognition | null> {
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  if (!Ctor) return null;
  let local = false;
  if (Ctor.available && "processLocally" in Ctor.prototype) {
    const opts = { langs: ["en-US"], processLocally: true };
    try {
      let state = await Ctor.available(opts);
      if (state === "downloadable" && Ctor.install) state = (await Ctor.install(opts)) ? "available" : state;
      local = state === "available";
    } catch { local = false; }
  }
  const r = new Ctor();
  r.lang = "en-US";
  r.continuous = true;
  r.interimResults = true;
  if (local) r.processLocally = true;
  return r;
}

function pickMime(): string {
  for (const t of ["audio/webm;codecs=opus", "audio/mp4", "audio/webm", "audio/ogg;codecs=opus"]) {
    if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(t)) return t;
  }
  return "";
}

export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export interface RecordedVoice { file: File; transcript: string; seconds: number }

/** Ask the server for the words; fall back to what the browser heard when it cannot. */
async function wordsFor(file: File, serverVoice: boolean, heard: string): Promise<string> {
  if (!serverVoice) return heard;
  try {
    const res = await fetch("/api/messages/transcribe", { method: "POST", headers: { "content-type": file.type || "audio/webm" }, body: file });
    const data = (await res.json().catch(() => ({}))) as { text?: string; error?: string; fallback?: boolean };
    if (res.ok) return data.text ?? "";
    if (!data.fallback) toast.error(data.error ?? "Transcription failed. Type it instead.");
  } catch {
    toast.error("Transcription is not reachable right now. Type it instead.");
  }
  return heard;
}

/**
 * The live recorder: microphone, MediaRecorder, an analyser for the bars and, only when the
 * server cannot transcribe, the browser's recognizer. `finish` resolves with the file and words.
 */
function useRecorder(serverVoice: boolean, onFail: () => void) {
  const [state, setState] = useState<"starting" | "recording" | "working">("starting");
  const [seconds, setSeconds] = useState(0);
  const [levels, setLevels] = useState<number[]>(() => Array(BARS).fill(0.08));
  const [heard, setHeard] = useState("");
  const [live, setLive] = useState<MediaStream | null>(null);
  useVoiceGlowStream(state === "recording" ? live : null);
  const rec = useRef<MediaRecorder | null>(null);
  const recog = useRef<Recognition | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const chunks = useRef<Blob[]>([]);
  const heardRef = useRef("");
  const interimRef = useRef("");
  const startedAt = useRef(0);
  const stopped = useRef<((f: File) => void) | null>(null);
  const failRef = useRef(onFail);
  useEffect(() => { failRef.current = onFail; });

  useEffect(() => {
    let cancelled = false;
    let raf = 0;
    let ctx: AudioContext | null = null;
    void (async () => {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (cancelled) { s.getTracks().forEach((t) => t.stop()); return; }
        stream.current = s;
        setLive(s);
        const mime = pickMime();
        const r = new MediaRecorder(s, mime ? { mimeType: mime } : undefined);
        r.ondataavailable = (e) => { if (e.data.size) chunks.current.push(e.data); };
        r.onstop = () => {
          const type = (r.mimeType || mime || "audio/webm").split(";")[0];
          const ext = type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm";
          s.getTracks().forEach((t) => t.stop());
          stopped.current?.(new File(chunks.current, `Voice note.${ext}`, { type }));
        };
        r.start(250);
        rec.current = r;
        startedAt.current = Date.now();
        setState("recording");
        // Live bars from the microphone's loudness.
        try {
          ctx = new AudioContext();
          const an = ctx.createAnalyser();
          an.fftSize = 256;
          ctx.createMediaStreamSource(s).connect(an);
          const buf = new Uint8Array(an.frequencyBinCount);
          let last = 0;
          const tick = (t: number) => {
            raf = requestAnimationFrame(tick);
            if (t - last < 70) return;
            last = t;
            an.getByteTimeDomainData(buf);
            let peak = 0;
            for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
            const lvl = Math.min(1, 0.08 + (peak / 128) * 1.6);
            setLevels((l) => [...l.slice(1), lvl]);
          };
          raf = requestAnimationFrame(tick);
        } catch { /* bars stay still; the recording still works */ }
        if (!serverVoice) {
          const g = await recognizer();
          if (cancelled || !g) return;
          g.onresult = (e) => {
            let fin = heardRef.current, mid = "";
            for (let i = e.resultIndex; i < e.results.length; i++) {
              const piece = e.results[i][0].transcript;
              if (e.results[i].isFinal) fin = `${fin} ${piece}`.trim(); else mid += piece;
            }
            heardRef.current = fin;
            interimRef.current = mid;
            setHeard(`${fin} ${mid}`.trim());
          };
          g.onerror = () => undefined;
          // Safari ends recognition after a pause even when continuous; pick it up again while recording.
          g.onend = () => { if (!cancelled && recog.current === g && rec.current?.state === "recording") { try { g.start(); } catch { /* running */ } } };
          g.start();
          recog.current = g;
        }
      } catch {
        if (!cancelled) { toast.error("The microphone is blocked. Allow it in the browser's site settings."); failRef.current(); }
      }
    })();
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      void ctx?.close().catch(() => undefined);
      const g = recog.current;
      recog.current = null;
      g?.abort();
      if (rec.current?.state === "recording") { stopped.current = null; rec.current.stop(); }
      stream.current?.getTracks().forEach((t) => t.stop());
    };
  }, [serverVoice]);

  useEffect(() => {
    if (state !== "recording") return;
    const t = setInterval(() => setSeconds((Date.now() - startedAt.current) / 1000), 250);
    return () => clearInterval(t);
  }, [state]);

  /** Stop and hand back the recording with its words. */
  function finish(): Promise<RecordedVoice | null> {
    const r = rec.current;
    if (!r || r.state !== "recording") return Promise.resolve(null);
    setState("working");
    const secs = (Date.now() - startedAt.current) / 1000;
    const g = recog.current;
    recog.current = null;
    g?.stop();
    const local = `${heardRef.current} ${interimRef.current}`.trim();
    return new Promise((resolve) => {
      stopped.current = (file) => { void wordsFor(file, serverVoice, local).then((transcript) => resolve({ file, transcript, seconds: secs })); };
      r.stop();
    });
  }
  return { state, seconds, levels, heard, finish };
}

/** Bars in the pill while dictating: the newest at the right, like the Mac's own. */
function LiveBars({ levels }: { levels: number[] }) {
  return (
    <div className="flex h-7 min-w-0 flex-1 items-center justify-end gap-[3px] overflow-hidden" aria-hidden>
      {levels.map((v, i) => <span key={i} className="w-[3px] shrink-0 rounded-full bg-[var(--imsg-blue)] transition-[height] duration-75" style={{ height: `${Math.max(12, v * 100)}%` }} />)}
    </div>
  );
}

/**
 * What the message pill becomes while the microphone is on. ✓ puts the words in the box;
 * "Voice note" sends the recording itself (after the sender checks the transcript).
 */
export function Dictation({ serverVoice, onText, onVoice, onCancel }: {
  serverVoice: boolean;
  onText: (text: string) => void;
  onVoice: (v: RecordedVoice) => void;
  onCancel: () => void;
}) {
  const r = useRecorder(serverVoice, onCancel);
  const busy = r.state !== "recording";
  useEffect(() => {
    if (r.state === "recording" && r.seconds >= MAX_SECONDS) void r.finish().then((v) => { if (v) onVoice(v); });
  });
  return (
    <div className="flex min-h-10 flex-1 items-center gap-2 pl-1.5 pr-1" aria-live="polite">
      <button type="button" onClick={onCancel} aria-label="Cancel dictation" className="grid size-7 shrink-0 place-items-center rounded-full text-[var(--imsg-muted)] hover:bg-black/5"><X className="size-4" /></button>
      {r.state === "working" ? (
        <span className="flex flex-1 items-center gap-2 text-[14px] text-[var(--imsg-muted)]"><Loader2 className="size-4 animate-spin" /> Writing it down</span>
      ) : (
        <>
          {r.heard && <span className="hidden min-w-0 max-w-[45%] truncate text-[14px] text-[var(--imsg-muted)] sm:block">{r.heard}</span>}
          <LiveBars levels={r.levels} />
          <span className="w-9 shrink-0 text-right font-[family-name:var(--font-plex-mono)] text-[12px] tabular-nums text-[var(--imsg-muted)]">{clock(r.seconds)}</span>
        </>
      )}
      <button type="button" disabled={busy} onClick={() => void r.finish().then((v) => { if (v) onVoice(v); })} title="Send the recording itself, with its transcript"
        className="h-7 shrink-0 rounded-full bg-white px-2.5 text-[12.5px] font-medium text-[var(--imsg-ink)] shadow-[0_1px_2px_rgba(15,23,42,0.08)] hover:bg-white/80 disabled:opacity-40">Send as voice note</button>
      <button type="button" disabled={busy} onClick={() => void r.finish().then((v) => { if (v) onText(v.transcript); })} aria-label="Done dictating"
        className="grid size-7 shrink-0 place-items-center rounded-full bg-[var(--imsg-blue)] text-white disabled:opacity-40"><Check className="size-4" strokeWidth={2.5} /></button>
    </div>
  );
}

/** Check the transcript of a voice note before it goes. */
export function VoiceReview({ voice, sending, onSend, onCancel }: { voice: RecordedVoice; sending: boolean; onSend: (v: RecordedVoice) => void; onCancel: () => void }) {
  const [text, setText] = useState(voice.transcript);
  return (
    <div className="rounded-[18px] bg-[var(--imsg-stone)] px-4 py-3">
      <div className="flex items-center gap-2 text-[13px] text-[var(--imsg-muted)]"><Mic className="size-4" /> Voice note, {clock(voice.seconds)}</div>
      <label className="mt-2 block">
        <span className="text-[13px] font-medium text-[var(--imsg-ink)]">Transcript, check it before sending</span>
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} placeholder="Nothing was heard. Type a line if it helps."
          className="own-focus mt-1.5 block w-full resize-none rounded-xl bg-white px-3 py-2 text-[15px] leading-[1.5] text-[var(--imsg-ink)] outline-none" />
      </label>
      <div className="mt-3 flex items-center justify-end gap-2">
        <button type="button" onClick={onCancel} className="h-9 rounded-full px-4 text-[14px] font-medium text-[var(--imsg-ink)] hover:bg-black/5">Discard</button>
        <button type="button" disabled={sending} onClick={() => onSend({ ...voice, transcript: text.trim() })}
          className="inline-flex h-9 items-center gap-2 rounded-full bg-[var(--imsg-blue)] px-4 text-[14px] font-medium text-white disabled:opacity-45">
          {sending && <Loader2 className="size-4 animate-spin" aria-hidden />}Send voice note
        </button>
      </div>
    </div>
  );
}

/** Bars that stand for the recording, the same shape every time for the same note. */
function bars(seed: string, n = 24) {
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return Array.from({ length: n }, () => { h = (h * 1103515245 + 12345) >>> 0; return 0.25 + ((h >>> 16) % 75) / 100; });
}

/** A voice note bubble: ▶, the bars filling as it plays, its length, and the transcript folded underneath. */
export function VoiceNote({ id, src, transcript, mine, onTranslate, translating, english }: {
  id: string; src: string; transcript: string; mine: boolean;
  /** Incoming voice notes: translate the saved transcript to English (no new recording is sent anywhere). */
  onTranslate?: () => void; translating?: boolean; english?: string | null;
}) {
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [showText, setShowText] = useState(false);
  const [t, setT] = useState(0);
  const [len, setLen] = useState(0);
  const shape = bars(id);
  const done = len ? t / len : 0;

  function toggle() {
    const a = audio.current;
    if (!a) return;
    if (a.paused) { setLoading(true); void a.play().catch(() => { setLoading(false); toast.error("That voice note could not be played."); }); }
    else a.pause();
  }

  return (
    <div className={cx("flex max-w-[min(100%,320px)] flex-col", mine ? "items-end" : "items-start")}>
      <div className={cx("flex items-center gap-2.5 py-2 pl-2 pr-3.5", mine ? "imsg-out" : "imsg-in")}>
        <button type="button" onClick={toggle} aria-label={playing ? "Pause voice note" : "Play voice note"}
          className={cx("grid size-[30px] shrink-0 place-items-center rounded-full", mine ? "bg-white text-[var(--imsg-blue)]" : "bg-[var(--imsg-blue)] text-white")}>
          {loading ? <Loader2 className="size-3.5 animate-spin" /> : playing ? <Pause className="size-3.5 fill-current" /> : <Play className="ml-0.5 size-3.5 fill-current" />}
        </button>
        <div className="flex h-6 items-center gap-[2.5px]" aria-hidden>
          {shape.map((v, i) => (
            <span key={i} className={cx("w-[2.5px] rounded-full", mine ? (i / shape.length < done ? "bg-white" : "bg-white/55") : i / shape.length < done ? "bg-[var(--imsg-blue)]" : "bg-[#3a3a3c]/55")} style={{ height: `${v * 100}%` }} />
          ))}
        </div>
        <span className={cx("w-8 shrink-0 font-[family-name:var(--font-plex-mono)] text-[12px] tabular-nums", mine ? "text-white/85" : "text-[var(--imsg-muted)]")}>{clock(playing || t ? t : len)}</span>
        <audio ref={audio} src={src} preload="metadata"
          onLoadedMetadata={(e) => { const d = e.currentTarget.duration; if (Number.isFinite(d)) setLen(d); }}
          onDurationChange={(e) => { const d = e.currentTarget.duration; if (Number.isFinite(d)) setLen(d); }}
          onTimeUpdate={(e) => setT(e.currentTarget.currentTime)}
          onPlaying={() => { setPlaying(true); setLoading(false); }}
          onPause={() => setPlaying(false)}
          onEnded={() => { setPlaying(false); setT(0); }} />
      </div>
      {transcript && (
        <div className="mt-1 flex items-center gap-1.5">
          <button type="button" onClick={() => setShowText((v) => !v)} aria-expanded={showText} className="tap-press inline-flex items-center gap-1 px-1 text-[12px] font-medium text-[var(--imsg-muted)] hover:text-[var(--imsg-ink)]">
            {showText ? "Hide transcript" : "Transcript"} <ChevronDown className={cx("size-3 transition-transform duration-200 ease-out", showText && "rotate-180")} />
          </button>
          {onTranslate && (
            <button type="button" onClick={(e) => { e.stopPropagation(); onTranslate(); }} aria-pressed={!!english}
              className="tap-press inline-flex h-6 items-center gap-1 rounded-full bg-[var(--imsg-stone)] px-2.5 text-[12px] font-medium text-[var(--imsg-ink)] hover:bg-black/[0.07]">
              {translating ? <Loader2 className="size-3 animate-spin" /> : <Languages className="size-3" strokeWidth={1.8} />}
              {english ? "Hide English" : "Translate transcript"}
            </button>
          )}
        </div>
      )}
      {transcript && showText && <p className="mt-0.5 max-w-full px-1 text-[13.5px] leading-[1.45] text-[var(--imsg-ink)]">{transcript}</p>}
      {english && (
        <p className="mt-1 max-w-full rounded-[12px] bg-[var(--imsg-stone)] px-3 py-2 text-[13.5px] leading-[1.45] text-[var(--imsg-ink)]">
          <span className="mb-0.5 block text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--imsg-muted)]">English</span>{english}
        </p>
      )}
    </div>
  );
}
