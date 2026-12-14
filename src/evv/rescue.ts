import "server-only";
import { and, eq, exists, gte, inArray, isNull, lte, notExists, sql } from "drizzle-orm";
import { schema, type Db } from "@/db";
import type { EvvPolicy } from "@/db/schema";
import { pushToStaff } from "@/lib/mobile/push";
import type { PushKind } from "@/lib/mobile/push-payload";
import { sendSms, smsConfigured, type SmsResult } from "@/lib/sms";
import { rescueSmsText, rescueWindows } from "./rescue-text";

export { rescueSmsText, rescueWindows, assertZeroPhiSms } from "./rescue-text";

/**
 * Missed-punch rescue pings (Dec 14, 2026). A caregiver who forgets to clock in or out gets nudged
 * while the visit can still be verified live, instead of the office fixing it later as a manual
 * edit that costs the month's MN DHS real-time rate. Runs inside the five-minute shift-reminder
 * cron, once per agency.
 *
 * - Missed clock-in: a scheduled shift that started `lateClockInMinutes` to 45 minutes ago with no
 *   visit linked to it.
 * - Missed clock-out: a shift that ended `lateClockOutMinutes` to 60 minutes ago whose linked visit
 *   is still open.
 *
 * Each shift is marked before anything is sent (a conditional update, the same race-safe pattern
 * as `reminder_sent_at`), so a slow push or two overlapping runs never ping twice. The push and the
 * optional text carry fixed zero-PHI words only.
 */

export interface RescueDeps {
  push?: (db: Db, kind: PushKind, staffIds: string[]) => Promise<number>;
  sms?: (to: string, body: string) => Promise<SmsResult>;
  smsReady?: () => boolean;
}

export interface RescueResult { lateInRescued: number; lateOutRescued: number; pushed: number; smsSent: number }

type RescuePolicy = Pick<EvvPolicy, "rescuePingsEnabled" | "lateClockInMinutes" | "lateClockOutMinutes" | "rescueSmsFallback">;

export async function runRescuePings(db: Db, opts: { now: Date; policy: RescuePolicy; orgName: string }, deps: RescueDeps = {}): Promise<RescueResult> {
  const out: RescueResult = { lateInRescued: 0, lateOutRescued: 0, pushed: 0, smsSent: 0 };
  if (!opts.policy.rescuePingsEnabled) return out;
  const push = deps.push ?? pushToStaff;
  const win = rescueWindows(opts.now, opts.policy);
  const s = schema.shifts, v = schema.visits;

  // Missed clock-in: still scheduled, inside the window, and no visit claims the shift.
  const lateIn = await db.update(s).set({ lateClockInRescueSentAt: opts.now }).where(and(
    eq(s.status, "scheduled"), isNull(s.lateClockInRescueSentAt),
    gte(s.startAt, win.clockIn.from), lte(s.startAt, win.clockIn.to),
    notExists(db.select({ one: sql`1` }).from(v).where(eq(v.shiftId, s.id))),
  )).returning({ id: s.id, staffId: s.staffId });

  // Missed clock-out: ended inside the window, and the visit linked to it is still open.
  const lateOut = await db.update(s).set({ lateClockOutRescueSentAt: opts.now }).where(and(
    inArray(s.status, ["scheduled", "in_progress"]), isNull(s.lateClockOutRescueSentAt),
    gte(s.endAt, win.clockOut.from), lte(s.endAt, win.clockOut.to),
    exists(db.select({ one: sql`1` }).from(v).where(and(eq(v.shiftId, s.id), isNull(v.clockOutAt)))),
  )).returning({ id: s.id, staffId: s.staffId });

  out.lateInRescued = lateIn.length;
  out.lateOutRescued = lateOut.length;
  if (lateIn.length) out.pushed += await push(db, "missed_clock_in_rescue", lateIn.map((r) => r.staffId));
  if (lateOut.length) out.pushed += await push(db, "missed_clock_out_rescue", lateOut.map((r) => r.staffId));

  // Text fallback: only on the agency's say-so, only with Twilio under a signed BAA, only to
  // caregivers who consented and have a number.
  const smsReady = deps.smsReady ?? smsConfigured;
  if (opts.policy.rescueSmsFallback && smsReady() && (lateIn.length || lateOut.length)) {
    const send = deps.sms ?? sendSms;
    const ids = [...new Set([...lateIn, ...lateOut].map((r) => r.staffId))];
    const people = await db.select({ id: schema.staff.id, phone: schema.staff.phone, consent: schema.staff.smsConsent, active: schema.staff.active })
      .from(schema.staff).where(inArray(schema.staff.id, ids));
    const reachable = new Map(people.filter((p) => p.consent && p.active && p.phone).map((p) => [p.id, p.phone!]));
    const jobs: [string, "in" | "out"][] = [...lateIn.map((r) => [r.staffId, "in"] as [string, "in"]), ...lateOut.map((r) => [r.staffId, "out"] as [string, "out"])];
    for (const [staffId, kind] of jobs) {
      const phone = reachable.get(staffId);
      if (!phone) continue;
      try {
        const r = await send(phone, rescueSmsText(opts.orgName, kind));
        if (r.sent) out.smsSent++;
      } catch {
        // A failed text never stops the rest; nothing about the caregiver is logged.
      }
    }
  }
  return out;
}
