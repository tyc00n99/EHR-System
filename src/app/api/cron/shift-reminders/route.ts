import { and, eq, gte, isNull, lte } from "drizzle-orm";
import { forEachOrganization, schema } from "@/db";
import { fail, ok, requireCron } from "@/evv/api";
import { getPolicy, makeCtx } from "@/evv/context";
import { runRescuePings } from "@/evv/rescue";
import { pushToStaff } from "@/lib/mobile/push";
import { withCronHeartbeat } from "@/lib/cron-heartbeat";

/**
 * "Shift starting in 15 minutes" pushes for the caregiver app. Runs every five minutes (vercel.json,
 * CRON_SECRET); each scheduled shift starting 10–20 minutes from now is reminded once
 * (`shifts.reminder_sent_at`). The push names no client and no place: the app shows those after
 * sign-in.
 *
 * The same run sends missed-punch rescue pings (`src/evv/rescue.ts`): a push, and a zero-PHI text
 * when the agency turned that on, to a caregiver whose shift started with no clock-in or ended
 * with the visit still open, so the punch can still be made live.
 */
export const maxDuration = 60;

/** Heartbeat: one cron_runs row per run (counts only), alert after two failures in a row. */
export const GET = withCronHeartbeat("shift-reminders", run);

async function run(req: Request) {
  try {
    requireCron(req);
    const now = Date.now();
    const runs = await forEachOrganization(async (orgId, db) => {
      const [policy, [org]] = await Promise.all([
        getPolicy(makeCtx(db, orgId, null), "MN"),
        db.select({ name: schema.organizations.name }).from(schema.organizations).where(eq(schema.organizations.id, orgId)).limit(1),
      ]);
      const rescue = await runRescuePings(db, { now: new Date(now), policy, orgName: org?.name ?? "" });
      const due = await db.select({ id: schema.shifts.id, staffId: schema.shifts.staffId }).from(schema.shifts).where(and(
        eq(schema.shifts.status, "scheduled"), isNull(schema.shifts.reminderSentAt),
        gte(schema.shifts.startAt, new Date(now + 10 * 60_000)), lte(schema.shifts.startAt, new Date(now + 20 * 60_000)),
      ));
      if (!due.length) return { reminded: 0, ...rescue };
      // Bookkeeping, not a PHI change: marked first so a slow push never sends twice.
      for (const s of due) await db.update(schema.shifts).set({ reminderSentAt: new Date(now) }).where(and(eq(schema.shifts.id, s.id), isNull(schema.shifts.reminderSentAt)));
      const sent = await pushToStaff(db, "shift_reminder", due.map((s) => s.staffId));
      return { reminded: due.length, sent, ...rescue };
    });
    return ok({ agencies: runs.map((r) => ({ ok: !r.error, ...(r.error ? { error: r.error } : r.result) })) });
  } catch (e) { return fail(e); }
}
