import { getDb, runAsSystem } from "@/db";
import { fail, ok, requireCron } from "@/evv/api";
import { runDailyMeter } from "@/lib/platform/stripe-billing";
import { getStripe, meterEventName, stripeConfigured } from "@/lib/stripe";
import { withCronHeartbeat } from "@/lib/cron-heartbeat";

/**
 * Daily usage meter (Dec 13, 2026): reports each billable agency's active clients (or active
 * caregivers) to Stripe Billing Meters, once per agency per Central day (identifier orgId-YYYY-MM-DD).
 * Scheduled in vercel.json; needs CRON_SECRET. Answers counts only.
 */
export const maxDuration = 60;

/** Heartbeat: one cron_runs row per run (counts only), alert after two failures in a row. */
export const GET = withCronHeartbeat("billing-meter", run);

async function run(req: Request) {
  try {
    requireCron(req);
    if (!stripeConfigured()) return ok({ meter: { skipped: "stripe not configured" } });
    const db = await getDb();
    const stripe = getStripe();
    const run = await runAsSystem(() =>
      runDailyMeter(db, {
        now: new Date(),
        eventName: meterEventName,
        report: async (r) => {
          await stripe.billing.meterEvents.create(
            { event_name: r.eventName, identifier: r.identifier, timestamp: r.timestamp, payload: { stripe_customer_id: r.stripeCustomerId, value: String(r.value) } },
            { idempotencyKey: `evvora-meter-${r.identifier}` },
          );
        },
      }),
    );
    return ok({ meter: run });
  } catch (e) {
    return fail(e);
  }
}
