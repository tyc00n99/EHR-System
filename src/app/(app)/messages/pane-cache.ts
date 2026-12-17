"use client";

/**
 * The browser's memory of conversations already opened or warmed (Dec 17, 2026), so switching
 * between them is instant. Each entry is shown at once and re-read in the background, so nothing
 * stays stale for long. Kept in memory only (never localStorage: messages are PHI) and dropped on
 * reload. Reads go through `/messages/pane`, a GET, so several run side by side.
 */
import type { ConversationDetails } from "@/db/message-queries";
import { targetKey, type ChatTarget } from "./target";
import type { Inbox, OpenView } from "./view";

type Entry = { view: OpenView; at: number };

const views = new Map<string, Entry>();
const details = new Map<string, ConversationDetails | null>();
const inflight = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();
let storeVersion = 0;
const MAX = 40;

function emit() { storeVersion += 1; for (const l of listeners) l(); }
export function subscribePanes(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; }
export const paneVersion = () => storeVersion;

// `version` is the store version the caller read: passing it keeps a memoising compiler from
// reusing an answer read before the store changed.
export const cachedView = (key: string, version: number): Entry | undefined => (version >= 0 ? views.get(key) : undefined);
export const cachedDetails = (key: string, version: number): ConversationDetails | null | undefined => (version >= 0 ? details.get(key) : undefined);

function remember<T>(m: Map<string, T>, key: string, v: T) {
  m.delete(key);
  m.set(key, v);
  while (m.size > MAX) m.delete(m.keys().next().value as string);
}

/** Put a view the server already rendered into memory, when it is newer than what is there. */
export function seedView(view: OpenView, at: number) {
  if (!view) return;
  const key = targetKey(view.target);
  const had = views.get(key);
  if (had && had.at >= at) return;
  remember(views, key, { view, at });
}

const url = (t: ChatTarget, part?: "details") => `/messages/pane?kind=${t.kind}&id=${t.id}${part ? "&part=details" : ""}`;

/** Read a conversation (again). Resolves once the cache holds the answer. */
export function loadPane(t: ChatTarget): Promise<void> {
  const key = targetKey(t);
  const running = inflight.get(key);
  if (running) return running;
  const p = fetch(url(t), { cache: "no-store", credentials: "same-origin" })
    .then((r) => (r.ok ? r.json() : null))
    .then((j: { view: OpenView; now: number } | null) => {
      if (!j) return;
      const had = views.get(key);
      if (!had || had.at <= j.now) remember(views, key, { view: j.view, at: j.now });
      // A home channel answers under the channel's own key too.
      if (j.view && targetKey(j.view.target) !== key) seedView(j.view, j.now);
      emit();
    })
    .catch(() => {})
    .finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

/** Warm a conversation nobody has opened yet. Does nothing when it is already in memory. */
export function warmPane(t: ChatTarget) {
  if (!views.has(targetKey(t))) void loadPane(t);
}

export function loadDetails(t: ChatTarget, version: string): Promise<void> {
  const key = `${targetKey(t)}:${version}`;
  const ikey = `d:${key}`;
  const running = inflight.get(ikey);
  if (running) return running;
  const p = fetch(url(t, "details"), { cache: "no-store", credentials: "same-origin" })
    .then((r) => (r.ok ? r.json() : { details: null }))
    .then((j: { details: ConversationDetails | null }) => { remember(details, key, j.details); emit(); })
    .catch(() => {})
    .finally(() => inflight.delete(ikey));
  inflight.set(ikey, p);
  return p;
}

/** The newest Details already read for a conversation, whatever version it was read at. */
export function latestDetails(t: ChatTarget, version: number): ConversationDetails | null | undefined {
  if (version < 0) return undefined;
  const prefix = `${targetKey(t)}:`;
  let out: ConversationDetails | null | undefined;
  for (const [k, v] of details) if (k.startsWith(prefix)) out = v;
  return out;
}

let inbox: Inbox | null = null;
let inboxRun: Promise<Inbox | null> | null = null;

/** The list the floating sheet last read, so reopening it shows something at once. */
export const cachedInbox = (version: number): Inbox | null => (version >= 0 ? inbox : null);

/** Read the inbox (again), side by side with any conversation reads. */
export function loadInbox(): Promise<Inbox | null> {
  if (inboxRun) return inboxRun;
  inboxRun = fetch("/messages/pane?part=inbox", { cache: "no-store", credentials: "same-origin" })
    .then((r) => (r.ok ? r.json() : null))
    .then((j: { inbox: Inbox } | null) => { if (j?.inbox) { inbox = j.inbox; emit(); } return inbox; })
    .catch(() => inbox)
    .finally(() => { inboxRun = null; });
  return inboxRun;
}
