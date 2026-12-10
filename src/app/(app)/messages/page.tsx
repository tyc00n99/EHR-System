import { clientChannelId } from "@/db/queries";
import type { Metadata } from "next";
import { canCreateChannels, listMessageContacts, visibleChannels, type Me } from "@/db/message-queries";
import { requireUser } from "@/lib/auth";
import { nowMs } from "@/lib/format";
import { loadInbox, loadView } from "./load";
import { Messenger } from "./messenger";
import type { ChatTarget } from "./target";
import type { OpenView } from "./view";

export const metadata: Metadata = { title: "Messages" };

/**
 * Messages, full screen (Dec 10, 2026, rebuilt as Apple Sequoia Messages). The URL is the state
 * and holds ids only: `?dm=<userId>`, `?channel=<id>` (a channel's own conversation) or
 * `?thread=<id>`, plus `?side=<threadId>` for a reply thread beside it and `?tab=unread`.
 * `?with=` (old name for `?dm=`) and `?person=` (a client's care team, from the client record)
 * still work.
 */
export default async function MessagesPage({ searchParams }: { searchParams: Promise<{ with?: string; dm?: string; thread?: string; channel?: string; person?: string; tab?: string; side?: string }> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const me: Me = { userId: user.id, role: user.role, abilities: user.abilities, staffId: user.staffId };

  if (sp.person && !sp.channel) {
    const id = await clientChannelId(sp.person);
    if (id) sp.channel = id;
  }
  const dm = sp.dm ?? sp.with;
  const target: ChatTarget | null = dm ? { kind: "dm", id: dm } : sp.thread ? { kind: "thread", id: sp.thread } : sp.channel ? { kind: "channel", id: sp.channel } : null;

  const inbox = await loadInbox(me, nowMs());
  const [contacts, channels, open] = await Promise.all([
    listMessageContacts(me),
    visibleChannels(me),
    target ? loadView(me, target).catch(() => null) : Promise.resolve(null as OpenView),
  ]);
  const side: OpenView = sp.side && open && sp.side !== sp.thread ? await loadView(me, { kind: "thread", id: sp.side }).catch(() => null) : null;

  return (
    <Messenger
      inbox={inbox}
      open={open}
      side={side}
      tab={sp.tab === "unread" ? "unread" : "all"}
      contacts={contacts}
      channels={channels}
      canCreateChannels={canCreateChannels(me)}
    />
  );
}
