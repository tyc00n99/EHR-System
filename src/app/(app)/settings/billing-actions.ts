"use server";

import { headers } from "next/headers";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { audited } from "@/db/audited";
import { requireUser } from "@/lib/auth";
import { getStripe, stripeConfigured } from "@/lib/stripe";

/**
 * Opens the Stripe Customer Portal for the signed-in agency (Settings → Subscription & Billing).
 * Agency administrators only. Returns the portal URL; the button sends the browser there.
 */
export async function openBillingPortal(): Promise<{ ok: true; url: string } | { ok: false; message: string }> {
  const user = await requireUser();
  if (user.role !== "admin") return { ok: false, message: "Only an administrator can manage billing." };
  if (!stripeConfigured()) return { ok: false, message: "Billing is not set up on this deployment yet." };
  const db = await getDb();
  const [org] = await db.select({ id: schema.organizations.id, customer: schema.organizations.stripeCustomerId }).from(schema.organizations).where(eq(schema.organizations.id, user.organizationId)).limit(1);
  if (!org?.customer) return { ok: false, message: "Your billing account is not set up yet. Contact support@evvorahealth.com." };
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  try {
    const session = await getStripe().billingPortal.sessions.create({ customer: org.customer, return_url: `${proto}://${host}/settings` });
    await audited(db, { userId: user.id, organizationId: org.id }).event("reveal", org.id, "organizations", { field: "billing_portal" });
    return { ok: true, url: session.url };
  } catch (e) {
    console.error("[billing portal] failed", e instanceof Error ? e.name : "error");
    return { ok: false, message: "Stripe could not open the billing portal. Try again in a minute." };
  }
}
