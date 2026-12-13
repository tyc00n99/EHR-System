import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { runAsSystem, schema, type Db } from "@/db";
import { assertZeroPhiPush, buildPushMessages, isExpoPushToken, type PushKind } from "./push-payload";

/**
 * Expo push for the caregiver app. Tokens are registered per phone after sign-in; sends go through
 * Expo's push service (https://exp.host), which relays to Apple and Google. The message text is
 * built only by `buildPushMessages` and checked by `assertZeroPhiPush` right before it leaves, so
 * a push can never name a client. Sending is best-effort: a failed push never fails the action
 * that caused it, and nothing about the recipients is logged.
 */

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";

export const pushTokenInput = z.object({
  expoPushToken: z.string().refine(isExpoPushToken, "Not an Expo push token."),
  platform: z.enum(["ios", "android"]),
});

/** Registers (or refreshes) this phone's token for the signed-in caregiver. */
export async function registerPushToken(db: Db, user: { id: string; staffId: string; organizationId: string }, raw: unknown, now = new Date()) {
  const d = pushTokenInput.parse(raw);
  // A phone that moved to another login (or agency) stops receiving the old one's pushes. The token
  // is unique across agencies, so this one clean-up runs as the system.
  await runAsSystem(() => db.delete(schema.devicePushTokens).where(and(eq(schema.devicePushTokens.expoPushToken, d.expoPushToken))));
  const [row] = await db.insert(schema.devicePushTokens).values({
    organizationId: user.organizationId, userId: user.id, staffId: user.staffId, expoPushToken: d.expoPushToken, platform: d.platform, active: true, lastSeenAt: now,
  }).returning({ id: schema.devicePushTokens.id });
  return row;
}

/** Active push tokens for these caregivers, in the current tenant scope. */
export async function tokensForStaff(db: Db, staffIds: string[]): Promise<string[]> {
  if (!staffIds.length) return [];
  const rows = await db.select({ t: schema.devicePushTokens.expoPushToken }).from(schema.devicePushTokens)
    .where(and(inArray(schema.devicePushTokens.staffId, [...new Set(staffIds)]), eq(schema.devicePushTokens.active, true)));
  return rows.map((r) => r.t);
}

type Fetch = typeof fetch;

/** Sends one fixed zero-PHI push to these caregivers' phones. Returns how many messages Expo accepted. */
export async function pushToStaff(db: Db, kind: PushKind, staffIds: string[], f: Fetch = fetch): Promise<number> {
  try {
    const messages = buildPushMessages(kind, await tokensForStaff(db, staffIds));
    if (!messages.length) return 0;
    assertZeroPhiPush(messages);
    let sent = 0;
    for (let i = 0; i < messages.length; i += 100) {
      const batch = messages.slice(i, i + 100);
      const res = await f(EXPO_PUSH_URL, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json", ...(process.env.EXPO_ACCESS_TOKEN ? { authorization: `Bearer ${process.env.EXPO_ACCESS_TOKEN}` } : {}) },
        body: JSON.stringify(batch),
      });
      if (!res.ok) { console.error("[push] expo answered", res.status); continue; }
      const body = (await res.json().catch(() => null)) as { data?: { status?: string; details?: { error?: string } }[] } | null;
      const tickets = body?.data ?? [];
      // A phone that uninstalled the app: stop sending to it.
      const gone = batch.filter((_, j) => tickets[j]?.details?.error === "DeviceNotRegistered").map((m) => m.to);
      if (gone.length) await db.update(schema.devicePushTokens).set({ active: false, updatedAt: new Date() }).where(inArray(schema.devicePushTokens.expoPushToken, gone));
      sent += tickets.filter((t) => t?.status === "ok").length;
    }
    return sent;
  } catch (e) {
    console.error("[push] failed", e instanceof Error ? e.name : "unknown");
    return 0;
  }
}
