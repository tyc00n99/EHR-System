"use client";

/**
 * Messages, the full screen (Dec 10, 2026, Tycoon's "Step 2" design): Apple's Sequoia Messages
 * on EVVora's warm stone canvas. Three floating zones and no hairlines anywhere:
 *
 * 1. a frosted rail: "Messages" and compose, All | Unread, search, up to three pinned circles,
 *    then one borderless list of people, care teams, agency channels and named threads;
 * 2. the conversation on a white stage, Apple bubbles and the pill composer;
 * 3. the ⓘ Details sheet: the client and their care team, or the person, and shared files.
 *
 * The open conversation lives in the URL (`?dm=`, `?channel=`, `?thread=`, ids only, never a
 * name), so a link or a reload lands on the same place. The page re-reads itself every 20 seconds
 * while visible.
 *
 * Switching is instant (Dec 17, 2026): picking a conversation changes the URL in place
 * (`history.pushState`, no page render) and shows it from the browser's memory
 * (`pane-cache.ts`), re-reading it in the background. The list warms each row on hover and the
 * first few on load, so even a first open rarely waits.
 */
import { Hash, ListTree, MessageCircle, PenLine, Search, X } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { cx } from "@/components/kit";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { ChannelInfo, InboxRow, MessageContact } from "@/db/message-queries";
import { AttachmentViewer, type Attachment } from "./bubbles";
import { ConversationPane } from "./conversation";
import { DetailsSheet } from "./details";
import { ChannelDialog, NewMessageDialog, NewThreadDialog } from "./dialogs";
import { InboxList, matchesRow, PinnedCircles } from "./inbox-list";
import { cachedView, loadPane, paneVersion, seedView, subscribePanes, warmPane } from "./pane-cache";
import { targetKey, type ChatTarget } from "./target";
import type { Inbox, OpenView } from "./view";

type Dialog = { kind: "dm" } | { kind: "thread"; channelId?: string } | { kind: "channel"; channel?: ChannelInfo } | null;

export function Messenger({ inbox, open: served, side, contacts, channels, canCreateChannels }: {
  inbox: Inbox;
  open: OpenView;
  side: OpenView;
  tab?: "all" | "unread";
  contacts: MessageContact[];
  channels: ChannelInfo[];
  canCreateChannels: boolean;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const [q, setQ] = useState("");
  const [dialog, setDialog] = useState<Dialog>(null);
  const [newOpen, setNewOpen] = useState(false);
  // Details: open by default beside the conversation on a wide screen; on a phone it covers it.
  const [info, setInfo] = useState(true);
  const [infoPhone, setInfoPhone] = useState(false);
  const [viewing, setViewing] = useState<Attachment | null>(null);
  // When I opened each conversation here, so its unread dot clears before the next refresh.
  const [readAt, setReadAt] = useState<Record<string, string>>({});
  const panes = useSyncExternalStore(subscribePanes, paneVersion, () => 0);

  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === "visible") router.refresh(); }, 20000);
    return () => clearInterval(t);
  }, [router]);

  // What the server rendered goes into memory, so going back to it is instant too.
  useEffect(() => { seedView(served, inbox.now); }, [served, inbox.now]);

  // Warm the first conversations in the list once the screen is idle, one after another.
  useEffect(() => {
    const first = inbox.rows.slice(0, 8).map((r) => r.target);
    let cancelled = false;
    const run = async () => { for (const t of first) { if (cancelled) return; warmPane(t); await new Promise((r) => setTimeout(r, 150)); } };
    const id = setTimeout(() => void run(), 400);
    return () => { cancelled = true; clearTimeout(id); };
  }, [inbox.rows]);

  // The open conversation is whatever the URL names; the newest copy of it wins.
  const urlTarget = targetFromParams(params);
  const current: ChatTarget | null = urlTarget ?? (params.get("person") && served ? served.target : null);
  const activeKey = current ? targetKey(current) : null;
  const cached = activeKey ? cachedView(activeKey, panes) : undefined;
  const servedHere = served && activeKey && (targetKey(served.target) === activeKey || (current?.kind === "thread" && served.kind === "thread" && served.thread.id === current.id)) ? served : null;
  const open: OpenView = cached && (!servedHere || cached.at > inbox.now) ? cached.view : servedHere ?? cached?.view ?? null;
  const loading = Boolean(current) && !open && !cached;
  const tab: "all" | "unread" = params.get("tab") === "unread" ? "unread" : "all";

  const href = (next: Record<string, string | null>) => {
    const p = new URLSearchParams(params.toString());
    for (const k of ["with", "person"]) p.delete(k);
    for (const [k, v] of Object.entries(next)) { if (v === null) p.delete(k); else p.set(k, v); }
    const s = p.toString();
    return s ? `/messages?${s}` : "/messages";
  };
  // Switch in place: no page render, the conversation comes from memory and is re-read behind it.
  const go = (t: ChatTarget) => {
    window.history.pushState(null, "", href({ dm: null, channel: null, thread: null, side: null, [t.kind]: t.id }));
    setReadAt((m) => ({ ...m, [targetKey(t)]: new Date().toISOString() }));
    void loadPane(t);
  };
  const back = () => window.history.pushState(null, "", href({ dm: null, channel: null, thread: null, side: null }));
  // A reply thread opens beside the conversation where there is room, and in its place where there is not.
  const openThread = (t: ChatTarget) => {
    if (t.kind === "thread" && open && window.matchMedia("(min-width: 1280px)").matches) router.push(href({ side: t.id }));
    else go(t);
  };
  const seen = inbox.rows.map((r) => (r.unread > 0 && readAt[r.key] && (r.lastAt ?? "") <= readAt[r.key] ? { ...r, unread: 0 } : r));
  const unreadCount = seen.filter((r) => r.unread > 0).length;
  const rows = seen.filter((r) => (tab === "unread" ? r.unread > 0 || r.key === activeKey : true) && matchesRow(r, q));
  const pick = (r: InboxRow) => go(r.target);

  function toggleInfo() {
    if (window.matchMedia("(min-width: 1024px)").matches) setInfo((v) => !v);
    else setInfoPhone((v) => !v);
  }

  const card = "imsg-card flex min-h-0 flex-col overflow-hidden";
  return (
    <div data-full-bleed className="-mx-4 -mb-28 -mt-5 flex min-h-0 flex-1 gap-3 bg-[var(--imsg-stone)] p-2.5 md:-mx-8 md:-mt-6 md:gap-4 pb-[92px] md:p-4 md:pb-[88px]">
      {/* ---------------- 1. the rail ---------------- */}
      <aside className={cx("min-h-0 w-full flex-col rounded-[18px] bg-white/85 shadow-[0_1px_3px_rgba(15,23,42,0.04)] backdrop-blur-md md:w-[292px] md:shrink-0", current ? "hidden md:flex" : "flex")}>
        <div className="flex items-center justify-between px-5 pb-3 pt-5">
          <h1 className="!text-[20px] !leading-tight font-bold tracking-[-0.01em] text-[var(--imsg-ink)]">Messages</h1>
          <Popover open={newOpen} onOpenChange={setNewOpen}>
            <PopoverTrigger render={<button aria-label="New message" title="New message" className="grid size-8 place-items-center rounded-full bg-[var(--imsg-stone)] text-[var(--imsg-ink)] hover:bg-[var(--imsg-in)]" />}>
              <PenLine className="size-4" />
            </PopoverTrigger>
            <PopoverContent align="end" className="w-[260px] rounded-[14px] p-1.5">
              <NewOption icon={<MessageCircle className="size-4" />} title="New message" note="Write to one person" onClick={() => { setNewOpen(false); setDialog({ kind: "dm" }); }} />
              {channels.length > 0 && <NewOption icon={<ListTree className="size-4" />} title="New thread" note="A topic in a care team or channel" onClick={() => { setNewOpen(false); setDialog({ kind: "thread", channelId: open?.kind === "thread" ? open.thread.channel.id : undefined }); }} />}
              {canCreateChannels && <NewOption icon={<Hash className="size-4" />} title="New channel" note="For the agency, like All Staff" onClick={() => { setNewOpen(false); setDialog({ kind: "channel" }); }} />}
            </PopoverContent>
          </Popover>
        </div>
        <div className="px-4">
          <div role="tablist" aria-label="Show" className="grid grid-cols-2 rounded-[10px] bg-[var(--imsg-stone)] p-[3px]">
            {(["all", "unread"] as const).map((t) => (
              <button key={t} role="tab" aria-selected={tab === t} type="button" onClick={() => window.history.pushState(null, "", href({ tab: t === "all" ? null : "unread" }))}
                className={cx("h-7 rounded-[8px] text-[13px] font-medium", tab === t ? "bg-white text-[var(--imsg-ink)] shadow-[0_1px_2px_rgba(15,23,42,0.08)]" : "text-[var(--imsg-muted)] hover:text-[var(--imsg-ink)]")}>
                {t === "all" ? "All" : `Unread (${unreadCount})`}
              </button>
            ))}
          </div>
          <label className="relative mt-2.5 block">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-[15px] -translate-y-1/2 text-[var(--imsg-muted)]" />
            <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") setQ(""); }} placeholder="Search" aria-label="Search conversations"
              className="own-focus h-8 w-full rounded-[10px] bg-[var(--imsg-stone)] pl-9 pr-8 text-[13.5px] text-[var(--imsg-ink)] outline-none placeholder:text-[var(--imsg-muted)] focus:bg-[var(--imsg-in)]" />
            {q && <button type="button" aria-label="Clear search" onClick={() => setQ("")} className="absolute right-1.5 top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded-full text-[var(--imsg-muted)] hover:bg-black/5"><X className="size-3.5" /></button>}
          </label>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3 pt-3">
          {!q && <PinnedCircles pins={inbox.pins} activeKey={activeKey} onPick={pick} />}
          <InboxList rows={rows} now={inbox.now} activeKey={activeKey} onPick={pick} onWarm={(r) => warmPane(r.target)} empty={q ? "Nothing matches." : tab === "unread" ? "You are all caught up." : "No conversations yet. Press ✎ to start one."} />
        </div>
      </aside>

      {/* ---------------- 2. the conversation ---------------- */}
      <section className={cx(card, "min-w-0 flex-1", current ? "flex" : "hidden md:flex")}>
        {loading ? (
          <PaneLoading row={inbox.rows.find((r) => r.key === activeKey) ?? null} onBack={back} />
        ) : open ? (
          <ConversationPane key={targetKey(open.target)} view={open} meId={inbox.meId} now={inbox.now}
            canSchedule={inbox.canSchedule} canSwap={inbox.canSwap} serverVoice={inbox.serverVoice} canTranslate={inbox.canTranslate}
            infoOpen={info} onToggleInfo={toggleInfo} onOpen={openThread}
            onBack={back}
            onChannelSettings={(c) => setDialog({ kind: "channel", channel: c })}
            onNewThread={(channelId) => setDialog({ kind: "thread", channelId })} />
        ) : (
          <div className="grid flex-1 place-items-center p-8 text-center">
            <div>
              <span className="mx-auto grid size-14 place-items-center rounded-full bg-[var(--imsg-sky)] text-[var(--imsg-blue)]"><MessageCircle className="size-7" /></span>
              <p className="mt-3 text-[16px] font-semibold text-[var(--imsg-ink)]">Pick a conversation</p>
              <p className="mt-0.5 text-[13.5px] text-[var(--imsg-muted)]">Or press ✎ to start one.</p>
            </div>
          </div>
        )}
      </section>

      {/* A reply thread, beside the conversation on a wide screen. */}
      {side && open && params.get("side") === side.target.id && (
        <aside className={cx(card, "hidden w-[380px] shrink-0 xl:flex")}>
          <ConversationPane key={`side:${targetKey(side.target)}`} variant="side" view={side} meId={inbox.meId} now={inbox.now}
            canSchedule={inbox.canSchedule} canSwap={false} serverVoice={inbox.serverVoice} canTranslate={inbox.canTranslate} onOpen={go}
            onClose={() => router.push(href({ side: null }))} />
        </aside>
      )}

      {/* ---------------- 3. ⓘ Details ---------------- */}
      {open && info && (
        <aside className={cx(card, "hidden w-[288px] shrink-0 lg:flex")}>
          <DetailsSheet target={open.target} version={String(open.messages.length)} onClose={() => setInfo(false)} onView={setViewing} onMessage={(id) => go({ kind: "dm", id })} />
        </aside>
      )}
      {open && infoPhone && (
        <div className="fixed inset-0 z-50 flex flex-col bg-white lg:hidden">
          <DetailsSheet target={open.target} version={String(open.messages.length)} onClose={() => setInfoPhone(false)} onView={setViewing} onMessage={(id) => { setInfoPhone(false); go({ kind: "dm", id }); }} />
        </div>
      )}
      {viewing && <AttachmentViewer file={viewing} onClose={() => setViewing(null)} />}

      {dialog?.kind === "dm" && <NewMessageDialog contacts={contacts} onClose={() => setDialog(null)} onPick={(id) => { setDialog(null); go({ kind: "dm", id }); }} />}
      {dialog?.kind === "thread" && <NewThreadDialog channels={channels} channelId={dialog.channelId} onClose={() => setDialog(null)} onCreated={(id) => { setDialog(null); go({ kind: "thread", id }); }} />}
      {dialog?.kind === "channel" && <ChannelDialog channel={dialog.channel} contacts={contacts} meId={inbox.meId} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); router.refresh(); }} />}
    </div>
  );
}

function targetFromParams(p: URLSearchParams): ChatTarget | null {
  const dm = p.get("dm") ?? p.get("with");
  if (dm) return { kind: "dm", id: dm };
  const thread = p.get("thread");
  if (thread) return { kind: "thread", id: thread };
  const channel = p.get("channel");
  return channel ? { kind: "channel", id: channel } : null;
}

/** The first time a conversation is opened and nothing is in memory yet: its name, and a quiet wait. */
function PaneLoading({ row, onBack }: { row: InboxRow | null; onBack: () => void }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col" aria-busy="true">
      <header className="flex shrink-0 items-center gap-3 px-6 pb-3 pt-5">
        <button type="button" onClick={onBack} aria-label="Back to conversations" className="grid size-8 place-items-center rounded-full bg-[var(--imsg-stone)] md:hidden">‹</button>
        <span className="size-9 shrink-0 rounded-full bg-[var(--imsg-stone)]" />
        <span className="truncate text-[15px] font-semibold text-[var(--imsg-ink)]">{row?.title ?? ""}</span>
      </header>
      <div className="flex-1 space-y-3 px-6 pt-6">
        {[56, 72, 40].map((w, i) => <div key={i} className={cx("h-9 animate-pulse rounded-[18px] bg-[var(--imsg-stone)]", i === 1 && "ml-auto")} style={{ width: `${w}%` }} />)}
      </div>
    </div>
  );
}

function NewOption({ icon, title, note, onClick }: { icon: React.ReactNode; title: string; note: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex w-full items-start gap-2.5 rounded-[10px] px-2.5 py-2 text-left hover:bg-[var(--imsg-stone)]">
      <span className="mt-0.5 text-[var(--imsg-blue)]">{icon}</span>
      <span><span className="block text-[14px] font-semibold text-[var(--imsg-ink)]">{title}</span><span className="block text-[12.5px] text-[var(--imsg-muted)]">{note}</span></span>
    </button>
  );
}
