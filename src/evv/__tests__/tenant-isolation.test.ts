/**
 * Tenant isolation, end to end (Dec 14, 2026). Two agencies in one database, each with clients,
 * staff, credentials, agreements, 245D notes, EVV visits and a denied claim with its 835 and
 * workup. Every read the app makes is checked from both sides: through each agency's own handle,
 * through `runWithTenant(org, …)` on the system handle (how pages and routes run), and through the
 * query functions behind the newest screens (pinned snapshots, the DHS audit packet, the denial
 * workbench). The answer to "show me the other agency's row" is always nothing.
 *
 * The first test is the long-lived guard: any table carrying organization_id must have row-level
 * security on with the tenant policy, so a table added later without one fails here, not in production.
 */
import assert from "node:assert/strict";
import Module from "node:module";
import { before, test } from "node:test";
import { eq, sql } from "drizzle-orm";
import { createWorld, dsp, event, type Tenant, type World } from "./harness";
import * as schema from "@/db/schema";
import { runWithTenant, type Db } from "@/db";
import { createVisit } from "@/evv/visits";
import { clockIn, clockOut } from "@/evv/ingest";
import { billableLines } from "@/billing/claims";
import { loadBillingWorkspace } from "@/billing/workspace";

interface Fixtures { note: string; evvVisit: string; credential: string; batch: string; claim: string; claimLine: string; remittance: string; remittanceClaim: string; workup: string }

let w: World;
let A: Db;
let B: Db;
const fx = {} as Record<"a" | "b", Fixtures>;

/** Rows from drizzle's execute() on PGlite or postgres-js. */
const rowsOf = <T,>(r: unknown) => ((r as { rows?: T[] }).rows ?? (r as T[]));

async function fixtures(t: Tenant, db: Db, startIso: string, pcn: string): Promise<Fixtures> {
  w.set(startIso);
  const v = await createVisit(w.ctx(t), { personId: t.personId, staffId: t.staffId, serviceAgreementId: t.agreementId });
  await clockIn(w.ctx(t), v.id, event(w), dsp(t));
  w.advance(120);
  await clockOut(w.ctx(t), v.id, event(w), dsp(t));
  const [ev] = await db.select().from(schema.evvVisits).where(eq(schema.evvVisits.id, v.id));
  const note = ev.visitId ?? v.id;
  if (!ev.visitId) {
    const d = new Date(startIso);
    const [p] = await db.select().from(schema.people).where(eq(schema.people.id, t.personId));
    await db.insert(schema.visits).values({
      id: note, personId: t.personId, staffId: t.staffId, serviceAgreementId: t.agreementId, providerTaxId: "410000001", pmi: p.pmi, serviceCode: "H2014", modifiers: ["UC", "U3"],
      renderingIdType: "npi", renderingId: "1111111111", placeOfService: "12", units: 8, clockInAt: d, clockOutAt: new Date(d.getTime() + 2 * 3600_000),
      clockInLat: 44.97, clockInLng: -93.26, status: "completed", staffSignedAt: d, clientSignedAt: d, createdBy: t.adminUserId, updatedBy: t.adminUserId,
    });
  }
  const [cred] = await db.select({ id: schema.staffCredentials.id }).from(schema.staffCredentials).where(eq(schema.staffCredentials.staffId, t.staffId)).limit(1);
  const [batch] = await db.insert(schema.claimBatches).values({ organizationId: t.orgId, method: "download", clearinghouse: "mock", controlNumber: 1, usage: "T", fileText: "ISA*", claimCount: 1, lineCount: 1, total: "54.80", sentBy: t.adminUserId }).returning();
  const [claim] = await db.insert(schema.claims).values({ organizationId: t.orgId, batchId: batch.id, personId: t.personId, serviceAgreementId: t.agreementId, patientControlNumber: pcn, total: "54.80", status: "denied", payerClaimNumber: `ICN-${pcn}` }).returning();
  const [line] = await db.insert(schema.claimLines).values({ organizationId: t.orgId, claimId: claim.id, visitId: note, lineNumber: 1, serviceCode: "H2014", modifiers: ["UC", "U3"], units: 8, amount: "54.80", serviceDate: startIso.slice(0, 10) }).returning();
  const [rem] = await db.insert(schema.remittances).values({ organizationId: t.orgId, fileName: `${pcn}.835`, fileHash: `hash-${pcn}`, rawText: "ISA*", payerName: "MN DHS", checkNumber: `CHK-${pcn}`, paidDate: "2026-10-01", totalPaid: "0.00", claimCount: 1, uploadedBy: t.adminUserId }).returning();
  const [rc] = await db.insert(schema.remittanceClaims).values({ organizationId: t.orgId, remittanceId: rem.id, claimId: claim.id, patientControlNumber: pcn, statusCode: "4", charged: "54.80", paid: "0.00", adjustments: [{ group: "CO", reason: "16", amountCents: 5480 }], remarks: ["N362"], serviceDate: startIso.slice(0, 10) }).returning();
  const [wu] = await db.insert(schema.denialWorkups).values({ organizationId: t.orgId, claimId: claim.id, remittanceClaimId: rc.id, note: "Staged a corrected claim", signedOffBy: t.adminUserId }).returning();
  return { note, evvVisit: v.id, credential: cred.id, batch: batch.id, claim: claim.id, claimLine: line.id, remittance: rem.id, remittanceClaim: rc.id, workup: wu.id };
}

before(async () => {
  w = await createWorld();
  A = w.dbFor(w.a);
  B = w.dbFor(w.b);
  fx.a = await fixtures(w.a, A, "2026-09-14T15:00:00Z", "PCN-A-1");
  fx.b = await fixtures(w.b, B, "2026-09-15T15:00:00Z", "PCN-B-1");
  // The app's own query functions call getDb(); point it at the system handle so the tenant scope
  // comes from runWithTenant, exactly as a signed-in request's does.
  (globalThis as unknown as { __ehrDb?: Promise<unknown> }).__ehrDb = Promise.resolve(w.sys);
});

/** Replace @react-pdf/renderer with inert stand-ins, as the harness does for `server-only`. */
function stubReactPdf() {
  const M = Module as unknown as { _load: (request: string, ...rest: unknown[]) => unknown };
  const load = M._load;
  const inert: unknown = new Proxy(function () {}, { get: (_t, k) => (k === "__esModule" ? false : inert), apply: () => inert });
  M._load = function (request: string, ...rest: unknown[]) {
    if (request === "@react-pdf/renderer" || request.startsWith("@react-pdf/")) return inert;
    return load.call(this, request, ...rest);
  };
}

/** Tables that carry organization_id but are deliberately outside the tenant policy. */
const SYSTEM_ONLY: Record<string, string> = {
  // Stripe's webhook dedupe log is written by the system scope only; agencies have no policy, so they read nothing.
  stripe_webhook_events: "system scope only",
};

/** Every table with an organization_id column, read from the catalog (not a hand-kept list). */
async function tenantTables(): Promise<string[]> {
  const r = await w.sys.execute(sql`select table_name from information_schema.columns where table_schema = 'public' and column_name = 'organization_id' order by table_name`);
  return rowsOf<{ table_name: string }>(r).map((x) => x.table_name);
}

test("every table carrying organization_id has row-level security on with the tenant policy", async () => {
  const tables = await tenantTables();
  assert.ok(tables.length > 50, `found ${tables.length} agency-owned tables`);
  const r = await w.sys.execute(sql`
    select c.relname as name, c.relrowsecurity as rls,
      exists (select 1 from pg_policy p where p.polrelid = c.oid and p.polname = 'tenant_isolation') as policy
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'`);
  const byName = new Map(rowsOf<{ name: string; rls: boolean; policy: boolean }>(r).map((x) => [x.name, x]));
  const unprotected = tables.filter((t) => !(t in SYSTEM_ONLY) && (!byName.get(t)?.rls || !byName.get(t)?.policy));
  assert.deepEqual(unprotected, [], "add these tables to the tenant_isolation policy in a migration");
  for (const t of Object.keys(SYSTEM_ONLY)) assert.ok(byName.get(t)?.rls, `${t} keeps row-level security on, so with no policy an agency reads nothing`);
});

test("no agency-owned table shows A a single row of B's, or B a row of A's", async () => {
  const tables = await tenantTables();
  const leaks: string[] = [];
  for (const t of tables) {
    for (const [mine, other, label] of [[A, w.b.orgId, "A sees B"], [B, w.a.orgId, "B sees A"]] as const) {
      const r = await mine.execute(sql`select count(*)::int as n from ${sql.identifier(t)} where organization_id = ${other}`);
      if (rowsOf<{ n: number }>(r)[0].n > 0) leaks.push(`${label}: ${t}`);
    }
    const scoped = await runWithTenant(w.a.orgId, () => w.sys.execute(sql`select count(*)::int as n from ${sql.identifier(t)} where organization_id <> ${w.a.orgId}`));
    if (rowsOf<{ n: number }>(scoped)[0].n > 0) leaks.push(`runWithTenant(A) sees another agency: ${t}`);
  }
  assert.deepEqual(leaks, []);
});

test("the fixtures exist on both sides, so the sweep above is checking real rows", async () => {
  for (const t of ["people", "staff", "staff_credentials", "visits", "evv_visits", "evv_events", "service_agreements", "claims", "claim_lines", "remittances", "remittance_claims", "denial_workups", "audit_log"]) {
    const r = await w.sys.execute(sql`select count(distinct organization_id)::int as n from ${sql.identifier(t)}`);
    assert.equal(rowsOf<{ n: number }>(r)[0].n, 2, `${t} holds rows for both agencies`);
  }
});

test("direct id lookups for the other agency's rows return nothing, in both directions", async () => {
  const lookups = (t: Tenant, f: Fixtures) => [
    ["client", schema.people, t.personId], ["staff", schema.staff, t.staffId], ["credential", schema.staffCredentials, f.credential],
    ["note", schema.visits, f.note], ["EVV visit", schema.evvVisits, f.evvVisit], ["agreement", schema.serviceAgreements, t.agreementId],
    ["claim batch", schema.claimBatches, f.batch], ["claim", schema.claims, f.claim], ["claim line", schema.claimLines, f.claimLine],
    ["remittance", schema.remittances, f.remittance], ["remittance claim", schema.remittanceClaims, f.remittanceClaim], ["denial workup", schema.denialWorkups, f.workup],
  ] as const;
  for (const [viewer, owner, ownerFx] of [[w.a, w.b, fx.b], [w.b, w.a, fx.a]] as const) {
    for (const [label, table, id] of lookups(owner, ownerFx)) {
      const viaHandle = await w.dbFor(viewer).select().from(table).where(eq(table.id, id));
      assert.equal(viaHandle.length, 0, `${label}: another agency's handle finds nothing`);
      const viaScope = await runWithTenant(viewer.orgId, () => w.sys.select().from(table).where(eq(table.id, id)));
      assert.equal(viaScope.length, 0, `${label}: runWithTenant(other agency) finds nothing`);
      const own = await runWithTenant(owner.orgId, () => w.sys.select().from(table).where(eq(table.id, id)));
      assert.equal(own.length, 1, `${label}: the owning agency still finds it`);
    }
  }
});

test("the app's lookup functions answer null for another agency's client, caregiver and credentials", async () => {
  const q = await import("@/db/queries");
  assert.equal(await runWithTenant(w.a.orgId, () => q.getPerson(w.b.personId)), null);
  assert.equal(await runWithTenant(w.a.orgId, () => q.getStaff(w.b.staffId)), null);
  assert.deepEqual(await runWithTenant(w.a.orgId, () => q.listCredentials(w.b.staffId)), []);
  assert.ok(await runWithTenant(w.b.orgId, () => q.getPerson(w.b.personId)), "B still reads its own client");
  const staffA = await runWithTenant(w.a.orgId, () => q.listStaff());
  assert.ok(staffA.length >= 2 && staffA.every((s) => s.organizationId === w.a.orgId));
});

test("pinned snapshots: A cannot pin B's client, caregiver or visit, even naming B's organisation", async () => {
  const pin = await import("@/db/pinned-queries");
  assert.equal(await runWithTenant(w.a.orgId, () => pin.pinnedClient(w.b.personId, "2026-09-15")), null);
  assert.equal(await runWithTenant(w.a.orgId, () => pin.pinnedStaff(w.b.staffId, w.b.orgId, w.a.adminUserId)), null);
  assert.equal(await runWithTenant(w.a.orgId, () => pin.pinnedVisit(fx.b.note, w.b.orgId)), null, "by the note's id");
  assert.equal(await runWithTenant(w.a.orgId, () => pin.pinnedVisit(fx.b.evvVisit, w.b.orgId)), null, "by the EVV visit's id");
  const own = await runWithTenant(w.b.orgId, () => pin.pinnedVisit(fx.b.note, w.b.orgId));
  assert.ok(own && own.personId === w.b.personId, "B pins its own visit");
  const ownClient = await runWithTenant(w.b.orgId, () => pin.pinnedClient(w.b.personId, "2026-09-15"));
  assert.equal(ownClient?.id, w.b.personId);
});

test("DHS audit packet: A's packet for B's client holds no rows, while B's own packet has its note", async () => {
  stubReactPdf(); // packetFacts never renders; tsx cannot load @react-pdf's ESM-only hyphenation package.
  const { packetFacts } = await import("@/lib/audit-packet");
  const [personB] = await w.sys.select().from(schema.people).where(eq(schema.people.id, w.b.personId));
  const req = { person: personB, from: "2026-09-01", to: "2026-09-30" };
  const leaked = await runWithTenant(w.a.orgId, () => packetFacts(req));
  assert.equal(leaked.orgId, w.a.orgId);
  assert.deepEqual(leaked.rows, []);
  assert.deepEqual(leaked.agreements, []);
  assert.deepEqual(leaked.planDocs, []);
  const own = await runWithTenant(w.b.orgId, () => packetFacts(req));
  assert.ok(own.shield.lines.some((l) => l.visitId === fx.b.note), "B's packet includes B's note");
});

test("billing: claim lines and the denial workbench stay inside each agency", async () => {
  const range = { start: new Date("2026-09-01T05:00:00Z"), end: new Date("2026-10-01T05:00:00Z"), from: "2026-09-01", to: "2026-09-30" };
  const linesA = await billableLines(A, w.a.orgId, range.start, range.end);
  assert.ok(!linesA.some((l) => l.visitId === fx.b.note));
  assert.deepEqual(await billableLines(A, w.b.orgId, range.start, range.end), [], "naming B's organisation reads nothing");
  const wsA = await loadBillingWorkspace(A, w.a.orgId, range, "2026-10-02");
  assert.ok(wsA.denials.some((d) => d.id === fx.a.claim), "A's denial is on A's workbench");
  assert.ok(!wsA.denials.some((d) => d.id === fx.b.claim), "B's denial is not");
  const forged = await loadBillingWorkspace(A, w.b.orgId, range, "2026-10-02");
  assert.deepEqual([forged.denials, forged.sent, forged.paid].map((x) => x.length), [0, 0, 0]);
  const wsB = await runWithTenant(w.b.orgId, () => loadBillingWorkspace(w.sys, w.b.orgId, range, "2026-10-02"));
  assert.ok(wsB.denials.some((d) => d.id === fx.b.claim) && !wsB.denials.some((d) => d.id === fx.a.claim));
});

test("A cannot change or delete B's claims, remittances or denial workups", async () => {
  assert.equal((await A.update(schema.claims).set({ status: "paid", paidAmount: "54.80" }).where(eq(schema.claims.id, fx.b.claim)).returning()).length, 0);
  assert.equal((await A.update(schema.remittanceClaims).set({ paid: "54.80" }).where(eq(schema.remittanceClaims.id, fx.b.remittanceClaim)).returning()).length, 0);
  assert.equal((await A.delete(schema.denialWorkups).where(eq(schema.denialWorkups.id, fx.b.workup)).returning()).length, 0);
  assert.equal((await A.delete(schema.evvVisits).where(eq(schema.evvVisits.id, fx.b.evvVisit)).returning()).length, 0);
  const [claimB] = await w.sys.select().from(schema.claims).where(eq(schema.claims.id, fx.b.claim));
  assert.equal(claimB.status, "denied");
  const [wuB] = await w.sys.select().from(schema.denialWorkups).where(eq(schema.denialWorkups.id, fx.b.workup));
  assert.ok(wuB);
});
