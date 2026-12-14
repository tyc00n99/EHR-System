/**
 * The only words a push notification may carry (Dec 13, 2026). Expo's push service and Apple's and
 * Google's behind it are not covered by a BAA, and a lock screen is read by whoever holds the phone,
 * so a push names no client, address, diagnosis, service or time. The app opens to the right screen
 * from `data.screen`; everything else is fetched after sign-in.
 *
 * Pure and dependency-free so the tests and the cron share it.
 */

export type PushKind = "open_shift" | "shift_reminder" | "clock_out_reminder" | "missed_clock_in_rescue" | "missed_clock_out_rescue";

export const PUSH_TEXT: Record<PushKind, { title: string; body: string; screen: "open-shifts" | "today" }> = {
  open_shift: { title: "EVVora", body: "New open shift available", screen: "open-shifts" },
  shift_reminder: { title: "EVVora", body: "Shift starting in 15 minutes", screen: "today" },
  // Sent from EVV when the office asks a caregiver to finish an open shift on their phone.
  clock_out_reminder: { title: "EVVora", body: "Please clock out of your shift", screen: "today" },
  // Missed-punch rescue (Dec 14, 2026): sent by the five-minute cron before a forgotten punch becomes a manual edit.
  missed_clock_in_rescue: { title: "EVVora", body: "You have a scheduled shift without a clock-in. Open EVVora now to verify live.", screen: "today" },
  missed_clock_out_rescue: { title: "EVVora", body: "Your scheduled shift ended. Remember to clock out live in EVVora.", screen: "today" },
};

export interface ExpoPushMessage {
  to: string;
  title: string;
  body: string;
  sound: "default";
  priority: "high";
  data: { kind: PushKind; screen: string };
}

/** Expo push tokens look like ExponentPushToken[xxxxxxxx] (or ExpoPushToken[...]). */
export function isExpoPushToken(t: unknown): t is string {
  return typeof t === "string" && /^Expo(nent)?PushToken\[[A-Za-z0-9_-]{8,200}\]$/.test(t);
}

/** One push message per token, built from the fixed text only. Takes no other input by design. */
export function buildPushMessages(kind: PushKind, tokens: string[]): ExpoPushMessage[] {
  const t = PUSH_TEXT[kind];
  return [...new Set(tokens.filter(isExpoPushToken))].map((to) => ({ to, title: t.title, body: t.body, sound: "default", priority: "high", data: { kind, screen: t.screen } }));
}

const PHI_SHAPES: RegExp[] = [
  /\b\d{8}\b/, // PMI
  /\b\d{3}-?\d{2}-?\d{4}\b/, // SSN
  /\b\d{1,5}\s+\w+\s+(st|street|ave|avenue|rd|road|blvd|dr|drive|ln|lane|way|ct|court)\b/i, // street address
  /\b(diagnos|dementia|autism|seizure|medication|insulin|behavior|incident|H2014|H2015|S5135|T2017|T1019)/i,
];

/**
 * Throws when a push body would carry anything but the fixed sentences, or a PHI shape, or a
 * listed name. The send path calls it on every message, so a future edit that adds a client's
 * name to a push fails loudly instead of leaking.
 */
export function assertZeroPhiPush(messages: Pick<ExpoPushMessage, "title" | "body" | "data">[], names: string[] = []): void {
  const allowed = new Set(Object.values(PUSH_TEXT).flatMap((t) => [t.title, t.body]));
  for (const m of messages) {
    const text = `${m.title}\n${m.body}\n${JSON.stringify(m.data)}`;
    if (!allowed.has(m.title) || !allowed.has(m.body)) throw new Error("Push text must be one of the fixed zero-PHI sentences.");
    if (PHI_SHAPES.some((re) => re.test(text))) throw new Error("Push payload looks like it carries PHI.");
    for (const n of names) if (n.trim().length >= 2 && text.toLowerCase().includes(n.trim().toLowerCase())) throw new Error("Push payload names a person.");
    const keys = Object.keys(m.data).sort().join(",");
    if (keys !== "kind,screen") throw new Error("Push data may carry only kind and screen.");
  }
}
