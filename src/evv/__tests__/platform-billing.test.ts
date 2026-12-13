/**
 * Founder console and Stripe metered billing (Dec 13, 2026): platform-admin gating, atomic agency
 * creation with its EVV defaults and first-admin invite, the suspended-agency block, Stripe webhook
 * signatures and state transitions, and the idempotent daily usage meter.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { before, test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import Stripe from "stripe";
import { bindTenant } from "@/db";
import * as schema from "@/db/schema";
import { checkSessionToken } from "@/db/session-store";
import { createWorld, type World } from "./harness";
import { AgencyInputError, assertPlatformAdmin, createAgency, hashInviteToken, inviteEmail, PlatformAccessDenied, setAgencyStatus, setPlatformAdmin } from "@/lib/platform/agencies";
import { mayUseApp, SUSPENDED_MESSAGE } from "@/lib/platform/org-status";
import { applyStripeEvent, chicagoDay, meterIdentifier, runDailyMeter, statusForSubscription, verifyStripeEvent, type MeterReport, type StripeEventLike } from "@/lib/platform/stripe-billing";
import { assertZeroPhiEmail } from "@/lib/zero-phi-email";

let w: World;
const founder = () => w.a.adminUserId;

before(async () => {
  w = await createWorld();
  await w.sys.update(schema.users).set({ isPlatformAdmin: true }).where(eq(schema.users.id, w.a.adminUserId));
});

const input = (over: Partial<Parameters<typeof createAgency>[2]> = {}) => ({
  name: "Northstar Home Supports LLC",
  taxId: "41-1234567",
  npi: "1234567893",
  address1: "100 Main St",
  city: "Duluth",
  zip: "55802",
  adminEmail: `owner-${randomBytes(4).toString("hex")}@northstar.test`,
  billingMetric: "active_caregivers" as const,
  trialDays: 30,
  ...over,
});

/* ---------- gating ---------- */

test("only platform admins pass the console guard", () => {
  assert.throws(() => assertPlatformAdmin({ isPlatformAdmin: false }), PlatformAccessDenied);
  assert.throws(() => assertPlatformAdmin(undefined), PlatformAccessDenied);
  assert.throws(() => assertPlatformAdmin({}), PlatformAccessDenied);
  assert.doesNotThrow(() => assertPlatformAdmin({ isPlatformAdmin: true }));
});

test("is_platform_admin defaults to false and an agency handle cannot read another agency's logins", async () => {
  const [u] = await w.sys.select({ p: schema.users.isPlatformAdmin }).from(schema.users).where(eq(schema.users.id, w.b.adminUserId));
  assert.equal(u.p, false);
  const seen = await w.dbFor(w.b).select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.id, w.a.adminUserId));
  assert.equal(seen.length, 0);
});

test("platform access is granted by an existing platform admin, never to oneself removed", async () => {
  const [bAdmin] = await w.sys.select({ email: schema.users.email }).from(schema.users).where(eq(schema.users.id, w.b.adminUserId));
  await setPlatformAdmin(w.sys, founder(), bAdmin.email, true);
  const [after] = await w.sys.select({ p: schema.users.isPlatformAdmin }).from(schema.users).where(eq(schema.users.id, w.b.adminUserId));
  assert.equal(after.p, true);
  await setPlatformAdmin(w.sys, founder(), bAdmin.email, false);
  const [aAdmin] = await w.sys.select({ email: schema.users.email }).from(schema.users).where(eq(schema.users.id, founder()));
  await assert.rejects(setPlatformAdmin(w.sys, founder(), aAdmin.email, false), AgencyInputError);
});

/* ---------- create agency ---------- */

test("Create agency writes the org, its defaults, EVV defaults and the first admin with an invite, together", async () => {
  const raw = input();
  const created = await createAgency(w.sys, founder(), raw, new Date("2026-12-13T12:00:00Z"));
  const [org] = await w.sys.select().from(schema.organizations).where(eq(schema.organizations.id, created.orgId));
  assert.equal(org.name, raw.name);
  assert.equal(org.state, "MN");
  assert.equal(org.status, "trial");
  assert.equal(org.billingMetric, "active_caregivers");
  assert.ok(org.trialEndsAt && org.trialEndsAt.toISOString().startsWith("2027-01-12"));

  const db = bindTenant(w.sys, created.orgId);
  const pay = await db.select().from(schema.paySchedules).where(eq(schema.paySchedules.organizationId, created.orgId));
  assert.equal(pay[0]?.frequency, "biweekly");
  assert.ok((await db.select().from(schema.documentTypes).where(eq(schema.documentTypes.organizationId, created.orgId))).length >= 5);
  assert.ok((await db.select().from(schema.evvServiceRules).where(eq(schema.evvServiceRules.organizationId, created.orgId))).length > 0);
  assert.equal((await db.select().from(schema.evvPolicies).where(eq(schema.evvPolicies.organizationId, created.orgId))).length, 1);
  const [profile] = await db.select().from(schema.evvProviderProfiles).where(eq(schema.evvProviderProfiles.organizationId, created.orgId));
  assert.equal(profile.federalTaxId, "41-1234567");
  const ids = await db.select().from(schema.evvProviderIdentifiers).where(eq(schema.evvProviderIdentifiers.organizationId, created.orgId));
  assert.deepEqual(ids.map((i) => i.type), ["npi"]);

  const [admin] = await db.select().from(schema.users).where(eq(schema.users.id, created.adminUserId));
  assert.equal(admin.role, "admin");
  assert.equal(admin.organizationId, created.orgId);
  assert.equal(admin.isPlatformAdmin, false);
  const [reset] = await w.sys.select().from(schema.passwordResets).where(eq(schema.passwordResets.userId, created.adminUserId));
  assert.equal(reset.tokenHash, hashInviteToken(created.inviteToken));
  assert.ok(reset.expiresAt.getTime() - Date.parse("2026-12-13T12:00:00Z") >= 6.9 * 86_400_000);

  // The new agency's audit trail names the founder and lives under the new agency.
  const audits = await w.sys.select().from(schema.auditLog).where(and(eq(schema.auditLog.organizationId, created.orgId), eq(schema.auditLog.actorUserId, founder())));
  assert.ok(audits.some((a) => a.tableName === "organizations") && audits.some((a) => a.tableName === "users"));
  // Agency A's own handle cannot see the new agency at all.
  assert.equal((await w.db.select().from(schema.organizations).where(eq(schema.organizations.id, created.orgId))).length, 0);
});

test("a duplicate login is refused before anything is written", async () => {
  const before = await w.sys.select({ n: sql<number>`count(*)::int` }).from(schema.organizations);
  const [aAdmin] = await w.sys.select({ email: schema.users.email }).from(schema.users).where(eq(schema.users.id, founder()));
  await assert.rejects(createAgency(w.sys, founder(), input({ adminEmail: aAdmin.email.toUpperCase() })), AgencyInputError);
  const after = await w.sys.select({ n: sql<number>`count(*)::int` }).from(schema.organizations);
  assert.equal(after[0].n, before[0].n);
});

test("a failure part-way leaves no agency behind", async () => {
  const before = await w.sys.select({ n: sql<number>`count(*)::int` }).from(schema.organizations);
  // Make the users insert fail inside the transaction: a trigger that refuses one email.
  await w.sys.execute(sql`create or replace function t_refuse() returns trigger language plpgsql as $$ begin if new.email = 'boom@t.test' then raise exception 'boom'; end if; return new; end $$`);
  await w.sys.execute(sql`create trigger t_refuse before insert on users for each row execute function t_refuse()`);
  try {
    await assert.rejects(createAgency(w.sys, founder(), input({ adminEmail: "boom@t.test" })));
  } finally {
    await w.sys.execute(sql`drop trigger t_refuse on users`);
  }
  const after = await w.sys.select({ n: sql<number>`count(*)::int` }).from(schema.organizations);
  assert.equal(after[0].n, before[0].n);
});

test("input is validated before anything is written", async () => {
  await assert.rejects(createAgency(w.sys, founder(), input({ taxId: "123" })), /EIN/);
  await assert.rejects(createAgency(w.sys, founder(), input({ npi: "12" })), /NPI/);
  await assert.rejects(createAgency(w.sys, founder(), input({ adminEmail: "nope" })), /email/);
});

test("the invite email carries no PHI", () => {
  const m = inviteEmail("Northstar Home Supports LLC", "https://evvorahealth.com/reset?invite=1&token=abc");
  assert.doesNotThrow(() => assertZeroPhiEmail(m.subject, m.text, undefined, { clientNames: ["Client A", "Second A"] }));
});

/* ---------- suspended agencies ---------- */

test("a suspended agency is blocked; platform admins and other statuses are not", async () => {
  assert.equal(mayUseApp("suspended"), false);
  assert.equal(mayUseApp("suspended", true), true);
  for (const s of ["active", "trial", "past_due"] as const) assert.equal(mayUseApp(s), true);
  assert.match(SUSPENDED_MESSAGE, /support@evvorahealth\.com/);

  const created = await createAgency(w.sys, founder(), input({ trialDays: 0 }));
  const token = randomBytes(24).toString("base64url");
  await w.sys.insert(schema.sessions).values({ id: token, userId: created.adminUserId, expiresAt: new Date(Date.now() + 3_600_000) });
  let check = await checkSessionToken(w.sys, token);
  assert.ok(check.ok && check.row.organizationStatus === "active" && mayUseApp(check.row.organizationStatus, check.row.isPlatformAdmin));

  await setAgencyStatus(w.sys, founder(), created.orgId, "suspended");
  check = await checkSessionToken(w.sys, token);
  assert.ok(check.ok);
  assert.equal(check.row.organizationStatus, "suspended");
  assert.equal(mayUseApp(check.row.organizationStatus, check.row.isPlatformAdmin), false);

  await setAgencyStatus(w.sys, founder(), created.orgId, "active");
  check = await checkSessionToken(w.sys, token);
  assert.ok(check.ok && check.row.organizationStatus === "active");
});

/* ---------- Stripe webhook ---------- */

const stripe = new Stripe("sk_test_unit");
const SECRET = "whsec_unit_test_secret";

test("webhook signatures are verified", () => {
  const payload = JSON.stringify({ id: "evt_sig", object: "event", type: "invoice.paid", created: 1, data: { object: {} } });
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET });
  assert.equal(verifyStripeEvent(stripe, payload, header, SECRET).id, "evt_sig");
  assert.throws(() => verifyStripeEvent(stripe, payload, header, "whsec_wrong"));
  assert.throws(() => verifyStripeEvent(stripe, payload + " ", header, SECRET));
  assert.throws(() => verifyStripeEvent(stripe, payload, null, SECRET));
});

test("subscription statuses map onto agency statuses", () => {
  assert.equal(statusForSubscription("active"), "active");
  assert.equal(statusForSubscription("trialing"), "trial");
  assert.equal(statusForSubscription("past_due"), "past_due");
  assert.equal(statusForSubscription("unpaid"), "past_due");
  assert.equal(statusForSubscription("canceled"), "suspended");
  assert.equal(statusForSubscription("incomplete"), null);
});

let seq = 0;
const ev = (type: string, created: number, object: Record<string, unknown>): StripeEventLike => ({ id: `evt_${++seq}_${randomBytes(3).toString("hex")}`, type, created, data: { object } });

test("webhook events move the agency's status, idempotently and in order", async () => {
  const created = await createAgency(w.sys, founder(), input({ trialDays: 0 }));
  const cus = `cus_${randomBytes(4).toString("hex")}`;
  await w.sys.update(schema.organizations).set({ stripeCustomerId: cus }).where(eq(schema.organizations.id, created.orgId));
  const status = async () => (await w.sys.select().from(schema.organizations).where(eq(schema.organizations.id, created.orgId)))[0];

  const subCreated = ev("customer.subscription.created", 1000, { id: "sub_1", customer: cus, status: "trialing", trial_end: 2_000_000_000 });
  assert.equal((await applyStripeEvent(w.sys, subCreated)).applied, true);
  let o = await status();
  assert.equal(o.status, "trial");
  assert.equal(o.stripeSubscriptionId, "sub_1");

  // The same event delivered twice is skipped.
  assert.equal((await applyStripeEvent(w.sys, subCreated)).reason, "duplicate");

  await applyStripeEvent(w.sys, ev("invoice.payment_failed", 1100, { customer: cus }));
  assert.equal((await status()).status, "past_due");
  await applyStripeEvent(w.sys, ev("invoice.paid", 1200, { customer: cus }));
  assert.equal((await status()).status, "active");

  // An older event arriving late changes nothing.
  assert.equal((await applyStripeEvent(w.sys, ev("invoice.payment_failed", 1150, { customer: cus }))).reason, "stale");
  assert.equal((await status()).status, "active");

  await applyStripeEvent(w.sys, ev("customer.subscription.deleted", 1300, { id: "sub_1", customer: cus, status: "canceled" }));
  o = await status();
  assert.equal(o.status, "suspended");
  assert.equal(o.suspendedReason, "billing");
  await applyStripeEvent(w.sys, ev("customer.subscription.updated", 1400, { id: "sub_1", customer: cus, status: "active" }));
  assert.equal((await status()).status, "active");

  // A founder's manual suspension is not lifted by a payment.
  await setAgencyStatus(w.sys, founder(), created.orgId, "suspended");
  await applyStripeEvent(w.sys, ev("customer.subscription.updated", 1500, { id: "sub_1", customer: cus, status: "active" }));
  o = await status();
  assert.equal(o.status, "suspended");
  assert.equal(o.suspendedReason, "manual");

  // Unknown customers and unhandled types are acknowledged and ignored.
  assert.equal((await applyStripeEvent(w.sys, ev("invoice.paid", 1600, { customer: "cus_nobody" }))).reason, "no_agency");
  assert.equal((await applyStripeEvent(w.sys, ev("charge.succeeded", 1600, { customer: cus }))).reason, "ignored_type");
});

/* ---------- daily meter ---------- */

test("the daily meter counts billable agencies once per day", async () => {
  // Bill agency A per active client and B per active caregiver.
  await w.sys.update(schema.organizations).set({ stripeCustomerId: "cus_meter_a", billingMetric: "active_clients", status: "active", suspendedReason: null }).where(eq(schema.organizations.id, w.a.orgId));
  await w.sys.update(schema.organizations).set({ stripeCustomerId: "cus_meter_b", billingMetric: "active_caregivers", status: "active" }).where(eq(schema.organizations.id, w.b.orgId));
  const sent: MeterReport[] = [];
  const now = new Date("2026-12-13T17:00:00Z");
  const run = (report = async (r: MeterReport) => { sent.push(r); }) => runDailyMeter(w.sys, { now, eventName: (m) => `ev_${m}`, report });

  const first = await run();
  const mine = sent.filter((r) => r.stripeCustomerId.startsWith("cus_meter_"));
  const a = mine.find((r) => r.stripeCustomerId === "cus_meter_a")!;
  const b = mine.find((r) => r.stripeCustomerId === "cus_meter_b")!;
  assert.equal(a.value, 2); // two active clients in agency A
  assert.equal(a.eventName, "ev_active_clients");
  assert.equal(b.value, 2); // two active staff in agency B
  assert.equal(b.eventName, "ev_active_caregivers");
  assert.equal(a.identifier, meterIdentifier(w.a.orgId, "2026-12-13"));
  assert.equal(chicagoDay(now), "2026-12-13");
  assert.ok(first.reported >= 2);

  // Running again the same day sends nothing.
  const before = sent.length;
  const again = await run();
  assert.equal(sent.length, before);
  assert.equal(again.reported, 0);
  assert.ok(again.skipped >= 2);

  // A failed report is kept and retried the next run, with the same identifier.
  const later = new Date("2026-12-14T17:00:00Z");
  let fail = true;
  const flaky = async (r: MeterReport) => { if (fail && r.stripeCustomerId === "cus_meter_a") throw new Error("Stripe down"); sent.push(r); };
  const r1 = await runDailyMeter(w.sys, { now: later, eventName: (m) => m, report: flaky });
  assert.equal(r1.failed, 1);
  const [row] = await w.sys.select().from(schema.billingMeterReports).where(eq(schema.billingMeterReports.identifier, meterIdentifier(w.a.orgId, "2026-12-14")));
  assert.equal(row.reportedAt, null);
  assert.match(row.error ?? "", /Stripe down/);
  fail = false;
  const r2 = await runDailyMeter(w.sys, { now: later, eventName: (m) => m, report: flaky });
  assert.equal(r2.reported, 1);
  assert.equal(sent.filter((r) => r.identifier === meterIdentifier(w.a.orgId, "2026-12-14")).length, 1);

  // Suspended agencies are not billed.
  await w.sys.update(schema.organizations).set({ status: "suspended" }).where(eq(schema.organizations.id, w.b.orgId));
  const day3 = new Date("2026-12-15T17:00:00Z");
  const seen: string[] = [];
  await runDailyMeter(w.sys, { now: day3, eventName: (m) => m, report: async (r) => { seen.push(r.stripeCustomerId); } });
  assert.ok(seen.includes("cus_meter_a") && !seen.includes("cus_meter_b"));

  // Each agency reads only its own meter rows.
  const visible = await w.dbFor(w.a).select().from(schema.billingMeterReports);
  assert.ok(visible.length > 0 && visible.every((v) => v.organizationId === w.a.orgId));
});

test("the caregiver app is blocked for a suspended agency, at sign-in and on every request", async () => {
  (globalThis as unknown as { __ehrDb?: Promise<unknown> }).__ehrDb = Promise.resolve(w.sys);
  const session = await import("@/lib/mobile/session");
  const { hashPassword } = await import("@/lib/password");
  await w.sys.update(schema.users).set({ passwordHash: await hashPassword("shift-pass-1") }).where(eq(schema.users.id, w.b.staffUserId));
  await w.sys.update(schema.organizations).set({ status: "active", suspendedReason: null }).where(eq(schema.organizations.id, w.b.orgId));
  const ok = await session.mobileSignIn(w.sys, { identifier: "dsp-B@example.test", password: "shift-pass-1" });
  assert.ok(ok.ok && "token" in ok);
  assert.equal((await session.mobileUser(w.sys, ok.token)).ok, true);

  await setAgencyStatus(w.sys, founder(), w.b.orgId, "suspended");
  const auth = await session.mobileUser(w.sys, ok.token);
  assert.ok(!auth.ok && auth.code === "SUSPENDED" && auth.status === 403);
  const again = await session.mobileSignIn(w.sys, { identifier: "dsp-B@example.test", password: "shift-pass-1" });
  assert.ok(!again.ok && again.status === 403 && again.message === SUSPENDED_MESSAGE);
});
