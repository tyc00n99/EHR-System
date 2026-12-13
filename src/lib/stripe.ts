import "server-only";
import Stripe from "stripe";
import type { BillingMetric } from "@/lib/platform/agencies";

/**
 * EVVora's own subscription billing (Dec 13, 2026): agencies pay EVVora through Stripe, metered
 * per active client or per active caregiver. This is not claims billing (that is Waystar).
 *
 * Fails soft when unset: `stripeConfigured()` is false in local development and every caller says
 * so instead of throwing. Secrets stay on the server; nothing here logs them.
 *
 *  STRIPE_SECRET_KEY            sk_live_… / sk_test_… (or a restricted key)
 *  STRIPE_WEBHOOK_SECRET        whsec_… for POST /api/webhooks/stripe
 *  STRIPE_PRICE_ID_PER_CLIENT   metered price on the active-clients meter
 *  STRIPE_PRICE_ID_PER_CAREGIVER metered price on the active-caregivers meter
 *  STRIPE_METER_EVENT_CLIENTS / STRIPE_METER_EVENT_CAREGIVERS  the meters' event names
 *    (default evvora_active_clients / evvora_active_caregivers)
 */
export function stripeConfigured(): boolean {
  return Boolean(process.env.STRIPE_SECRET_KEY?.trim());
}

let client: Stripe | null = null;
export function getStripe(): Stripe {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key) throw new Error("Stripe is not configured (STRIPE_SECRET_KEY).");
  client ??= new Stripe(key, { appInfo: { name: "EVVora" }, maxNetworkRetries: 2 });
  return client;
}

/** A client that can only verify webhook signatures (no API key needed for that). */
export function stripeForWebhooks(): Stripe {
  return stripeConfigured() ? getStripe() : new Stripe("sk_test_webhook_verification_only");
}

export function priceIdFor(metric: BillingMetric): string | null {
  const v = metric === "active_caregivers" ? process.env.STRIPE_PRICE_ID_PER_CAREGIVER : process.env.STRIPE_PRICE_ID_PER_CLIENT;
  return v?.trim() || null;
}

export function meterEventName(metric: BillingMetric): string {
  return metric === "active_caregivers"
    ? process.env.STRIPE_METER_EVENT_CAREGIVERS?.trim() || "evvora_active_caregivers"
    : process.env.STRIPE_METER_EVENT_CLIENTS?.trim() || "evvora_active_clients";
}

/** Link to the customer in the Stripe dashboard (test mode when the key is a test key). */
export function stripeCustomerUrl(customerId: string): string {
  const test = (process.env.STRIPE_SECRET_KEY ?? "").includes("_test_");
  return `https://dashboard.stripe.com/${test ? "test/" : ""}customers/${encodeURIComponent(customerId)}`;
}

/** Creates the agency's Stripe customer. Idempotent per agency. Only the agency's name and id go to Stripe. */
export async function createStripeCustomer(org: { id: string; name: string }, email: string | null): Promise<string> {
  const c = await getStripe().customers.create(
    { name: org.name, ...(email ? { email } : {}), metadata: { organizationId: org.id } },
    { idempotencyKey: `evvora-customer-${org.id}` },
  );
  return c.id;
}

/** Starts the metered subscription. The webhook records it on the organisation. */
export async function startSubscription(org: { id: string; stripeCustomerId: string; billingMetric: BillingMetric; trialEndsAt: Date | null }): Promise<string> {
  const price = priceIdFor(org.billingMetric);
  if (!price) throw new Error(org.billingMetric === "active_caregivers" ? "Set STRIPE_PRICE_ID_PER_CAREGIVER first." : "Set STRIPE_PRICE_ID_PER_CLIENT first.");
  const trialEnd = org.trialEndsAt && org.trialEndsAt.getTime() > Date.now() + 60_000 ? Math.floor(org.trialEndsAt.getTime() / 1000) : undefined;
  const sub = await getStripe().subscriptions.create(
    { customer: org.stripeCustomerId, items: [{ price }], metadata: { organizationId: org.id }, ...(trialEnd ? { trial_end: trialEnd } : {}) },
    { idempotencyKey: `evvora-subscription-${org.id}-${price}` },
  );
  return sub.id;
}
