"use client";

/**
 * The message feed, Apple Messages style (Dec 10, 2026): outgoing bubbles in Apple blue on the
 * right, incoming in warm stone on the left, a quiet time separator when a gap opens, Tapbacks
 * on any bubble, and "Read 11:43 AM" / "Read by Sam, Amara" under the last thing I sent. Files
 * open in place: pictures in a full-screen lightbox, PDFs in the app's own viewer, never a
 * download onto a shared computer unless someone asks for it.
 */
import { Download, FileText, Languages, Loader2, MessageSquareReply, AtSign, X } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { cx } from "@/components/kit";
import { PdfPages } from "@/components/pdf-pages";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import type { ChatMessage, MessageContact } from "@/db/message-queries";
import { dictationLanguage } from "@/lib/languages";
import { replyInThread, toggleReaction, translateToEnglish } from "./actions";
import { Face, fileSize, MentionText } from "./chat-bits";
import { REACTIONS } from "./reactions";
import { useChatRefresh } from "./refresh";
import { SwapCardView } from "./swap";
import { VoiceNote } from "./voice";

export const IMAGE = /^image\/(png|jpe?g|webp|gif)$/;
export const PDF = "application/pdf";
export type Attachment = { id: string; fileName: string; contentType: string; sizeBytes: number };

const ZONE = "America/Chicago";
const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: ZONE, ...o });
const dayKey = (d: Date) => fmt({ year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const time = (iso: string) => fmt({ hour: "numeric", minute: "2-digit" }).format(new Date(iso));

/** "Today 11:38 AM", "Yesterday 9:02 PM", "Mon, Dec 8 9:02 PM". */
function stamp(iso: string, now: number) {
  const d = new Date(iso);
  const today = dayKey(new Date(now));
  const yesterday = dayKey(new Date(now - 86_400_000));
  const k = dayKey(d);
  const day = k === today ? "Today" : k === yesterday ? "Yesterday" : fmt({ weekday: "short", month: "short", day: "numeric" }).format(d);
  return `${day} ${time(iso)}`;
}

/** "Delivered in Hmoob & English" for a bilingual message; any other receipt is left as it is. */
export function bilingualReceipt(note: string, lang: string | null | undefined) {
  if (!lang) return note;
  const pair = `${dictationLanguage(lang).nativeLabel} & English`;
  return note === "Delivered" ? `Delivered in ${pair}` : `${note}, in ${pair}`;
}

export function MessageFeed({ messages, meId, meName, now, group, compact, canSchedule, canThread, parentId, readNote, audience, onView, onMention, onOpenThread }: {
  messages: ChatMessage[];
  meId: string;
  meName?: string;
  now: number;
  /** A channel: show each sender's name and face. */
  group: boolean;
  compact?: boolean;
  canSchedule: boolean;
  /** Messages here can start a reply thread (a channel's own conversation). */
  canThread: boolean;
  parentId: string | null;
  /** The receipt under my last message: "Read 11:43 AM", "Read by Sam, Amara", "Delivered". */
  readNote: string | null;
  audience: MessageContact[];
  onView: (a: Attachment) => void;
  onMention: (p: MessageContact) => void;
  onOpenThread: (threadId: string) => void;
}) {
  const lastMine = [...messages].reverse().find((m) => m.sender.userId === meId)?.id;
  return (
    <div className="space-y-[3px]">
      {messages.map((m, i) => {
        const prev = messages[i - 1];
        const next = messages[i + 1];
        const mine = m.sender.userId === meId;
        const gap = !prev || new Date(m.at).getTime() - new Date(prev.at).getTime() > 60 * 60_000 || dayKey(new Date(m.at)) !== dayKey(new Date(prev.at));
        const firstOfRun = gap || !prev || prev.sender.userId !== m.sender.userId || prev.id === parentId;
        const lastOfRun = !next || next.sender.userId !== m.sender.userId || (new Date(next.at).getTime() - new Date(m.at).getTime() > 60 * 60_000);
        return (
          <div key={m.id}>
            {gap && <p className="pb-2 pt-4 text-center text-[11.5px] font-medium text-[var(--imsg-muted)]">{stamp(m.at, now)}</p>}
            {group && !mine && firstOfRun && <p className={cx("mb-0.5 mt-2 text-[11.5px] text-[var(--imsg-muted)]", compact ? "pl-[38px]" : "pl-[44px]")}>{m.sender.name}</p>}
            <div className={cx("flex items-end gap-2", mine ? "justify-end" : "justify-start")}>
              {group && !mine && (lastOfRun ? <Face initials={m.sender.initials} size={compact ? 28 : 34} /> : <span className={compact ? "w-7 shrink-0" : "w-[34px] shrink-0"} />)}
              <Bubble m={m} mine={mine} meName={meName} canSchedule={canSchedule} canThread={canThread && m.id !== parentId}
                canMention={!mine && audience.some((p) => p.userId === m.sender.userId)} onView={onView} onMention={() => onMention(m.sender)} onOpenThread={onOpenThread} />
            </div>
            {m.id === parentId && <p className="my-3 text-center text-[11.5px] text-[var(--imsg-muted)]">{messages.length - 1} {messages.length === 2 ? "reply" : "replies"}</p>}
            {m.id === lastMine && readNote && <p className="mt-1 pr-1 text-right text-[11.5px] text-[var(--imsg-muted)]">{bilingualReceipt(readNote, m.translation?.lang)}</p>}
          </div>
        );
      })}
    </div>
  );
}

function Bubble({ m, mine, meName, canSchedule, canThread, canMention, onView, onMention, onOpenThread }: {
  m: ChatMessage; mine: boolean; meName?: string; canSchedule: boolean; canThread: boolean; canMention: boolean;
  onView: (a: Attachment) => void; onMention: () => void; onOpenThread: (threadId: string) => void;
}) {
  const refresh = useChatRefresh();
  const [busy, start] = useTransition();
  const [open, setOpen] = useState(false);
  // "Translate to English": a quiet line under the bubble, fetched once and cached on the server.
  const [english, setEnglish] = useState<string | null>(null);
  const [showEnglish, setShowEnglish] = useState(false);
  const [translating, startTranslate] = useTransition();
  const shownEnglish = english ?? m.english;
  const canTranslate = !mine && m.kind !== "swap" && !!m.body.trim() && !m.translation;
  const audio = m.kind === "voice" ? m.attachments.find((a) => a.contentType.startsWith("audio/")) : undefined;
  const files = m.attachments.filter((a) => a !== audio);
  const images = files.filter((a) => IMAGE.test(a.contentType));
  const docs = files.filter((a) => !IMAGE.test(a.contentType));

  function react(emoji: string) {
    setOpen(false);
    start(async () => { const r = await toggleReaction(m.id, emoji); if ("error" in r) toast.error(r.error); else refresh(); });
  }
  function translate() {
    setOpen(false);
    if (shownEnglish) { setShowEnglish((v) => !v); return; }
    startTranslate(async () => {
      const r = await translateToEnglish(m.id);
      if ("error" in r) { toast.error(r.error); return; }
      setEnglish(r.text); setShowEnglish(true);
    });
  }
  function thread() {
    setOpen(false);
    if (m.replies) { onOpenThread(m.replies.threadId); return; }
    start(async () => { const r = await replyInThread(m.id); if ("error" in r) toast.error(r.error); else onOpenThread(r.threadId); });
  }

  const body = m.kind === "swap" && m.swap
    ? <SwapCardView swap={m.swap} mine={mine} canDecide={canSchedule} meName={meName} note={m.body.split("\n").slice(1).join("\n")} />
    : m.kind === "voice" && audio
      ? <VoiceNote id={m.id} src={`/messages/files/${audio.id}`} transcript={m.body} mine={mine}
          onTranslate={canTranslate ? translate : undefined} translating={translating} english={showEnglish ? shownEnglish : null} />
      : (m.body || docs.length > 0) ? (
        <div className={cx("px-3.5 py-[7px] text-[15px] leading-[1.4]", mine ? "imsg-out" : "imsg-in")}>
          {m.translation && (
            <div className="whitespace-pre-wrap break-words pb-1.5">
              <span className={cx("mb-0.5 block text-[11px] font-semibold uppercase tracking-[0.05em]", mine ? "text-white/75" : "text-[var(--imsg-muted)]")}>{dictationLanguage(m.translation.lang).nativeLabel}</span>
              {m.translation.text}
            </div>
          )}
          {m.body && (
            <div className={cx("whitespace-pre-wrap break-words", m.translation && (mine ? "border-t border-white/25 pt-1.5" : "border-t border-black/10 pt-1.5"))}>
              {m.translation && <span className={cx("mb-0.5 block text-[11px] font-semibold uppercase tracking-[0.05em]", mine ? "text-white/75" : "text-[var(--imsg-muted)]")}>English</span>}
              <MentionText body={m.body} names={m.mentions.map((x) => x.name)} meName={meName} tone={mine ? "light" : "blue"} />
            </div>
          )}
          {m.kind !== "voice" && showEnglish && shownEnglish && (
            <div className="mt-1.5 whitespace-pre-wrap break-words border-t border-black/10 pt-1.5">
              <span className="mb-0.5 block text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--imsg-muted)]">English</span>
              {shownEnglish}
            </div>
          )}
          {docs.map((a) => (
            <button key={a.id} type="button" onClick={(e) => { e.stopPropagation(); onView(a); }}
              className={cx("my-1.5 flex w-[260px] max-w-full items-center gap-2.5 rounded-[12px] px-3 py-2 text-left", mine ? "bg-white/18 hover:bg-white/25" : "bg-white hover:bg-white/80")}>
              <FileText className={cx("size-4 shrink-0", mine ? "text-white" : "text-[var(--imsg-ink)]")} />
              <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium">{a.fileName}</span>
              <span className={cx("shrink-0 font-[family-name:var(--font-plex-mono)] text-[11.5px]", mine ? "text-white/80" : "text-[var(--imsg-muted)]")}>{fileSize(a.sizeBytes)}</span>
            </button>
          ))}
        </div>
      ) : null;

  return (
    <div className={cx("group relative flex min-w-0 max-w-[min(78%,560px)] flex-col", mine ? "items-end" : "items-start")}
      onMouseLeave={() => setOpen(false)}>
      {images.length > 0 && (
        <div className={cx("mb-[3px] flex flex-wrap gap-1.5", mine && "justify-end")}>
          {images.map((a) => (
            <button key={a.id} type="button" onClick={() => onView(a)} aria-label={`Open ${a.fileName}`} className="block overflow-hidden rounded-[16px] bg-[var(--imsg-in)]">
              {/* eslint-disable-next-line @next/next/no-img-element -- private, auth-gated file; not for next/image's optimizer */}
              <img src={`/messages/files/${a.id}`} alt={a.fileName} className="max-h-56 max-w-[240px] object-cover"
                onLoad={(e) => { const sc = e.currentTarget.closest("[data-scroller]"); if (sc && sc.scrollHeight - sc.scrollTop - sc.clientHeight < 400) sc.scrollTop = sc.scrollHeight; }} />
            </button>
          ))}
        </div>
      )}
      {body && (
        <div className="relative" onClick={() => setOpen((o) => !o)}>
          {body}
          {/* Tapbacks already given sit on the bubble's top corner with a white halo. */}
          {m.reactions.length > 0 && (
            <div className={cx("absolute -top-3 flex gap-0.5", mine ? "-left-3" : "-right-3")}>
              {m.reactions.map((r) => (
                <button key={r.emoji} type="button" onClick={(e) => { e.stopPropagation(); react(r.emoji); }} title={r.names.join(", ")} aria-pressed={r.mine} aria-label={`${r.emoji} from ${r.names.join(", ")}`}
                  className={cx("flex h-[22px] min-w-[22px] items-center justify-center gap-0.5 rounded-full px-1 text-[12px] ring-2 ring-white", r.mine ? "bg-[var(--imsg-blue)] text-white" : "bg-[var(--imsg-in)]")}>
                  <span aria-hidden>{r.emoji}</span>{r.count > 1 && <span className="text-[10.5px] font-semibold tabular-nums">{r.count}</span>}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {m.replies && (
        <button type="button" onClick={() => onOpenThread(m.replies!.threadId)} className="mt-1 px-1 text-[12px] font-medium text-[var(--imsg-blue)] hover:underline">
          {m.replies.count} {m.replies.count === 1 ? "reply" : "replies"}
        </button>
      )}

      {/* The Tapback pill: hover or tap a bubble. Reply in thread and Mention ride along after a gap. */}
      <div role="toolbar" aria-label="React to this message"
        style={{ ["--pop-origin" as string]: mine ? "bottom right" : "bottom left" }}
        className={cx("pop-in absolute -top-10 z-20 items-center gap-0.5 rounded-full bg-white p-1 shadow-[0_6px_20px_rgba(15,23,42,0.16)] ring-2 ring-white",
          mine ? "right-0" : "left-0", open ? "flex" : "hidden group-hover:flex group-focus-within:flex")}>
        {REACTIONS.map((e) => (
          <button key={e} type="button" disabled={busy} onClick={(ev) => { ev.stopPropagation(); react(e); }} aria-label={`React ${e}`}
            className={cx("grid size-8 place-items-center rounded-full text-[17px] hover:bg-[var(--imsg-stone)]", m.reactions.some((r) => r.emoji === e && r.mine) && "bg-[var(--imsg-sky)]")}>{e}</button>
        ))}
        {canTranslate && (
          <>
            <span className="mx-0.5 h-5 w-px bg-black/10" aria-hidden />
            <button type="button" onClick={(ev) => { ev.stopPropagation(); translate(); }} aria-pressed={showEnglish}
              className="tap-press flex h-8 items-center gap-1.5 rounded-full px-2.5 text-[12.5px] font-medium text-[var(--imsg-ink)] hover:bg-[var(--imsg-stone)]">
              {translating ? <Loader2 className="size-3.5 animate-spin" /> : <Languages className="size-3.5" strokeWidth={1.8} />}
              {showEnglish ? "Hide English" : m.kind === "voice" ? "Translate transcript" : "Translate to English"}
            </button>
          </>
        )}
        {(canThread || canMention) && <span className="mx-0.5 h-5 w-px bg-black/10" aria-hidden />}
        {canThread && (
          <button type="button" onClick={(ev) => { ev.stopPropagation(); thread(); }} aria-label="Reply in thread" title="Reply in thread" className="grid size-8 place-items-center rounded-full text-[var(--imsg-ink)] hover:bg-[var(--imsg-stone)]">
            {busy ? <Loader2 className="size-4 animate-spin" /> : <MessageSquareReply className="size-4" strokeWidth={1.8} />}
          </button>
        )}
        {canMention && (
          <button type="button" onClick={(ev) => { ev.stopPropagation(); setOpen(false); onMention(); }} aria-label={`Mention ${m.sender.name}`} title={`Mention ${m.sender.name.split(" ")[0]}`} className="grid size-8 place-items-center rounded-full text-[var(--imsg-ink)] hover:bg-[var(--imsg-stone)]"><AtSign className="size-4" strokeWidth={1.8} /></button>
        )}
      </div>
    </div>
  );
}

/**
 * A file from a message, shown in place. A picture fills the screen on black; a PDF opens in the
 * app's own viewer. Download is there if someone wants it, never forced.
 */
export function AttachmentViewer({ file, onClose }: { file: Attachment; onClose: () => void }) {
  const src = `/messages/files/${file.id}`;
  const isImage = IMAGE.test(file.contentType);
  const isPdf = file.contentType === PDF;
  const [ready, setReady] = useState(false);
  const corner = "grid size-9 place-items-center rounded-full bg-black/55 text-white backdrop-blur-sm hover:bg-black/75";
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent showCloseButton={false} overlayClassName={isImage ? "bg-black/90" : "bg-black/55"}
        className={cx("block max-w-none gap-0 overflow-hidden p-0 ring-0 sm:max-w-none",
          isImage ? "grid h-[100dvh] w-screen place-items-center rounded-none bg-transparent shadow-none" : isPdf ? "h-[92vh] w-[min(96vw,1000px)] rounded-[18px] bg-[var(--imsg-stone)]" : "w-[min(92vw,420px)] rounded-[18px] bg-white")}>
        <DialogTitle className="sr-only">{file.fileName}</DialogTitle>
        <div className="absolute right-4 top-4 z-10 flex gap-2">
          <a href={src} download={file.fileName} aria-label={`Download ${file.fileName}`} title={`Download (${fileSize(file.sizeBytes)})`} className={corner}><Download className="size-4" /></a>
          <button type="button" onClick={onClose} aria-label="Close" className={corner}><X className="size-4" strokeWidth={2} /></button>
        </div>
        {isPdf && (
          <div className="relative flex size-full flex-col">
            <p className="shrink-0 truncate px-5 pb-2 pt-5 pr-28 text-[14px] font-medium text-[var(--imsg-ink)]">{file.fileName}</p>
            <div className="relative min-h-0 flex-1">
              {!ready && <div className="absolute inset-0 flex items-center justify-center gap-2 text-[14px] text-[var(--imsg-muted)]"><Loader2 className="size-4 animate-spin" aria-hidden /> Opening</div>}
              <PdfPages src={src} fit="width" onFirstPage={() => setReady(true)} />
            </div>
          </div>
        )}
        {isImage && (
          // eslint-disable-next-line @next/next/no-img-element -- private, auth-gated file
          <img src={src} alt={file.fileName} onClick={onClose} className="max-h-[92vh] max-w-[94vw] rounded-[12px] object-contain" />
        )}
        {!isPdf && !isImage && (
          <div className="flex flex-col items-center gap-3 px-6 pb-7 pt-12 text-center">
            <span className="grid size-14 place-items-center rounded-xl bg-[var(--imsg-stone)] text-[var(--imsg-ink)]"><FileText className="size-7" /></span>
            <p className="max-w-full truncate text-[15px] font-medium text-[var(--imsg-ink)]">{file.fileName}</p>
            <p className="text-[14px] text-[var(--imsg-muted)]">This kind of file cannot be shown here.</p>
            <a href={src} download={file.fileName} className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--imsg-blue)] px-4 text-[14px] font-medium text-white"><Download className="size-4" /> Download ({fileSize(file.sizeBytes)})</a>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
