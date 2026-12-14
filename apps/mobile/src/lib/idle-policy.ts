/**
 * The caregiver's shift session, kept in step with the server's SHIFT_POLICY
 * (src/lib/session-policy.ts): 12 hours from sign-in, locked after 2 hours without use.
 * A root test asserts the two agree. Pure, so it runs in Node and in the app.
 */
const MIN = 60_000;
const HOUR = 60 * MIN;

export const CAREGIVER_IDLE_LOCK_MS = 2 * HOUR;
export const CAREGIVER_SESSION_MS = 12 * HOUR;

/** The phone asks for Face ID again when it returns from the background after this long. */
export const BACKGROUND_LOCK_MS = 5 * MIN;

export type LocalLockState = "open" | "locked" | "expired";

export function localLockState(s: { signedInAt: number; lastActiveAt: number; backgroundedAt: number | null }, now: number): LocalLockState {
  if (now - s.signedInAt >= CAREGIVER_SESSION_MS) return "expired";
  if (now - s.lastActiveAt >= CAREGIVER_IDLE_LOCK_MS) return "locked";
  if (s.backgroundedAt != null && now - s.backgroundedAt >= BACKGROUND_LOCK_MS) return "locked";
  return "open";
}
