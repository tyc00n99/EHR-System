/**
 * The EVVora phone app is a Capacitor shell around this site (mobile/). It identifies itself with
 * "EVVoraApp" in the user agent (capacitor.config.ts appendUserAgent), or an x-evvora-native: 1
 * header. Inside it, nobody sees the marketing site: "/" and the public pages redirect to /clock
 * (next.config.ts), and sign-in lands on /clock.
 */
export const NATIVE_UA_PATTERN = "EVVoraApp|Capacitor";
const NATIVE_UA = new RegExp(NATIVE_UA_PATTERN, "i");

/** Where the app starts and where a sign-in from the app lands. */
export const NATIVE_HOME = "/clock";

export function isNativeApp(h: Pick<Headers, "get">): boolean {
  return h.get("x-evvora-native") === "1" || NATIVE_UA.test(h.get("user-agent") ?? "");
}

/**
 * A ?next= value is used only when it is a path on this site: it starts with one "/" and not "//"
 * or "/\" (both of which a browser reads as another host), with no control characters.
 */
export function safeNext(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 512) return null;
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return null;
  if (/[\u0000-\u001f\u007f\\]/.test(raw)) return null;
  return raw;
}
