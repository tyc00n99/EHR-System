"use client";

/**
 * Step 1 of Messages (Dec 10, 2026, Tycoon's "Continuity" design): a floating sheet over any
 * screen, so staff read and reply without leaving EVV, Billing, Notes or the assistant. The list
 * on the left (search, unread first, ✎ to start one), the conversation on the right with ⤢ to
 * open it full screen in Messages and ✕ (or Esc) to close. On a phone it is a drawer that takes
 * the screen, one side at a time. Nothing about the conversation goes in the URL.
 */
import { Loader2, PenLine, Search, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { cx } from "@/components/kit";
import type { InboxRow, MessageContact } from "@/db/message-queries";
import { ConversationPane } from "./conversation";
import { NewMessageDialog } from "./dialogs";
import { InboxList, matchesRow, unreadFirst } from "./inbox-list";
import { ChatRefreshContext } from "./refresh";
import { cachedInbox, cachedView, loadInbox, loadPane, paneVersion, subscribePanes, warmPane } from "./pane-cache";
import { sheetContacts } from "./sheet-actions";
import { targetKey, type ChatTarget } from "./target";
import type { Inbox, OpenView } from "./view";

export function ContinuitySheet({ onClose, side = "right" }: { onClose: () => void; side?: "left" | "right" }) {
  const router = useRouter();
  // Everything read comes from the shared pane cache (Dec 17, 2026): plain GETs that run side by
  // side, remembered for the session, so reopening the sheet or a conversation is instant.
  const panes = useSyncExternalStore(subscribePanes, paneVersion, () => -1);
  const inbox = cachedInbox(panes);
  const [target, setTarget] = useState<ChatTarget | null>(null);
  const [settled, setSettled] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [contacts, setContacts] = useState<MessageContact[] | null>(null);
  const targetRef = useRef<ChatTarget | null>(null);
  useEffect(() => { targetRef.current = target; });
  const root = useRef<HTMLDivElement>(null);
  const lastUnread = useRef<number | null>(null);
  const activeKey = target ? targetKey(target) : null;
  const view: OpenView = activeKey ? cachedView(activeKey, panes)?.view ?? null : null;
  const loadingView = !!activeKey && !view && settled !== activeKey;

  const reload = useCallback(async () => {
    const t = targetRef.current;
    const [ib] = await Promise.all([loadInbox(), t ? loadPane(t) : Promise.resolve()]);
    // Re-render the page only when the pill's count actually moved.
    if (ib && lastUnread.current !== null && ib.unread !== lastUnread.current) router.refresh();
    if (ib) lastUnread.current = ib.unread;
  }, [router]);

  function open(t: ChatTarget) {
    setTarget(t);
    targetRef.current = t;
    const key = targetKey(t);
    void loadPane(t).then(() => setSettled(key));
  }

  // First open: the list, then the first unread conversation (or the newest) on a wide screen.
  useEffect(() => {
    let live = true;
    const pick = (ib: Inbox | null) => {
      if (!live || !ib || targetRef.current) return;
      lastUnread.current = ib.unread;
      if (window.matchMedia("(min-width: 768px)").matches) {
        const first = unreadFirst(ib.rows).find((r) => r.lastAt) ?? null;
        if (first) open(first.target);
      }
    };
    pick(cachedInbox(0));
    void loadInbox().then(pick);
    return () => { live = false; };
  }, []);

  // Warm the first few conversations so the first clicks are instant.
  useEffect(() => {
    if (!inbox) return;
    const t = setTimeout(() => { for (const r of unreadFirst(inbox.rows).slice(0, 6)) warmPane(r.target); }, 300);
    return () => clearTimeout(t);
  }, [inbox]);

  // While open, look for new messages every 15 seconds.
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === "visible") void reload(); }, 15000);
    return () => clearInterval(t);
  }, [reload]);

  // Esc closes the sheet, unless something inside it (a menu, a viewer) took it first.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented && !document.querySelector("[role=dialog][data-open]")) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  function expand() {
    const t = targetRef.current;
    onClose();
    router.push(t ? `/messages?${t.kind}=${t.id}` : "/messages");
  }

  const rows = inbox ? unreadFirst(inbox.rows).filter((r) => matchesRow(r, q)) : [];
  const roundBtn = "grid size-8 shrink-0 place-items-center rounded-full bg-[var(--imsg-stone)] text-[var(--imsg-ink)] hover:bg-[var(--imsg-in)]";

  return (
    <ChatRefreshContext.Provider value={() => void reload()}>
      <div ref={root} role="dialog" aria-label="Messages" aria-modal="false"
        className={cx(
          "imsg-sheet imsg-sheet-in fixed z-50 flex overflow-hidden bg-white",
          "inset-x-0 bottom-0 top-[56px] rounded-t-[24px]",
          side === "right" ? "md:right-6" : "md:left-[26px]",
          "md:inset-auto md:bottom-[84px] md:top-auto md:h-[min(676px,calc(100vh-150px))] md:w-[min(900px,calc(100vw-52px))] md:rounded-[24px]",
        )}>
        {/* the list */}
        <aside className={cx("min-h-0 w-full flex-col bg-[var(--imsg-rail)] md:flex md:w-[274px] md:shrink-0", target ? "hidden" : "flex")}>
          <div className="flex items-center justify-between gap-2 px-4 pb-2.5 pt-4">
            <div className="text-[17px] font-bold text-[var(--imsg-ink)]">Messages</div>
            <div className="flex gap-1.5">
              <button type="button" onClick={() => { void sheetContacts().then(setContacts); }} aria-label="New message" title="New message" className={roundBtn}><PenLine className="size-4" /></button>
              <button type="button" onClick={onClose} aria-label="Close Messages" className={cx(roundBtn, "md:hidden")}><X className="size-4" /></button>
            </div>
          </div>
          <label className="relative mx-3 mb-2 block">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-[15px] -translate-y-1/2 text-[var(--imsg-muted)]" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label="Search conversations"
              className="own-focus h-8 w-full rounded-[10px] bg-[var(--imsg-in)] pl-9 pr-3 text-[13.5px] text-[var(--imsg-ink)] outline-none placeholder:text-[var(--imsg-muted)]" />
          </label>
          <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-3">
            {inbox
              ? <InboxList compact rows={rows} now={inbox.now} activeKey={activeKey} onPick={(r: InboxRow) => open(r.target)} onWarm={(r: InboxRow) => warmPane(r.target)} empty={q ? "Nothing matches." : "No conversations yet."} />
              : <p className="flex items-center justify-center gap-2 py-10 text-[13px] text-[var(--imsg-muted)]"><Loader2 className="size-4 animate-spin" /> Loading</p>}
          </div>
        </aside>

        {/* the conversation */}
        <section className={cx("min-h-0 min-w-0 flex-1 flex-col bg-white", target ? "flex" : "hidden md:flex")}>
          {view && inbox ? (
            <ConversationPane key={targetKey(view.target)} variant="sheet" view={view} meId={inbox.meId} now={inbox.now}
              canSchedule={inbox.canSchedule} canSwap={inbox.canSwap} serverVoice={inbox.serverVoice} canTranslate={inbox.canTranslate}
              onOpen={open} onBack={() => setTarget(null)} onExpand={expand} onClose={onClose} />
          ) : (
            <div className="relative grid flex-1 place-items-center p-8 text-center">
              <div className="absolute right-4 top-4 flex gap-1.5">
                <button type="button" onClick={expand} aria-label="Open in Messages" className={roundBtn}><span className="text-[13px]">⤢</span></button>
                <button type="button" onClick={onClose} aria-label="Close" className={roundBtn}><X className="size-4" /></button>
              </div>
              {loadingView
                ? <Loader2 className="size-5 animate-spin text-[var(--imsg-muted)]" />
                : <p className="text-[14px] text-[var(--imsg-muted)]">{target ? "That conversation is not open to you." : "Pick a conversation."}</p>}
            </div>
          )}
        </section>
      </div>
      {contacts && <NewMessageDialog contacts={contacts} onClose={() => setContacts(null)} onPick={(id) => { setContacts(null); open({ kind: "dm", id }); }} />}
    </ChatRefreshContext.Provider>
  );
}
