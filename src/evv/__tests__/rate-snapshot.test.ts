/**
 * Locked rate snapshots (Dec 14, 2026): a completed visit freezes its billing rate and the
 * caregiver's pay rate. A later raise, a new authorization rate, or an edit to the note never moves
 * the numbers Agency performance reports for it.
 */
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { eq } from "drizzle-orm";
import { createWorld, type World } from "./harness";
import * as schema from "@/db/schema";

let w: World;
before(async () => { w = await createWorld(); });

const base = () => ({
  personId: w.a.personId, staffId: w.a.staffId, serviceAgreementId: w.a.agreementId, providerTaxId: "41-0000001", pmi: "10000000", serviceCode: "H2014", modifiers: ["UC", "U3"],
  renderingIdType: "npi" as const, renderingId: "1111111111", placeOfService: "12", units: 16,
  clockInAt: new Date("2026-12-01T15:00:00Z"), createdBy: w.a.adminUserId, updatedBy: w.a.adminUserId,
});

const read = async (id: string) => (await w.db.select({ u: schema.visits.unitRateSnapshot, p: schema.visits.payRateSnapshot, at: schema.visits.ratesLockedAt }).from(schema.visits).where(eq(schema.visits.id, id)))[0];

test("a completed visit locks the authorization rate and the pay rate in effect that day", async () => {
  const [v] = await w.db.insert(schema.visits).values({ ...base(), status: "completed", clockOutAt: new Date("2026-12-01T19:00:00Z") }).returning();
  const r = await read(v.id);
  assert.equal(Number(r.u), 6.85);
  assert.equal(Number(r.p), 20);
  assert.ok(r.at);
});

test("a pay raise and a new unit rate after the fact leave the locked visit at $0.00 drift", async () => {
  const [v] = await w.db.insert(schema.visits).values({ ...base(), status: "completed", clockOutAt: new Date("2026-12-01T19:00:00Z") }).returning();
  const before = await read(v.id);
  await w.db.update(schema.staff).set({ payRate: "26.00" }).where(eq(schema.staff.id, w.a.staffId));
  await w.db.insert(schema.staffPayRates).values({ staffId: w.a.staffId, rate: "26.00", effectiveFrom: "2026-11-01", note: "Back-dated raise" });
  await w.db.update(schema.serviceAgreements).set({ unitRate: "9.10" }).where(eq(schema.serviceAgreements.id, w.a.agreementId));
  // An edit to the note itself fires the trigger again; the lock holds.
  await w.db.update(schema.visits).set({ shiftNote: "Edited after the raise.", units: 16 }).where(eq(schema.visits.id, v.id));
  const after = await read(v.id);
  assert.equal(Number(after.u), Number(before.u));
  assert.equal(Number(after.p), Number(before.p));
  assert.equal(after.at?.getTime(), before.at?.getTime());
  // A direct attempt to overwrite the snapshot is ignored too.
  await w.db.update(schema.visits).set({ unitRateSnapshot: "1.00", payRateSnapshot: "1.00" }).where(eq(schema.visits.id, v.id));
  const forced = await read(v.id);
  assert.equal(Number(forced.u), 6.85);
  assert.equal(Number(forced.p), 20);
  await w.db.update(schema.serviceAgreements).set({ unitRate: "6.85" }).where(eq(schema.serviceAgreements.id, w.a.agreementId));
});

test("a visit still in progress is unlocked, and locks at the rates in force when it completes", async () => {
  const [v] = await w.db.insert(schema.visits).values({ ...base(), status: "in_progress", clockInAt: new Date("2026-12-10T15:00:00Z") }).returning();
  assert.equal((await read(v.id)).at, null);
  await w.db.update(schema.visits).set({ status: "completed", clockOutAt: new Date("2026-12-10T19:00:00Z") }).where(eq(schema.visits.id, v.id));
  const r = await read(v.id);
  assert.equal(Number(r.u), 6.85);
  assert.equal(Number(r.p), 26); // the raise was in effect on Dec 10
  assert.ok(r.at);
});
