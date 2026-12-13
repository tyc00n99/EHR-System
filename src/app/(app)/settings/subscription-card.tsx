import { eq } from "drizzle-orm";
import { Badge, Card, Properties, type Tone } from "@/components/kit";
import { getDb, schema } from "@/db";
import { billableCount, lastMeterReport } from "@/lib/platform/stripe-billing";
import { getStripe, stripeConfigured } from "@/lib/stripe";
import { fmtDate, fmtMoney } from "@/lib/format";
import { SUPPORT_EMAIL } from "@/lib/platform/org-status";
import { PortalButton } from "./portal-button";

const STATUS: Record<string, { label: string; tone: Tone }> = {
  active: { label: "Active", tone: "ok" },
  trial: { label: "Free trial", tone: "accent" },
  past_due: { label: "Payment past due", tone: "warn" },
  suspended: { label: "Suspended", tone: "danger" },
};

/** The agency's next invoice from Stripe, or a sentence saying why there is none. Never throws. */
async function nextInvoice(customer: string | null): Promise<string> {
  if (!stripeConfigured()) return "Billing is not connected yet";
  if (!customer) return "No billing account yet";
  try {
    const inv = await getStripe().invoices.createPreview({ customer });
    const when = inv.next_payment_attempt ?? inv.period_end;
    return `${fmtMoney(inv.amount_due / 100)}${when ? `, due ${fmtDate(new Date(when * 1000))}` : ""} (so far this period)`;
  } catch {
    return "No upcoming invoice";
  }
}

/**
 * Settings → Organization: the agency's EVVora subscription (Dec 13, 2026). Administrators only;
 * the page decides that. Shows the plan, what it is metered on, today's billable count and the next
 * invoice, with one button into the Stripe Customer Portal for cards and invoices.
 */
export async function SubscriptionCard({ organizationId }: { organizationId: string }) {
  const db = await getDb();
  const [org] = await db.select().from(schema.organizations).where(eq(schema.organizations.id, organizationId)).limit(1);
  if (!org) return null;
  const [count, last, invoice] = await Promise.all([billableCount(db, org.id, org.billingMetric), lastMeterReport(db, org.id), nextInvoice(org.stripeCustomerId)]);
  const st = STATUS[org.status] ?? STATUS.active;
  const unit = org.billingMetric === "active_caregivers" ? "active caregiver" : "active client";
  return (
    <Card title="Subscription & Billing" padded>
      <Properties
        labelWidth={110}
        items={[
          { icon: "check", label: "Status", value: <span className="inline-flex flex-wrap items-center gap-2"><Badge tone={st.tone}>{st.label}</Badge>{org.status === "trial" && org.trialEndsAt ? <span className="text-[13px] text-muted-foreground">until {fmtDate(org.trialEndsAt)}</span> : null}</span> },
          { icon: "money", label: "Plan", value: `${org.billingPlan.charAt(0).toUpperCase()}${org.billingPlan.slice(1)}, per ${unit}` },
          { icon: "clients", label: "Billable now", value: <span><span className="tabular-nums">{count}</span> {count === 1 ? unit : `${unit}s`}{last ? <span className="text-[13px] text-muted-foreground"> (last reported {fmtDate(last.day)}: {last.quantity})</span> : null}</span> },
          { icon: "calendar", label: "Next invoice", value: invoice },
        ]}
      />
      {org.status === "past_due" && <p className="mt-3 text-[13px] text-warn">The last payment did not go through. Update the card below to keep the account open.</p>}
      <div className="mt-4">
        {org.stripeCustomerId && stripeConfigured() ? (
          <PortalButton />
        ) : (
          <p className="text-[13px] text-muted-foreground">Questions about billing: <a className="text-clay-text hover:underline" href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a></p>
        )}
      </div>
    </Card>
  );
}
