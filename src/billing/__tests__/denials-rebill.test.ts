/**
 * The denial workbench's sends and suggestions on PGlite with the real migrations: a void (frequency
 * 8, REF*F8) releases the claim's units; a claim rejected before adjudication resubmits as frequency
 * 1 with no REF*F8; per-line unit fixes re-price only the lines changed; live-record suggestions.
 * Synthetic data only.
 */
import { createWorld, type World } from "../../evv/__tests__/harness";
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { desc, eq } from "drizzle-orm";
import * as schema from "@/db/schema";
import { applyCorrectionFixes, ensureBillingDefaults, pollClaimStatus, rebillDenied, resubmitRejected, runClaims, submitCorrected, submitVoid } from "@/billing/claims";
import { MockClearinghouse, type ClearinghouseConfig } from "@/billing/clearinghouse";
import { activeAgreementFor, suggestFixes, type LiveAgreement } from "@/billing/denial-fixes";
import { mnPlanShort, payerChips } from "@/billing/mn-payers";
import { mcoForName } from "@/billing/profiles";
import type { ClaimInput } from "@/billing/x12-837p";

let w: World;
const CFG: ClearinghouseConfig = { submitterId: "EVVORATEST", receiverId: "MOCKCH", receiverName: "WAYSTAR", usage: "T", payerId: "MNDHS", payerName: "MINNESOTA DHS" };
const mock = new MockClearinghouse(CFG);
const admin = () => ({ userId: w.a.adminUserId });
let seq = 50;
const ISA = (gs: string) => `ISA*00*          *00*          *ZZ*WAYSTAR        *ZZ*EVVORATEST     *261208*1200*^*00501*0000000${seq}*0*T*:~GS*${gs}*WAYSTAR*EVVORATEST*20261208*1200*${seq}*X*005010~`;

before(async () => {
  w = await createWorld();
  await w.db.update(schema.organizations).set({ address1: "100 Main St", city: "Minneapolis", zip: "55401", phone: "6125550100", taxId: "410000001" }).where(eq(schema.organizations.id, w.a.orgId));
  await w.db.update(schema.people).set({ address1: "1 Elm St", city: "Minneapolis", zip: "55401", sexAtBirth: "male" }).where(eq(schema.people.id, w.a.personId));
  await w.db.insert(schema.clientDiagnoses).values({ personId: w.a.personId, icdCode: "F84.0", description: "Autism", isPrimary: true });
  await w.db.insert(schema.clientFundingSources).values({ personId: w.a.personId, payer: "Elderly Waiver", waiver: "EW", memberId: null, startDate: "2026-01-01" });
  await ensureBillingDefaults(w.db, w.a.orgId, admin());
});

async function note(day: number) {
  const d = new Date(Date.UTC(2026, 8, day, 15));
  const [p] = await w.db.select().from(schema.people).where(eq(schema.people.id, w.a.personId));
  const [v] = await w.db.insert(schema.visits).values({
    personId: w.a.personId, staffId: w.a.staffId, serviceAgreementId: w.a.agreementId, providerTaxId: "410000001", pmi: p.pmi, serviceCode: "H2014", modifiers: ["UC", "U3"],
    renderingIdType: "npi", renderingId: "1111111111", placeOfService: "12", units: 8, clockInAt: d, clockOutAt: new Date(d.getTime() + 2 * 3600_000),
    clockInLat: 44.97, clockInLng: -93.26, status: "completed", staffSignedAt: d, clientSignedAt: d, createdBy: w.a.adminUserId, updatedBy: w.a.adminUserId,
  }).returning();
  return v;
}

async function claimFor(visitId: string) {
  const r = await runClaims(w.db, { orgId: w.a.orgId, actor: admin(), adapter: mock, visitIds: [visitId], method: "clearinghouse", now: new Date("2026-10-01T15:00:00Z") });
  assert.ok(r.ok, JSON.stringify(r));
  const [batch] = await w.db.select().from(schema.claimBatches).where(eq(schema.claimBatches.id, r.batchId));
  const [claim] = await w.db.select().from(schema.claims).where(eq(schema.claims.batchId, r.batchId));
  return { batch, claim };
}

const units = (visitId: string) => w.db.select().from(schema.authorizationUnits).where(eq(schema.authorizationUnits.visitId, visitId));

test("submitVoid sends CLM05-3 = 8 with REF*F8 = the payer's ICN and releases the claim's units", async () => {
  const v = await note(10);
  const { claim } = await claimFor(v.id);
  seq += 1;
  mock.stageFile({ name: `v${seq}.277`, text: ISA("HN") + `ST*277*0001~HL*1**20*1~HL*2*1*PT~TRN*2*${claim.patientControlNumber}~STC*A1:20*20261002*WQ*68.00~REF*1K*ICN-VOID-9~SE*6*0001~` });
  await pollClaimStatus(w.db, w.a.orgId, admin(), mock);
  seq += 1;
  mock.stageFile({ name: `v${seq}.835`, text: ISA("HP") + `ST*835*0001~BPR*I*${claim.total}*C*ACH************20261020~TRN*1*EFT-90*1~N1*PR*MINNESOTA DHS~CLP*${claim.patientControlNumber}*1*${claim.total}*${claim.total}**MC*ICN-VOID-9~SE*6*0001~` });
  await pollClaimStatus(w.db, w.a.orgId, admin(), mock);
  let [c] = await w.db.select().from(schema.claims).where(eq(schema.claims.id, claim.id));
  assert.equal(c.status, "paid");
  assert.ok((await units(v.id)).some((u) => u.state === "billed"), "a paid claim holds billed units");

  const r = await submitVoid(w.db, { orgId: w.a.orgId, actor: admin(), adapter: mock, claimId: claim.id, note: "Billed under the wrong client" });
  assert.ok(r.ok, JSON.stringify(r));
  [c] = await w.db.select().from(schema.claims).where(eq(schema.claims.id, claim.id));
  assert.deepEqual([c.status, c.frequencyCode], ["sent", "8"]);
  const [file] = await w.db.select().from(schema.claimBatches).where(eq(schema.claimBatches.id, r.batchId));
  assert.match(file.fileText, /:B:8\*/);
  assert.match(file.fileText, /REF\*F8\*ICN-VOID-9~/);
  assert.ok((await units(v.id)).some((u) => u.state === "billed"), "a sent void keeps the units until the payer confirms it");
  seq += 1;
  mock.stageFile({ name: `v${seq}.835`, text: ISA("HP") + `ST*835*0001~BPR*I*0*C*ACH************20261030~TRN*1*EFT-91*1~N1*PR*MINNESOTA DHS~CLP*${claim.patientControlNumber}*22*-${claim.total}*-${claim.total}**MC*ICN-VOID-9~SE*6*0001~` });
  await pollClaimStatus(w.db, w.a.orgId, admin(), mock);
  [c] = await w.db.select().from(schema.claims).where(eq(schema.claims.id, claim.id));
  assert.equal(c.status, "void", "the 835 reversal confirms the void");
  assert.ok((await units(v.id)).every((u) => u.state === "released"), "the confirmed void releases every unit the claim held");
  const [version] = await w.db.select().from(schema.claimVersions).where(eq(schema.claimVersions.claimId, claim.id)).orderBy(desc(schema.claimVersions.versionNo)).limit(1);
  assert.equal(version.frequencyCode, "8");
  const [workup] = await w.db.select().from(schema.denialWorkups).where(eq(schema.denialWorkups.claimId, claim.id));
  assert.equal(workup.frequencyCode, "8");
  const actions = (await w.db.select().from(schema.billingEvents).where(eq(schema.billingEvents.claimId, claim.id))).map((e) => e.action);
  assert.ok(actions.includes("denial.void"));
  const trail = (await w.db.select().from(schema.claimStatusEvents).where(eq(schema.claimStatusEvents.claimId, claim.id))).map((e) => e.source);
  assert.ok(trail.includes("void"));
});

test("a true denial (CLP02 4) cannot be voided; a short-paid claim can be corrected with Freq 7", async () => {
  const v = await note(12);
  const { claim } = await claimFor(v.id);
  seq += 1;
  mock.stageFile({ name: `d${seq}.835`, text: ISA("HP") + `ST*835*0001~BPR*I*0*C*ACH************20261020~TRN*1*EFT-92*1~N1*PR*MINNESOTA DHS~CLP*${claim.patientControlNumber}*4*${claim.total}*0**MC*ICN-DEN-1~CAS*CO*197*${claim.total}~SE*7*0001~` });
  await pollClaimStatus(w.db, w.a.orgId, admin(), mock);
  const [c] = await w.db.select().from(schema.claims).where(eq(schema.claims.id, claim.id));
  assert.equal(c.status, "denied");
  const r = await submitVoid(w.db, { orgId: w.a.orgId, actor: admin(), adapter: mock, claimId: claim.id });
  assert.equal(r.ok, false);
  assert.match(!r.ok ? r.problems.join(" ") : "", /nothing was paid to void/);

  const v2 = await note(13);
  const { claim: c2 } = await claimFor(v2.id);
  const half = (Number(c2.total) / 2).toFixed(2);
  seq += 1;
  mock.stageFile({ name: `s${seq}.835`, text: ISA("HP") + `ST*835*0001~BPR*I*${half}*C*ACH************20261020~TRN*1*EFT-93*1~N1*PR*MINNESOTA DHS~CLP*${c2.patientControlNumber}*1*${c2.total}*${half}**MC*ICN-SHORT-1~CAS*CO*151*${half}~SE*7*0001~` });
  await pollClaimStatus(w.db, w.a.orgId, admin(), mock);
  const [paid] = await w.db.select().from(schema.claims).where(eq(schema.claims.id, c2.id));
  assert.equal(paid.status, "paid");
  const seven = await submitCorrected(w.db, { orgId: w.a.orgId, actor: admin(), adapter: mock, claimId: c2.id, fixes: {} });
  assert.ok(seven.ok, JSON.stringify(seven));
  const [after] = await w.db.select().from(schema.claims).where(eq(schema.claims.id, c2.id));
  assert.deepEqual([after.status, after.frequencyCode], ["sent", "7"]);
});

test("resubmitRejected sends CLM05-3 = 1 with the fixes and no REF*F8", async () => {
  const v = await note(11);
  const { batch, claim } = await claimFor(v.id);
  seq += 1;
  mock.stageFile({ name: `r${seq}.999`, text: ISA("FA") + `ST*999*0001~AK1*HC*${batch.controlNumber}*005010X222A1~AK9*R*1*1*0~SE*4*0001~` });
  await pollClaimStatus(w.db, w.a.orgId, admin(), mock);
  let [c] = await w.db.select().from(schema.claims).where(eq(schema.claims.id, claim.id));
  assert.deepEqual([c.status, c.payerClaimNumber], ["rejected", null]);

  // Freq 7 cannot help: there is no ICN to cite.
  const seven = await submitCorrected(w.db, { orgId: w.a.orgId, actor: admin(), adapter: mock, claimId: claim.id, fixes: {} });
  assert.equal(seven.ok, false);

  const r = await resubmitRejected(w.db, { orgId: w.a.orgId, actor: admin(), adapter: mock, claimId: claim.id, fixes: { agreementNumber: "SA-REJ-2" } });
  assert.ok(r.ok, JSON.stringify(r));
  [c] = await w.db.select().from(schema.claims).where(eq(schema.claims.id, claim.id));
  assert.deepEqual([c.status, c.frequencyCode], ["sent", "1"]);
  const [file] = await w.db.select().from(schema.claimBatches).where(eq(schema.claimBatches.id, r.batchId));
  assert.match(file.fileText, /:B:1\*/);
  assert.doesNotMatch(file.fileText, /REF\*F8/);
  assert.match(file.fileText, /REF\*G1\*SA-REJ-2~/);
  const [version] = await w.db.select().from(schema.claimVersions).where(eq(schema.claimVersions.id, r.versionId));
  assert.equal(version.frequencyCode, "1");
  assert.ok(version.replacesVersionId, "the new version links to the rejected one");
  assert.equal((await units(v.id)).filter((u) => u.state === "billed").length, 1, "the resubmitted claim bills its units again");
});

const LINE = (ref: string, date: string, units: number, amountCents: number) => ({ ref, serviceCode: "H2014", modifiers: ["UC"], units, amountCents, date, rendering: { type: "umpi" as const, id: "A1", firstName: "Sam", lastName: "N" } });
const CLAIM: ClaimInput = {
  patientControlNumber: "PCN1", priorAuth: "SA-1", diagnoses: ["F840"], placeOfService: "12",
  patient: { firstName: "K", lastName: "N", dob: "1980-01-01", sex: "M", pmi: "12345678", address1: "1 Elm", address2: null, city: "Minneapolis", state: "MN", zip: "55401" },
  lines: [LINE("a", "2026-09-01", 8, 4760), LINE("b", "2026-09-02", 8, 4760), LINE("c", "2026-09-03", 12, 7140)],
};

test("lineUnits re-prices only the lines it names and the total follows", () => {
  const r = applyCorrectionFixes(CLAIM, { lineUnits: { c: 6 } }, 595);
  assert.ok(r.ok);
  assert.deepEqual(r.claim.lines.map((l) => [l.units, l.amountCents]), [[8, 4760], [8, 4760], [6, 3570]]);
  assert.equal(r.claim.lines.reduce((n, l) => n + l.amountCents, 0), 13090);
  assert.equal(applyCorrectionFixes(CLAIM, { units: 6 }, 595).ok, false, "one units value is refused on a multi-line claim");
  assert.equal(applyCorrectionFixes(CLAIM, { lineUnits: { zz: 2 } }, 595).ok, false, "a line not on the claim is refused");
  assert.equal(applyCorrectionFixes(CLAIM, { lineUnits: { a: 0 } }, 595).ok, false, "zero units is refused");
  const one = applyCorrectionFixes({ ...CLAIM, lines: [CLAIM.lines[0]] }, { units: 4 }, 595);
  assert.ok(one.ok);
  assert.equal(one.claim.lines[0].amountCents, 2380, "single-line `units` still works");
});

const AG = (o: Partial<LiveAgreement> = {}): LiveAgreement => ({ id: "ag1", agreementNumber: "SA-1", serviceCode: "H2014", modifiers: ["UC", "U3"], startDate: "2026-01-01", endDate: "2026-12-31", status: "active", archived: false, remainingUnits: 40, ...o });
const BILLED = { agreementNumber: "SA-1", modifiers: ["UC", "U3"], renderingId: "A1000", renderingType: "umpi" as const };

test("suggestFixes detects a stale agreement #, modifiers, UMPI and the units cap", () => {
  assert.deepEqual(suggestFixes({ billed: BILLED, agreement: AG(), staff: { npi: null, umpi: "A1000" }, codes: ["197"] }), {}, "nothing changed, nothing offered");
  assert.equal(suggestFixes({ billed: BILLED, agreement: AG({ agreementNumber: "SA-2" }), staff: null, codes: ["197"] }).currentAgreementNumber, "SA-2");
  assert.deepEqual(suggestFixes({ billed: BILLED, agreement: AG({ modifiers: ["uc"] }), staff: null, codes: ["4"] }).currentModifiers, ["UC"]);
  assert.equal(suggestFixes({ billed: BILLED, agreement: null, staff: { npi: "1999999999", umpi: "A2000" }, codes: ["N290"] }).currentRenderingId, "A2000", "same kind of ID as billed");
  assert.equal(suggestFixes({ billed: BILLED, agreement: null, staff: { npi: "1999999999", umpi: null }, codes: [] }).currentRenderingId, undefined, "never swaps a UMPI for an NPI");
  assert.equal(suggestFixes({ billed: BILLED, agreement: AG({ remainingUnits: 12 }), staff: null, codes: ["198"] }).maxRemainingUnits, 12);
  assert.equal(suggestFixes({ billed: BILLED, agreement: AG({ remainingUnits: 12 }), staff: null, codes: ["N362"] }).maxRemainingUnits, 12);
  assert.equal(suggestFixes({ billed: BILLED, agreement: AG({ remainingUnits: -3 }), staff: null, codes: ["151"] }).maxRemainingUnits, 0);
  assert.equal(suggestFixes({ billed: BILLED, agreement: AG({ remainingUnits: 12 }), staff: null, codes: ["197"] }).maxRemainingUnits, undefined, "units only for unit denials");
});

test("activeAgreementFor prefers the billed agreement and skips inactive, archived or out-of-range ones", () => {
  const list = [AG({ id: "old", agreementNumber: "SA-OLD", endDate: "2026-06-30" }), AG({ id: "new", agreementNumber: "SA-NEW", startDate: "2026-07-01" }), AG({ id: "gone", status: "cancelled" }), AG({ id: "arch", archived: true })];
  assert.equal(activeAgreementFor(list, "H2014", "2026-09-03", "old")?.id, "new");
  assert.equal(activeAgreementFor(list, "H2014", "2026-03-03", "old")?.id, "old");
  assert.equal(activeAgreementFor(list, "S5135", "2026-09-03", null), null);
});

test("payer chips list only the payers present, in Minnesota order", () => {
  assert.deepEqual(payerChips(["Medica", "MN-ITS", "Molina", "MN-ITS"]), ["MN-ITS", "Medica", "Molina"]);
  assert.equal(mnPlanShort("MOHP"), "Medica One", "MOHP is Medica One Health Plan, not Molina");
  assert.equal(mnPlanShort("Medica One Health Plan"), "Medica One");
  assert.equal(mnPlanShort("Molina Healthcare"), "Molina");
  assert.equal(mcoForName("Medica One Health Plan")?.key, "mn-mohp", "its own profile, never Medica's payer ID");
  assert.equal(mcoForName("MOHP")?.key, "mn-mohp");
  assert.equal(mcoForName("Hennepin Health")?.key, "mn-hhmp");
  assert.equal(mcoForName("PrimeWest Health")?.key, "mn-pwmp");
  assert.equal(mcoForName("South Country Health Alliance")?.key, "mn-scmp");
  assert.equal(mcoForName("IMCare")?.key, "mn-icmp");
  assert.equal(mcoForName("Molina Healthcare"), null, "no Minnesota billing profile");
  assert.equal(mcoForName("Medica")?.short, "Medica");
  assert.ok(!payerChips(["MN-ITS"]).includes("UCare"), "UCare only appears with UCare denials");
  assert.deepEqual(payerChips(["UCare", "PrimeWest"]), ["PrimeWest", "UCare"]);
});

test("a true denial (CLP02 4) is billed again as a new Freq 1 claim with a new CLM01 and no REF*F8", async () => {
  const v = await note(14);
  const { claim } = await claimFor(v.id);
  seq += 1;
  mock.stageFile({ name: `n${seq}.835`, text: ISA("HP") + `ST*835*0001~BPR*I*0*C*ACH************20261020~TRN*1*EFT-94*1~N1*PR*MINNESOTA DHS~CLP*${claim.patientControlNumber}*4*${claim.total}*0**MC*ICN-DEN-2~CAS*CO*197*${claim.total}~SE*7*0001~` });
  await pollClaimStatus(w.db, w.a.orgId, admin(), mock);
  const r = await rebillDenied(w.db, { orgId: w.a.orgId, actor: admin(), adapter: mock, claimId: claim.id, fixes: {} });
  assert.ok(r.ok, JSON.stringify(r));
  const [after] = await w.db.select().from(schema.claims).where(eq(schema.claims.id, claim.id));
  assert.deepEqual([after.status, after.frequencyCode, after.payerClaimNumber], ["sent", "1", null]);
  assert.notEqual(after.patientControlNumber, claim.patientControlNumber, "a new CLM01");
  const [batch] = await w.db.select().from(schema.claimBatches).where(eq(schema.claimBatches.id, after.batchId));
  assert.match(batch.fileText, new RegExp(`CLM\\*${after.patientControlNumber}\\*[^~]*:B:1\\*`));
  assert.doesNotMatch(batch.fileText, /REF\*F8/);
  const u = await units(v.id);
  assert.ok(u.some((x) => x.state === "billed"), "the new claim holds the units again");
});

test("a processed claim (CLP02 1, $0 paid) is not a denial: no new Freq 1, units stay billed", async () => {
  const v = await note(15);
  const { claim } = await claimFor(v.id);
  seq += 1;
  mock.stageFile({ name: `z${seq}.835`, text: ISA("HP") + `ST*835*0001~BPR*I*0*C*ACH************20261020~TRN*1*EFT-95*1~N1*PR*MINNESOTA DHS~CLP*${claim.patientControlNumber}*1*${claim.total}*0**MC*ICN-ZERO-1~CAS*CO*151*${claim.total}~SE*7*0001~` });
  await pollClaimStatus(w.db, w.a.orgId, admin(), mock);
  const [c] = await w.db.select().from(schema.claims).where(eq(schema.claims.id, claim.id));
  assert.equal(c.status, "paid");
  assert.ok((await units(v.id)).every((x) => x.state === "billed"));
  const r = await rebillDenied(w.db, { orgId: w.a.orgId, actor: admin(), adapter: mock, claimId: claim.id, fixes: {} });
  assert.equal(r.ok, false);
  const seven = await submitCorrected(w.db, { orgId: w.a.orgId, actor: admin(), adapter: mock, claimId: claim.id, fixes: {} });
  assert.ok(seven.ok, JSON.stringify(seven));
});
