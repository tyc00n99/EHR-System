/**
 * What a conversation is, as both the server and the browser name it (Dec 10, 2026). A direct
 * message is named by the other person's login id, a channel by its id (its own conversation is the
 * empty-titled thread), a named thread by its id. Plain data: no server code, no PHI, only ids.
 */
export type ChatTarget = { kind: "dm" | "channel" | "thread"; id: string };

export const targetKey = (t: ChatTarget) => `${t.kind}:${t.id}`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A target from untrusted input, or null. */
export function readTarget(x: unknown): ChatTarget | null {
  if (!x || typeof x !== "object") return null;
  const { kind, id } = x as { kind?: unknown; id?: unknown };
  if ((kind !== "dm" && kind !== "channel" && kind !== "thread") || typeof id !== "string" || !UUID.test(id)) return null;
  return { kind, id };
}
