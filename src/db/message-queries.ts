import "server-only";
import { and, asc, desc, eq, gt, gte, inArray, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";
import { abilitiesFor } from "@/lib/auth";
import { fromLocalInput, toLocalInput } from "@/lib/format";
import { hasAbility } from "@/lib/abilities";
import { labelForCode } from "@/lib/hcpcs";
import { shortService } from "@/lib/short-service";
import { audited } from "./audited";
import { getDb, schema } from "./index";

const { messages, users, staff, people, assignments, shifts, visits, chatChannels, chatChannelMembers, chatThreads, chatReads, chatPins, messageMentions, messageAttachments, messageReactions, shiftSwaps } = schema;

/** A user someone can message, with the name the roster knows them by. */
export interface MessageContact {
  userId: string;
  name: string;
  initials: string;
  role: "admin" | "supervisor" | "dsp";
  title: string | null;
  /** The language the person chose on their staff record (src/lib/languages.ts); null for English or no record. */
  language?: string | null;
}

function contactRow(u: { id: string; role: "admin" | "supervisor" | "dsp" }, s: { firstName: string; lastName: string; title: string | null; language?: string | null } | null, email: string): MessageContact {
  const name = s ? `${s.firstName} ${s.lastName}`.trim() : email;
  const initials = s ? `${s.firstName[0] ?? ""}${s.lastName[0] ?? ""}`.toUpperCase() : email.slice(0, 2).toUpperCase();
  return { userId: u.id, name, initials, role: u.role, title: s?.title ?? null, language: s?.language && s.language !== "en" ? s.language : null };
}

/**
 * Who this person may start a conversation with. A caregiver messages management (admins and
 * supervisors); office roles message anyone with an active login. Nobody messages themselves.
 */
export async function listMessageContacts(me: { userId: string; role: "admin" | "supervisor" | "dsp" }): Promise<MessageContact[]> {
  const db = await getDb();
  const rows = await db
    .select({ id: users.id, role: users.role, email: users.email, firstName: staff.firstName, lastName: staff.lastName, title: staff.title, language: staff.preferredLanguage })
    .from(users)
    .leftJoin(staff, eq(users.staffId, staff.id))
    .where(and(
      eq(users.active, true),
      ne(users.id, me.userId),
      ...(me.role === "dsp" ? [inArray(users.role, ["admin", "supervisor"] as const)] : []),
    ));
  return rows
    .map((r) => contactRow({ id: r.id, role: r.role }, r.firstName ? { firstName: r.firstName, lastName: r.lastName ?? "", title: r.title, language: r.language } : null, r.email))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export interface Conversation {
  contact: MessageContact;
  lastBody: string;
  lastAt: Date;
  lastFromMe: boolean;
  unread: number;
}

/** The inbox: one row per counterpart, newest first, with the unread count from them. */
export async function listConversations(me: { userId: string; role: "admin" | "supervisor" | "dsp" }): Promise<Conversation[]> {
  const db = await getDb();
  const rows = await db
    .select({
      id: messages.id,
      senderId: messages.senderId,
      recipientId: messages.recipientId,
      body: messages.body,
      createdAt: messages.createdAt,
      readAt: messages.readAt,
    })
    .from(messages)
    .where(and(isNull(messages.threadId), or(eq(messages.senderId, me.userId), eq(messages.recipientId, me.userId))))
    .orderBy(desc(messages.createdAt))
    .limit(2000);
  const byOther = new Map<string, { lastBody: string; lastAt: Date; lastFromMe: boolean; unread: number }>();
  for (const m of rows) {
    const fromMe = m.senderId === me.userId;
    const other = fromMe ? m.recipientId : m.senderId;
    if (!other) continue;
    const entry = byOther.get(other);
    if (!entry) byOther.set(other, { lastBody: m.body, lastAt: m.createdAt, lastFromMe: fromMe, unread: !fromMe && !m.readAt ? 1 : 0 });
    else if (!fromMe && !m.readAt) entry.unread += 1;
  }
  if (byOther.size === 0) return [];
  const contacts = await db
    .select({ id: users.id, role: users.role, email: users.email, firstName: staff.firstName, lastName: staff.lastName, title: staff.title, language: staff.preferredLanguage })
    .from(users)
    .leftJoin(staff, eq(users.staffId, staff.id))
    .where(inArray(users.id, [...byOther.keys()]));
  const named = new Map(contacts.map((r) => [r.id, contactRow({ id: r.id, role: r.role }, r.firstName ? { firstName: r.firstName, lastName: r.lastName ?? "", title: r.title, language: r.language } : null, r.email)]));
  return [...byOther.entries()]
    .map(([id, c]) => ({ contact: named.get(id) ?? { userId: id, name: "Former login", initials: "–", role: "dsp" as const, title: null }, ...c }))
    .sort((a, b) => b.lastAt.getTime() - a.lastAt.getTime());
}

/** The whole thread with one person, oldest first. */
export async function listThread(meId: string, otherId: string, limit = 500) {
  const db = await getDb();
  return db
    .select()
    .from(messages)
    .where(or(
      and(eq(messages.senderId, meId), eq(messages.recipientId, otherId)),
      and(eq(messages.senderId, otherId), eq(messages.recipientId, meId)),
    ))
    .orderBy(asc(messages.createdAt))
    .limit(limit);
}

/* ---------------------------------------------------------------------------------------------
 * Channels, threads, mentions and attachments (Oct 16, 2026).
 * ------------------------------------------------------------------------------------------- */

export interface Me {
  userId: string;
  role: "admin" | "supervisor" | "dsp";
  abilities: readonly string[];
  /** The caregiver record behind this login, if any: client channels follow its assignments. */
  staffId: string | null;
}

/** Office staff (anyone who sees every client) may read and post in any open channel. */
export const isOffice = (me: Pick<Me, "abilities">) => hasAbility(me.abilities, "all_clients");
/** Admins, and anyone who may run the review queue, create and manage channels. */
export const canCreateChannels = (me: Pick<Me, "abilities">) => hasAbility(me.abilities, "review");

async function namedUsers(ids: string[]): Promise<Map<string, MessageContact>> {
  const unique = [...new Set(ids)].filter(Boolean);
  if (unique.length === 0) return new Map();
  const db = await getDb();
  const rows = await db
    .select({ id: users.id, role: users.role, email: users.email, firstName: staff.firstName, lastName: staff.lastName, title: staff.title, language: staff.preferredLanguage })
    .from(users)
    .leftJoin(staff, eq(users.staffId, staff.id))
    .where(inArray(users.id, unique));
  return new Map(rows.map((r) => [r.id, contactRow({ id: r.id, role: r.role }, r.firstName ? { firstName: r.firstName, lastName: r.lastName ?? "", title: r.title, language: r.language } : null, r.email)]));
}
const FORMER: MessageContact = { userId: "", name: "Former login", initials: "–", role: "dsp", title: null };

export interface ChannelInfo {
  id: string;
  name: string;
  icon: string;
  tint: string;
  isPrivate: boolean;
  isMember: boolean;
  canManage: boolean;
  createdBy: string | null;
  /** Everyone on the member list (for the settings window). Empty for a client channel, whose members are its assigned staff. */
  memberIds: string[];
  /** Set on a client's own channel. */
  personId: string | null;
}

/**
 * Team channels (All Staff, Overnight leads) came back on Dec 10, 2026 with the Sequoia redesign:
 * only admins and supervisors create them and choose their members; caregivers see one only when
 * they were added to it.
 */
const SHOW_TEAM_CHANNELS = true;

/**
 * Channels this person can see.
 * - A client's channel: anyone with an active assignment to that client, plus every office login.
 *   Membership is read live from `assignments`, so an unassigned caregiver loses it immediately.
 *   Channels of discharged clients leave the list (their threads are kept).
 * - Any other channel: its members, plus every office login when it is not private (hidden since Oct 20, 2026).
 */
export async function visibleChannels(me: Me): Promise<ChannelInfo[]> {
  const db = await getDb();
  const [allMembers, rows, mine] = await Promise.all([
    db.select({ channelId: chatChannelMembers.channelId, userId: chatChannelMembers.userId }).from(chatChannelMembers),
    db.select({ c: chatChannels, firstName: people.firstName, lastName: people.lastName, status: people.status })
      .from(chatChannels).leftJoin(people, eq(chatChannels.personId, people.id))
      .where(isNull(chatChannels.archivedAt)),
    me.staffId
      ? db.select({ personId: assignments.personId }).from(assignments).where(and(eq(assignments.staffId, me.staffId), eq(assignments.active, true)))
      : Promise.resolve([] as { personId: string }[]),
  ]);
  const memberOf = new Set(allMembers.filter((m) => m.userId === me.userId).map((m) => m.channelId));
  const assigned = new Set(mine.map((m) => m.personId));
  const office = isOffice(me);
  const manager = canCreateChannels(me);
  const out: ChannelInfo[] = [];
  for (const { c, firstName, lastName, status } of rows) {
    if (c.personId) {
      if (status === "discharged") continue;
      const isMember = assigned.has(c.personId);
      if (!isMember && !office) continue;
      out.push({
        id: c.id, name: `${firstName ?? ""} ${lastName ?? ""}`.trim() || c.name, icon: "person", tint: "neutral", isPrivate: false,
        createdBy: null, isMember, canManage: false, memberIds: [], personId: c.personId,
      });
      continue;
    }
    // Team channels were removed from Messages (user, Oct 20, 2026): only client channels and
    // direct messages remain. Their rows and messages are kept; they are simply no longer shown.
    if (!SHOW_TEAM_CHANNELS) continue;
    if (!memberOf.has(c.id) && (c.isPrivate || !office)) continue;
    out.push({
      id: c.id, name: c.name, icon: c.icon, tint: c.tint, isPrivate: c.isPrivate, createdBy: c.createdBy, personId: null,
      isMember: memberOf.has(c.id),
      memberIds: allMembers.filter((m) => m.channelId === c.id).map((m) => m.userId),
      canManage: me.role === "admin" || (manager && (c.createdBy === me.userId || memberOf.has(c.id))),
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Make sure every client has their own channel. Cheap when nothing is missing (one read); the
 * migration back-filled existing clients and `createPerson` calls this for new ones, so this only
 * catches rows written some other way (a seed, a script).
 */
export async function ensureClientChannels(actorUserId: string | null): Promise<void> {
  const db = await getDb();
  const missing = await db
    .select({ id: people.id, firstName: people.firstName, lastName: people.lastName })
    .from(people)
    .leftJoin(chatChannels, eq(chatChannels.personId, people.id))
    .where(isNull(chatChannels.id));
  if (missing.length === 0) return;
  const w = audited(db, { userId: actorUserId });
  for (const p of missing) {
    await w.insert(chatChannels, { personId: p.id, name: `${p.firstName} ${p.lastName}`.trim(), icon: "person", tint: "primary", isPrivate: false })
      .catch(() => undefined); // another request created it first (unique on person_id)
  }
}

/**
 * A channel's own conversation (Oct 16, 2026, user: clicking a channel should start a chat). It is
 * the channel's thread with an empty title — no new column, and every thread rule (visibility,
 * posting, mentions, files, unread marks) applies unchanged. Created the first time the channel
 * is opened; the list draws it as the channel itself, never as a thread.
 */
export async function ensureChannelHome(me: Me, channelId: string): Promise<string | null> {
  const channel = await channelFor(me, channelId);
  if (!channel) return null;
  const db = await getDb();
  const [home] = await db.select({ id: chatThreads.id }).from(chatThreads).where(and(eq(chatThreads.channelId, channelId), eq(chatThreads.title, ""))).limit(1);
  if (home) return home.id;
  const row = await audited(db, { userId: me.userId }).insert(chatThreads, { channelId, title: "", startedBy: me.userId });
  return row.id;
}

export const isChannelHome = (title: string) => title === "";

export async function channelFor(me: Me, channelId: string): Promise<ChannelInfo | null> {
  return (await visibleChannels(me)).find((c) => c.id === channelId) ?? null;
}

export interface ThreadSummary {
  id: string;
  channelId: string;
  title: string;
  lastAt: string;
  lastBody: string | null;
  lastSender: string | null;
  lastSenderInitials: string;
  lastFromMe: boolean;
  unread: number;
}

/** Every thread in the channels this person can see, newest activity first, with unread counts. */
export async function listThreadSummaries(me: Me, channelIds: string[]): Promise<ThreadSummary[]> {
  if (channelIds.length === 0) return [];
  const db = await getDb();
  const threads = await db.select().from(chatThreads).where(inArray(chatThreads.channelId, channelIds)).orderBy(desc(chatThreads.lastMessageAt));
  if (threads.length === 0) return [];
  const ids = threads.map((t) => t.id);
  const [last, unread] = await Promise.all([
    db.selectDistinctOn([messages.threadId], { threadId: messages.threadId, senderId: messages.senderId, body: messages.body })
      .from(messages).where(inArray(messages.threadId, ids)).orderBy(messages.threadId, desc(messages.createdAt)),
    db.select({ threadId: messages.threadId, n: sql<number>`count(*)::int` })
      .from(messages)
      .leftJoin(chatReads, and(eq(chatReads.threadId, messages.threadId), eq(chatReads.userId, me.userId)))
      .where(and(inArray(messages.threadId, ids), ne(messages.senderId, me.userId), or(isNull(chatReads.lastReadAt), gt(messages.createdAt, chatReads.lastReadAt))))
      .groupBy(messages.threadId),
  ]);
  const people = await namedUsers(last.map((l) => l.senderId));
  const lastBy = new Map(last.map((l) => [l.threadId, l]));
  const unreadBy = new Map(unread.map((u) => [u.threadId, u.n]));
  return threads.map((t) => {
    const l = lastBy.get(t.id);
    const who = l ? people.get(l.senderId) ?? FORMER : null;
    return {
      id: t.id, channelId: t.channelId, title: t.title, lastAt: t.lastMessageAt.toISOString(),
      lastBody: l?.body ?? null, lastSender: who?.name.split(" ")[0] ?? null, lastSenderInitials: who?.initials ?? "–",
      lastFromMe: l?.senderId === me.userId, unread: unreadBy.get(t.id) ?? 0,
    };
  });
}

/** A thread this person may open, with its channel, or null. */
export async function threadFor(me: Me, threadId: string) {
  const db = await getDb();
  const [t] = await db.select().from(chatThreads).where(eq(chatThreads.id, threadId));
  if (!t) return null;
  const channel = await channelFor(me, t.channelId);
  if (!channel) return null;
  const starter = t.startedBy ? (await namedUsers([t.startedBy])).get(t.startedBy) ?? FORMER : FORMER;
  return { id: t.id, title: t.title, createdAt: t.createdAt.toISOString(), startedBy: starter.name, parentMessageId: t.parentMessageId, channel };
}

/**
 * Who can read a channel: for a client's channel, the logins of everyone actively assigned to the
 * client; otherwise its members. Plus every office login, unless the channel is private.
 */
export async function channelAudience(channelId: string): Promise<MessageContact[]> {
  const db = await getDb();
  const [c] = await db.select().from(chatChannels).where(eq(chatChannels.id, channelId));
  if (!c) return [];
  const ids = new Set<string>();
  if (c.personId) {
    const rows = await db.select({ userId: users.id }).from(assignments)
      .innerJoin(users, eq(users.staffId, assignments.staffId))
      .where(and(eq(assignments.personId, c.personId), eq(assignments.active, true)));
    for (const r of rows) ids.add(r.userId);
  } else {
    const members = await db.select({ userId: chatChannelMembers.userId }).from(chatChannelMembers).where(eq(chatChannelMembers.channelId, channelId));
    for (const m of members) ids.add(m.userId);
  }
  if (!c.isPrivate) {
    const active = await db.select({ id: users.id, role: users.role, organizationId: users.organizationId }).from(users).where(eq(users.active, true));
    for (const u of active) if (hasAbility(await abilitiesFor(u.role, u.organizationId), "all_clients")) ids.add(u.id);
  }
  if (ids.size === 0) return [];
  const active = await db.select({ id: users.id }).from(users).where(and(eq(users.active, true), inArray(users.id, [...ids])));
  const named = await namedUsers(active.map((a) => a.id));
  return [...named.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export async function channelMemberIds(channelId: string): Promise<string[]> {
  const db = await getDb();
  const rows = await db.select({ userId: chatChannelMembers.userId }).from(chatChannelMembers).where(eq(chatChannelMembers.channelId, channelId));
  return rows.map((r) => r.userId);
}

export interface SwapCard {
  id: string;
  status: "pending" | "approved" | "declined" | "withdrawn";
  shiftId: string;
  startAt: string;
  endAt: string;
  clientName: string;
  /** The authorized service the shift is booked under, in short form ("IHS w/ training"). */
  service: string | null;
  fromName: string;
  toName: string;
  /** The colleague is assigned to the client and oriented to them, so the swap can be approved. */
  toOriented: boolean;
  decidedBy: string | null;
}

export interface ChatMessage {
  id: string;
  kind: "text" | "voice" | "swap";
  sender: MessageContact;
  body: string;
  at: string;
  /** Direct messages only: when the recipient opened it (drives the "Read 11:43 AM" receipt). */
  readAt: string | null;
  mentions: { userId: string; name: string }[];
  attachments: { id: string; fileName: string; contentType: string; sizeBytes: number }[];
  reactions: { emoji: string; count: number; mine: boolean; names: string[] }[];
  swap: SwapCard | null;
  /** A bilingual message: the verified translation sent beside the English `body`. */
  translation: { lang: string; text: string; terms: string[] } | null;
  /** An English translation someone asked for with "Translate to English", once it exists. */
  english: string | null;
  /** The thread started from this message with "Reply in thread", if there is one. */
  replies: { threadId: string; count: number; lastAt: string; faces: string[] } | null;
}

const KINDS = new Set(["text", "voice", "swap"]);

async function enrich(rows: { id: string; senderId: string; body: string; kind: string; createdAt: Date; readAt?: Date | null }[], meId: string): Promise<ChatMessage[]> {
  if (rows.length === 0) return [];
  const db = await getDb();
  const ids = rows.map((r) => r.id);
  const [ments, files, reacts, swaps, children, bilingual, english] = await Promise.all([
    db.select({ messageId: messageMentions.messageId, userId: messageMentions.userId }).from(messageMentions).where(inArray(messageMentions.messageId, ids)),
    db.select({ id: messageAttachments.id, messageId: messageAttachments.messageId, fileName: messageAttachments.fileName, contentType: messageAttachments.contentType, sizeBytes: messageAttachments.sizeBytes })
      .from(messageAttachments).where(inArray(messageAttachments.messageId, ids)).orderBy(asc(messageAttachments.createdAt)),
    db.select({ messageId: messageReactions.messageId, userId: messageReactions.userId, emoji: messageReactions.emoji }).from(messageReactions).where(inArray(messageReactions.messageId, ids)).orderBy(asc(messageReactions.createdAt)),
    rows.some((r) => r.kind === "swap") ? listSwaps(ids) : Promise.resolve(new Map<string, SwapCard>()),
    db.select({ id: chatThreads.id, parent: chatThreads.parentMessageId, lastAt: chatThreads.lastMessageAt }).from(chatThreads).where(inArray(chatThreads.parentMessageId, ids)),
    db.select({ id: messages.id, text: messages.translatedBody, lang: messages.translationLang, terms: messages.lockedTerms }).from(messages).where(and(inArray(messages.id, ids), isNotNull(messages.translatedBody))),
    db.select({ messageId: schema.messageTranslations.messageId, text: schema.messageTranslations.text }).from(schema.messageTranslations).where(and(inArray(schema.messageTranslations.messageId, ids), eq(schema.messageTranslations.targetLang, "en"))),
  ]);
  const childIds = children.map((c) => c.id);
  const childPosts = childIds.length
    ? await db.select({ threadId: messages.threadId, senderId: messages.senderId }).from(messages).where(inArray(messages.threadId, childIds)).orderBy(asc(messages.createdAt))
    : [];
  const people = await namedUsers([...rows.map((r) => r.senderId), ...ments.map((m) => m.userId), ...reacts.map((r) => r.userId), ...childPosts.map((c) => c.senderId)]);
  return rows.map((r) => {
    const mine = reacts.filter((x) => x.messageId === r.id);
    const byEmoji = new Map<string, { emoji: string; count: number; mine: boolean; names: string[] }>();
    for (const x of mine) {
      const e = byEmoji.get(x.emoji) ?? { emoji: x.emoji, count: 0, mine: false, names: [] };
      e.count += 1;
      if (x.userId === meId) e.mine = true;
      e.names.push(x.userId === meId ? "You" : people.get(x.userId)?.name.split(" ")[0] ?? "Former login");
      byEmoji.set(x.emoji, e);
    }
    const child = children.find((c) => c.parent === r.id);
    const posts = child ? childPosts.filter((c) => c.threadId === child.id) : [];
    return {
      id: r.id,
      kind: (KINDS.has(r.kind) ? r.kind : "text") as ChatMessage["kind"],
      sender: people.get(r.senderId) ?? { ...FORMER, userId: r.senderId },
      body: r.body,
      at: r.createdAt.toISOString(),
      readAt: r.readAt ? r.readAt.toISOString() : null,
      mentions: ments.filter((m) => m.messageId === r.id).map((m) => ({ userId: m.userId, name: people.get(m.userId)?.name ?? "Former login" })),
      attachments: files.filter((f) => f.messageId === r.id).map((f) => ({ id: f.id, fileName: f.fileName, contentType: f.contentType, sizeBytes: f.sizeBytes })),
      reactions: [...byEmoji.values()],
      swap: swaps.get(r.id) ?? null,
      translation: (() => { const b = bilingual.find((x) => x.id === r.id); return b?.text && b.lang ? { lang: b.lang, text: b.text, terms: b.terms ?? [] } : null; })(),
      english: english.find((x) => x.messageId === r.id)?.text ?? null,
      replies: child && posts.length ? { threadId: child.id, count: posts.length, lastAt: child.lastAt.toISOString(), faces: [...new Set(posts.map((p) => people.get(p.senderId)?.initials ?? "–"))].slice(0, 3) } : null,
    };
  });
}

/** Swap requests behind these messages, with the names and the oriented check the card shows. */
async function listSwaps(messageIds: string[]): Promise<Map<string, SwapCard>> {
  const db = await getDb();
  const rows = await db.select({ w: shiftSwaps, s: shifts, firstName: people.firstName, lastName: people.lastName, code: schema.serviceAgreements.serviceCode, modifiers: schema.serviceAgreements.modifiers })
    .from(shiftSwaps).innerJoin(shifts, eq(shiftSwaps.shiftId, shifts.id)).innerJoin(people, eq(shifts.personId, people.id))
    .leftJoin(schema.serviceAgreements, eq(shifts.serviceAgreementId, schema.serviceAgreements.id))
    .where(inArray(shiftSwaps.messageId, messageIds));
  if (rows.length === 0) return new Map();
  const staffIds = [...new Set(rows.flatMap((r) => [r.w.fromStaffId, r.w.toStaffId]))];
  const [names, oriented, deciders] = await Promise.all([
    db.select({ id: staff.id, firstName: staff.firstName, lastName: staff.lastName }).from(staff).where(inArray(staff.id, staffIds)),
    db.select({ staffId: assignments.staffId, personId: assignments.personId, orientedOn: assignments.orientedOn }).from(assignments).where(and(inArray(assignments.staffId, staffIds), eq(assignments.active, true))),
    namedUsers(rows.map((r) => r.w.decidedBy).filter((x): x is string => Boolean(x))),
  ]);
  const nameOf = new Map(names.map((n) => [n.id, `${n.firstName} ${n.lastName}`.trim()]));
  return new Map(rows.map(({ w, s, firstName, lastName, code, modifiers }) => [w.messageId, {
    id: w.id,
    status: (["pending", "approved", "declined", "withdrawn"].includes(w.status) ? w.status : "pending") as SwapCard["status"],
    shiftId: s.id,
    startAt: s.startAt.toISOString(),
    endAt: s.endAt.toISOString(),
    clientName: `${firstName} ${lastName}`.trim(),
    service: code ? shortService(labelForCode(code, modifiers ?? [])) : null,
    fromName: nameOf.get(w.fromStaffId) ?? "Former staff",
    toName: nameOf.get(w.toStaffId) ?? "Former staff",
    toOriented: oriented.some((o) => o.staffId === w.toStaffId && o.personId === s.personId && Boolean(o.orientedOn)),
    decidedBy: w.decidedBy ? deciders.get(w.decidedBy)?.name ?? "Former login" : null,
  }]));
}

const MSG_COLS = { id: messages.id, senderId: messages.senderId, body: messages.body, kind: messages.kind, createdAt: messages.createdAt, readAt: messages.readAt };

export async function listThreadMessages(threadId: string, meId: string, limit = 500): Promise<ChatMessage[]> {
  const db = await getDb();
  const rows = await db.select(MSG_COLS).from(messages).where(eq(messages.threadId, threadId)).orderBy(desc(messages.createdAt)).limit(limit);
  return enrich(rows.reverse(), meId);
}

/** One message, enriched; the caller has already checked it may be read (it is a reply thread's parent). */
export async function messageById(id: string, meId: string): Promise<ChatMessage | null> {
  const db = await getDb();
  const rows = await db.select(MSG_COLS).from(messages).where(eq(messages.id, id)).limit(1);
  return (await enrich(rows, meId))[0] ?? null;
}

export async function listDmMessages(meId: string, otherId: string, limit = 500): Promise<ChatMessage[]> {
  const db = await getDb();
  const rows = await db.select(MSG_COLS)
    .from(messages)
    .where(and(isNull(messages.threadId), or(
      and(eq(messages.senderId, meId), eq(messages.recipientId, otherId)),
      and(eq(messages.senderId, otherId), eq(messages.recipientId, meId)),
    )))
    .orderBy(desc(messages.createdAt)).limit(limit);
  return enrich(rows.reverse(), meId);
}

/* ---------------------------------------------------------------------------------------------
 * On shift now (Oct 18, 2026): the ring of faces at the top of Messages.
 * ------------------------------------------------------------------------------------------- */

export interface OnShift {
  staffId: string;
  /** The caregiver's login, when they have one: the face opens a direct message. */
  userId: string | null;
  name: string;
  initials: string;
  /** on: clocked in now. late: a shift has started with no clock-in. later: their next shift today. */
  state: "on" | "late" | "later";
  clientName: string;
  at: string;
}

/**
 * Who is working today, for office staff: everyone clocked in now (green), anyone whose shift has
 * started without a clock-in (amber, "Late"), then whoever is still due later today (grey, with the
 * time). One face per caregiver, in that order.
 */
export async function listOnShift(now = new Date()): Promise<OnShift[]> {
  const db = await getDb();
  const day = toLocalInput(now).slice(0, 10);
  const start = fromLocalInput(`${day}T00:00`);
  const end = new Date(start.getTime() + 24 * 3600_000);
  const [open, today] = await Promise.all([
    db.select({ staffId: visits.staffId, at: visits.clockInAt, shiftId: visits.shiftId, pf: people.firstName, pl: people.lastName })
      .from(visits).innerJoin(people, eq(visits.personId, people.id))
      .where(and(eq(visits.status, "in_progress"), isNull(visits.clockOutAt), gt(visits.clockInAt, new Date(now.getTime() - 24 * 3600_000))))
      .orderBy(asc(visits.clockInAt)),
    db.select({ id: shifts.id, staffId: shifts.staffId, startAt: shifts.startAt, endAt: shifts.endAt, status: shifts.status, pf: people.firstName, pl: people.lastName })
      .from(shifts).innerJoin(people, eq(shifts.personId, people.id))
      .where(and(gte(shifts.startAt, start), lt(shifts.startAt, end), inArray(shifts.status, ["scheduled", "in_progress"])))
      .orderBy(asc(shifts.startAt)),
  ]);
  const seen = new Map<string, Omit<OnShift, "userId" | "name" | "initials">>();
  for (const v of open) if (!seen.has(v.staffId)) seen.set(v.staffId, { staffId: v.staffId, state: "on", clientName: `${v.pf} ${v.pl}`.trim(), at: v.at.toISOString() });
  for (const s of today) {
    if (seen.has(s.staffId) || s.status !== "scheduled" || s.endAt <= now) continue;
    seen.set(s.staffId, { staffId: s.staffId, state: s.startAt <= now ? "late" : "later", clientName: `${s.pf} ${s.pl}`.trim(), at: s.startAt.toISOString() });
  }
  if (seen.size === 0) return [];
  const ids = [...seen.keys()];
  const who = await db.select({ id: staff.id, firstName: staff.firstName, lastName: staff.lastName, active: staff.active, userId: users.id, userActive: users.active })
    .from(staff).leftJoin(users, eq(users.staffId, staff.id)).where(inArray(staff.id, ids));
  const rank = { on: 0, late: 1, later: 2 } as const;
  return [...seen.values()]
    .map((x) => {
      const w = who.find((r) => r.id === x.staffId);
      return { ...x, userId: w?.userActive ? w.userId : null, name: w ? `${w.firstName} ${w.lastName}`.trim() : "Former staff", initials: w ? `${w.firstName[0] ?? ""}${w.lastName[0] ?? ""}`.toUpperCase() : "–" };
    })
    .sort((a, b) => rank[a.state] - rank[b.state] || a.at.localeCompare(b.at));
}

/* ---------------------------------------------------------------------------------------------
 * Shift swaps: which shifts a caregiver can offer, and to whom.
 * ------------------------------------------------------------------------------------------- */

export interface SwapOption {
  shiftId: string;
  personId: string;
  clientName: string;
  startAt: string;
  endAt: string;
  /** Colleagues assigned to this client and oriented to them: the only people a shift can move to. */
  takers: { staffId: string; name: string }[];
}

/** This caregiver's upcoming scheduled shifts (next 30 days), each with who could take it. */
export async function listSwapOptions(staffId: string, personId?: string | null): Promise<SwapOption[]> {
  const db = await getDb();
  const now = new Date();
  const rows = await db.select({ id: shifts.id, personId: shifts.personId, startAt: shifts.startAt, endAt: shifts.endAt, pf: people.firstName, pl: people.lastName })
    .from(shifts).innerJoin(people, eq(shifts.personId, people.id))
    .where(and(eq(shifts.staffId, staffId), eq(shifts.status, "scheduled"), gt(shifts.startAt, now), lt(shifts.startAt, new Date(now.getTime() + 30 * 86_400_000)), ...(personId ? [eq(shifts.personId, personId)] : [])))
    .orderBy(asc(shifts.startAt)).limit(40);
  if (rows.length === 0) return [];
  const personIds = [...new Set(rows.map((r) => r.personId))];
  const team = await db.select({ personId: assignments.personId, staffId: staff.id, firstName: staff.firstName, lastName: staff.lastName })
    .from(assignments).innerJoin(staff, eq(assignments.staffId, staff.id))
    .where(and(inArray(assignments.personId, personIds), eq(assignments.active, true), sql`${assignments.orientedOn} is not null`, eq(staff.active, true), ne(staff.id, staffId)));
  return rows.map((r) => ({
    shiftId: r.id, personId: r.personId, clientName: `${r.pf} ${r.pl}`.trim(), startAt: r.startAt.toISOString(), endAt: r.endAt.toISOString(),
    takers: team.filter((t) => t.personId === r.personId).map((t) => ({ staffId: t.staffId, name: `${t.firstName} ${t.lastName}`.trim() })).sort((a, b) => a.name.localeCompare(b.name)),
  }));
}

export interface MentionItem {
  messageId: string;
  at: string;
  body: string;
  sender: MessageContact;
  /** Where the mention happened: a direct message from someone, or a thread. */
  dmWith: string | null;
  threadId: string | null;
  threadTitle: string | null;
  channelName: string | null;
  unread: boolean;
}

/** Messages that @-mention this person, newest first, limited to what they can still read. */
export async function listMentions(me: Me, limit = 100): Promise<MentionItem[]> {
  const db = await getDb();
  const rows = await db
    .select({ id: messages.id, senderId: messages.senderId, recipientId: messages.recipientId, threadId: messages.threadId, body: messages.body, createdAt: messages.createdAt, readAt: messages.readAt })
    .from(messageMentions)
    .innerJoin(messages, eq(messageMentions.messageId, messages.id))
    .where(and(eq(messageMentions.userId, me.userId), ne(messages.senderId, me.userId)))
    .orderBy(desc(messages.createdAt))
    .limit(limit);
  const channels = await visibleChannels(me);
  const chById = new Map(channels.map((c) => [c.id, c]));
  const threadIds = [...new Set(rows.map((r) => r.threadId).filter((x): x is string => Boolean(x)))];
  const threads = threadIds.length ? await db.select().from(chatThreads).where(inArray(chatThreads.id, threadIds)) : [];
  const reads = threadIds.length ? await db.select().from(chatReads).where(and(eq(chatReads.userId, me.userId), inArray(chatReads.threadId, threadIds))) : [];
  const tById = new Map(threads.map((t) => [t.id, t]));
  const readBy = new Map(reads.map((r) => [r.threadId, r.lastReadAt]));
  const people = await namedUsers(rows.map((r) => r.senderId));
  const out: MentionItem[] = [];
  for (const r of rows) {
    if (r.threadId) {
      const t = tById.get(r.threadId);
      const ch = t ? chById.get(t.channelId) : undefined;
      if (!t || !ch) continue;
      const seen = readBy.get(r.threadId);
      out.push({ messageId: r.id, at: r.createdAt.toISOString(), body: r.body, sender: people.get(r.senderId) ?? FORMER, dmWith: null, threadId: t.id, threadTitle: t.title, channelName: ch.name, unread: !seen || seen < r.createdAt });
    } else if (r.recipientId === me.userId) {
      out.push({ messageId: r.id, at: r.createdAt.toISOString(), body: r.body, sender: people.get(r.senderId) ?? FORMER, dmWith: r.senderId, threadId: null, threadTitle: null, channelName: null, unread: !r.readAt });
    }
  }
  return out;
}

/** Everything unread for this person: direct messages to them plus unread posts in threads they can see. */
export async function countUnread(me: Me): Promise<number> {
  const db = await getDb();
  const [dm] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(messages)
    .where(and(isNull(messages.threadId), eq(messages.recipientId, me.userId), isNull(messages.readAt)));
  const channels = await visibleChannels(me);
  const threads = await listThreadSummaries(me, channels.map((c) => c.id));
  return (dm?.n ?? 0) + threads.reduce((n, t) => n + t.unread, 0);
}

/* ---------------------------------------------------------------------------------------------
 * The Sequoia inbox, pins, receipts and the Details sheet (Dec 10, 2026).
 * ------------------------------------------------------------------------------------------- */

export type InboxTarget = { kind: "dm" | "channel" | "thread"; id: string };

/** One row of the flat conversation list: a person, a channel's own conversation, or a named thread. */
export interface InboxRow {
  key: string;
  target: InboxTarget;
  title: string;
  initials: string;
  /** A channel (client care team or agency channel) rather than a person. */
  team: boolean;
  /** The client behind a care-team channel. */
  personId: string | null;
  /** For a named thread: the channel it lives in. */
  context: string | null;
  preview: string;
  /** ISO time of the last message, or null when nobody has written yet. */
  lastAt: string | null;
  unread: number;
  /** A direct message: the person's preferred language when it is not English (drives the badge). */
  language?: string | null;
}

const initialsOf = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "–";
/** A client channel's short name in lists ("Hal Team"); an agency channel keeps its own name. */
export const teamTitle = (c: Pick<ChannelInfo, "name" | "personId">) => (c.personId ? `${c.name.split(" ")[0]} Team` : c.name);

/**
 * Every conversation this person can open, as one flat list: direct messages, each visible
 * channel's own conversation, and named threads. Newest first; channels nobody has written in yet
 * come last. Visibility is exactly `visibleChannels`, so this never shows more than the old list.
 */
export async function listInbox(me: Me): Promise<InboxRow[]> {
  const [dms, channels] = await Promise.all([listConversations(me), visibleChannels(me)]);
  const threads = await listThreadSummaries(me, channels.map((c) => c.id));
  const byId = new Map(channels.map((c) => [c.id, c]));
  const rows: InboxRow[] = dms.map((d) => ({
    key: `dm:${d.contact.userId}`, target: { kind: "dm", id: d.contact.userId }, title: d.contact.name, initials: d.contact.initials, language: d.contact.language ?? null, team: false, personId: null, context: null,
    preview: `${d.lastFromMe ? "You: " : ""}${d.lastBody || "Sent an attachment"}`, lastAt: d.lastAt.toISOString(), unread: d.unread,
  }));
  const homes = new Set<string>();
  for (const t of threads) {
    const c = byId.get(t.channelId);
    if (!c) continue;
    const home = isChannelHome(t.title);
    if (home) homes.add(c.id);
    const said = t.lastBody !== null || t.lastSender ? `${t.lastFromMe ? "You" : t.lastSender}: ${t.lastBody || "Sent an attachment"}` : null;
    if (home && !said) { homes.delete(c.id); continue; }
    rows.push({
      key: home ? `channel:${c.id}` : `thread:${t.id}`,
      target: home ? { kind: "channel", id: c.id } : { kind: "thread", id: t.id },
      title: home ? teamTitle(c) : t.title,
      initials: initialsOf(c.name),
      team: true, personId: c.personId, context: home ? null : teamTitle(c),
      preview: said ?? "No messages yet", lastAt: said ? t.lastAt : null, unread: t.unread,
    });
  }
  for (const c of channels) {
    if (homes.has(c.id)) continue;
    rows.push({ key: `channel:${c.id}`, target: { kind: "channel", id: c.id }, title: teamTitle(c), initials: initialsOf(c.name), team: true, personId: c.personId, context: null, preview: "No messages yet", lastAt: null, unread: 0 });
  }
  return rows.sort((a, b) => (b.lastAt ?? "").localeCompare(a.lastAt ?? "") || a.title.localeCompare(b.title));
}

/** This person's pins, oldest first, as their keys ("dm:<id>" / "channel:<id>"). */
export async function listPinKeys(userId: string): Promise<string[]> {
  const db = await getDb();
  const rows = await db.select({ kind: chatPins.kind, targetId: chatPins.targetId }).from(chatPins).where(eq(chatPins.userId, userId)).orderBy(asc(chatPins.position), asc(chatPins.createdAt));
  return rows.map((r) => `${r.kind}:${r.targetId}`);
}

/** How far each other reader has read a thread: the "Read by Sam, Amara" line under my last message. */
export async function threadReads(threadId: string, meId: string): Promise<{ userId: string; name: string; at: string }[]> {
  const db = await getDb();
  const rows = await db.select({ userId: chatReads.userId, at: chatReads.lastReadAt }).from(chatReads).where(and(eq(chatReads.threadId, threadId), ne(chatReads.userId, meId)));
  const names = await namedUsers(rows.map((r) => r.userId));
  return rows.map((r) => ({ userId: r.userId, name: names.get(r.userId)?.name ?? "Former login", at: r.at.toISOString() }));
}

/**
 * Whether `me` may write to a conversation, and why not. The one gate `postMessage` and the swap
 * request use. A client channel is open only to staff actively assigned to that client and to
 * office logins (`visibleChannels`); nobody can add anyone else to it.
 */
export async function writeProblem(me: Me, target: { to?: string | null; threadId?: string | null }): Promise<string | null> {
  if (Boolean(target.to) === Boolean(target.threadId)) return "Choose a person or a thread.";
  if (target.to) return dmProblemFor(me, target.to);
  return (await threadFor(me, target.threadId!)) ? null : "That thread is not open to you.";
}

/** Can `me` send a direct message to `recipientId`? Caregivers write to management only. */
export async function dmProblemFor(me: Pick<Me, "userId" | "role">, recipientId: string): Promise<string | null> {
  if (recipientId === me.userId) return "That is you.";
  const db = await getDb();
  const [r] = await db.select({ role: users.role, active: users.active }).from(users).where(eq(users.id, recipientId));
  if (!r || !r.active) return "That person no longer has a login.";
  if (me.role === "dsp" && r.role === "dsp") return "Caregivers message management, not each other.";
  return null;
}

/** Whether `me` may change a channel's name or members. Never for a client's care-team channel. */
export async function channelEditProblem(me: Me, channelId: string): Promise<string | null> {
  const ch = await channelFor(me, channelId);
  if (!ch) return "That channel is not open to you.";
  if (ch.personId) return "A client's care team follows their assignments. Assign or unassign staff from the client record.";
  return ch.canManage ? null : "Only a channel manager can change this channel.";
}

const ZONE_FMT = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", ...o });

export interface CareMember { userId: string | null; name: string; role: string; status: string; on: boolean }
export interface SharedFile { id: string; fileName: string; contentType: string; sizeBytes: number; at: string }

export type ConversationDetails =
  | { kind: "client"; personId: string; name: string; pmi: string; waiver: string | null; team: CareMember[]; files: SharedFile[] }
  | { kind: "channel"; name: string; members: CareMember[]; files: SharedFile[] }
  | { kind: "person"; userId: string; name: string; role: string; clients: string[]; shifts: { label: string; client: string }[]; files: SharedFile[] };

const roleOf = (r: { title: string | null; role: string }) => r.title ?? (r.role === "admin" ? "Administrator" : r.role === "supervisor" ? "Supervisor" : "Direct support");

/** Today's state for these caregivers: on shift now, or the time of their next shift today. */
async function shiftStatus(staffIds: string[], personId: string | null, now = new Date()): Promise<Map<string, { status: string; on: boolean }>> {
  const out = new Map<string, { status: string; on: boolean }>();
  if (staffIds.length === 0) return out;
  const db = await getDb();
  const [open, next] = await Promise.all([
    db.select({ staffId: visits.staffId }).from(visits).where(and(inArray(visits.staffId, staffIds), eq(visits.status, "in_progress"), isNull(visits.clockOutAt), ...(personId ? [eq(visits.personId, personId)] : []))),
    db.select({ staffId: shifts.staffId, startAt: shifts.startAt }).from(shifts)
      .where(and(inArray(shifts.staffId, staffIds), eq(shifts.status, "scheduled"), gt(shifts.startAt, now), lt(shifts.startAt, new Date(now.getTime() + 7 * 86_400_000)), ...(personId ? [eq(shifts.personId, personId)] : [])))
      .orderBy(asc(shifts.startAt)),
  ]);
  for (const v of open) out.set(v.staffId, { status: "On shift", on: true });
  const today = ZONE_FMT({ year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  for (const s of next) {
    if (out.has(s.staffId)) continue;
    const sameDay = ZONE_FMT({ year: "numeric", month: "2-digit", day: "2-digit" }).format(s.startAt) === today;
    const time = ZONE_FMT({ hour: "numeric", minute: "2-digit" }).format(s.startAt);
    out.set(s.staffId, { status: sameDay ? time : `${ZONE_FMT({ weekday: "short" }).format(s.startAt)} ${time}`, on: false });
  }
  return out;
}

async function filesWhere(messageIds: string[]): Promise<SharedFile[]> {
  if (messageIds.length === 0) return [];
  const db = await getDb();
  const rows = await db.select({ id: messageAttachments.id, fileName: messageAttachments.fileName, contentType: messageAttachments.contentType, sizeBytes: messageAttachments.sizeBytes, at: messageAttachments.createdAt, kind: messages.kind })
    .from(messageAttachments).innerJoin(messages, eq(messageAttachments.messageId, messages.id))
    .where(inArray(messageAttachments.messageId, messageIds)).orderBy(desc(messageAttachments.createdAt)).limit(30);
  // Voice notes are conversation, not documents.
  return rows.filter((r) => r.kind !== "voice").map((r) => ({ id: r.id, fileName: r.fileName, contentType: r.contentType, sizeBytes: r.sizeBytes, at: r.at.toISOString() }));
}

/**
 * The Details sheet: for a client's care team, the client, who is on the team and their shift
 * today, and the files shared in the channel; for an agency channel, its members and files; for a
 * person, their role, assigned clients, next shifts and the files the two of you exchanged.
 * Every branch first checks that `me` can open the conversation, and shows nothing more than the
 * conversation's own readers already see.
 */
export async function conversationDetails(me: Me, target: InboxTarget): Promise<ConversationDetails | null> {
  const db = await getDb();
  if (target.kind === "dm") {
    const contact = (await namedUsers([target.id])).get(target.id);
    if (!contact) return null;
    const mine = await db.select({ id: messages.id }).from(messages).where(and(isNull(messages.threadId), or(
      and(eq(messages.senderId, me.userId), eq(messages.recipientId, target.id)),
      and(eq(messages.senderId, target.id), eq(messages.recipientId, me.userId)),
    )));
    if (mine.length === 0 && (await dmProblemFor(me, target.id))) return null;
    const [u] = await db.select({ staffId: users.staffId }).from(users).where(eq(users.id, target.id));
    let clients: string[] = [];
    let upcoming: { label: string; client: string }[] = [];
    if (u?.staffId) {
      // A caregiver sees only the clients they share; office staff see the whole caseload.
      const assigned = await db.select({ personId: people.id, first: people.firstName, last: people.lastName }).from(assignments).innerJoin(people, eq(assignments.personId, people.id))
        .where(and(eq(assignments.staffId, u.staffId), eq(assignments.active, true)));
      const visible = isOffice(me) ? null : new Set((await visibleChannels(me)).map((c) => c.personId).filter(Boolean));
      const shown = assigned.filter((a) => !visible || visible.has(a.personId));
      clients = shown.map((a) => `${a.first} ${a.last}`.trim()).sort();
      const now = new Date();
      const rows = await db.select({ startAt: shifts.startAt, endAt: shifts.endAt, personId: shifts.personId, first: people.firstName, last: people.lastName }).from(shifts).innerJoin(people, eq(shifts.personId, people.id))
        .where(and(eq(shifts.staffId, u.staffId), eq(shifts.status, "scheduled"), gt(shifts.endAt, now), lt(shifts.startAt, new Date(now.getTime() + 7 * 86_400_000))))
        .orderBy(asc(shifts.startAt)).limit(5);
      upcoming = rows.filter((r) => !visible || visible.has(r.personId)).map((r) => ({
        label: `${ZONE_FMT({ weekday: "short", month: "short", day: "numeric" }).format(r.startAt)}, ${ZONE_FMT({ hour: "numeric", minute: "2-digit" }).format(r.startAt)} to ${ZONE_FMT({ hour: "numeric", minute: "2-digit" }).format(r.endAt)}`,
        client: `${r.first} ${r.last}`.trim(),
      }));
    }
    return { kind: "person", userId: target.id, name: contact.name, role: roleOf(contact), clients, shifts: upcoming, files: await filesWhere(mine.map((m) => m.id)) };
  }

  let channelId = target.id;
  if (target.kind === "thread") {
    const t = await threadFor(me, target.id);
    if (!t) return null;
    channelId = t.channel.id;
  }
  const ch = await channelFor(me, channelId);
  if (!ch) return null;
  const threadIds = (await db.select({ id: chatThreads.id }).from(chatThreads).where(eq(chatThreads.channelId, ch.id))).map((t) => t.id);
  const msgIds = threadIds.length ? (await db.select({ id: messages.id }).from(messages).where(inArray(messages.threadId, threadIds))).map((m) => m.id) : [];
  const files = await filesWhere(msgIds);

  if (ch.personId) {
    const [p] = await db.select({ first: people.firstName, last: people.lastName, pmi: people.pmi, waiver: people.waiverProgram }).from(people).where(eq(people.id, ch.personId));
    if (!p) return null;
    const team = await db.select({ staffId: staff.id, first: staff.firstName, last: staff.lastName, title: staff.title, userId: users.id, role: users.role })
      .from(assignments).innerJoin(staff, eq(assignments.staffId, staff.id)).leftJoin(users, and(eq(users.staffId, staff.id), eq(users.active, true)))
      .where(and(eq(assignments.personId, ch.personId), eq(assignments.active, true), eq(staff.active, true)));
    const status = await shiftStatus(team.map((t) => t.staffId), ch.personId);
    return {
      kind: "client", personId: ch.personId, name: `${p.first} ${p.last}`.trim(), pmi: p.pmi, waiver: p.waiver ?? null, files,
      team: team.map((t) => ({ userId: t.userId, name: `${t.first} ${t.last}`.trim(), role: roleOf({ title: t.title, role: t.role ?? "dsp" }), status: status.get(t.staffId)?.status ?? "", on: status.get(t.staffId)?.on ?? false }))
        .sort((a, b) => Number(b.on) - Number(a.on) || a.name.localeCompare(b.name)),
    };
  }
  const audience = await channelAudience(ch.id);
  return { kind: "channel", name: ch.name, files, members: audience.map((a) => ({ userId: a.userId, name: a.name, role: roleOf(a), status: "", on: false })) };
}
