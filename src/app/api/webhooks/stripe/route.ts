import { getDb, runAsSystem } from "@/db";
import { applyStripeEvent, verifyStripeEvent } from "@/lib/platform/stripe-billing";
import { stripeForWebhooks } from "@/lib/stripe";

/**
 * Stripe → EVVora subscription state (Dec 13, 2026). The signature is checked against
 * STRIPE_WEBHOOK_SECRET before anything is read; the event then updates the agency's status in one
 * idempotent transaction. Answers ids and outcomes only, never agency data.
 */
export const runtime = "nodejs";

export async function POST(req: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  if (!secret) return Response.json({ error: "Stripe webhooks are not configured." }, { status: 503 });
  const payload = await req.text();
  let event;
  try {
    event = verifyStripeEvent(stripeForWebhooks(), payload, req.headers.get("stripe-signature"), secret);
  } catch {
    return Response.json({ error: "Invalid signature." }, { status: 400 });
  }
  try {
    const db = await getDb();
    const result = await runAsSystem(() => applyStripeEvent(db, event as unknown as Parameters<typeof applyStripeEvent>[1]));
    return Response.json({ received: true, ...result });
  } catch (e) {
    console.error("[stripe webhook] failed", event.type, e instanceof Error ? e.name : "error");
    return Response.json({ error: "Could not apply the event." }, { status: 500 });
  }
}
