import { createWorld, type World } from "./harness";
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { eq } from "drizzle-orm";
import * as schema from "@/db/schema";
import { applyRemittance, billableLines, ensureBillingDefaults, runClaims } from "@/billing/claims";
import { MockClearinghouse } from "@/billing/clearinghouse";
import { readDenial } from "@/billing/carc";
import { holdKind, passCount, scrub, type ScrubInput } from "@/billing/scrub";
import { claimStatusFor, parse835 } from "@/billing/x12-835";

/** A small 835 with one paid and one denied claim (synthetic data). */
const era = (pcnPaid: string, pcnDenied: string) => [
  "ISA*00*          *00*          *ZZ*WAYSTAR        *ZZ*EVVORATEST     *261101*1200*^*00501*000000001*0*T*:~",
  "GS*HP*WAYSTAR*EVVORATEST*20261101*1200*1*X*005010X221A1~",
  "ST*835*0001~",
  "BPR*I*101.15*C*ACH*CCP*01*999999999*DA*123456*1234567890**01*999999999*DA*654321*20261101~",
  "TRN*1*CHK0001*1234567890~",
  "N1*PR*MINNESOTA DHS~",
  `CLP*${pcnPaid}*1*101.15*101.15**MC*PAYER1~`,
  "DTM*232*20260902~",
  `CLP*${pcnDenied}*4*47.60*0**MC*PAYER2~`,
  "CAS*CO*16*47.60~",
  "LQ*HE*N386~",
  "SE*10*0001~",
  "GE*1*1~",
  "IEA*1*000000001~",
].join("");

test("parse835 reads payer, check, claims, adjustments and remarks", () => {
  const e = parse835(era("PCN1", "PCN2"));
  assert.equal(e.payerName, "MINNESOTA DHS");
  assert.equal(e.checkNumber, "CHK0001");
  assert.equal(e.totalPaidCents, 10115);
  assert.equal(e.claims.length, 2);
  const [paid, denied] = e.claims;
  assert.equal(paid.paidCents, 10115);
  assert.equal(paid.serviceDate, "2026-09-02");
  assert.equal(claimStatusFor(paid), "paid");
  assert.deepEqual(denied.adjustments.map((a) => `${a.group}-${a.reason}`), ["CO-16"]);
  assert.deepEqual(denied.remarks, ["N386"]);
  assert.equal(claimStatusFor(denied), "denied");
  assert.throws(() => parse835("not an 835"));
});

test("readDenial reads codes against the evidence, never guessing a rebill", () => {
  const edited = readDenial([{ group: "CO", reason: "16" }], ["N386"], { edited: true, editReason: "No signal in the basement", clientSigned: true, clockedOut: true });
  assert.equal(edited.verdict, "correctable");
  assert.equal(edited.suggestedReason, "218");
  const unsigned = readDenial([{ group: "CO", reason: "16" }], [], { edited: true, editReason: null, clientSigned: false, clockedOut: true });
  assert.equal(unsigned.verdict, "review");
  assert.equal(readDenial([{ group: "CO", reason: "18" }], [], null).verdict, "no_rebill");
  assert.equal(readDenial([{ group: "CO", reason: "151" }], [], null).verdict, "review");
});

const base: ScrubInput = {
  checks: [], state: "ready", serviceCode: "S5135", modifiers: ["UC"], placeOfService: "12", units: 8, workedUnits: 8, authLeft: 100,
  agreementNumber: "230180457", clientSignMethod: "pin", clientSignedAt: new Date(), manualEntry: false,
  evv: { required: true, recorded: true }, staffName: "Sam Nguyen", renderingId: "A100000003", renderingIdType: "umpi",
  qualification: { backgroundClearedOn: "2025-01-01", annualTrainingOn: "2026-01-02", hireDate: "2025-01-01" }, dayHours: 2,
};

test("scrub groups readiness checks into the six points", () => {
  const clean = scrub(base);
  assert.equal(clean.length, 6);
  assert.equal(passCount(clean), 6);
  const held = scrub({ ...base, checks: [{ id: "client_signature", severity: "block", message: "No client signature" }, { id: "place_of_service", severity: "warn", message: "POS 11" }] });
  assert.equal(held.find((p) => p.key === "signature")!.state, "fail");
  assert.equal(held.find((p) => p.key === "coding")!.state, "warn");
  assert.equal(passCount(held), 5);
  assert.equal(holdKind({ checks: [{ id: "client_signature", severity: "block", message: "" }], authLeft: 100, units: 8 }), "signature");
  assert.equal(holdKind({ checks: [{ id: "authorization_units", severity: "block", message: "" }], authLeft: 4, units: 8 }), "cap");
  assert.equal(holdKind({ checks: [{ id: "authorization_units", severity: "block", message: "" }], authLeft: 0, units: 8 }), "other");
});

let w: World;
before(async () => {
  w = await createWorld();
  await w.db.update(schema.organizations).set({ address1: "100 Main St", city: "Minneapolis", zip: "55401", phone: "6125550100", taxId: "410000001" }).where(eq(schema.organizations.id, w.a.orgId));
  await w.db.update(schema.people).set({ address1: "1 Elm St", city: "Minneapolis", zip: "55401", sexAtBirth: "male" }).where(eq(schema.people.id, w.a.personId));
  await w.db.insert(schema.clientDiagnoses).values({ personId: w.a.personId, icdCode: "F84.0", description: "Autism", isPrimary: true });
  await w.db.insert(schema.clientFundingSources).values({ personId: w.a.personId, payer: "Elderly Waiver", waiver: "EW", memberId: null, startDate: "2026-01-01" });
  await ensureBillingDefaults(w.db, w.a.orgId);
});

async function note(dayOfMonth: number) {
  const d = new Date(Date.UTC(2026, 8, dayOfMonth, 15));
  const [p] = await w.db.select().from(schema.people).where(eq(schema.people.id, w.a.personId));
  const [v] = await w.db.insert(schema.visits).values({
    personId: w.a.personId, staffId: w.a.staffId, serviceAgreementId: w.a.agreementId, providerTaxId: "410000001", pmi: p.pmi, serviceCode: "H2014", modifiers: ["UC", "U3"],
    renderingIdType: "npi", renderingId: "1111111111", placeOfService: "12", units: 8, clockInAt: d, clockOutAt: new Date(d.getTime() + 2 * 3600_000),
    clockInLat: 44.97, clockInLng: -93.26, status: "completed", staffSignedAt: d, clientSignedAt: d, createdBy: w.a.adminUserId, updatedBy: w.a.adminUserId,
  }).returning();
  return v;
}

test("a unit cap bills fewer units without touching the visit", async () => {
  const v = await note(3);
  await w.db.insert(schema.billingUnitCaps).values({ organizationId: w.a.orgId, visitId: v.id, billedUnits: 5, workedUnits: 8, reason: "test", createdBy: w.a.adminUserId });
  const l = (await billableLines(w.db, w.a.orgId, new Date("2026-09-01T00:00:00Z"), new Date("2026-09-30T23:59:59Z"))).find((x) => x.visitId === v.id)!;
  assert.equal(l.units, 5);
  assert.equal(l.workedUnits, 8);
  const [after] = await w.db.select().from(schema.visits).where(eq(schema.visits.id, v.id));
  assert.equal(after.units, 8, "payroll keeps the worked units");
});

test("an uploaded 835 moves claims to paid and denied, once", async () => {
  const a = await note(10);
  const b = await note(11);
  const mock = new MockClearinghouse({ submitterId: "EVVORATEST", receiverId: "MOCKCH", receiverName: "WAYSTAR", usage: "T", payerId: "MNDHS", payerName: "MINNESOTA DHS" });
  const run = async (id: string) => {
    const r = await runClaims(w.db, { orgId: w.a.orgId, actor: { userId: w.a.adminUserId }, adapter: mock, visitIds: [id], method: "clearinghouse", now: new Date("2026-10-01T15:00:00Z") });
    assert.ok(r.ok, JSON.stringify(r));
    return (await w.db.select().from(schema.claims).where(eq(schema.claims.batchId, r.batchId)))[0];
  };
  const ca = await run(a.id);
  const cb = await run(b.id);
  const text = era(ca.patientControlNumber, cb.patientControlNumber);
  const res = await applyRemittance(w.db, { orgId: w.a.orgId, actor: { userId: w.a.adminUserId }, fileName: "era.835", text });
  assert.ok(res.ok, JSON.stringify(res));
  assert.equal(res.matched, 2);
  assert.equal(res.denied, 1);
  const [pa] = await w.db.select().from(schema.claims).where(eq(schema.claims.id, ca.id));
  const [pb] = await w.db.select().from(schema.claims).where(eq(schema.claims.id, cb.id));
  assert.equal(pa.status, "paid");
  assert.equal(pb.status, "denied");
  const again = await applyRemittance(w.db, { orgId: w.a.orgId, actor: { userId: w.a.adminUserId }, fileName: "era.835", text });
  assert.equal(again.ok, false, "the same file is refused the second time");
  const events = await w.db.select().from(schema.billingEvents).where(eq(schema.billingEvents.action, "remittance.upload"));
  assert.equal(events.filter((e) => !e.claimId).length, 1, "one entry for the file");
  assert.deepEqual(events.filter((e) => e.claimId).map((e) => (e.after as { status: string }).status).sort(), ["denied", "paid"], "one entry per claim, before and after");
});
