/**
 * A claim's full trip on PGlite with the real migrations: submitted, 999 accepted, 277CA accepted,
 * 835 denied CO-197, then resent as a corrected claim (frequency 7, REF*F8). Synthetic data only.
 */
import { createWorld, type World } from "../../evv/__tests__/harness";
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { asc, eq } from "drizzle-orm";
import * as schema from "@/db/schema";
import { ensureBillingDefaults, pollClaimStatus, runClaims, submitCorrected } from "@/billing/claims";
import { MockClearinghouse, type ClearinghouseConfig } from "@/billing/clearinghouse";

let w: World;
const CFG: ClearinghouseConfig = { submitterId: "EVVORATEST", receiverId: "MOCKCH", receiverName: "WAYSTAR", usage: "T", payerId: "MNDHS", payerName: "MINNESOTA DHS" };
const mock = new MockClearinghouse(CFG);
const admin = () => ({ userId: w.a.adminUserId });
const ISA = (gs: string) => `ISA*00*          *00*          *ZZ*WAYSTAR        *ZZ*EVVORATEST     *261208*1200*^*00501*000000041*0*T*:~GS*${gs}*WAYSTAR*EVVORATEST*20261208*1200*41*X*005010~`;

before(async () => {
  w = await createWorld();
  await w.db.update(schema.organizations).set({ address1: "100 Main St", city: "Minneapolis", zip: "55401", phone: "6125550100", taxId: "410000001" }).where(eq(schema.organizations.id, w.a.orgId));
  await w.db.update(schema.people).set({ address1: "1 Elm St", city: "Minneapolis", zip: "55401", sexAtBirth: "male" }).where(eq(schema.people.id, w.a.personId));
  await w.db.insert(schema.clientDiagnoses).values({ personId: w.a.personId, icdCode: "F84.0", description: "Autism", isPrimary: true });
  await w.db.insert(schema.clientFundingSources).values({ personId: w.a.personId, payer: "Elderly Waiver", waiver: "EW", memberId: null, startDate: "2026-01-01" });
});

async function note() {
  const d = new Date(Date.UTC(2026, 8, 3, 15));
  const [p] = await w.db.select().from(schema.people).where(eq(schema.people.id, w.a.personId));
  const [v] = await w.db.insert(schema.visits).values({
    personId: w.a.personId, staffId: w.a.staffId, serviceAgreementId: w.a.agreementId, providerTaxId: "410000001", pmi: p.pmi, serviceCode: "H2014", modifiers: ["UC", "U3"],
    renderingIdType: "npi", renderingId: "1111111111", placeOfService: "12", units: 8, clockInAt: d, clockOutAt: new Date(d.getTime() + 2 * 3600_000),
    clockInLat: 44.97, clockInLng: -93.26, status: "completed", staffSignedAt: d, clientSignedAt: d, createdBy: w.a.adminUserId, updatedBy: w.a.adminUserId,
  }).returning();
  return v;
}

test("ensureBillingDefaults adds the Minnesota MCOs beside MN-ITS, once", async () => {
  await ensureBillingDefaults(w.db, w.a.orgId, admin());
  await ensureBillingDefaults(w.db, w.a.orgId, admin());
  const keys = (await w.db.select({ key: schema.payers.key }).from(schema.payers).where(eq(schema.payers.organizationId, w.a.orgId))).map((p) => p.key).sort();
  assert.deepEqual(keys, ["mhcp-ffs", "mn-blueplus", "mn-healthpartners", "mn-hhmp", "mn-icmp", "mn-medica", "mn-mohp", "mn-pwmp", "mn-scmp", "mn-ucare"]);
});

test("999 → 277CA → 835 denial → corrected claim (Freq 7, REF*F8)", async () => {
  const v = await note();
  const r = await runClaims(w.db, { orgId: w.a.orgId, actor: admin(), adapter: mock, visitIds: [v.id], method: "clearinghouse", now: new Date("2026-10-01T15:00:00Z") });
  assert.ok(r.ok, JSON.stringify(r));
  const [batch] = await w.db.select().from(schema.claimBatches).where(eq(schema.claimBatches.id, r.batchId));
  const [claim] = await w.db.select().from(schema.claims).where(eq(schema.claims.batchId, r.batchId));
  const pcn = claim.patientControlNumber;

  mock.stageFile({ name: "r1.999", text: ISA("FA") + `ST*999*0001~AK1*HC*${batch.controlNumber}*005010X222A1~AK9*A*1*1*1~SE*4*0001~` });
  let p = await pollClaimStatus(w.db, w.a.orgId, admin(), mock);
  assert.equal(p.files, 1);
  let [c] = await w.db.select().from(schema.claims).where(eq(schema.claims.id, claim.id));
  assert.deepEqual([c.status, c.ackStage], ["sent", "999_accepted"]);

  mock.stageFile({ name: "r1.999", text: "duplicate name is never read twice" }, { name: "r2.277", text: ISA("HN") + `ST*277*0001~HL*1**20*1~HL*2*1*PT~TRN*2*${pcn}~STC*A1:20*20261002*WQ*68.00~REF*1K*ICN-0001~SE*6*0001~` });
  p = await pollClaimStatus(w.db, w.a.orgId, admin(), mock);
  assert.equal(p.files, 1, "the 999 already read is skipped");
  [c] = await w.db.select().from(schema.claims).where(eq(schema.claims.id, claim.id));
  assert.deepEqual([c.status, c.ackStage, c.payerClaimNumber], ["accepted", "277_accepted", "ICN-0001"]);

  const total = c.total;
  mock.stageFile({ name: "r3.835", text: ISA("HP") + `ST*835*0001~BPR*H*0*C*NON************20261020~TRN*1*EFT-77*1~N1*PR*MINNESOTA DHS~CLP*${pcn}*4*${total}*0**MC*ICN-0001~CAS*CO*197*${total}~LQ*HE*N56~SE*8*0001~` });
  await pollClaimStatus(w.db, w.a.orgId, admin(), mock);
  [c] = await w.db.select().from(schema.claims).where(eq(schema.claims.id, claim.id));
  assert.equal(c.status, "denied");
  const released = await w.db.select().from(schema.authorizationUnits).where(eq(schema.authorizationUnits.visitId, v.id));
  assert.ok(released.every((u) => u.state === "released"), "a denial releases its units");

  const fixed = await submitCorrected(w.db, { orgId: w.a.orgId, actor: admin(), adapter: mock, claimId: claim.id, fixes: { agreementNumber: "SA-77210-R1" }, note: "SA number corrected" });
  assert.ok(fixed.ok, JSON.stringify(fixed));
  [c] = await w.db.select().from(schema.claims).where(eq(schema.claims.id, claim.id));
  assert.deepEqual([c.status, c.frequencyCode, c.ackStage], ["sent", "7", null]);
  const [resent] = await w.db.select().from(schema.claimBatches).where(eq(schema.claimBatches.id, fixed.batchId));
  assert.match(resent.fileText, /:B:7\*/);
  assert.match(resent.fileText, /REF\*F8\*ICN-0001~/);
  assert.match(resent.fileText, /REF\*G1\*SA-77210-R1~/);
  const units = await w.db.select().from(schema.authorizationUnits).where(eq(schema.authorizationUnits.visitId, v.id));
  assert.equal(units.filter((u) => u.state === "billed").length, 1, "the corrected claim bills its units again");
  const trail = (await w.db.select().from(schema.claimStatusEvents).where(eq(schema.claimStatusEvents.claimId, claim.id)).orderBy(asc(schema.claimStatusEvents.at), asc(schema.claimStatusEvents.createdAt))).map((e) => e.source);
  assert.deepEqual(trail, ["submit", "999", "277CA", "835", "corrected"]);
});

test("a corrected claim is refused, with nothing written, when the clearinghouse is not ready", async () => {
  const closed = new MockClearinghouse(CFG);
  closed.health = () => ({ ok: false, problems: ["WAYSTAR_HOST missing"] });
  const [c] = await w.db.select().from(schema.claims).limit(1);
  const before = (await w.db.select().from(schema.claimBatches)).length;
  const r = await submitCorrected(w.db, { orgId: w.a.orgId, actor: admin(), adapter: closed, claimId: c.id, fixes: {} });
  assert.deepEqual(r, { ok: false, problems: ["WAYSTAR_HOST missing"] });
  assert.equal((await w.db.select().from(schema.claimBatches)).length, before);
});

test("an excluded note is never approved into a claim", async () => {
  const v = await note();
  await w.db.insert(schema.billingExclusions).values({ organizationId: w.a.orgId, visitId: v.id, reason: "Billed elsewhere" });
  const r = await runClaims(w.db, { orgId: w.a.orgId, actor: admin(), adapter: mock, visitIds: [v.id], method: "clearinghouse" });
  assert.equal(r.ok, false);
});
