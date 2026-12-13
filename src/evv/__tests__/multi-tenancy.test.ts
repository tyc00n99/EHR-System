/**
 * Multi-agency tenancy (Dec 13, 2026): two agencies in one database. Every query an agency's
 * handle runs is bound by Postgres row-level security (migration 0063) as the role evvora_app,
 * so agency A can never read, change or export agency B's rows, whatever the query asks for.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { eq, sql } from "drizzle-orm";
import { createWorld, dsp, event, type World } from "./harness";
import * as schema from "@/db/schema";
import { currentOrganizationId, runAsSystem, runWithTenant, withTenant, type Db } from "@/db";
import { ABILITY_KEYS } from "@/lib/abilities";
import type { CurrentUser } from "@/lib/auth";
import { createVisit } from "@/evv/visits";
import { visitDetail } from "@/evv/review";
import { clockIn, clockOut } from "@/evv/ingest";
import { billableLines } from "@/billing/claims";
import { batchLines, findActiveBatch, lockPayrollBatch } from "@/db/payroll-batches";
import type { ToolScope } from "@/lib/ai/assistant/tools";

let w: World;
let A: Db;
let B: Db;
let visitA: string; // EVV visits
let visitB: string;
let noteA: string; // 245D notes (the visits table)
let noteB: string;

/** Drizzle wraps the driver error ("Failed query: …"); the database's own message is on `cause`. */
const dbError = (re: RegExp) => (e: unknown) => {
  const err = e as { message?: string; cause?: { message?: string } };
  return re.test(`${err.message ?? ""} ${err.cause?.message ?? ""}`);
};

const setGlobalDb = (db: Db) => { (globalThis as unknown as { __ehrDb?: Promise<unknown> }).__ehrDb = Promise.resolve(db); };

async function completedVisit(t: World["a"]) {
  const v = await createVisit(w.ctx(t), { personId: t.personId, staffId: t.staffId, serviceAgreementId: t.agreementId });
  await clockIn(w.ctx(t), v.id, event(w), dsp(t));
  w.advance(60);
  await clockOut(w.ctx(t), v.id, event(w), dsp(t));
  return v.id;
}

async function note(t: World["a"], db: Db, iso: string) {
  const d = new Date(iso);
  const [p] = await db.select().from(schema.people).where(eq(schema.people.id, t.personId));
  const [v] = await db.insert(schema.visits).values({
    personId: t.personId, staffId: t.staffId, serviceAgreementId: t.agreementId, providerTaxId: "410000001", pmi: p.pmi, serviceCode: "H2014", modifiers: ["UC", "U3"],
    renderingIdType: "npi", renderingId: "1111111111", placeOfService: "12", units: 8, clockInAt: d, clockOutAt: new Date(d.getTime() + 2 * 3600_000),
    clockInLat: 44.97, clockInLng: -93.26, status: "completed", staffSignedAt: d, clientSignedAt: d, createdBy: t.adminUserId, updatedBy: t.adminUserId,
  }).returning();
  return v.id;
}

before(async () => {
  w = await createWorld();
  A = w.dbFor(w.a);
  B = w.dbFor(w.b);
  w.set("2026-09-14T15:00:00Z");
  visitA = await completedVisit(w.a);
  w.set("2026-09-14T18:00:00Z");
  visitB = await completedVisit(w.b);
  noteA = await note(w.a, A, "2026-09-14T15:00:00Z");
  noteB = await note(w.b, B, "2026-09-14T18:00:00Z");
  await A.insert(schema.payrollConnections).values({ provider: "quickbooks", environment: "sandbox", externalCompanyId: "111", accessTokenEncrypted: "v1:a", refreshTokenEncrypted: "v1:a" });
  await B.insert(schema.payrollConnections).values({ provider: "quickbooks", environment: "sandbox", externalCompanyId: "222", accessTokenEncrypted: "v1:b", refreshTokenEncrypted: "v1:b" });
});

after(() => { delete process.env.TENANT_RLS; });

test("every agency-owned row carries its agency, filled from the tenant scope", async () => {
  const [p] = await A.select().from(schema.people).where(eq(schema.people.id, w.a.personId));
  assert.equal(p.organizationId, w.a.orgId);
  const [v] = await w.sys.select().from(schema.visits).where(eq(schema.visits.id, noteB));
  assert.equal(v.organizationId, w.b.orgId);
  const [ev] = await w.sys.select().from(schema.evvVisits).where(eq(schema.evvVisits.id, visitB));
  assert.equal(ev.organizationId, w.b.orgId);
});

test("agency A reads none of agency B's clients, staff, notes, payroll or connections", async () => {
  const people = await A.select({ org: schema.people.organizationId }).from(schema.people);
  assert.ok(people.length >= 2 && people.every((r) => r.org === w.a.orgId));
  assert.equal((await A.select().from(schema.people).where(eq(schema.people.id, w.b.personId))).length, 0, "asking for B's client by id finds nothing");
  assert.equal((await A.select().from(schema.staff).where(eq(schema.staff.id, w.b.staffId))).length, 0);
  assert.equal((await A.select().from(schema.users).where(eq(schema.users.id, w.b.adminUserId))).length, 0);
  assert.equal((await A.select().from(schema.visits).where(eq(schema.visits.id, noteB))).length, 0);
  assert.equal((await A.select().from(schema.serviceAgreements).where(eq(schema.serviceAgreements.id, w.b.agreementId))).length, 0);
  const conns = await A.select().from(schema.payrollConnections);
  assert.deepEqual(conns.map((c) => c.externalCompanyId), ["111"], "B's QuickBooks connection and its tokens are invisible");
  const orgs = await A.select().from(schema.organizations);
  assert.deepEqual(orgs.map((o) => o.id), [w.a.orgId], "even the organisations table shows only A");
  const audit = await A.select({ org: schema.auditLog.organizationId }).from(schema.auditLog);
  assert.ok(audit.length > 0 && audit.every((r) => r.org === w.a.orgId), "the audit log is per agency");
  // Raw SQL is bound too: the database, not the query builder, enforces it.
  const raw = await A.execute(sql`select count(*)::int as n from people`);
  const n = ((raw as unknown as { rows?: { n: number }[] }).rows ?? (raw as unknown as { n: number }[]))[0].n;
  assert.equal(n, people.length);
});

test("agency A cannot change, delete or plant rows in agency B", async () => {
  const upd = await A.update(schema.people).set({ firstName: "Hacked" }).where(eq(schema.people.id, w.b.personId)).returning();
  assert.equal(upd.length, 0);
  const del = await A.delete(schema.visits).where(eq(schema.visits.id, noteB)).returning();
  assert.equal(del.length, 0);
  const [stillB] = await w.sys.select().from(schema.people).where(eq(schema.people.id, w.b.personId));
  assert.equal(stillB.firstName, "Client");
  await assert.rejects(
    A.insert(schema.people).values({ organizationId: w.b.orgId, firstName: "Planted", lastName: "Row", dob: "1990-01-01", pmi: "77777777", waiverProgram: "CADI", county: "Hennepin", caseManagerName: "CM", status: "active" }),
    dbError(/row-level security/),
  );
  // Moving one of A's own rows into B is refused the same way.
  await assert.rejects(A.update(schema.people).set({ organizationId: w.b.orgId }).where(eq(schema.people.id, w.a.secondPersonId)), dbError(/row-level security/));
});

test("a PMI is unique per agency, not across agencies", async () => {
  const [pa] = await A.select({ pmi: schema.people.pmi }).from(schema.people).where(eq(schema.people.id, w.a.personId));
  const [dup] = await B.insert(schema.people).values({ firstName: "Same", lastName: "Pmi", dob: "1990-01-01", pmi: pa.pmi, waiverProgram: "CADI", county: "Hennepin", caseManagerName: "CM", status: "active" }).returning();
  assert.equal(dup.organizationId, w.b.orgId);
  await assert.rejects(A.insert(schema.people).values({ firstName: "Twice", lastName: "Here", dob: "1990-01-01", pmi: pa.pmi, waiverProgram: "CADI", county: "Hennepin", caseManagerName: "CM", status: "active" }), dbError(/people_pmi_idx|duplicate/));
});

test("billing: A's claim lines never include B's notes, even when A names B's organisation", async () => {
  const from = new Date("2026-09-14T00:00:00Z"), to = new Date("2026-09-15T00:00:00Z");
  const own = await billableLines(A, w.a.orgId, from, to);
  assert.ok(own.some((l) => l.visitId === noteA));
  assert.ok(!own.some((l) => l.visitId === noteB));
  assert.deepEqual(await billableLines(A, w.b.orgId, from, to), [], "a forged organisation id still reads nothing");
  assert.ok((await billableLines(B, w.b.orgId, from, to)).some((l) => l.visitId === noteB));
});

test("payroll: a batch A locks is invisible to B, and B cannot export its lines", async () => {
  const input = { periodStart: "2026-09-06", periodEnd: "2026-09-19", provider: "gusto" as const, includeHeld: false, companyCode: null,
    lines: [{ staffId: w.a.staffId, staffName: "Care GiverA", firstName: "Care", lastName: "GiverA", title: null, payrollExternalId: null, regularHours: 1, overtimeHours: 0, hourlyRate: 20, grossPay: 20, readyVisitCount: 1, heldVisitCount: 0, heldHours: 0, heldPay: 0 }] };
  const { batch } = await lockPayrollBatch(A, w.a.adminUserId, input as never);
  assert.equal(batch.organizationId, w.a.orgId);
  assert.equal(await findActiveBatch(B, "2026-09-06", "2026-09-19", "gusto"), null);
  assert.deepEqual(await batchLines(B, batch.id), []);
  assert.equal((await batchLines(A, batch.id)).length, 1);
  // B can lock its own batch for the same period: the idempotency key is unique per agency.
  const mine = await lockPayrollBatch(B, w.b.adminUserId, { ...input, lines: [{ ...input.lines[0], staffId: w.b.staffId, staffName: "Care GiverB" }] } as never);
  assert.ok(mine.created);
});

test("EVV: B's context cannot open A's visit", async () => {
  await assert.rejects(visitDetail(w.ctx(w.b), visitA), (e: { status?: number }) => e.status === 404);
  const detail = await visitDetail(w.ctx(w.a), visitA);
  assert.ok(detail);
});

test("EVVora AI: an agency A admin's lookups never return agency B's client or notes", async () => {
  setGlobalDb(A);
  const tools = await import("@/lib/ai/assistant/tools");
  const admin: CurrentUser = { id: w.a.adminUserId, email: "admin-A@example.test", role: "admin", staffId: null, staffName: "Admin", organizationId: w.a.orgId, organizationName: "Org A", abilities: [...ABILITY_KEYS] };
  const scope: ToolScope = { user: admin, context: {}, sources: new Map(), drafts: [], summaries: [], people: new Set(), ids: new Map(), facts: [] };
  const run = async (name: string, input: unknown) => tools.runTool(scope, tools.toolsFor(admin).byName.get(name)!, input);
  const found = JSON.parse((await run("find_clients", {})).content) as { clients: { name: string }[] };
  assert.ok(found.clients.length > 0);
  assert.ok(!found.clients.some((c) => c.name.endsWith(" B") || c.name === "Same Pmi"), "only A's clients");
  const overview = await run("get_client_overview", { client_id: w.b.personId });
  assert.equal(overview.ok, false, "B's client cannot be opened by id");
  const notes = await run("list_notes", { client_id: w.b.personId, from: "2026-01-01", to: "2026-12-31" });
  assert.ok(!notes.content.includes(noteB));
});

test("the EVV API binds a bearer token to its own agency", async () => {
  setGlobalDb(w.sys);
  const token = randomBytes(24).toString("base64url");
  await w.sys.insert(schema.sessions).values({ id: token, userId: w.a.adminUserId, expiresAt: new Date(Date.now() + 3_600_000) });
  const { authenticate } = await import("@/evv/api");
  const { ctx, user } = await authenticate(new Request("https://evv.test/api/evv/visits", { headers: { authorization: `Bearer ${token}` } }), "evv.view_all");
  assert.equal(user.organizationId, w.a.orgId);
  assert.equal(ctx.orgId, w.a.orgId);
  await assert.rejects(visitDetail(ctx, visitB), (e: { status?: number }) => e.status === 404);
  assert.equal((await ctx.db.select().from(schema.visits).where(eq(schema.visits.id, noteB))).length, 0, "the context's handle is row-level bound");
});

test("scope helpers: runWithTenant, withTenant, runAsSystem and currentOrganizationId", async () => {
  const sys = w.sys;
  const inB = await runWithTenant(w.b.orgId, () => sys.select({ org: schema.people.organizationId }).from(schema.people));
  assert.ok(inB.length > 0 && inB.every((r) => r.org === w.b.orgId));
  const setting = await withTenant(sys, w.a.orgId, async (tx) => tx.execute(sql`select current_setting('app.current_org_id', true) as org, current_user as who`));
  const row = ((setting as unknown as { rows?: Record<string, string>[] }).rows ?? (setting as unknown as Record<string, string>[]))[0];
  assert.equal(row.org, w.a.orgId);
  assert.equal(row.who, "evvora_app");
  const all = await runAsSystem(() => sys.select({ org: schema.people.organizationId }).from(schema.people));
  assert.ok(new Set(all.map((r) => r.org)).size === 2, "the system scope (migrations, cron fan-out) sees every agency");
  assert.equal(await currentOrganizationId(A), w.a.orgId);
  assert.equal(await currentOrganizationId(B), w.b.orgId);
  await assert.rejects(currentOrganizationId(sys), /No agency in scope/, "with two agencies the system scope never guesses");
  // With no tenant set and two agencies, an insert cannot fall into either one.
  await assert.rejects(sys.insert(schema.sites).values({ name: "Orphan", type: "office" }), dbError(/organization_id|null value/));
});

test("TENANT_RLS=off is the runtime kill switch: no role switch, but new rows still land in the right agency", async () => {
  process.env.TENANT_RLS = "off";
  try {
    const seen = await A.select({ org: schema.people.organizationId }).from(schema.people);
    assert.equal(new Set(seen.map((r) => r.org)).size, 2, "the owner role is not bound by row-level security");
    const [site] = await A.insert(schema.sites).values({ name: "Kill switch site", type: "office" }).returning();
    assert.equal(site.organizationId, w.a.orgId);
  } finally {
    delete process.env.TENANT_RLS;
  }
  const again = await A.select({ org: schema.people.organizationId }).from(schema.people);
  assert.ok(again.every((r) => r.org === w.a.orgId));
});
