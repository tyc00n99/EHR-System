/**
 * One-click HHAeXchange fixes (Dec 14, 2026): each fix writes the named change through the audited
 * writer and queues the visit again; none of them marks a visit accepted or costs it its real-time
 * standing.
 */
import { createWorld, dsp, event, type World } from "./harness";
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { eq } from "drizzle-orm";
import * as schema from "@/db/schema";
import { MockAggregatorAdapter, outcomes } from "@/evv/adapters/mock";
import { fixCaregiverAndRetry, fixClientAddressAndRetry, syncCaregiverAndRetry, syncCodeFromAgreementAndRetry } from "@/evv/autopilot";
import { clockIn, clockOut } from "@/evv/ingest";
import { processQueue } from "@/evv/submission";
import { applyVersion, createVisit, loadVisit } from "@/evv/visits";

let w: World;
before(async () => { w = await createWorld(); });

async function rejected(day: string, code: string, message: string) {
  w.set(`${day}T15:00:00Z`);
  const v = await createVisit(w.ctx(w.a), { personId: w.a.personId, staffId: w.a.staffId, serviceAgreementId: w.a.agreementId });
  await clockIn(w.ctx(w.a), v.id, event(w), dsp(w.a)); w.advance(60);
  await clockOut(w.ctx(w.a), v.id, event(w), dsp(w.a));
  await processQueue(w.ctx(w.a), new MockAggregatorAdapter(() => outcomes.validation(code, message)));
  const after = (await loadVisit(w.ctx(w.a), v.id))!;
  assert.equal(after.submissionStatus, "correction_required");
  return after;
}

test("fixing the client's address writes the location and queues the visit again", async () => {
  const v = await rejected("2026-08-10", "101064", "101064 client service address line 1 missing");
  const r = await fixClientAddressAndRetry(w.ctx(w.a), v.id, { address1: "500 Nicollet Mall", city: "Minneapolis", state: "mn", zip: "55402" });
  assert.equal(r.resubmitted, true);
  const after = (await loadVisit(w.ctx(w.a), v.id))!;
  assert.equal(after.submissionStatus, "queued");
  assert.equal(after.complianceStatus, v.complianceStatus);
  const locs = await w.db.select().from(schema.clientLocations).where(eq(schema.clientLocations.personId, w.a.personId));
  const people = await w.db.select({ a1: schema.people.address1, state: schema.people.state }).from(schema.people).where(eq(schema.people.id, w.a.personId));
  const written = locs.find((l) => l.address1 === "500 Nicollet Mall") ?? (people[0].a1 === "500 Nicollet Mall" ? people[0] : null);
  assert.ok(written, "address was written to the location or the profile");
  assert.equal(written.state, "MN");
  await assert.rejects(() => fixClientAddressAndRetry(w.ctx(w.a), v.id, { address1: "1 Main", city: "X", state: "Minnesota", zip: "554" }));
});

test("matching the agreement's code is a new version, not a DHS correction", async () => {
  const v = await rejected("2026-08-11", "101035", "101035 procedure code not found");
  const wrong = await applyVersion(w.ctx(w.a), v, { serviceCode: "T1019", modifiers: ["U3"] }, "test", null);
  const r = await syncCodeFromAgreementAndRetry(w.ctx(w.a), wrong.id);
  assert.equal(r.resubmitted, true);
  const after = (await loadVisit(w.ctx(w.a), v.id))!;
  assert.equal(after.serviceCode, "H2014");
  assert.deepEqual(after.modifiers, ["UC", "U3"]);
  assert.equal(after.corrected, false);
  assert.equal(after.complianceStatus, v.complianceStatus);
  assert.equal(after.submissionStatus, "queued");
  assert.ok(after.version > wrong.version);
});

test("fixing a caregiver field updates the staff record and retries; bad input is refused", async () => {
  const v = await rejected("2026-08-12", "102025", "Caregiver record: 102025 caregiver ZIP must be 5 or 9 digits");
  const r = await fixCaregiverAndRetry(w.ctx(w.a), new MockAggregatorAdapter(), v.id, { zip: "55401-1234", state: "mn", umpi: "" });
  assert.equal(r.resubmitted, true);
  const [s] = await w.db.select({ zip: schema.staff.zip, state: schema.staff.state }).from(schema.staff).where(eq(schema.staff.id, w.a.staffId));
  assert.equal(s.zip, "554011234"); assert.equal(s.state, "MN");
  await assert.rejects(() => fixCaregiverAndRetry(w.ctx(w.a), new MockAggregatorAdapter(), v.id, { zip: "12" }));
  await assert.rejects(() => fixCaregiverAndRetry(w.ctx(w.a), new MockAggregatorAdapter(), v.id, {}));
});

test("a caregiver sync HHAX refuses is reported and the visit is not requeued", async () => {
  const v = await rejected("2026-08-13", "101031", "101031 EVVMSID not found");
  const refusing = Object.assign(new MockAggregatorAdapter(), { syncCaregiver: async () => outcomes.validation("102010", "date of birth missing") });
  await assert.rejects(() => syncCaregiverAndRetry(w.ctx(w.a), refusing, v.id), /date of birth/);
  assert.equal((await loadVisit(w.ctx(w.a), v.id))!.submissionStatus, "correction_required");
  const accepting = Object.assign(new MockAggregatorAdapter(), { syncCaregiver: async () => outcomes.accept() });
  const r = await syncCaregiverAndRetry(w.ctx(w.a), accepting, v.id);
  assert.match(r.message, /Caregiver sent/);
  assert.equal((await loadVisit(w.ctx(w.a), v.id))!.submissionStatus, "queued");
});
