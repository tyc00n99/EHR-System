/**
 * Stripe subscription state and the daily usage meter (Dec 13, 2026).
 *
 * Pure rules and database steps only: no Stripe client is created here, so tests drive everything
 * with plain objects and a fake reporter. `src/lib/stripe.ts` supplies the real client.
 *
 * Runs in the system scope (the webhook has no session; the cron covers every agency). Counts and
 * Stripe ids only: no client or caregiver is named in anything sent to Stripe.
 */
import { and, eq, gte, isNotNull, isNull, ne, sql } from "drizzle-orm";
import type Stripe from "stripe";
import type { Db } from "@/db";
import * as schema from "@/db/schema";
import { audited } from "@/db/audited";
import type { OrganizationStatus } from "./org-status";
import type { BillingMetric } from "./agencies";

/* ---------- webhook ---------- */

/** What a Stripe subscription status means for the agency, or null when it changes nothing. */
export function statusForSubscription(status: string): OrganizationStatus | null {
  switch (status) {
    case "active":
      return "active";
    case "trialing":
      return "trial";
    case "past_due":
    case "unpaid":
    case "paused":
      return "past_due";
    case "canceled":
    case "incomplete_expired":
      return "suspended";
    default:
      return null; // incomplete: waiting on the first payment, nothing to change yet
  }
}

/** Verifies the Stripe-Signature header and parses the event. Throws on a bad or stale signature. */
export function verifyStripeEvent(stripe: Stripe, payload: string, signature: string | null, secret: string): Stripe.Event {
  if (!signature) throw new Error("Missing Stripe-Signature header.");
  return stripe.webhooks.constructEvent(payload, signature, secret);
}

/** The minimal event shape `applyStripeEvent` reads, so tests need not build a full Stripe.Event. */
export interface StripeEventLike {
  id: string;
  type: string;
  created: number;
  data: { object: Record<string, unknown> };
}

export type ApplyResult = { applied: boolean; reason?: "duplicate" | "ignored_type" | "no_agency" | "stale"; orgId?: string; status?: OrganizationStatus };

const HANDLED = new Set([
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "invoice.payment_failed",
  "invoice.paid",
]);

const idOf = (v: unknown): string | null => (typeof v === "string" ? v : v && typeof v === "object" && typeof (v as { id?: unknown }).id === "string" ? (v as { id: string }).id : null);

/**
 * Applies one Stripe event to the agency it belongs to. Idempotent: an event id already recorded is
 * skipped, and an event older than the newest one applied does not overwrite it. A founder's manual
 * suspension is never lifted by Stripe; Stripe's own ending (canceled) is lifted when it starts
 * again. Everything happens in one transaction, so a failure leaves nothing recorded and Stripe
 * retries.
 */
export async function applyStripeEvent(sys: Db, event: StripeEventLike): Promise<ApplyResult> {
  if (!HANDLED.has(event.type)) return { applied: false, reason: "ignored_type" };
  const obj = event.data.object;
  const customerId = idOf(obj.customer);
  const metaOrg = typeof (obj.metadata as Record<string, unknown> | undefined)?.organizationId === "string" ? ((obj.metadata as Record<string, string>).organizationId) : null;
  const at = new Date(event.created * 1000);

  return sys.transaction(async (tx) => {
    const seen = await tx.insert(schema.stripeWebhookEvents).values({ id: event.id, type: event.type }).onConflictDoNothing().returning({ id: schema.stripeWebhookEvents.id });
    if (!seen.length) return { applied: false, reason: "duplicate" } as ApplyResult;

    const [org] = await tx
      .select()
      .from(schema.organizations)
      .where(customerId ? eq(schema.organizations.stripeCustomerId, customerId) : metaOrg ? eq(schema.organizations.id, metaOrg) : sql`false`)
      .limit(1);
    if (!org) return { applied: false, reason: "no_agency" } as ApplyResult;
    await tx.update(schema.stripeWebhookEvents).set({ organizationId: org.id }).where(eq(schema.stripeWebhookEvents.id, event.id));

    const isSubscription = event.type.startsWith("customer.subscription.");
    if (org.stripeEventAt && at < org.stripeEventAt) return { applied: false, reason: "stale", orgId: org.id } as ApplyResult;

    const patch: Partial<typeof schema.organizations.$inferInsert> = { stripeEventAt: at, updatedAt: new Date() };
    let next: OrganizationStatus | null = null;
    if (isSubscription) {
      const subStatus = event.type === "customer.subscription.deleted" ? "canceled" : String(obj.status ?? "");
      patch.stripeSubscriptionId = idOf(obj.id) ?? org.stripeSubscriptionId;
      patch.stripeSubscriptionStatus = subStatus;
      next = statusForSubscription(subStatus);
      const trialEnd = typeof obj.trial_end === "number" ? new Date(obj.trial_end * 1000) : null;
      if (trialEnd) patch.trialEndsAt = trialEnd;
    } else if (event.type === "invoice.payment_failed") {
      next = "past_due";
    } else if (event.type === "invoice.paid") {
      next = org.status === "past_due" ? "active" : null;
    }

    if (next && org.suspendedReason !== "manual") {
      if (next === "suspended") {
        patch.status = "suspended";
        patch.suspendedReason = "billing";
      } else if (!(org.status === "suspended" && org.suspendedReason === "manual")) {
        patch.status = next;
        patch.suspendedReason = null;
      }
    }
    await audited(tx, { userId: null, organizationId: org.id }).update(schema.organizations, org.id, patch);
    return { applied: true, orgId: org.id, status: (patch.status ?? org.status) as OrganizationStatus } as ApplyResult;
  });
}

/* ---------- daily meter ---------- */

/** One Stripe meter event per agency per day: Stripe drops a repeat identifier, and so do we. */
export function meterIdentifier(orgId: string, day: string): string {
  return `${orgId}-${day}`;
}

/** Today's date in Minnesota, as YYYY-MM-DD. */
export function chicagoDay(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** The number billed for an agency: active clients, or active caregivers (active staff records). */
export async function billableCount(sys: Db, orgId: string, metric: BillingMetric): Promise<number> {
  if (metric === "active_caregivers") {
    const [r] = await sys.select({ n: sql<number>`count(*)::int` }).from(schema.staff).where(and(eq(schema.staff.organizationId, orgId), eq(schema.staff.active, true)));
    return Number(r?.n ?? 0);
  }
  const [r] = await sys.select({ n: sql<number>`count(*)::int` }).from(schema.people).where(and(eq(schema.people.organizationId, orgId), eq(schema.people.status, "active")));
  return Number(r?.n ?? 0);
}

export interface MeterReport {
  eventName: string;
  stripeCustomerId: string;
  value: number;
  identifier: string;
  timestamp: number;
}

export interface MeterRun {
  day: string;
  reported: number;
  skipped: number;
  failed: number;
}

/**
 * Counts every billable agency (a Stripe customer, not suspended) and reports the count once for
 * `day`. A row already reported is skipped; a row that failed is retried on the next run. The
 * reporter is injected so tests never call Stripe.
 */
export async function runDailyMeter(sys: Db, o: { now: Date; eventName: (metric: BillingMetric) => string; report: (r: MeterReport) => Promise<void> }): Promise<MeterRun> {
  const day = chicagoDay(o.now);
  const orgs = await sys
    .select({ id: schema.organizations.id, customer: schema.organizations.stripeCustomerId, metric: schema.organizations.billingMetric })
    .from(schema.organizations)
    .where(and(isNotNull(schema.organizations.stripeCustomerId), ne(schema.organizations.status, "suspended")));
  const out: MeterRun = { day, reported: 0, skipped: 0, failed: 0 };
  for (const org of orgs) {
    const identifier = meterIdentifier(org.id, day);
    const [done] = await sys.select({ id: schema.billingMeterReports.id }).from(schema.billingMeterReports).where(and(eq(schema.billingMeterReports.identifier, identifier), isNotNull(schema.billingMeterReports.reportedAt))).limit(1);
    if (done) {
      out.skipped++;
      continue;
    }
    const quantity = await billableCount(sys, org.id, org.metric);
    await sys
      .insert(schema.billingMeterReports)
      .values({ organizationId: org.id, day, metric: org.metric, quantity, identifier })
      .onConflictDoUpdate({ target: schema.billingMeterReports.identifier, set: { quantity, metric: org.metric, error: null } });
    try {
      await o.report({ eventName: o.eventName(org.metric), stripeCustomerId: org.customer!, value: quantity, identifier, timestamp: Math.floor(o.now.getTime() / 1000) });
      await sys.update(schema.billingMeterReports).set({ reportedAt: o.now, error: null }).where(eq(schema.billingMeterReports.identifier, identifier));
      out.reported++;
    } catch (e) {
      const message = e instanceof Error ? e.message.slice(0, 200) : "Report failed.";
      await sys.update(schema.billingMeterReports).set({ error: message }).where(and(eq(schema.billingMeterReports.identifier, identifier), isNull(schema.billingMeterReports.reportedAt)));
      out.failed++;
    }
  }
  return out;
}

/** The latest reported count for an agency in the last 40 days, for the Settings card. */
export async function lastMeterReport(db: Db, orgId: string, now = new Date()): Promise<{ day: string; quantity: number } | null> {
  const since = new Date(now.getTime() - 40 * 86_400_000).toISOString().slice(0, 10);
  const [r] = await db
    .select({ day: schema.billingMeterReports.day, quantity: schema.billingMeterReports.quantity })
    .from(schema.billingMeterReports)
    .where(and(eq(schema.billingMeterReports.organizationId, orgId), isNotNull(schema.billingMeterReports.reportedAt), gte(schema.billingMeterReports.day, since)))
    .orderBy(sql`${schema.billingMeterReports.day} desc`)
    .limit(1);
  return r ?? null;
}
