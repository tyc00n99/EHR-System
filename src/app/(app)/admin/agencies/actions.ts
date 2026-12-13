"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { getDb, runAsSystem, schema } from "@/db";
import { audited } from "@/db/audited";
import { emailConfigured, sendEmail } from "@/lib/email";
import { requirePlatformAdmin } from "@/lib/platform/guard";
import { AgencyInputError, createAgency, inviteEmail, reissueInvite, setAgencyStatus, setPlatformAdmin, type BillingMetric } from "@/lib/platform/agencies";
import { createStripeCustomer, startSubscription, stripeConfigured } from "@/lib/stripe";

export interface CreateAgencyState {
  ok?: boolean;
  message?: string;
  agencyName?: string;
  adminEmail?: string;
  /** Shown once when the invite could not be emailed. */
  inviteLink?: string;
  emailed?: boolean;
  stripe?: "created" | "off" | "failed";
}

async function origin(): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "");

async function deliverInvite(agencyName: string, email: string, token: string): Promise<{ emailed: boolean; link: string }> {
  const link = `${await origin()}/reset?invite=1&token=${token}`;
  if (!emailConfigured()) return { emailed: false, link };
  const msg = inviteEmail(agencyName, link);
  const sent = await sendEmail({ to: email, subject: msg.subject, text: msg.text });
  return { emailed: sent.ok, link };
}

export async function createAgencyAction(_prev: CreateAgencyState, fd: FormData): Promise<CreateAgencyState> {
  const me = await requirePlatformAdmin();
  const db = await getDb();
  try {
    const created = await runAsSystem(() =>
      createAgency(db, me.id, {
        name: s(fd, "name"),
        taxId: s(fd, "taxId"),
        npi: s(fd, "npi"),
        umpi: s(fd, "umpi"),
        address1: s(fd, "address1"),
        city: s(fd, "city"),
        zip: s(fd, "zip"),
        phone: s(fd, "phone"),
        adminEmail: s(fd, "adminEmail"),
        adminUsername: s(fd, "adminUsername"),
        billingMetric: s(fd, "billingMetric") as BillingMetric,
        trialDays: Number(s(fd, "trialDays") || 0),
      }),
    );
    const [org] = await runAsSystem(() => db.select().from(schema.organizations).where(eq(schema.organizations.id, created.orgId)).limit(1));
    const adminEmail = s(fd, "adminEmail").trim().toLowerCase();
    const invite = await deliverInvite(org.name, adminEmail, created.inviteToken);

    let stripe: CreateAgencyState["stripe"] = "off";
    if (stripeConfigured() && fd.get("createStripe") === "on") {
      try {
        const customerId = await createStripeCustomer(org, adminEmail);
        await runAsSystem(() => audited(db, { userId: me.id, organizationId: org.id }).update(schema.organizations, org.id, { stripeCustomerId: customerId }));
        stripe = "created";
      } catch (e) {
        console.error("[admin] stripe customer failed", e instanceof Error ? e.name : "error");
        stripe = "failed";
      }
    }
    revalidatePath("/admin/agencies");
    return { ok: true, agencyName: org.name, adminEmail, emailed: invite.emailed, inviteLink: invite.emailed ? undefined : invite.link, stripe };
  } catch (e) {
    if (e instanceof AgencyInputError) return { message: e.message };
    console.error("[admin] create agency failed", e instanceof Error ? e.name : "error");
    return { message: "The agency could not be created. Nothing was saved." };
  }
}

export async function setAgencyStatusAction(orgId: string, next: "suspended" | "active"): Promise<{ ok: boolean; message?: string }> {
  const me = await requirePlatformAdmin();
  if (orgId === me.organizationId && next === "suspended") return { ok: false, message: "You cannot suspend your own agency from here." };
  const db = await getDb();
  try {
    await runAsSystem(() => setAgencyStatus(db, me.id, orgId, next));
  } catch (e) {
    return { ok: false, message: e instanceof AgencyInputError ? e.message : "Could not change the status." };
  }
  revalidatePath("/admin/agencies");
  return { ok: true };
}

async function loadOrg(orgId: string) {
  const db = await getDb();
  const [org] = await runAsSystem(() => db.select().from(schema.organizations).where(eq(schema.organizations.id, orgId)).limit(1));
  return { db, org };
}

export async function createCustomerAction(orgId: string): Promise<{ ok: boolean; message?: string }> {
  const me = await requirePlatformAdmin();
  if (!stripeConfigured()) return { ok: false, message: "Stripe is not configured (STRIPE_SECRET_KEY)." };
  const { db, org } = await loadOrg(orgId);
  if (!org) return { ok: false, message: "That agency no longer exists." };
  if (org.stripeCustomerId) return { ok: true };
  const [admin] = await runAsSystem(() => db.select({ email: schema.users.email }).from(schema.users).where(eq(schema.users.organizationId, orgId)).orderBy(schema.users.createdAt).limit(1));
  try {
    const id = await createStripeCustomer(org, admin?.email ?? null);
    await runAsSystem(() => audited(db, { userId: me.id, organizationId: orgId }).update(schema.organizations, orgId, { stripeCustomerId: id }));
  } catch (e) {
    console.error("[admin] stripe customer failed", e instanceof Error ? e.name : "error");
    return { ok: false, message: "Stripe refused the customer. Check the key and try again." };
  }
  revalidatePath("/admin/agencies");
  return { ok: true };
}

export async function startSubscriptionAction(orgId: string): Promise<{ ok: boolean; message?: string }> {
  await requirePlatformAdmin();
  if (!stripeConfigured()) return { ok: false, message: "Stripe is not configured (STRIPE_SECRET_KEY)." };
  const { org } = await loadOrg(orgId);
  if (!org?.stripeCustomerId) return { ok: false, message: "Create the Stripe customer first." };
  if (org.stripeSubscriptionId) return { ok: true };
  try {
    await startSubscription({ id: org.id, stripeCustomerId: org.stripeCustomerId, billingMetric: org.billingMetric, trialEndsAt: org.trialEndsAt });
  } catch (e) {
    return { ok: false, message: e instanceof Error && e.message.startsWith("Set STRIPE_") ? e.message : "Stripe refused the subscription." };
  }
  // The webhook records the subscription id and status a moment later.
  revalidatePath("/admin/agencies");
  return { ok: true, message: "Subscription started. Its status arrives from Stripe in a few seconds." };
}

export async function reissueInviteAction(userId: string): Promise<{ ok: boolean; emailed?: boolean; link?: string; message?: string }> {
  await requirePlatformAdmin();
  const db = await getDb();
  const [u] = await runAsSystem(() =>
    db.select({ email: schema.users.email, org: schema.organizations.name }).from(schema.users).innerJoin(schema.organizations, eq(schema.users.organizationId, schema.organizations.id)).where(eq(schema.users.id, userId)).limit(1),
  );
  if (!u) return { ok: false, message: "That login no longer exists." };
  const { inviteToken } = await runAsSystem(() => reissueInvite(db, userId));
  const invite = await deliverInvite(u.org, u.email, inviteToken);
  return { ok: true, emailed: invite.emailed, link: invite.emailed ? undefined : invite.link };
}

export async function grantPlatformAdminAction(email: string, on: boolean): Promise<{ ok: boolean; message?: string }> {
  const me = await requirePlatformAdmin();
  const db = await getDb();
  try {
    await runAsSystem(() => setPlatformAdmin(db, me.id, email, on));
  } catch (e) {
    return { ok: false, message: e instanceof AgencyInputError ? e.message : "Could not change platform access." };
  }
  revalidatePath("/admin/agencies");
  return { ok: true };
}
