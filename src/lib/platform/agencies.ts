/**
 * Agency provisioning for the founder console (/admin/agencies, Dec 13, 2026).
 *
 * Everything here runs against the **system** handle (the owner role, not bound by row-level
 * security), because a platform admin works across agencies. Callers check `isPlatformAdmin` first
 * (`assertPlatformAdmin`); nothing in an agency's own Settings reaches these functions.
 *
 * Creating an agency is one transaction: the organisation row, its defaults (cancellation reasons,
 * document types, pay schedule), the Minnesota EVV defaults, the first admin login and a one-time
 * invite token. Either all of it exists afterwards or none of it does. Email and Stripe happen after
 * the commit, because neither can be rolled back.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, count, eq, sql } from "drizzle-orm";
import type { Db } from "@/db";
import * as schema from "@/db/schema";
import { audited, type Executor } from "@/db/audited";
import { ensureOrganizationDefaults } from "@/db/org-defaults";
import { ensureEvvDefaults } from "@/evv/context";
import { hashPassword } from "@/lib/password";
import type { OrganizationStatus } from "./org-status";

export class PlatformAccessDenied extends Error {
  constructor() {
    super("Not found.");
  }
}

/** Throws unless this login is EVVora platform staff. Pages turn it into a 404. */
export function assertPlatformAdmin(user: { isPlatformAdmin?: boolean } | null | undefined): asserts user is { isPlatformAdmin: true } {
  if (!user?.isPlatformAdmin) throw new PlatformAccessDenied();
}

/** Invite links stay good for a week: a new owner may not open the email the same day. */
export const INVITE_DAYS = 7;
export const hashInviteToken = (token: string) => createHash("sha256").update(token).digest("hex");

export type BillingMetric = (typeof schema.billingMetric.enumValues)[number];

export interface CreateAgencyInput {
  name: string;
  taxId: string;
  npi?: string | null;
  umpi?: string | null;
  address1?: string | null;
  city?: string | null;
  zip?: string | null;
  phone?: string | null;
  adminEmail: string;
  adminUsername?: string | null;
  billingMetric?: BillingMetric;
  /** Days of free trial; 0 or absent starts the agency active. */
  trialDays?: number;
}

export interface CreatedAgency {
  orgId: string;
  adminUserId: string;
  /** Shown once (or emailed): only its hash is stored. */
  inviteToken: string;
  inviteExpiresAt: Date;
}

export class AgencyInputError extends Error {}

const clean = (v: string | null | undefined) => {
  const t = v?.trim();
  return t ? t : null;
};

/** Validates and normalises the console form. Throws AgencyInputError with a sentence a person can act on. */
export function normaliseAgencyInput(raw: CreateAgencyInput): CreateAgencyInput {
  const name = raw.name?.trim();
  if (!name) throw new AgencyInputError("Enter the agency's legal name.");
  const taxId = raw.taxId?.replace(/\s/g, "");
  if (!taxId || !/^\d{2}-?\d{7}$/.test(taxId)) throw new AgencyInputError("Enter the EIN as nine digits (12-3456789).");
  const npi = clean(raw.npi);
  if (npi && !/^\d{10}$/.test(npi)) throw new AgencyInputError("An NPI is ten digits.");
  const umpi = clean(raw.umpi)?.toUpperCase() ?? null;
  if (umpi && !/^[A-Z0-9]{10}$/.test(umpi)) throw new AgencyInputError("A UMPI is ten letters and digits.");
  const zip = clean(raw.zip);
  if (zip && !/^\d{5}(-\d{4})?$/.test(zip)) throw new AgencyInputError("Enter a five-digit ZIP code.");
  const adminEmail = raw.adminEmail?.trim().toLowerCase();
  if (!adminEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail)) throw new AgencyInputError("Enter the first admin's email address.");
  const adminUsername = clean(raw.adminUsername)?.toLowerCase() ?? null;
  if (adminUsername && (adminUsername.includes("@") || !/^[a-z0-9._-]{3,40}$/.test(adminUsername))) throw new AgencyInputError("A username is 3–40 letters, digits, dots, dashes or underscores.");
  const trialDays = Math.max(0, Math.min(90, Math.floor(Number(raw.trialDays ?? 0)) || 0));
  return {
    name,
    taxId: taxId.includes("-") ? taxId : `${taxId.slice(0, 2)}-${taxId.slice(2)}`,
    npi,
    umpi,
    address1: clean(raw.address1),
    city: clean(raw.city),
    zip,
    phone: clean(raw.phone),
    adminEmail,
    adminUsername,
    billingMetric: raw.billingMetric === "active_caregivers" ? "active_caregivers" : "active_clients",
    trialDays,
  };
}

/**
 * Creates an agency and its first admin in one transaction. `sys` must be the system handle.
 * `actorUserId` is the platform admin; every row is audited under the new agency.
 */
export async function createAgency(sys: Db, actorUserId: string, raw: CreateAgencyInput, now = new Date()): Promise<CreatedAgency> {
  const input = normaliseAgencyInput(raw);
  const [taken] = await sys
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(sql`lower(${schema.users.email}) = ${input.adminEmail} or (${input.adminUsername ?? null}::text is not null and lower(${schema.users.username}) = ${input.adminUsername ?? null})`)
    .limit(1);
  if (taken) throw new AgencyInputError("That email or username already has an EVVora login. Each login belongs to one agency.");

  const orgId = randomUUID();
  const inviteToken = randomBytes(32).toString("base64url");
  const inviteExpiresAt = new Date(now.getTime() + INVITE_DAYS * 86_400_000);
  // The admin sets a real password from the invite; until then this one is unguessable and unknown.
  const placeholderHash = await hashPassword(randomBytes(32).toString("base64url"));
  const trial = (input.trialDays ?? 0) > 0;

  const adminUserId = await sys.transaction(async (tx) => {
    const w = audited(tx, { userId: actorUserId, organizationId: orgId });
    await w.insert(schema.organizations, {
      id: orgId,
      name: input.name,
      taxId: input.taxId,
      npi: input.npi,
      umpi: input.umpi,
      address1: input.address1,
      city: input.city,
      state: "MN",
      zip: input.zip,
      phone: input.phone,
      status: trial ? "trial" : "active",
      trialEndsAt: trial ? new Date(now.getTime() + (input.trialDays ?? 0) * 86_400_000) : null,
      billingMetric: input.billingMetric ?? "active_clients",
    });
    const db = tx as unknown as Db;
    await ensureOrganizationDefaults(db, orgId);
    await ensureEvvDefaults(db, orgId, actorUserId);
    const admin = await w.insert(schema.users, {
      organizationId: orgId,
      email: input.adminEmail,
      username: input.adminUsername,
      passwordHash: placeholderHash,
      role: "admin",
    });
    await tx.insert(schema.passwordResets).values({ userId: admin.id, tokenHash: hashInviteToken(inviteToken), expiresAt: inviteExpiresAt });
    return admin.id;
  });

  return { orgId, adminUserId, inviteToken, inviteExpiresAt };
}

/** A fresh invite for an agency admin who lost the first one. Earlier unused links stop working. */
export async function reissueInvite(sys: Db, userId: string, now = new Date()): Promise<{ inviteToken: string; inviteExpiresAt: Date }> {
  const inviteToken = randomBytes(32).toString("base64url");
  const inviteExpiresAt = new Date(now.getTime() + INVITE_DAYS * 86_400_000);
  await sys.transaction(async (tx) => {
    await tx.update(schema.passwordResets).set({ usedAt: now }).where(and(eq(schema.passwordResets.userId, userId), sql`${schema.passwordResets.usedAt} is null`));
    await tx.insert(schema.passwordResets).values({ userId, tokenHash: hashInviteToken(inviteToken), expiresAt: inviteExpiresAt });
  });
  return { inviteToken, inviteExpiresAt };
}

/** Zero-PHI invite email: the agency's own name, the link, nothing about any client. */
export function inviteEmail(agencyName: string, link: string): { subject: string; text: string } {
  return {
    subject: "Your EVVora account is ready",
    text: `${agencyName} now has an EVVora account, and you are its first administrator.\n\nSet your password here (the link works for ${INVITE_DAYS} days and only once):\n${link}\n\nAfter that, sign in at the same address and EVVora will ask you to set up two-step verification.\n\nQuestions: support@evvorahealth.com`,
  };
}

/** Founder suspend / reactivate. A manual suspension is not lifted by a paid invoice. */
export async function setAgencyStatus(sys: Executor, actorUserId: string, orgId: string, next: "suspended" | "active"): Promise<void> {
  const [org] = await sys.select({ id: schema.organizations.id, status: schema.organizations.status, trialEndsAt: schema.organizations.trialEndsAt }).from(schema.organizations).where(eq(schema.organizations.id, orgId)).limit(1);
  if (!org) throw new AgencyInputError("That agency no longer exists.");
  const w = audited(sys, { userId: actorUserId, organizationId: orgId });
  if (next === "suspended") {
    await w.update(schema.organizations, orgId, { status: "suspended", suspendedReason: "manual", updatedAt: new Date() });
  } else {
    const status: OrganizationStatus = org.trialEndsAt && org.trialEndsAt > new Date() ? "trial" : "active";
    await w.update(schema.organizations, orgId, { status, suspendedReason: null, updatedAt: new Date() });
  }
}

/** Grant (or remove) platform-admin rights on an existing login. Only a platform admin may call this. */
export async function setPlatformAdmin(sys: Executor, actorUserId: string, email: string, on: boolean): Promise<{ userId: string }> {
  const key = email.trim().toLowerCase();
  const [u] = await sys.select({ id: schema.users.id, organizationId: schema.users.organizationId }).from(schema.users).where(sql`lower(${schema.users.email}) = ${key}`).limit(1);
  if (!u) throw new AgencyInputError("No login uses that email.");
  if (!on && u.id === actorUserId) throw new AgencyInputError("You cannot remove your own platform access.");
  await audited(sys, { userId: actorUserId, organizationId: u.organizationId }).update(schema.users, u.id, { isPlatformAdmin: on });
  return { userId: u.id };
}

export interface AgencyRow {
  id: string;
  name: string;
  taxId: string;
  npi: string | null;
  umpi: string | null;
  status: OrganizationStatus;
  suspendedReason: string | null;
  billingMetric: BillingMetric;
  billingPlan: string;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  stripeSubscriptionStatus: string | null;
  trialEndsAt: Date | null;
  createdAt: Date;
  activeClients: number;
  activeCaregivers: number;
  admins: { id: string; email: string; neverSignedIn: boolean }[];
}

/** Every agency with its counts, oldest first. Counts only: no client is named. */
export async function listAgencies(sys: Db): Promise<AgencyRow[]> {
  const orgs = await sys.select().from(schema.organizations).orderBy(schema.organizations.createdAt);
  const [clients, caregivers, admins, logins] = await Promise.all([
    sys.select({ org: schema.people.organizationId, n: count() }).from(schema.people).where(eq(schema.people.status, "active")).groupBy(schema.people.organizationId),
    sys.select({ org: schema.staff.organizationId, n: count() }).from(schema.staff).where(eq(schema.staff.active, true)).groupBy(schema.staff.organizationId),
    sys.select({ id: schema.users.id, org: schema.users.organizationId, email: schema.users.email }).from(schema.users).where(and(eq(schema.users.role, "admin"), eq(schema.users.active, true))).orderBy(schema.users.createdAt),
    sys.selectDistinct({ userId: schema.auditLog.actorUserId }).from(schema.auditLog).where(eq(schema.auditLog.action, "login")),
  ]);
  const by = (rows: { org: string; n: number }[]) => new Map(rows.map((r) => [r.org, Number(r.n)]));
  const c = by(clients);
  const g = by(caregivers);
  const seen = new Set(logins.map((l) => l.userId));
  return orgs.map((o) => ({
    id: o.id,
    name: o.name,
    taxId: o.taxId,
    npi: o.npi,
    umpi: o.umpi,
    status: o.status,
    suspendedReason: o.suspendedReason,
    billingMetric: o.billingMetric,
    billingPlan: o.billingPlan,
    stripeCustomerId: o.stripeCustomerId,
    stripeSubscriptionId: o.stripeSubscriptionId,
    stripeSubscriptionStatus: o.stripeSubscriptionStatus,
    trialEndsAt: o.trialEndsAt,
    createdAt: o.createdAt,
    activeClients: c.get(o.id) ?? 0,
    activeCaregivers: g.get(o.id) ?? 0,
    admins: admins.filter((a) => a.org === o.id).map((a) => ({ id: a.id, email: a.email, neverSignedIn: !seen.has(a.id) })),
  }));
}
