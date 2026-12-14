"use client";

/**
 * One open conversation (Dec 10, 2026): a clean header, the Apple bubble feed and the pill
 * composer, used three ways. "main" is the centre of the full Messages screen, "sheet" is the
 * right side of the floating Continuity sheet (with expand and close in the corner) and "side" is
 * a reply thread open beside the conversation. Drop files anywhere on it to attach them.
 */
import { ArrowLeft, Info, ListTree, Maximize2, MoreHorizontal, Pin, Repeat2, X } from "lucide-react";
import { useEffect, useRef, useState, type DragEvent } from "react";
import { toast } from "sonner";
import { cx } from "@/components/kit";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { ChannelInfo, MessageContact } from "@/db/message-queries";
import { markChatThreadRead, markThreadRead, renameThread, togglePin } from "./actions";
import { AttachmentViewer, MessageFeed, type Attachment } from "./bubbles";
import { Face, isChannelHome } from "./chat-bits";
import { Composer, type ComposerApi } from "./composer";
import { LanguageBadge } from "./inbox-list";
import { dictationLanguage } from "@/lib/languages";
import { useChatRefresh } from "./refresh";
import type { ChatTarget } from "./target";
import type { OpenView } from "./view";

const ZONE = "America/Chicago";
const time = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: ZONE, hour: "numeric", minute: "2-digit" }).format(new Date(iso));

const initialsOf = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");

export function ConversationPane({ view, meId, now, variant = "main", canSchedule, canSwap, serverVoice, canTranslate = false, infoOpen, onToggleInfo, onOpen, onBack, onClose, onExpand, onChannelSettings, onNewThread }: {
  view: NonNullable<OpenView>;
  meId: string;
  now: number;
  variant?: "main" | "sheet" | "side";
  canSchedule: boolean;
  canSwap: boolean;
  serverVoice: boolean;
  canTranslate?: boolean;
  infoOpen?: boolean;
  onToggleInfo?: () => void;
  onOpen: (t: ChatTarget) => void;
  /** Phones: back to the list. */
  onBack?: () => void;
  onClose?: () => void;
  onExpand?: () => void;
  onChannelSettings?: (c: ChannelInfo) => void;
  onNewThread?: (channelId: string) => void;
}) {
  const refresh = useChatRefresh();
  const scroller = useRef<HTMLDivElement>(null);
  const composer = useRef<ComposerApi | null>(null);
  const depth = useRef(0);
  const [viewing, setViewing] = useState<Attachment | null>(null);
  const [dragging, setDragging] = useState(false);
  const msgs = view.messages;
  const lastId = msgs.length ? msgs[msgs.length - 1].id : null;
  const targetId = view.kind === "dm" ? view.contact.userId : view.thread.id;
  const compact = variant !== "main";

  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lastId]);

  // Opening a conversation marks it read; the badge on the pill follows.
  useEffect(() => {
    const p = view.kind === "dm" ? markThreadRead(targetId) : markChatThreadRead(targetId);
    void p.then(() => { if (variant === "sheet") refresh(); });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per conversation and per new message
  }, [view.kind, targetId, lastId]);

  const audience: MessageContact[] = view.kind === "dm" ? [view.contact] : view.audience;
  const home = view.kind === "thread" && isChannelHome(view.thread.title);
  const parentId = view.kind === "thread" ? view.thread.parentMessageId : null;
  const me = msgs.find((m) => m.sender.userId === meId)?.sender.name;
  const channel = view.kind === "thread" ? view.thread.channel : null;
  const title = view.kind === "dm" ? view.contact.name : home ? (channel!.personId ? `${channel!.name} Care Team` : channel!.name) : view.thread.title;

  // The receipt under my last message.
  const lastMine = [...msgs].reverse().find((m) => m.sender.userId === meId);
  let readNote: string | null = null;
  if (lastMine && lastMine.id === lastId) {
    if (view.kind === "dm") readNote = lastMine.readAt ? `Read ${time(lastMine.readAt)}` : "Delivered";
    else {
      const readers = view.reads.filter((r) => r.at >= lastMine.at).map((r) => r.name.split(" ")[0]);
      readNote = readers.length ? `Read by ${readers.slice(0, 3).join(", ")}${readers.length > 3 ? ` and ${readers.length - 3} more` : ""}` : "Delivered";
    }
  }

  const pinKind = view.kind === "dm" ? "dm" : "channel";
  const pinId = view.kind === "dm" ? view.contact.userId : view.thread.channel.id;
  async function pin() {
    const r = await togglePin(pinKind, pinId);
    if ("error" in r) toast.error(r.error); else { toast.success(r.pinned ? "Pinned to the top." : "Unpinned."); refresh(); }
  }
  function rename() {
    if (view.kind !== "thread") return;
    const name = window.prompt("Rename this thread", view.thread.title);
    if (!name || name.trim() === view.thread.title) return;
    void renameThread(view.thread.id, name).then((r) => { if ("error" in r) toast.error(r.error); else refresh(); });
  }

  const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer.types).includes("Files");
  const canWrite = !(view.kind === "dm" && !view.canReply);
  const roundBtn = "grid size-8 shrink-0 place-items-center rounded-full bg-[var(--imsg-stone)] text-[var(--imsg-ink)] hover:bg-[var(--imsg-in)]";

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col"
      onDragEnter={(e) => { if (!canWrite || !hasFiles(e)) return; e.preventDefault(); depth.current += 1; setDragging(true); }}
      onDragOver={(e) => { if (canWrite && hasFiles(e)) e.preventDefault(); }}
      onDragLeave={() => { depth.current = Math.max(0, depth.current - 1); if (depth.current === 0) setDragging(false); }}
      onDrop={(e) => { if (!canWrite || !hasFiles(e)) return; e.preventDefault(); depth.current = 0; setDragging(false); composer.current?.attach(Array.from(e.dataTransfer.files)); }}>
      <header className={cx("flex shrink-0 items-center gap-3", compact ? "px-5 pb-2 pt-4" : "px-6 pb-3 pt-5")}>
        {onBack && <button type="button" onClick={onBack} aria-label="Back to conversations" className={cx(roundBtn, variant === "main" && "md:hidden")}><ArrowLeft className="size-4" /></button>}
        {variant === "side"
          ? <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--imsg-sky)] text-[var(--imsg-blue)]"><ListTree className="size-[18px]" /></span>
          : <Face initials={view.kind === "dm" ? view.contact.initials : initialsOf(channel!.name)} size={36} />}
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-[15px] font-semibold leading-tight text-[var(--imsg-ink)]">{title}</span>
            {view.kind === "dm" && view.contact.language && (
              <span title={`Prefers ${dictationLanguage(view.contact.language).englishName}`}><LanguageBadge code={view.contact.language} /></span>
            )}
          </div>
          <p className="truncate text-[12px] text-[var(--imsg-muted)]">{view.meta}</p>
        </div>
        {variant === "main" && canSwap && canWrite && (
          <button type="button" onClick={() => composer.current?.swap()} aria-label="Ask to swap a shift" title="Shift swap" className={roundBtn}><Repeat2 className="size-4" /></button>
        )}
        {view.kind === "thread" && variant !== "side" && (
          <DropdownMenu>
            <DropdownMenuTrigger render={<button aria-label="Conversation options" className={roundBtn} />}><MoreHorizontal className="size-4" /></DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuGroup>
                <DropdownMenuItem onClick={() => void pin()}><Pin className="size-4" /> {view.pinned ? "Unpin" : "Pin to the top"}</DropdownMenuItem>
                {onNewThread && <DropdownMenuItem onClick={() => onNewThread(view.thread.channel.id)}><ListTree className="size-4" /> New thread here</DropdownMenuItem>}
                {!home && <DropdownMenuItem onClick={rename}>Rename thread</DropdownMenuItem>}
                {view.thread.channel.canManage && onChannelSettings && <DropdownMenuItem onClick={() => onChannelSettings(view.thread.channel)}>Channel settings</DropdownMenuItem>}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {view.kind === "dm" && variant !== "side" && (
          <button type="button" onClick={() => void pin()} aria-label={view.pinned ? "Unpin" : "Pin to the top"} title={view.pinned ? "Unpin" : "Pin to the top"}
            className={cx(roundBtn, view.pinned && "bg-[var(--imsg-sky)] text-[var(--imsg-blue)]")}><Pin className="size-4" /></button>
        )}
        {onToggleInfo && (
          <button type="button" onClick={onToggleInfo} aria-label="Details" aria-pressed={infoOpen} title="Details"
            className={cx(roundBtn, infoOpen && "bg-[var(--imsg-sky)] text-[var(--imsg-blue)]")}><Info className="size-4" /></button>
        )}
        {onExpand && <button type="button" onClick={onExpand} aria-label="Open in Messages" title="Open in Messages" className={roundBtn}><Maximize2 className="size-3.5" /></button>}
        {onClose && <button type="button" onClick={onClose} aria-label="Close" title="Close (Esc)" className={roundBtn}><X className="size-4" /></button>}
      </header>

      <div ref={scroller} data-scroller className={cx("min-h-0 flex-1 overflow-y-auto pb-2", compact ? "px-5" : "px-6")}>
        {msgs.length === 0
          ? <p className="py-12 text-center text-[14px] text-[var(--imsg-muted)]">{home ? "Nobody has written here yet." : "No messages yet. Say hello."}</p>
          : <MessageFeed messages={msgs} meId={meId} meName={me} now={now} group={view.kind === "thread"} compact={compact} canSchedule={canSchedule}
              canThread={home && variant !== "side"} parentId={parentId} readNote={readNote} audience={audience}
              onView={setViewing} onMention={(p) => composer.current?.mention(p)} onOpenThread={(id) => onOpen({ kind: "thread", id })} />}
      </div>

      {canWrite
        ? <Composer api={composer} compact={compact} serverVoice={serverVoice}
            canTranslate={canTranslate && variant !== "side"} defaultLang={view.kind === "dm" ? view.contact.language ?? null : null}
            to={view.kind === "dm" ? view.contact.userId : null}
            thread={view.kind === "thread" ? view.thread.id : null}
            personId={view.kind === "thread" ? view.thread.channel.personId : null}
            audience={audience}
            canSwap={canSwap && variant !== "side"}
            placeholder={variant === "side" ? "Reply in thread" : `Message ${view.kind === "dm" ? view.contact.name.split(" ")[0] : (/ Care Team$/.test(title) ? `${title.split(" ")[0]}'s care team` : title)}`}
            onNewThread={view.kind === "thread" && onNewThread ? () => onNewThread(view.thread.channel.id) : undefined} />
        : <p className="mx-5 mb-5 shrink-0 rounded-[14px] bg-[var(--imsg-stone)] px-4 py-3 text-[14px] text-[var(--imsg-muted)]">This login is no longer active, so replies are closed.</p>}

      {dragging && (
        <div className="pointer-events-none absolute inset-2 z-40 grid place-items-center rounded-[16px] bg-white/70 backdrop-blur-md">
          <div className="rounded-[16px] bg-[var(--imsg-sky)] px-6 py-4 text-center">
            <p className="text-[15px] font-semibold text-[var(--imsg-blue)]">Drop to attach</p>
            <p className="mt-0.5 text-[12.5px] text-[var(--imsg-muted)]">PDFs and pictures, up to 10 MB each</p>
          </div>
        </div>
      )}
      {viewing && <AttachmentViewer file={viewing} onClose={() => setViewing(null)} />}
    </div>
  );
}
