"use client";

/**
 * The Apple pill composer (Dec 10, 2026): a round + to attach, the message in a stone pill with
 * the mic inside it, and a round blue ↑ to send. Files arrive three ways, all without a file
 * dialog if you like: the +, dropping them anywhere on the conversation, or pasting (⌘V) a
 * screenshot into the box. Each one uploads the moment it arrives, in parts, and shows as a
 * thumbnail or PDF chip with a progress ring inside the composer until Send.
 *
 * Typing "@" lists the people who can read the conversation; "/" at the start lists shortcuts.
 */
import { ArrowUp, FileText, Languages, Loader2, Lock, Mic, Plus, X } from "lucide-react";
import { useEffect, useImperativeHandle, useRef, useState, useTransition, type KeyboardEvent, type Ref } from "react";
import { toast } from "sonner";
import { cx } from "@/components/kit";
import type { MessageContact } from "@/db/message-queries";
import { postMessage, previewDraftTranslation } from "./actions";
import { dictationLanguage } from "@/lib/languages";
import { Face, roleWord } from "./chat-bits";
import { useChatRefresh } from "./refresh";
import { SwapDialog } from "./swap";
import { MAX_FILE_BYTES, MAX_FILES, PART_BYTES } from "./upload/shared";
import { Dictation, VoiceReview, type RecordedVoice } from "./voice";
import { VoiceGlowArea } from "@/components/voice-glow";

/** What the conversation asks of the composer: mention someone, take dropped files, open the swap window. */
export interface ComposerApi { mention: (p: MessageContact) => void; attach: (files: File[]) => void; swap: () => void }

/** A file in the composer, uploading or ready. */
interface Pending { id: string; file: File; sent: number; error: string | null; preview: string | null }

async function uploadParts(p: { id: string; file: File }, onPart: (sent: number) => void) {
  const parts = Math.ceil(p.file.size / PART_BYTES);
  for (let i = 0; i < parts; i++) {
    const res = await fetch("/messages/upload", { method: "POST", headers: { "x-upload-id": p.id, "x-upload-part": String(i), "content-type": "application/octet-stream" }, body: p.file.slice(i * PART_BYTES, (i + 1) * PART_BYTES) });
    if (!res.ok) throw new Error(res.status === 413 ? "too large" : `upload failed (${res.status})`);
    onPart(i + 1);
  }
}

interface Shortcut { cmd: string; label: string; run: "swap" | "voice" | "thread" | { text: string } }
const SHORTCUTS: Shortcut[] = [
  { cmd: "swap", label: "Ask to swap one of your shifts", run: "swap" },
  { cmd: "late", label: "Tell the team you're running late", run: { text: "Running late. I'll be there by " } },
  { cmd: "voice", label: "Dictate a message", run: "voice" },
  { cmd: "thread", label: "Start a topic in this channel", run: "thread" },
  { cmd: "supplies", label: "Ask for supplies", run: { text: "Supplies needed: " } },
  { cmd: "call", label: "Ask for a call back", run: { text: "Please call me when you have a minute." } },
];

/** A ring that fills as a file uploads. */
function Ring({ value }: { value: number }) {
  const r = 7, c = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 18 18" className="size-[18px] -rotate-90" aria-hidden>
      <circle cx="9" cy="9" r={r} fill="none" stroke="rgba(0,0,0,0.12)" strokeWidth="2.2" />
      <circle cx="9" cy="9" r={r} fill="none" stroke="var(--imsg-blue)" strokeWidth="2.2" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - value)} className="transition-[stroke-dashoffset]" />
    </svg>
  );
}

// Translations already made this session, so switching languages back and forth is instant.
// Memory only: drafts can name a client.
const TRANSLATIONS = new Map<string, { text: string; terms: string[] }>();

export function Composer({ api, compact, to, thread, personId, audience, canSwap, serverVoice, canTranslate = false, defaultLang = null, placeholder, onNewThread }: {
  api: Ref<ComposerApi | null>;
  compact?: boolean;
  to: string | null;
  thread: string | null;
  personId: string | null;
  audience: MessageContact[];
  canSwap: boolean;
  serverVoice: boolean;
  /** Offer "Translate draft" (the agency's cloud translation is set up). */
  canTranslate?: boolean;
  /** The other person's preferred language, picked first in the draft preview. */
  defaultLang?: string | null;
  placeholder: string;
  onNewThread?: () => void;
}) {
  const refresh = useChatRefresh();
  const [draft, setDraft] = useState("");
  const [files, setFiles] = useState<Pending[]>([]);
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [query, setQuery] = useState<{ text: string; start: number } | null>(null);
  const [hi, setHi] = useState(0);
  const [dictating, setDictating] = useState(false);
  const [voice, setVoice] = useState<RecordedVoice | null>(null);
  const [swapping, setSwapping] = useState(false);
  const [pending, startTransition] = useTransition();
  // Translate draft: off until asked. The preview is only valid for the exact draft and language it was made from.
  const [bilingual, setBilingual] = useState(false);
  const [lang, setLang] = useState<TranslateLang>(TRANSLATE_LANGS.some((l) => l.code === defaultLang) ? (defaultLang as TranslateLang) : "hmn");
  // "out": I write English, they read their language. "in": I write my language, it is sent in English.
  const [direction, setDirection] = useState<Direction>("out");
  const [preview, setPreview] = useState<{ draft: string; lang: string; direction: Direction; text: string; terms: string[] } | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [translating, startTranslating] = useTransition();
  const fresh = !!preview && preview.draft === draft.trim() && preview.lang === lang && preview.direction === direction;
  const box = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const filesRef = useRef(files);
  useEffect(() => { filesRef.current = files; });
  // Thumbnails are object URLs; let them go when the composer does.
  useEffect(() => () => { for (const p of filesRef.current) if (p.preview) URL.revokeObjectURL(p.preview); }, []);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [draft]);

  const matches = query ? audience.filter((p) => p.name.toLowerCase().includes(query.text.toLowerCase())).slice(0, 8) : [];
  const slash = /^\/(\w*)$/.exec(draft);
  const shortcuts = slash ? SHORTCUTS.filter((s) => (s.run !== "swap" || canSwap) && (s.run !== "thread" || onNewThread) && s.cmd.startsWith(slash[1].toLowerCase())) : [];

  const partsOf = (f: File) => Math.ceil(f.size / PART_BYTES);
  const uploading = files.some((p) => !p.error && p.sent < partsOf(p.file));
  const failed = files.some((p) => p.error);

  function attach(list: File[]) {
    const room = MAX_FILES - filesRef.current.length;
    if (list.length > room) toast.error(`Attach up to ${MAX_FILES} files at a time.`);
    const added: Pending[] = [];
    for (const file of list.slice(0, Math.max(0, room))) {
      if (file.size > MAX_FILE_BYTES) { toast.error(`${file.name || "That file"} is over 10 MB.`); continue; }
      if (file.size === 0) { toast.error(`${file.name || "That file"} is empty.`); continue; }
      // A pasted screenshot arrives as "image.png"; give it a name a person would recognise.
      const named = file.name && file.name !== "image.png" ? file : new File([file], `Screenshot ${new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(":", ".")}.png`, { type: file.type || "image/png" });
      added.push({ id: crypto.randomUUID(), file: named, sent: 0, error: null, preview: /^image\//.test(named.type) ? URL.createObjectURL(named) : null });
    }
    if (added.length === 0) return;
    setFiles((s) => [...s, ...added]);
    for (const p of added) {
      void uploadParts(p, (sent) => setFiles((s) => s.map((x) => (x.id === p.id ? { ...x, sent } : x))))
        .catch((e: Error) => setFiles((s) => s.map((x) => (x.id === p.id ? { ...x, error: e.message === "too large" ? "Over 10 MB" : "Upload failed" } : x))));
    }
    requestAnimationFrame(() => box.current?.focus());
  }

  useImperativeHandle(api, () => ({
    mention(p: MessageContact) {
      const pad = draft && !/\s$/.test(draft) ? " " : "";
      const next = `${draft}${pad}@${p.name} `;
      setDraft(next);
      setPicked((s) => ({ ...s, [p.name]: p.userId }));
      requestAnimationFrame(() => { box.current?.focus(); box.current?.setSelectionRange(next.length, next.length); });
    },
    attach,
    swap: () => setSwapping(true),
  }));

  function readQuery(value: string, caret: number) {
    const m = /(^|\s)@([\w.'-]*)$/.exec(value.slice(0, caret));
    if (m) { setQuery({ text: m[2], start: caret - m[2].length - 1 }); setHi(0); } else { setQuery(null); setHi(0); }
  }

  function choose(p: MessageContact) {
    if (!query) return;
    const el = box.current;
    const caret = el?.selectionStart ?? draft.length;
    const next = `${draft.slice(0, query.start)}@${p.name} ${draft.slice(caret)}`;
    setDraft(next);
    setPicked((s) => ({ ...s, [p.name]: p.userId }));
    setQuery(null);
    requestAnimationFrame(() => { const pos = query.start + p.name.length + 2; el?.focus(); el?.setSelectionRange(pos, pos); });
  }

  function runShortcut(s: Shortcut) {
    setDraft(""); setHi(0);
    if (s.run === "swap") setSwapping(true);
    else if (s.run === "voice") setDictating(true);
    else if (s.run === "thread") onNewThread?.();
    else { const text = s.run.text; setDraft(text); requestAnimationFrame(() => { box.current?.focus(); box.current?.setSelectionRange(text.length, text.length); }); }
  }

  function remove(p: Pending) {
    if (p.preview) URL.revokeObjectURL(p.preview);
    setFiles((s) => s.filter((x) => x.id !== p.id));
    void fetch(`/messages/upload?id=${p.id}`, { method: "DELETE" }).catch(() => {});
  }

  function base() {
    const form = new FormData();
    if (to) form.set("to", to);
    if (thread) form.set("thread", thread);
    return form;
  }

  const asked = useRef(0);
  function translateDraft(to: TranslateLang = lang, dir: Direction = direction, quiet = false) {
    const text = draft.trim();
    if (!text) { if (!quiet) setPreviewError(dir === "in" ? `Write the message in ${dictationLanguage(to).englishName} first.` : "Write the message in English first."); return; }
    setPreviewError(null);
    const key = `${dir}|${to}|${text}`;
    const hit = TRANSLATIONS.get(key);
    if (hit) { setPreview({ draft: text, lang: to, direction: dir, ...hit }); return; }
    const ask = ++asked.current;
    startTranslating(async () => {
      const r = await previewDraftTranslation(text, to, dir);
      if ("error" in r) { if (ask === asked.current && !quiet) { setPreview(null); setPreviewError(r.error); } return; }
      TRANSLATIONS.set(key, { text: r.text, terms: r.terms });
      while (TRANSLATIONS.size > 60) TRANSLATIONS.delete(TRANSLATIONS.keys().next().value as string);
      if (ask === asked.current) setPreview({ draft: text, lang: to, direction: dir, text: r.text, terms: r.terms });
    });
  }

  // With the preview open, translate as the writer pauses, so the translation is usually ready
  // by the time they look at it (Dec 17, 2026).
  const trimmed = draft.trim();
  useEffect(() => {
    if (!bilingual || !trimmed || fresh) return;
    const t = setTimeout(() => translateDraft(lang, direction, true), 700);
    return () => clearTimeout(t);
    // translateDraft reads the same draft, language and direction listed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bilingual, trimmed, lang, direction, fresh]);

  function send() {
    if (pending || uploading || (!draft.trim() && files.length === 0)) return;
    if (failed) { toast.error("Remove the file that failed to upload, or attach it again."); return; }
    if (bilingual && draft.trim() && !fresh) { toast.error("The draft changed. Translate it again before sending."); return; }
    const form = base();
    // English is always the stored body; the other language rides beside it.
    const into = bilingual && fresh && preview?.direction === "in";
    form.set("body", into ? preview!.text : draft);
    if (bilingual && fresh && preview) { form.set("translatedBody", into ? draft.trim() : preview.text); form.set("translationLang", preview.lang); }
    form.set("mentions", JSON.stringify(Object.entries(picked).filter(([name]) => draft.includes(`@${name}`)).map(([, id]) => id)));
    form.set("uploads", JSON.stringify(files.map((p) => ({ id: p.id, name: p.file.name, type: p.file.type, size: p.file.size }))));
    const keep = { draft, files, picked };
    const keepPreview = preview;
    setDraft(""); setFiles([]); setPicked({}); setQuery(null); setPreview(null);
    startTransition(async () => {
      const res = await postMessage(form);
      if ("error" in res) { toast.error(res.error); setDraft(keep.draft); setFiles(keep.files); setPicked(keep.picked); setPreview(keepPreview); }
      else { for (const p of keep.files) if (p.preview) URL.revokeObjectURL(p.preview); setBilingual(false); refresh(); }
    });
  }

  function sendVoice(v: RecordedVoice) {
    const p = { id: crypto.randomUUID(), file: v.file };
    startTransition(async () => {
      try { await uploadParts(p, () => undefined); } catch { toast.error("The voice note did not upload. Try again."); return; }
      const form = base();
      form.set("kind", "voice");
      form.set("body", v.transcript);
      form.set("uploads", JSON.stringify([{ id: p.id, name: v.file.name, type: v.file.type, size: v.file.size }]));
      const res = await postMessage(form);
      if ("error" in res) toast.error(res.error);
      else { setVoice(null); refresh(); }
    });
  }

  function onKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    const list = shortcuts.length ? shortcuts : query ? matches : [];
    if (list.length) {
      if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => (h + 1) % list.length); return; }
      if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => (h - 1 + list.length) % list.length); return; }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); if (shortcuts.length) runShortcut(shortcuts[hi % shortcuts.length]); else choose(matches[hi % matches.length]); return; }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (shortcuts.length) setDraft(""); else setQuery(null); return; }
    }
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
  }

  const ready = (draft.trim().length > 0 || files.length > 0) && !uploading && !slash;
  const pad = compact ? "px-4 pb-4 pt-2" : "px-5 pb-5 pt-2";

  if (voice) return <div className={cx("shrink-0", pad)}><VoiceReview voice={voice} sending={pending} onSend={sendVoice} onCancel={() => setVoice(null)} /></div>;

  return (
    <div className={cx("relative shrink-0", pad)}>
      {shortcuts.length > 0 && (
        <div role="listbox" aria-label="Shortcuts" className="absolute bottom-full left-5 z-30 mb-1 w-[min(360px,calc(100%-2.5rem))] overflow-hidden rounded-[14px] bg-white p-1 shadow-[0_10px_30px_rgba(15,23,42,0.16)]">
          {shortcuts.map((s, i) => (
            <button key={s.cmd} role="option" aria-selected={i === hi % shortcuts.length} onMouseDown={(e) => { e.preventDefault(); runShortcut(s); }}
              className={cx("flex w-full items-center gap-3 rounded-[10px] px-3 py-2 text-left", i === hi % shortcuts.length ? "bg-[var(--imsg-sky)]" : "hover:bg-[var(--imsg-stone)]")}>
              <span className="w-20 shrink-0 text-[14px] font-semibold text-[var(--imsg-ink)]">/{s.cmd}</span>
              <span className="truncate text-[14px] text-[var(--imsg-ink)]">{s.label}</span>
            </button>
          ))}
        </div>
      )}
      {query && (
        <div role="listbox" aria-label="Mention someone" className="absolute bottom-full left-5 z-30 mb-1 w-72 overflow-hidden rounded-[14px] bg-white py-1 shadow-[0_10px_30px_rgba(15,23,42,0.16)]">
          {matches.length === 0
            ? <p className="px-3 py-2 text-[14px] text-[var(--imsg-muted)]">Nobody here by that name.</p>
            : matches.map((p, i) => (
              <button key={p.userId} role="option" aria-selected={i === hi % matches.length} onMouseDown={(e) => { e.preventDefault(); choose(p); }}
                className={cx("flex w-full items-center gap-2.5 px-3 py-2 text-left", i === hi % matches.length ? "bg-[var(--imsg-sky)]" : "hover:bg-[var(--imsg-stone)]")}>
                <Face initials={p.initials} size={28} />
                <span className="min-w-0"><span className="block truncate text-[14px] font-medium text-[var(--imsg-ink)]">{p.name}</span><span className="block truncate text-[12.5px] text-[var(--imsg-muted)]">{roleWord(p)}</span></span>
              </button>
            ))}
        </div>
      )}
      {bilingual && (
        <DraftPreview lang={lang} direction={direction} preview={fresh ? preview : null} stale={!!preview && !fresh} error={previewError} busy={translating}
          onLang={(l) => { setLang(l); if (draft.trim()) translateDraft(l); }}
          onDirection={(d) => { setDirection(d); setPreview(null); setPreviewError(null); if (draft.trim()) translateDraft(lang, d); }}
          onTranslate={() => translateDraft()} onClose={() => { setBilingual(false); setPreview(null); setPreviewError(null); }} />
      )}
      <div className="flex items-end gap-2">
        <input ref={fileInput} type="file" multiple hidden onChange={(e) => { attach(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
        <button type="button" onClick={() => fileInput.current?.click()} aria-label="Attach files" title={`Attach files (up to ${MAX_FILES}, 10 MB each). You can also drop or paste them.`}
          className="mb-[3px] grid size-[34px] shrink-0 place-items-center rounded-full bg-[var(--imsg-stone)] text-[var(--imsg-ink)] hover:bg-[var(--imsg-in)]"><Plus className="size-[18px]" strokeWidth={2} /></button>
        <VoiceGlowArea type="pill" className="min-w-0 flex-1">
        <div className="min-w-0 flex-1 rounded-[20px] bg-[var(--imsg-stone)]">
          {files.length > 0 && (
            <div className="flex flex-wrap gap-1.5 px-2 pt-2">
              {files.map((p) => {
                const parts = partsOf(p.file);
                const busy = !p.error && p.sent < parts;
                return (
                  <span key={p.id} className={cx("relative flex h-11 max-w-[220px] items-center gap-2 rounded-[12px] bg-white pl-1 pr-1.5 text-[12.5px]", p.error && "ring-1 ring-danger")}>
                    {p.preview
                      // eslint-disable-next-line @next/next/no-img-element -- a local object URL
                      ? <img src={p.preview} alt="" className="size-9 rounded-[9px] object-cover" />
                      : <span className="grid size-9 place-items-center rounded-[9px] bg-[var(--imsg-sky)] text-[var(--imsg-blue)]"><FileText className="size-4" /></span>}
                    <span className="min-w-0">
                      <span className="block truncate font-medium text-[var(--imsg-ink)]">{p.file.name}</span>
                      {p.error && <span className="block text-danger">{p.error}</span>}
                    </span>
                    {busy && <Ring value={p.sent / parts} />}
                    <button type="button" aria-label={`Remove ${p.file.name}`} onClick={() => remove(p)} className="grid size-6 shrink-0 place-items-center rounded-full text-[var(--imsg-muted)] hover:bg-black/5"><X className="size-3.5" /></button>
                  </span>
                );
              })}
            </div>
          )}
          {dictating ? (
            <Dictation serverVoice={serverVoice} onCancel={() => setDictating(false)}
              onText={(text) => {
                setDictating(false);
                if (!text) { toast.message("Nothing was heard. Try again a little closer to the microphone."); return; }
                const next = draft.trim() ? `${draft.trimEnd()} ${text}` : text;
                setDraft(next);
                requestAnimationFrame(() => { box.current?.focus(); box.current?.setSelectionRange(next.length, next.length); });
              }}
              onVoice={(v) => { setDictating(false); setVoice(v); }} />
          ) : (
            <div className="flex items-end">
              <textarea
                ref={box}
                rows={1}
                value={draft}
                placeholder={placeholder}
                aria-label="Message"
                onChange={(e) => { setDraft(e.target.value); readQuery(e.target.value, e.target.selectionStart); }}
                onClick={(e) => readQuery(draft, e.currentTarget.selectionStart)}
                onKeyDown={onKey}
                onPaste={(e) => {
                  const pasted = Array.from(e.clipboardData.files);
                  if (pasted.length) { e.preventDefault(); attach(pasted); }
                }}
                className="own-focus block max-h-[140px] min-h-10 min-w-0 flex-1 resize-none bg-transparent py-[9px] pl-4 pr-1 text-[15px] leading-[22px] text-[var(--imsg-ink)] outline-none placeholder:text-[var(--imsg-muted)]"
              />
              {canTranslate && !files.length && (
                <button type="button" onClick={() => { const on = !bilingual; setBilingual(on); if (on && draft.trim()) translateDraft(); }} aria-pressed={bilingual}
                  aria-label="Translate draft" title="Translate draft: send in their language and English"
                  className={cx("tap-press mb-[5px] mr-0.5 grid size-[30px] shrink-0 place-items-center rounded-full", bilingual ? "bg-ok-soft text-ok" : "text-[var(--imsg-muted)] hover:bg-black/5 hover:text-[var(--imsg-ink)]")}>
                  <Languages className="size-[17px]" strokeWidth={1.8} />
                </button>
              )}
              <button type="button" onClick={() => setDictating(true)} aria-label="Dictate" title="Dictate. Tap ✓ when you are done and the words land here."
                className="mb-[5px] mr-1.5 grid size-[30px] shrink-0 place-items-center rounded-full text-[var(--imsg-muted)] hover:bg-black/5 hover:text-[var(--imsg-ink)]"><Mic className="size-[17px]" strokeWidth={1.8} /></button>
            </div>
          )}
        </div>
        </VoiceGlowArea>
        {bilingual ? (
          <button type="button" onClick={send} disabled={!ready || pending || !fresh} title={fresh ? "Send in both languages" : "Translate the draft first"}
            className="tap-press mb-[3px] flex h-[34px] shrink-0 items-center gap-1.5 rounded-full bg-ok px-3.5 text-[13px] font-semibold text-white transition-opacity duration-150 ease-out disabled:opacity-35">
            Send bilingual <ArrowUp className="size-4" strokeWidth={2.4} />
          </button>
        ) : (
          <button type="button" onClick={send} disabled={!ready || pending} aria-label="Send" title={uploading ? "Waiting for the upload to finish" : "Send"}
            className="tap-press mb-[3px] grid size-[34px] shrink-0 place-items-center rounded-full bg-[var(--imsg-blue)] text-white transition-opacity duration-150 ease-out disabled:opacity-35">
            <ArrowUp className="size-[18px]" strokeWidth={2.4} />
          </button>
        )}
      </div>
      {swapping && <SwapDialog personId={personId} to={to} thread={thread} onClose={() => setSwapping(false)} />}
    </div>
  );
}

/** The languages a draft can be sent in beside English, in the order the agency asked for. */
const TRANSLATE_LANGS = [
  { code: "hmn", short: "HMN" },
  { code: "so", short: "SO" },
  { code: "es", short: "ES" },
] as const;
type TranslateLang = (typeof TRANSLATE_LANGS)[number]["code"];
type Direction = "out" | "in";

/** Bold every locked care term inside the translated text. */
function withTerms(text: string, terms: string[]) {
  const sorted = [...new Set(terms)].filter(Boolean).sort((a, b) => b.length - a.length);
  if (!sorted.length) return text;
  const re = new RegExp(`(${sorted.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "g");
  return text.split(re).map((part, i) => (sorted.includes(part) ? <strong key={i} className="font-semibold text-[var(--imsg-ink)]">{part}</strong> : part));
}

/**
 * The Verified Draft Preview: what the other person will read, in their language, before anything
 * is sent. Names, times, service codes and EVV words are locked: the server puts them back word for
 * word and refuses a translation that dropped or changed one.
 */
function DraftPreview({ lang, direction, preview, stale, error, busy, onLang, onDirection, onTranslate, onClose }: {
  lang: TranslateLang;
  direction: Direction;
  onDirection: (d: Direction) => void;
  preview: { text: string; terms: string[] } | null;
  stale: boolean;
  error: string | null;
  busy: boolean;
  onLang: (l: TranslateLang) => void;
  onTranslate: () => void;
  onClose: () => void;
}) {
  const idx = TRANSLATE_LANGS.findIndex((l) => l.code === lang);
  const short = TRANSLATE_LANGS[idx]?.short ?? "";
  return (
    <div style={{ ["--pop-origin" as string]: "bottom right" }}
      className="pop-in mb-2 rounded-[18px] bg-ok-soft px-4 py-3 ring-1 ring-[color-mix(in_srgb,var(--ok)_18%,transparent)]">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[12px] font-semibold uppercase tracking-[0.05em] text-ok">Verified draft preview</span>
        <div role="radiogroup" aria-label="Translate which way" className="relative ml-auto flex rounded-full bg-white/70 p-[3px]">
          <span aria-hidden className="seg-glide" style={{ width: "calc((100% - 6px) / 2)", transform: `translateX(calc(${direction === "in" ? 1 : 0} * 100% + 3px))` }} />
          {(["out", "in"] as const).map((d) => (
            <button key={d} type="button" role="radio" aria-checked={direction === d} onClick={() => direction !== d && onDirection(d)}
              title={d === "out" ? `Write in English, send in ${dictationLanguage(lang).englishName} too` : `Write in ${dictationLanguage(lang).englishName}, send in English too`}
              className={cx("tap-press relative z-[1] w-[78px] rounded-full py-1 text-[11.5px] font-semibold tracking-[0.02em]", direction === d ? "text-[var(--imsg-ink)]" : "text-[var(--imsg-muted)]")}>
              {d === "out" ? `EN → ${short}` : `${short} → EN`}
            </button>
          ))}
        </div>
        <div role="radiogroup" aria-label="Other language" className="relative flex rounded-full bg-white/70 p-[3px]">
          <span aria-hidden className="seg-glide" style={{ width: "calc((100% - 6px) / 3)", transform: `translateX(calc(${idx} * 100% + 3px))` }} />
          {TRANSLATE_LANGS.map((l) => (
            <button key={l.code} type="button" role="radio" aria-checked={l.code === lang} title={dictationLanguage(l.code).englishName}
              onClick={() => onLang(l.code)}
              className={cx("tap-press relative z-[1] w-12 rounded-full py-1 text-[11.5px] font-semibold tracking-[0.04em]", l.code === lang ? "text-[var(--imsg-ink)]" : "text-[var(--imsg-muted)]")}>{l.short}</button>
          ))}
        </div>
        <button type="button" onClick={onClose} aria-label="Stop translating" className="tap-press grid size-7 place-items-center rounded-full text-[var(--imsg-muted)] hover:bg-white/70"><X className="size-3.5" /></button>
      </div>
      <div className="mt-2 min-h-[44px] text-[14.5px] leading-[1.45] text-[var(--imsg-ink)]">
        {busy ? (
          <span className="flex items-center gap-2 text-[13px] text-[var(--imsg-muted)]"><Loader2 className="size-3.5 animate-spin" /> Translating into {direction === "in" ? "English" : dictationLanguage(lang).nativeLabel}</span>
        ) : error ? (
          <span className="text-[13px] text-danger">{error}</span>
        ) : preview ? (
          <p className="whitespace-pre-wrap break-words">{withTerms(preview.text, preview.terms)}</p>
        ) : (
          <span className="text-[13px] text-[var(--imsg-muted)]">{stale ? "The draft changed since this was translated." : direction === "in" ? `Write in ${dictationLanguage(lang).englishName}, then translate into English.` : "Write in English, then translate."}</span>
        )}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        {preview && !busy && (
          <span className="flex min-w-0 items-center gap-1 text-[12px] text-ok">
            <Lock className="size-3 shrink-0" strokeWidth={2} />
            {preview.terms.length === 0 ? "No names, times or codes to lock" : `${preview.terms.length} care ${preview.terms.length === 1 ? "term" : "terms"} locked: ${[...new Set(preview.terms)].join(", ")}`}
          </span>
        )}
        {!busy && (stale || error || !preview) && (
          <button type="button" onClick={onTranslate} className="tap-press ml-auto rounded-full bg-white px-3 py-1 text-[12.5px] font-semibold text-ok shadow-[0_0_0_1px_rgba(47,107,79,0.18)]">
            {preview || stale ? "Translate again" : "Translate draft"}
          </button>
        )}
      </div>
    </div>
  );
}
