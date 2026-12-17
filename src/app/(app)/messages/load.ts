import "server-only";
import {
  channelAudience, ensureChannelHome, ensureClientChannels, listDmMessages, listInbox, listMessageContacts, listPinKeys, listThreadMessages, messageById,
  teamTitle, threadFor, threadReads, type InboxRow, type Me, type MessageContact,
} from "@/db/message-queries";
import { getDb, schema } from "@/db";
import { and, eq, isNull } from "drizzle-orm";
import { hasAbility } from "@/lib/abilities";
import { transcriptionConfigured } from "@/lib/transcribe";
import { translationConfigured } from "@/lib/translate";
import type { ChatTarget } from "./target";
import type { Inbox, OpenView } from "./view";

/** The list, the pins and the counts, for the full screen and for the floating sheet alike. */
export async function loadInbox(me: Me, now: number): Promise<Inbox> {
  await ensureClientChannels(me.userId);
  const [rows, pinKeys] = await Promise.all([listInbox(me), listPinKeys(me.userId)]);
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const pins = pinKeys.map((k) => byKey.get(k) ?? null).filter((r): r is InboxRow => r !== null);
  // A pinned person you have never written to still gets a circle.
  for (const k of pinKeys) {
    if (byKey.has(k) || !k.startsWith("dm:")) continue;
    const c = (await listMessageContacts(me)).find((x) => `dm:${x.userId}` === k);
    if (c) pins.push({ key: k, target: { kind: "dm", id: c.userId }, title: c.name, initials: c.initials, language: c.language ?? null, team: false, personId: null, context: null, preview: "", lastAt: null, unread: 0 });
  }
  return {
    meId: me.userId, now, rows, pins,
    unread: rows.reduce((n, r) => n + r.unread, 0),
    serverVoice: transcriptionConfigured(),
    canTranslate: translationConfigured(),
    canSchedule: hasAbility(me.abilities, "schedule"),
    canSwap: Boolean(me.staffId),
  };
}

/** One open conversation, or null when `me` may not open it. */
export async function loadView(me: Me, target: ChatTarget): Promise<OpenView> {
  const pinsP = listPinKeys(me.userId);
  if (target.kind === "dm") {
    const [contacts, messages, pins, shift] = await Promise.all([listMessageContacts(me), listDmMessages(me.userId, target.id), pinsP, onShiftWith(target.id)]);
    let contact: MessageContact | undefined = contacts.find((c) => c.userId === target.id);
    if (!contact) {
      // A former colleague, or someone a caregiver may no longer start a chat with: readable only if you already talk.
      if (messages.length === 0) return null;
      contact = messages.find((m) => m.sender.userId === target.id)?.sender ?? { userId: target.id, name: "Former login", initials: "–", role: "dsp", title: null };
    }
    return { kind: "dm", target, contact, canReply: contacts.some((c) => c.userId === target.id), messages, meta: shift ?? roleLine(contact), pinned: pins.includes(`dm:${target.id}`) };
  }
  const threadId = target.kind === "channel" ? await ensureChannelHome(me, target.id) : target.id;
  if (!threadId) return null;
  const t = await threadFor(me, threadId);
  if (!t) return null;
  const home = t.title === "";
  const [msgs, audience, parent, reads, pins, meta] = await Promise.all([
    listThreadMessages(t.id, me.userId), channelAudience(t.channel.id), t.parentMessageId ? messageById(t.parentMessageId, me.userId) : null, threadReads(t.id, me.userId), pinsP,
    home ? channelMeta(t.channel.personId) : Promise.resolve(`In ${teamTitle(t.channel)}`),
  ]);
  return {
    kind: "thread",
    target: home ? { kind: "channel", id: t.channel.id } : { kind: "thread", id: t.id },
    thread: t,
    messages: parent ? [parent, ...msgs] : msgs,
    audience: audience.filter((p) => p.userId !== me.userId),
    reads,
    meta: meta ?? `${audience.length} ${audience.length === 1 ? "member" : "members"}`,
    pinned: pins.includes(`channel:${t.channel.id}`),
  };
}

/** "On shift w/ Hal Lindqvist" while the person is clocked in, else null. */
async function onShiftWith(userId: string): Promise<string | null> {
  const db = await getDb();
  const [row] = await db.select({ first: schema.people.firstName, last: schema.people.lastName })
    .from(schema.users)
    .innerJoin(schema.visits, and(eq(schema.visits.staffId, schema.users.staffId), eq(schema.visits.status, "in_progress"), isNull(schema.visits.clockOutAt)))
    .innerJoin(schema.people, eq(schema.visits.personId, schema.people.id))
    .where(eq(schema.users.id, userId)).limit(1);
  return row ? `On shift w/ ${row.first} ${row.last}`.trim() : null;
}

const roleLine = (c: MessageContact) => c.title ?? (c.role === "admin" ? "Administrator" : c.role === "supervisor" ? "Supervisor" : "Direct support");

/** "3 active members | CADI Waiver" for a care team; "12 members" for an agency channel. */
async function channelMeta(personId: string | null): Promise<string | null> {
  if (!personId) return null;
  const db = await getDb();
  const [[p], assigned] = await Promise.all([
    db.select({ waiver: schema.people.waiverProgram }).from(schema.people).where(eq(schema.people.id, personId)),
    db.select({ id: schema.assignments.id }).from(schema.assignments).where(and(eq(schema.assignments.personId, personId), eq(schema.assignments.active, true))),
  ]);
  const n = assigned.length;
  return `${n} active ${n === 1 ? "member" : "members"}${p?.waiver ? ` | ${p.waiver} Waiver` : ""}`;
}
