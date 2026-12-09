/**
 * When a client's signing code will actually change, or why it will not.
 *
 * The weekly job (`/api/cron/rotate-client-codes`, Mondays 14:00 UTC in vercel.json) only replaces a
 * code it can text: texting must be configured, and the client must be active, have a mobile number
 * and have agreed to texts. Before Dec 9, 2026 the record printed "rotates <set date + 7 days>"
 * regardless, so a client whose code could never rotate showed a date that had long passed.
 */

/** Must match CODE_ROTATION_DAYS in client-code.ts and the cron schedule in vercel.json. */
export const ROTATION_DAYS = 7;
const RUN_DAY_UTC = 1; // Monday
const RUN_HOUR_UTC = 14;

export type Rotation = { on: Date; reason?: undefined } | { on: null; reason: string };

export function nextCodeRotation(p: { setAt: Date | null; active: boolean; phone: string | null; smsConsent: boolean }, textingOn: boolean, now = new Date()): Rotation {
  if (!p.setAt) return { on: null, reason: "No code yet" };
  if (!textingOn) return { on: null, reason: "Not rotating: texting is off" };
  if (!p.active) return { on: null, reason: "Not rotating: client is not active" };
  if (!p.phone) return { on: null, reason: "Not rotating: no mobile number" };
  if (!p.smsConsent) return { on: null, reason: "Not rotating: no consent to texts" };
  // The first weekly run at or after now that finds the code older than the rotation period.
  const due = new Date(Math.max(now.getTime(), p.setAt.getTime() + ROTATION_DAYS * 86_400_000));
  const run = new Date(Date.UTC(due.getUTCFullYear(), due.getUTCMonth(), due.getUTCDate(), RUN_HOUR_UTC));
  while (run.getUTCDay() !== RUN_DAY_UTC || run.getTime() < due.getTime()) run.setUTCDate(run.getUTCDate() + 1);
  return { on: run };
}
