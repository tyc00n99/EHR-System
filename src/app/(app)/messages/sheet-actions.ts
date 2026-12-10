"use server";

/**
 * What the floating Messages sheet reads (Dec 10, 2026). The sheet lives on every screen, so it
 * cannot take its data from a page render; it asks these instead. Each one is the signed-in
 * person's own view, through the same checks the Messages page uses. Ids travel in the request
 * body, never in a URL.
 */
import { conversationDetails, listMessageContacts, type ConversationDetails, type MessageContact } from "@/db/message-queries";
import { requireUser, type CurrentUser } from "@/lib/auth";
import { nowMs } from "@/lib/format";
import { loadInbox, loadView } from "./load";
import { readTarget } from "./target";
import type { Inbox, OpenView } from "./view";

const meOf = (u: CurrentUser) => ({ userId: u.id, role: u.role, abilities: u.abilities, staffId: u.staffId });

export async function sheetInbox(): Promise<Inbox> {
  const user = await requireUser();
  return loadInbox(meOf(user), nowMs());
}

export async function sheetConversation(target: unknown): Promise<OpenView> {
  const user = await requireUser();
  const t = readTarget(target);
  return t ? loadView(meOf(user), t) : null;
}

export async function sheetDetails(target: unknown): Promise<ConversationDetails | null> {
  const user = await requireUser();
  const t = readTarget(target);
  return t ? conversationDetails(meOf(user), t) : null;
}

/** Who the ✎ button may start a conversation with. */
export async function sheetContacts(): Promise<MessageContact[]> {
  const user = await requireUser();
  return listMessageContacts(meOf(user));
}
