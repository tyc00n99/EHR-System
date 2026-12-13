/**
 * HIPAA hardening (Dec 13, 2026): automatic logoff, PHI view/export auditing, the zero-PHI email
 * guard, the Claude provider factory, the health check and the build guards.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { and, eq } from "drizzle-orm";
import { createWorld } from "./harness";
import * as schema from "@/db/schema";
import { audited } from "@/db/audited";
import { checkSessionToken } from "@/db/session-store";
import { evaluateSession, sessionHoursFor, sessionPolicy, shouldTouch } from "@/lib/session-policy";
import { sanitizePhiMeta } from "@/lib/phi-audit";
import { assertZeroPhiEmail, ZeroPhiViolation } from "@/lib/zero-phi-email";
import { aiProvider, aiProviderConfigured, firstPartyModelId, providerModelId, supportsServerFallback } from "@/lib/ai/provider";
import { checkHealth } from "@/lib/health";
import { adminResetAllowed, demoReseedAllowed } from "@/lib/build-guards";

const MIN = 60_000;
const at = (iso: string) => new Date(iso);

/* ---------- automatic logoff: the pure rules ---------- */

test("office sessions end after 30 minutes idle and 12 hours absolute", () => {
  const createdAt = at("2026-12-13T08:00:00Z");
  const base = { role: "admin" as const, createdAt, lockedAt: null, expiresAt: new Date(createdAt.getTime() + 12 * 60 * MIN) };
  const active = evaluateSession({ ...base, lastActivityAt: at("2026-12-13T09:00:00Z") }, at("2026-12-13T09:29:00Z"));
  assert.equal(active.state, "active");
  assert.deepEqual(evaluateSession({ ...base, lastActivityAt: at("2026-12-13T09:00:00Z") }, at("2026-12-13T09:30:00Z")), { state: "expired", reason: "timeout" });
  assert.deepEqual(evaluateSession({ ...base, role: "supervisor", lastActivityAt: at("2026-12-13T09:00:00Z") }, at("2026-12-13T09:31:00Z")), { state: "expired", reason: "timeout" });
  // Busy all day still ends at 12 hours.
  assert.deepEqual(evaluateSession({ ...base, lastActivityAt: at("2026-12-13T19:59:00Z") }, at("2026-12-13T20:00:00Z")), { state: "expired", reason: "absolute" });
});

test("caregiver shift sessions lock after 2 hours idle, not 30 minutes, and end at 12 hours", () => {
  const createdAt = at("2026-12-13T08:00:00Z");
  const base = { role: "dsp" as const, createdAt, lockedAt: null, expiresAt: new Date(createdAt.getTime() + 12 * 60 * MIN) };
  assert.equal(evaluateSession({ ...base, lastActivityAt: at("2026-12-13T09:00:00Z") }, at("2026-12-13T10:30:00Z")).state, "active");
  assert.deepEqual(evaluateSession({ ...base, lastActivityAt: at("2026-12-13T09:00:00Z") }, at("2026-12-13T11:00:00Z")), { state: "locked" });
  assert.deepEqual(evaluateSession({ ...base, lastActivityAt: at("2026-12-13T19:00:00Z"), lockedAt: null }, at("2026-12-13T20:00:00Z")), { state: "expired", reason: "absolute" });
  assert.deepEqual(evaluateSession({ ...base, lastActivityAt: at("2026-12-13T09:00:00Z"), lockedAt: at("2026-12-13T11:00:00Z") }, at("2026-12-13T11:01:00Z")), { state: "locked" });
  assert.equal(sessionPolicy("dsp").onIdle, "lock");
  assert.equal(sessionPolicy("admin").onIdle, "expire");
  assert.equal(sessionHoursFor("dsp"), 12);
  assert.equal(sessionHoursFor("admin"), 12);
});

test("page loads write activity at most every two minutes", () => {
  const now = at("2026-12-13T09:00:00Z");
  assert.equal(shouldTouch(null, now), true);
  assert.equal(shouldTouch(new Date(now.getTime() - 90_000), now), false);
  assert.equal(shouldTouch(new Date(now.getTime() - 2 * MIN), now), true);
});

/* ---------- automatic logoff: against the database ---------- */

test("an idle office session is deleted and logged; an idle caregiver session is locked; an active one is touched", async () => {
  const w = await createWorld();
  const db = w.dbFor(w.a);
  const now = at("2026-12-13T15:00:00Z");
  const hoursAgo = (h: number) => new Date(now.getTime() - h * 60 * MIN);
  await w.sys.insert(schema.sessions).values([
    { id: "office-idle", userId: w.a.adminUserId, createdAt: hoursAgo(2), lastActivityAt: new Date(now.getTime() - 31 * MIN), expiresAt: hoursAgo(-10) },
    { id: "office-busy", userId: w.a.adminUserId, createdAt: hoursAgo(2), lastActivityAt: new Date(now.getTime() - 5 * MIN), expiresAt: hoursAgo(-10) },
    { id: "shift-idle", userId: w.a.staffUserId, createdAt: hoursAgo(4), lastActivityAt: hoursAgo(2.5), expiresAt: hoursAgo(-8) },
    { id: "shift-quiet", userId: w.a.staffUserId, createdAt: hoursAgo(4), lastActivityAt: hoursAgo(1), expiresAt: hoursAgo(-8) },
  ]);

  const gone = await checkSessionToken(db, "office-idle", { now });
  assert.deepEqual(gone, { ok: false, reason: "timeout" });
  assert.equal((await w.sys.select().from(schema.sessions).where(eq(schema.sessions.id, "office-idle"))).length, 0);
  const logouts = await w.sys.select().from(schema.auditLog).where(and(eq(schema.auditLog.action, "logout"), eq(schema.auditLog.actorUserId, w.a.adminUserId)));
  assert.ok(logouts.some((r) => (r.after as { reason?: string } | null)?.reason === "timeout"));

  const busy = await checkSessionToken(db, "office-busy", { now });
  assert.ok(busy.ok);
  const [touched] = await w.sys.select().from(schema.sessions).where(eq(schema.sessions.id, "office-busy"));
  assert.equal(touched.lastActivityAt.getTime(), now.getTime());

  const locked = await checkSessionToken(db, "shift-idle", { now });
  assert.deepEqual(locked, { ok: false, reason: "locked" });
  const [row] = await w.sys.select().from(schema.sessions).where(eq(schema.sessions.id, "shift-idle"));
  assert.ok(row.lockedAt, "the session row is kept and marked locked");
  // A locked session stays locked, even after activity would otherwise count.
  assert.deepEqual(await checkSessionToken(db, "shift-idle", { now: new Date(now.getTime() + MIN) }), { ok: false, reason: "locked" });

  const quiet = await checkSessionToken(db, "shift-quiet", { now });
  assert.ok(quiet.ok, "an hour idle is fine on a shift");
  assert.equal(quiet.ok && quiet.row.role, "dsp");
  assert.deepEqual(await checkSessionToken(db, "nobody", { now }), { ok: false, reason: "missing" });
});

/* ---------- PHI view / export auditing ---------- */

test("views and exports are logged with ids and counts only, never PHI", async () => {
  const w = await createWorld();
  const a = audited(w.db, { userId: w.a.adminUserId });
  await a.phiAccess({ action: "view", resource: "people", recordId: w.a.personId, meta: { tab: "overview", name: "Kevin Nguyen", pmi: "12345678" } });
  await a.phiAccess({ action: "export", resource: "visits", recordId: null, meta: { format: "pdf", notes: 3, from: "2026-11-29", visitIds: [w.a.personId, "not-an-id", "Kevin"], narrative: "Kevin had a seizure at lunch" } });
  const rows = await w.sys.select().from(schema.auditLog).where(eq(schema.auditLog.actorUserId, w.a.adminUserId));
  const view = rows.find((r) => r.action === "view");
  const exp = rows.find((r) => r.action === "export");
  assert.ok(view && exp);
  assert.equal(view.recordId, w.a.personId);
  assert.equal(view.tableName, "people");
  assert.deepEqual(view.after, { tab: "overview" });
  assert.deepEqual(exp.after, { format: "pdf", notes: 3, from: "2026-11-29", visitIds: [w.a.personId] });
  assert.equal(view.organizationId, w.a.orgId);
  const text = JSON.stringify(rows.map((r) => r.after));
  for (const leak of ["Kevin", "12345678", "seizure"]) assert.ok(!text.includes(leak), `${leak} must not reach the audit log`);
});

test("sanitizePhiMeta keeps codes, dates, numbers and uuids only", () => {
  assert.deepEqual(sanitizePhiMeta({ format: "csv", rows: 12, selected: true, ssn: "123-45-6789", phone: "6125550100", report: "visits", bad: Number.NaN }), { format: "csv", rows: 12, selected: true, report: "visits" });
  assert.deepEqual(sanitizePhiMeta(undefined), {});
});

/* ---------- zero-PHI email ---------- */

test("the email guard lets a reset link through and refuses PHI", () => {
  const ok = "Someone asked to reset the password for this EVVora login.\n\nSet a new password here (the link works for 30 minutes):\nhttps://evvorahealth.com/reset?token=Ab12345678cdEF_99887766";
  assert.doesNotThrow(() => assertZeroPhiEmail("Reset your EVVora password", ok, null, { clientNames: ["Kevin Nguyen"] }));
  const blocked = (subject: string, text: string, html?: string) => {
    try { assertZeroPhiEmail(subject, text, html, { clientNames: ["Kevin Nguyen", "Hal Lindqvist"] }); return null; } catch (e) { assert.ok(e instanceof ZeroPhiViolation); return e.category; }
  };
  assert.equal(blocked("Visit", "Client PMI 01234567 needs a signature."), "pmi");
  assert.equal(blocked("Hi", "SSN on file: 123-45-6789"), "ssn");
  assert.equal(blocked("Reminder", "Please sign today's note for kevin  nguyen."), "client_name");
  assert.equal(blocked("Reminder", "", "<p>Visit with <b>Hal Lindqvist</b> tomorrow</p>"), "client_name");
  assert.equal(blocked("Update", "New diagnosis added to the chart."), "clinical");
  assert.equal(blocked("Update", "Give 10 mg at noon."), "clinical");
  // A first name alone, a staff name, a date: not PHI by this rule.
  assert.equal(blocked("Welcome", "Welcome to EVVora, Sam. Your first shift starts Mar 3."), null);
});

/* ---------- the Claude provider ---------- */

test("AI_PROVIDER picks the cloud and maps model ids; anthropic stays the default", async () => {
  assert.equal(aiProvider({}), "anthropic");
  assert.equal(aiProvider({ AI_PROVIDER: "BEDROCK" }), "bedrock");
  assert.equal(aiProvider({ AI_PROVIDER: "vertex" }), "vertex");
  assert.equal(aiProvider({ AI_PROVIDER: "openai" }), "anthropic");

  assert.equal(providerModelId("claude-sonnet-5-5", {}), "claude-sonnet-5-5");
  assert.equal(providerModelId("claude-sonnet-5-5", { AI_PROVIDER: "vertex" }), "claude-sonnet-5-5");
  assert.equal(providerModelId("claude-opus-5-5", { AI_PROVIDER: "bedrock" }), "anthropic.claude-opus-5-5");
  assert.equal(providerModelId("claude-opus-5-5", { AI_PROVIDER: "bedrock", AI_BEDROCK_MODEL_PREFIX: "us.anthropic." }), "us.anthropic.claude-opus-5-5");
  assert.equal(providerModelId("claude-haiku-5-5", { AI_PROVIDER: "bedrock", AI_MODEL_OVERRIDES: '{"claude-haiku-5-5":"arn:aws:bedrock:profile/x"}' }), "arn:aws:bedrock:profile/x");
  assert.equal(providerModelId("claude-haiku-5-5", { AI_PROVIDER: "bedrock", AI_MODEL_OVERRIDES: "{not json" }), "anthropic.claude-haiku-5-5");
  assert.equal(firstPartyModelId("us.anthropic.claude-opus-5-5"), "claude-opus-5-5");

  assert.equal(supportsServerFallback({}), true);
  assert.equal(supportsServerFallback({ AI_PROVIDER: "bedrock" }), false);
  assert.equal(aiProviderConfigured({ ANTHROPIC_API_KEY: "k" }), true);
  assert.equal(aiProviderConfigured({ AI_PROVIDER: "bedrock", ANTHROPIC_API_KEY: "k" }), false);
  assert.equal(aiProviderConfigured({ AI_PROVIDER: "bedrock", AWS_REGION: "us-east-1" }), true);
  assert.equal(aiProviderConfigured({ AI_PROVIDER: "vertex", GOOGLE_CLOUD_PROJECT: "p" }), true);

  const { getAnthropicClient } = await import("@/lib/ai/client");
  const saved = { ...process.env };
  try {
    process.env.ANTHROPIC_API_KEY = "test-key";
    delete process.env.AI_PROVIDER;
    assert.equal((await getAnthropicClient()).constructor.name, "Anthropic");
    process.env.AI_PROVIDER = "bedrock";
    process.env.AWS_REGION = "us-east-1";
    assert.equal((await getAnthropicClient()).constructor.name, "AnthropicBedrockMantle");
    // Vertex starts a Google credentials lookup the moment it is built, so it is not built here
    // (no credentials in tests); the factory's import of it is checked instead.
    assert.equal(typeof (await import("@anthropic-ai/vertex-sdk")).AnthropicVertex, "function");
  } finally {
    for (const k of ["AI_PROVIDER", "AWS_REGION", "GOOGLE_CLOUD_PROJECT", "ANTHROPIC_API_KEY"]) {
      if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
    }
  }
});

/* ---------- health ---------- */

test("the health check answers ok with a database and degraded without one, naming nothing", async () => {
  const w = await createWorld();
  const ok = await checkHealth(async () => w.sys);
  assert.equal(ok.status, "ok");
  assert.equal(ok.database, "ok");
  const bad = await checkHealth(async () => { throw new Error("connect ECONNREFUSED 10.0.0.5:5432 password=hunter2"); });
  assert.deepEqual(bad, { status: "degraded", database: "unreachable", databaseMs: null });
  assert.ok(!JSON.stringify(bad).includes("10.0.0.5"));
});

/* ---------- build guards ---------- */

test("the demo reseed never runs in production; the admin reset is opt-in", () => {
  assert.equal(demoReseedAllowed({}).ok, false);
  assert.equal(demoReseedAllowed({ DEMO_RESEED: "x" }).ok, false, "a leftover DEMO_RESEED alone does nothing");
  assert.equal(demoReseedAllowed({ DEMO_RESEED: "x", ALLOW_DEMO_RESEED: "1" }).ok, true);
  assert.equal(demoReseedAllowed({ DEMO_RESEED: "x", ALLOW_DEMO_RESEED: "1", VERCEL_ENV: "production" }).ok, false);
  assert.equal(demoReseedAllowed({ DEMO_RESEED: "x", ALLOW_DEMO_RESEED: "1", EVVORA_ENV: "production" }).ok, false);
  assert.equal(adminResetAllowed({ ADMIN_RESET_EMAIL: "a@b.c", ADMIN_RESET_PASSWORD: "longenough1" }).ok, false, "leftover reset variables alone do nothing");
  assert.equal(adminResetAllowed({ ADMIN_RESET_EMAIL: "a@b.c", ADMIN_RESET_PASSWORD: "longenough1", ALLOW_ADMIN_RESET: "1", VERCEL_ENV: "production" }).ok, true);
});
