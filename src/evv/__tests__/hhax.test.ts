import { createWorld, dsp, event, type World } from "./harness";
import assert from "node:assert/strict";
import { before, beforeEach, test } from "node:test";
import { eq } from "drizzle-orm";
import * as schema from "@/db/schema";
import { hhaxConfigFromEnv, MinnesotaHhaxAdapter, readTransaction, resetHhaxThrottle, toHhaxCaregiver, toHhaxVisit, type HhaxConfig, type HttpRequest, type HttpResult } from "@/evv/adapters/hhax-minnesota";
import type { OutboundCaregiver, OutboundVisit } from "@/evv/adapters/types";
import { getProfile, writer } from "@/evv/context";
import { correctVisit } from "@/evv/corrections";
import { dhsReasonForManualText, HHAX_PAYER_INITIALS, inMiwsTable, isDhsMissedAction, isDhsMissedReason } from "@/evv/dhs-codes";
import { clockIn, clockOut } from "@/evv/ingest";
import { reconcile } from "@/evv/reconciliation";
import { processQueue } from "@/evv/submission";
import { createVisit, loadVisit } from "@/evv/visits";

const CONFIG: HhaxConfig = { environment: "sandbox", baseUrl: "https://implementation.hhaexchange.com", apiVersion: "v2", clientId: "cid", secret: "shh", scope: "scope", timeoutMs: 1000, submissionEnabled: true };

/** Records every request; answers like HHAX as far as the specification describes it. */
class FakeHhax {
  requests: HttpRequest[] = [];
  tokens = 0;
  txStatus: HttpResult = { status: 200, body: { status: "Processing" } };
  visitReply: HttpResult = { status: 200, body: { transactionId: "TX-1" } };
  expireNext = false;
  async send(req: HttpRequest): Promise<HttpResult> {
    this.requests.push(req);
    if (req.path === "/identity/connect/token") { this.tokens++; return { status: 200, body: { access_token: `tok${this.tokens}`, expires_in: 1800 } }; }
    if (this.expireNext) { this.expireNext = false; return { status: 401, body: "expired" }; }
    if (req.path.endsWith("/caregivers")) return { status: 200, body: { transactionId: "CG-1" } };
    if (req.path.includes("/visits/transactions/")) return this.txStatus;
    return this.visitReply;
  }
  calls(path: string) { return this.requests.filter((r) => r.path.endsWith(path)); }
}

let w: World;
const clock = { now: () => Date.now(), sleep: async () => {} };
before(async () => {
  w = await createWorld();
  // The specification needs a service address with every call.
  await w.db.update(schema.clientLocations).set({ address1: "100 Main St", city: "Minneapolis", state: "MN", zip: "55401" }).where(eq(schema.clientLocations.personId, w.a.personId));
});
beforeEach(() => resetHhaxThrottle());

async function completed(day: string, o: { method?: "mobile" | "manual" } = {}) {
  w.set(`${day}T15:00:00Z`);
  const v = await createVisit(w.ctx(w.a), { personId: w.a.personId, staffId: w.a.staffId, serviceAgreementId: w.a.agreementId });
  const extra = o.method === "manual" ? { verificationMethod: "manual" as const, manualReason: "Phone or app problem — battery died", latitude: undefined, longitude: undefined, locationSource: "none" as const } : {};
  await clockIn(w.ctx(w.a), v.id, event(w, extra), dsp(w.a)); w.advance(60);
  return (await clockOut(w.ctx(w.a), v.id, event(w, extra), dsp(w.a))).visit;
}

test("HHAX: OAuth token, caregiver before visit, MN visit shape, receipt then transaction result", async () => {
  const fake = new FakeHhax();
  const adapter = new MinnesotaHhaxAdapter(CONFIG, fake, clock);
  const v = await completed("2026-08-04");
  await processQueue(w.ctx(w.a), adapter);

  const paths = fake.requests.map((r) => `${r.method} ${r.path}`);
  assert.deepEqual(paths, ["POST /identity/connect/token", "POST /api/v2/caregivers", "POST /api/v2/visits"], "token once, caregiver first, then the visit");
  const cg = fake.requests[1].json as { ssn: string; external?: unknown };
  assert.equal(cg.ssn, "999999999", "never a real SSN");
  assert.ok(fake.requests[1].bearer && fake.requests[2].bearer === fake.requests[1].bearer, "the token is reused");

  const body = fake.requests[2].json as { visits: Array<Record<string, unknown>> };
  assert.equal(body.visits.length, 1);
  const hv = body.visits[0] as { evvmsid: string; timezone: string; payerId: string; procedureCode: string; visitStartDateTime: string; evv: { clockIn: { callType: string; callLatitude: number; callDateTime: string; serviceAddress: { zipcode: string } } } };
  assert.equal(hv.evvmsid, `~${v.id}`);
  assert.equal(hv.timezone, "US/Central");
  assert.equal(hv.payerId, "MIWS");
  assert.equal(hv.procedureCode, "H2014");
  assert.match(hv.visitStartDateTime, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "UTC, minutes, no seconds or zone");
  assert.equal(hv.evv.clockIn.callType, "Mobile");
  assert.equal(typeof hv.evv.clockIn.callLatitude, "number");

  let row = (await loadVisit(w.ctx(w.a), v.id))!;
  assert.equal(row.submissionStatus, "submitted", "a 2xx is a receipt, not an acceptance");
  assert.equal(row.externalReferenceId, `~${v.id}`);
  const [sub] = await w.db.select().from(schema.evvSubmissions).where(eq(schema.evvSubmissions.evvVisitId, v.id));
  assert.equal(sub.transactionId, "TX-1");

  fake.txStatus = { status: 200, body: { transactionId: "TX-1", status: "Success", evvmsid: `~${v.id}` } };
  await reconcile(w.ctx(w.a), adapter);
  row = (await loadVisit(w.ctx(w.a), v.id))!;
  assert.equal(row.submissionStatus, "accepted");

  // A second visit for the same caregiver does not resend the unchanged caregiver record.
  fake.requests = [];
  await completed("2026-08-05");
  await processQueue(w.ctx(w.a), adapter);
  assert.equal(fake.calls("/caregivers").length, 0);
  assert.equal(fake.calls("/visits").length, 1);
});

test("HHAX: a 401 gets a fresh token and the call is retried once", async () => {
  const fake = new FakeHhax();
  const adapter = new MinnesotaHhaxAdapter(CONFIG, fake, clock);
  await completed("2026-08-06");
  fake.expireNext = true;
  // Caregiver already synced; the visit call meets the 401.
  await processQueue(w.ctx(w.a), adapter);
  assert.equal(fake.tokens, 2);
  assert.equal(fake.calls("/visits").length, 2);
});

test("HHAX: a manual entry goes as a manual confirmation with DHS edit codes; a correction keeps the call times", async () => {
  const fake = new FakeHhax();
  const adapter = new MinnesotaHhaxAdapter(CONFIG, fake, clock);
  const m = await completed("2026-08-07", { method: "manual" });
  await processQueue(w.ctx(w.a), adapter);
  const hv = (fake.calls("/visits")[0].json as { visits: Array<{ evv?: { clockIn?: unknown }; editVisit?: { reasonCode: string; actionCode: string } }> }).visits[0];
  assert.equal(hv.evv?.clockIn, undefined, "no device call for a manual entry");
  assert.equal(hv.editVisit?.reasonCode, "217", "battery died → attendant unable to use mobile device");
  assert.equal(hv.editVisit?.actionCode, "123");
  void m;

  fake.requests = [];
  const v = await completed("2026-08-08");
  await processQueue(w.ctx(w.a), adapter);
  const original = (fake.calls("/visits")[0].json as { visits: Array<{ evv: { clockOut: { callDateTime: string } } }> }).visits[0].evv.clockOut.callDateTime;
  fake.requests = [];
  await correctVisit(w.ctx(w.a), v.id, { reasonCode: "FORGOT_CLOCK_OUT", dhsReasonCode: "209", explanation: "Stayed until 4:30; supervisor confirmed by phone.", changes: { clockOutAt: "2026-08-08T16:30:00Z" } });
  await processQueue(w.ctx(w.a), adapter);
  const put = fake.requests.find((r) => r.method === "PUT")!;
  assert.equal(put.path, `/api/v2/visits/${encodeURIComponent(`~${v.id}`)}`);
  const pv = put.json as { visitEndDateTime: string; evv: { clockOut: { callDateTime: string } }; editVisit: { reasonCode: string; notes: string } };
  assert.equal(pv.visitEndDateTime, "2026-08-08T16:30");
  assert.equal(pv.evv.clockOut.callDateTime, original, "clock data never changes once sent (101052)");
  assert.equal(pv.editVisit.reasonCode, "209");
  assert.match(pv.editVisit.notes, /supervisor confirmed/);
  const [c] = await w.db.select().from(schema.evvCorrections).where(eq(schema.evvCorrections.evvVisitId, v.id));
  assert.equal(c.dhsReasonCode, "209"); assert.equal(c.dhsActionCode, "123");
});

test("HHAX: Appendix F rejections are normalised; local validation stops a code outside the MIWS table", async () => {
  const fake = new FakeHhax();
  const adapter = new MinnesotaHhaxAdapter(CONFIG, fake, clock);
  fake.visitReply = { status: 400, body: { errors: [{ code: "101010", message: "Member not found" }] } };
  const v = await completed("2026-08-09");
  await processQueue(w.ctx(w.a), adapter);
  const [sub] = await w.db.select().from(schema.evvSubmissions).where(eq(schema.evvSubmissions.evvVisitId, v.id));
  assert.equal(sub.vendorRejectionCode, "101010");
  assert.equal(sub.status, "correction_required");

  assert.equal(inMiwsTable("H2014", ["U3", "UC"]), true, "modifier order does not matter");
  assert.equal(inMiwsTable("H2019", []), false);
  assert.equal(dhsReasonForManualText("Paper timesheet — no phone").reason, "221");
  assert.deepEqual(readTransaction(204, null), { kind: "pending" });
  assert.equal(readTransaction(200, { status: "Failed", errors: [{ code: "101035" }] }).kind, "rejected");
});

test("HHAX: blocked when the provider uses HHAX directly, or in production before the switch is on", async () => {
  const fake = new FakeHhax();
  const { profile } = await getProfile(w.ctx(w.a));
  await writer(w.ctx(w.a)).update(schema.evvProviderProfiles, profile.id, { evvSystem: "hhax_direct" });
  const v = await completed("2026-08-10");
  await processQueue(w.ctx(w.a), new MinnesotaHhaxAdapter(CONFIG, fake, clock));
  assert.equal((await loadVisit(w.ctx(w.a), v.id))!.submissionStatus, "blocked");
  await writer(w.ctx(w.a)).update(schema.evvProviderProfiles, profile.id, { evvSystem: "third_party" });

  const x = await completed("2026-08-11");
  await processQueue(w.ctx(w.a), new MinnesotaHhaxAdapter({ ...CONFIG, environment: "production" }, fake, clock));
  assert.equal((await loadVisit(w.ctx(w.a), x.id))!.submissionStatus, "blocked");
  assert.equal(fake.requests.length, 0, "nothing left the server");
});

/* ---------------------------------------------------------------- v2 unit tests (pure) */

function outbound(extras: Partial<NonNullable<OutboundVisit["extras"]>> = {}): OutboundVisit {
  return {
    schema: "evvora-canonical/1", operation: "create", visitId: "v-1", version: 1, externalReferenceId: null,
    provider: { taxId: "41-1234567", medicaidProviderId: null, billingIdType: "umpi", billingId: "A853450800", aggregatorProviderId: null },
    member: { memberId: "12345678" },
    caregiver: { staffId: "s-1", npi: null, umpi: null },
    service: { code: "H2014", modifiers: ["UC", "U3"], payerId: "MIWS", unitType: "15min" },
    times: { clockInUtc: "2026-08-04T15:00:00Z", clockOutUtc: "2026-08-04T16:00:00Z", serviceDate: "2026-08-04", timeZone: "America/Chicago", durationMinutes: 60, units: 4 },
    locations: { clockIn: null, clockOut: null },
    verification: { method: "mobile", liveIn: false, manualEntry: false, corrected: false, sharedCare: false, sharedCareUnitsAllocated: null, complianceStatus: "compliant", complianceReasons: [] },
    voided: null,
    extras: {
      office: { qualifier: "FederalTaxID", identifier: "411234567" }, payerExternalId: "MIWS", caregiverExternalId: "s-1", externalVisitId: "v-1", externalEvvmsid: "~v-1",
      serviceAddress: { line1: "100 Main St", line2: null, city: "Minneapolis", state: "MN", zip: "55401" }, locationType: "Home",
      clockIn: { atUtc: "2026-08-04T15:00:00Z", method: "mobile", lat: 44.97, lng: -93.26, phone: null },
      clockOut: { atUtc: "2026-08-04T16:00:00Z", method: "mobile", lat: 44.97, lng: -93.26, phone: null },
      visitStartUtc: "2026-08-04T15:00:00Z", visitEndUtc: "2026-08-04T16:00:00Z", scheduleStartUtc: "2026-08-04T15:00:00Z", scheduleEndUtc: "2026-08-04T16:00:00Z",
      edit: null, residingCaregiver: false, performedTasks: [], billing: null,
      ...extras,
    },
  };
}

const caregiver = (o: Partial<OutboundCaregiver> = {}): OutboundCaregiver => ({
  staffId: "s-1", externalId: "s-1", providerTaxId: "411234567", firstName: "Sam", lastName: "Nguyen", dateOfBirth: "1990-01-01", gender: "Other",
  email: null, phone: null, umpi: null, address: { line1: "1 Elm", line2: null, city: "Minneapolis", state: "MN", zip: "55401" }, ...o,
});

test("HHAX v2: API version defaults to v2 and the scope comes from the environment", () => {
  const c = hhaxConfigFromEnv({ HHAX_ENVIRONMENT: "sandbox", HHAX_SCOPE: "write:aggregator" } as NodeJS.ProcessEnv);
  assert.equal(c.apiVersion, "v2");
  assert.equal(c.scope, "write:aggregator");
  assert.equal(hhaxConfigFromEnv({ HHAX_API_VERSION: "v1" } as NodeJS.ProcessEnv).apiVersion, "v1", "still overridable");
});

test("HHAX v2: call location type is camelCase locationType", () => {
  const hv = toHhaxVisit(outbound()) as { evv: { clockIn: Record<string, unknown>; clockOut: Record<string, unknown> } };
  assert.equal(hv.evv.clockIn.locationType, "Home");
  assert.equal(hv.evv.clockOut.locationType, "Home");
  assert.equal("LocationType" in hv.evv.clockIn, false);
  const none = toHhaxVisit(outbound({ locationType: null })) as { evv: { clockIn: Record<string, unknown> } };
  assert.equal("locationType" in none.evv.clockIn, false);
});

test("HHAX v2: blank caregiver email, phone and registration ID are omitted, never sent empty", () => {
  const blank = toHhaxCaregiver(caregiver({ email: "", phone: "  ", umpi: null })) as Record<string, unknown>;
  for (const k of ["email", "phoneNumber", "stateRegistrationID"]) assert.equal(k in blank, false, `${k} omitted`);
  assert.equal(blank.professionalLicenseNumber, "999999999999");
  assert.equal(blank.ssn, "999999999");
  const full = toHhaxCaregiver(caregiver({ email: "sam@example.com", phone: "6125550100", umpi: "A100000003" })) as Record<string, unknown>;
  assert.equal(full.email, "sam@example.com");
  assert.equal(full.phoneNumber, "6125550100");
  assert.equal(full.stateRegistrationID, "A100000003");
});

test("HHAX v2: hire date is sent when known and defaults to 1900-01-02", () => {
  assert.equal(toHhaxCaregiver(caregiver()).hireDate, "1900-01-02");
  assert.equal(toHhaxCaregiver(caregiver({ hireDate: null })).hireDate, "1900-01-02");
  assert.equal(toHhaxCaregiver(caregiver({ hireDate: "2026-03-01" })).hireDate, "2026-03-01");
});

test("HHAX v2: MemberV2 carries optional admission id and date of birth", () => {
  const plain = toHhaxVisit(outbound()).member as Record<string, unknown>;
  assert.deepEqual(plain, { qualifier: "MedicaidID", identifier: "12345678" });
  const v2 = toHhaxVisit(outbound({ memberAdmissionId: "ADM-9", memberDateOfBirth: "1975-02-20" })).member as Record<string, unknown>;
  assert.equal(v2.admissionId, "ADM-9");
  assert.equal(v2.dateOfBirth, "1975-02-20");
  const adapter = new MinnesotaHhaxAdapter(CONFIG, new FakeHhax(), clock);
  assert.ok(adapter.validate(outbound({ memberDateOfBirth: "02/20/1975" })).errors.some((e) => /date of birth/.test(e)));
});

test("HHAX v2: a missed visit sends missedVisit and no clock data or visit times", () => {
  const p = outbound({ missed: { reasonCode: "603", actionCode: "501", notes: "Client refused service today." } });
  const hv = toHhaxVisit(p) as Record<string, unknown>;
  assert.equal(hv.evv, undefined, "no evv block with a missed visit");
  assert.equal("visitStartDateTime" in hv, false);
  assert.equal("visitEndDateTime" in hv, false);
  assert.deepEqual(hv.missedVisit, { missed: true, reasonCode: "603", actionCode: "501", notes: "Client refused service today." });
  assert.equal(hv.scheduleStartTime, "2026-08-04T15:00", "the schedule still goes");

  const adapter = new MinnesotaHhaxAdapter(CONFIG, new FakeHhax(), clock);
  assert.deepEqual(adapter.validate(p), { ok: true, errors: [] });
  const bad = adapter.validate(outbound({ missed: { reasonCode: "222", actionCode: "123", notes: null } }));
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.some((e) => e.startsWith("101073")));
  assert.ok(bad.errors.some((e) => e.startsWith("101076")));
  // A missed visit with no clock-in is not a manual confirmation, so it needs no edit reason.
  assert.equal(adapter.validate(outbound({ clockIn: null, clockOut: null, missed: { reasonCode: "601", actionCode: "505", notes: null } })).ok, true);
});

test("HHAX v2: submitBatch sends up to 100 visits in one POST /api/v2/visits", async () => {
  const fake = new FakeHhax();
  const adapter = new MinnesotaHhaxAdapter(CONFIG, fake, clock);
  const batch = Array.from({ length: 100 }, (_, i) => outbound({ externalVisitId: `v-${i}`, externalEvvmsid: `~v-${i}` }));
  const out = await adapter.submitBatch(batch);
  assert.equal(out.kind, "pending");
  assert.equal(out.kind === "pending" && out.externalReferenceId, "TX-1");
  const posts = fake.requests.filter((r) => r.method === "POST" && r.path === "/api/v2/visits");
  assert.equal(posts.length, 1, "one call for the whole batch");
  const body = posts[0].json as { visits: Array<{ evvmsid: string }> };
  assert.equal(body.visits.length, 100);
  assert.equal(body.visits[99].evvmsid, "~v-99");

  fake.requests = [];
  assert.equal((await adapter.submitBatch([...batch, outbound()])).kind, "blocked", "101 is refused locally");
  assert.equal((await adapter.submitBatch([])).kind, "blocked");
  assert.equal(fake.requests.length, 0, "nothing sent for a refused batch");
});

test("DHS codes: missed-visit reason and action guards; sandbox and Medica One payers", () => {
  for (const c of ["600", "605", "609"]) assert.equal(isDhsMissedReason(c), true);
  for (const c of ["599", "610", "222", 600]) assert.equal(isDhsMissedReason(c), false);
  for (const c of ["501", "506"]) assert.equal(isDhsMissedAction(c), true);
  for (const c of ["500", "507", "123"]) assert.equal(isDhsMissedAction(c), false);
  assert.ok("MNCS" in HHAX_PAYER_INITIALS);
  assert.equal(HHAX_PAYER_INITIALS.MOHP, "Medica One Health Plan");
});
