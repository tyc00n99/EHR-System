/**
 * Automatic logoff (HIPAA §164.312(a)(2)(iii)), Dec 13, 2026. Pure, so the rules are tested
 * without a database.
 *
 * - Office logins (admin, supervisor): signed out after 30 minutes with no activity, and after
 *   12 hours whatever happens.
 * - Caregivers (dsp): one 12-hour shift session. Two hours with no activity locks it; signing in
 *   again (Face ID or password) picks up where they left off. The open visit lives on the server
 *   and in the phone's offline queue, so a lock never loses it.
 *
 * Activity is a page load or the idle banner's ping (`/api/session/ping`), which the browser sends
 * while someone is typing, so a long note being written is not "idle".
 */
export type SessionRole = "admin" | "supervisor" | "dsp";

export interface SessionPolicy {
  /** No activity for this long ends (office) or locks (caregiver) the session. */
  idleMs: number;
  /** The session never outlives this, measured from sign-in. */
  absoluteMs: number;
  /** What idleness does: office sessions end, caregiver sessions lock. */
  onIdle: "expire" | "lock";
}

const MIN = 60_000;
const HOUR = 60 * MIN;

export const OFFICE_POLICY: SessionPolicy = { idleMs: 30 * MIN, absoluteMs: 12 * HOUR, onIdle: "expire" };
export const SHIFT_POLICY: SessionPolicy = { idleMs: 2 * HOUR, absoluteMs: 12 * HOUR, onIdle: "lock" };

/** How often a page load may write `last_activity_at`. Pings always write. */
export const TOUCH_THROTTLE_MS = 2 * MIN;
/** The browser warns this long before the idle limit. */
export const WARN_BEFORE_MS = 2 * MIN;

export function sessionPolicy(role: SessionRole): SessionPolicy {
  return role === "dsp" ? SHIFT_POLICY : OFFICE_POLICY;
}

export type SessionState =
  | { state: "active"; idleRemainingMs: number; absoluteRemainingMs: number }
  | { state: "expired"; reason: "timeout" | "absolute" }
  | { state: "locked" };

export function evaluateSession(s: { role: SessionRole; createdAt: Date; lastActivityAt: Date | null; lockedAt: Date | null; expiresAt: Date }, now: Date): SessionState {
  const p = sessionPolicy(s.role);
  const t = now.getTime();
  const absoluteEnd = Math.min(s.createdAt.getTime() + p.absoluteMs, s.expiresAt.getTime());
  if (t >= absoluteEnd) return { state: "expired", reason: "absolute" };
  if (s.lockedAt) return { state: "locked" };
  const last = (s.lastActivityAt ?? s.createdAt).getTime();
  const idleRemainingMs = last + p.idleMs - t;
  if (idleRemainingMs <= 0) return p.onIdle === "lock" ? { state: "locked" } : { state: "expired", reason: "timeout" };
  return { state: "active", idleRemainingMs, absoluteRemainingMs: absoluteEnd - t };
}

/** Whether a page load should write a fresh `last_activity_at`. */
export function shouldTouch(lastActivityAt: Date | null, now: Date): boolean {
  return !lastActivityAt || now.getTime() - lastActivityAt.getTime() >= TOUCH_THROTTLE_MS;
}

/** Hours a new session may last: the role's absolute limit. */
export function sessionHoursFor(role: SessionRole): number {
  return sessionPolicy(role).absoluteMs / HOUR;
}
