/** Pure EDI: corrected 837P, 835 ERA, 999 and 277CA, the CARC fix map, Waystar failing closed. Synthetic data only. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { build837P, claimProblems, type ClaimInput } from "@/billing/x12-837p";
import { claimStatusFor, parse835 } from "@/billing/x12-835";
import { parse277CA, parse999 } from "@/billing/x12-ack";
import { translateDenial } from "@/billing/carc-codes";
import { clearinghouseFromEnv, WaystarClearinghouse, type WaystarConfig, type WaystarTransport } from "@/billing/clearinghouse";

const ISA = (gs: string) => `ISA*00*          *00*          *ZZ*WAYSTAR        *ZZ*EVVORATEST     *261208*1200*^*00501*000000041*0*T*:~GS*${gs}*WAYSTAR*EVVORATEST*20261208*1200*41*X*005010~`;

const claim = (o: Partial<ClaimInput> = {}): ClaimInput => ({
  patientControlNumber: "EVABC123",
  patient: { firstName: "Test", lastName: "Person", dob: "1980-01-02", sex: "female", pmi: "12345678", address1: "1 Elm St", address2: null, city: "Minneapolis", state: "MN", zip: "55401" },
  priorAuth: "SA-77210-R1", diagnoses: ["F84.0"], placeOfService: "12",
  lines: [{ ref: "visit-1", serviceCode: "S5135", modifiers: ["UC"], units: 12, amountCents: 21600, date: "2026-11-18", rendering: { type: "umpi", id: "A8492014", firstName: "Sam", lastName: "Nguyen" } }],
  ...o,
});
const provider = { name: "Test Agency", taxId: "410000001", npi: null, umpi: "A853450800", address1: "100 Main St", city: "Minneapolis", state: "MN", zip: "55401", phone: "6125550100" };
const env = { senderId: "EVVORATEST", receiverId: "WAYSTAR", receiverName: "WAYSTAR", controlNumber: 209, usage: "T" as const, now: new Date("2026-12-08T15:00:00Z") };

test("837P corrected claim: CLM05-3 = 7 and REF*F8 carries the payer's original ICN", () => {
  const f = build837P(provider, { name: "MN DHS", id: "MNDHS" }, env, [claim({ frequencyCode: "7", originalClaimNumber: "2632400891420" })]);
  assert.match(f, /CLM\*EVABC123\*216\.00\*\*\*12:B:7\*Y\*A\*Y\*Y~/);
  assert.match(f, /REF\*F8\*2632400891420~/);
  // REF*F8 sits in loop 2300, after the claim and before the diagnosis.
  assert.ok(f.indexOf("REF*F8") > f.indexOf("CLM*") && f.indexOf("REF*F8") < f.indexOf("HI*"));
});

test("837P void is frequency 8 with REF*F8; an original carries neither", () => {
  const v = build837P(provider, { name: "MN DHS", id: "MNDHS" }, env, [claim({ frequencyCode: "8", originalClaimNumber: "ICN9" })]);
  assert.match(v, /:B:8\*/);
  assert.match(v, /REF\*F8\*ICN9~/);
  const o = build837P(provider, { name: "MN DHS", id: "MNDHS" }, env, [claim()]);
  assert.match(o, /:B:1\*/);
  assert.doesNotMatch(o, /REF\*F8/);
  assert.ok(claimProblems(claim({ frequencyCode: "7" })).some((p) => /claim number/.test(p)), "a replacement without the ICN is refused");
});

const ERA = ISA("HP") + [
  "ST*835*0001",
  "BPR*I*1420.00*C*ACH*CCP*01*999999999*DA*123456*1234567890**01*999999999*DA*654321*20261208",
  "TRN*1*835-20261208-041*1234567890",
  "DTM*405*20261207",
  "N1*PR*MINNESOTA DEPARTMENT OF HUMAN SERVICES",
  "CLP*EVPAID1*1*1420.00*1420.00**MC*2632400800001",
  "DTM*232*20261110",
  "CLP*EVABC123*4*216.00*0.00**MC*2632400891420",
  "CAS*CO*197*216.00",
  "LQ*HE*N56",
  "DTM*232*20261118",
  "SE*12*0001", "GE*1*41", "IEA*1*000000041",
].join("~") + "~";

test("835: TRN is the EFT number; a paid claim and a CO-197 / N56 denial with its ICN", () => {
  const era = parse835(ERA);
  assert.equal(era.checkNumber, "835-20261208-041");
  assert.equal(era.paidDate, "2026-12-08");
  assert.equal(era.totalPaidCents, 142000);
  const [paid, denied] = era.claims;
  assert.equal(paid.statusCode, "1");
  assert.equal(paid.paidCents, 142000);
  assert.equal(claimStatusFor(paid), "paid");
  assert.equal(denied.statusCode, "4");
  assert.equal(denied.chargedCents, 21600);
  assert.equal(denied.paidCents, 0);
  assert.equal(denied.payerClaimNumber, "2632400891420");
  assert.deepEqual(denied.adjustments, [{ group: "CO", reason: "197", amountCents: 21600 }]);
  assert.deepEqual(denied.remarks, ["N56"]);
  assert.equal(denied.serviceDate, "2026-11-18");
  assert.equal(claimStatusFor(denied), "denied");
});

test("CARC map: CO-197 reads as a corrected claim on the service agreement; CO-29 is an appeal", () => {
  const t = translateDenial([{ group: "CO", reason: "197" }], ["N56"]);
  assert.equal(t.posture, "CORRECT_RESUBMIT");
  assert.equal(t.field, "agreement");
  assert.equal(t.headline, "CO-197 (Precertification / authorization absent) — Update Service Agreement # and resend.");
  assert.equal(translateDenial([{ group: "CO", reason: "29" }], []).posture, "APPEAL");
  assert.equal(translateDenial([{ group: "CO", reason: "18" }], []).posture, "NO_ACTION");
});

test("999 and 277CA: file accepted, then claim by claim", () => {
  const ack = parse999(ISA("FA") + "ST*999*0001*005010X231A1~AK1*HC*209*005010X222A1~AK2*837*0001~IK5*A~AK9*A*1*1*1~SE*6*0001~GE*1*41~IEA*1*000000041~");
  assert.equal(ack.groupControlNumber, 209);
  assert.equal(ack.accepted, true);
  const bad = parse999(ISA("FA") + "ST*999*0001~AK1*HC*210~AK2*837*0001~IK3*CLM*12**8~IK5*R*5~AK9*R*1*1*0~SE*7*0001~");
  assert.equal(bad.accepted, false);
  assert.ok(bad.errors.length >= 2);
  const claims = parse277CA(ISA("HN") + [
    "ST*277*0001*005010X214", "HL*1**20*1", "NM1*PR*2*MN DHS", "TRN*1*X", "HL*2*1*21*1", "HL*3*2*19*1", "HL*4*3*PT",
    "NM1*QC*1*PERSON*TEST", "TRN*2*EVABC123", "STC*A1:20*20261209*WQ*216.00", "REF*1K*2632400891420",
    "HL*5*3*PT", "TRN*2*EVBAD1", "STC*A7:562*20261209*U*90.00********Missing rendering provider",
    "SE*14*0001",
  ].join("~") + "~");
  assert.equal(claims.length, 2);
  assert.deepEqual([claims[0].accepted, claims[0].payerClaimNumber, claims[0].category], [true, "2632400891420", "A1"]);
  assert.equal(claims[1].accepted, false);
  assert.match(claims[1].message ?? "", /Missing rendering provider/);
});

const FULL: Record<string, string> = {
  NODE_ENV: "production", WAYSTAR_ENVIRONMENT: "test", WAYSTAR_HOST: "sftp.example.test", WAYSTAR_USERNAME: "u", WAYSTAR_SECRET: "s",
  WAYSTAR_SUBMITTER_ID: "EVVORA1", WAYSTAR_RECEIVER_ID: "WAYSTAR", CLAIM_PAYER_ID: "MNDHS", CLAIMS_SUBMISSION_ENABLED: "1",
};

function fakeTransport(log: string[]): () => Promise<WaystarTransport> {
  return async () => {
    log.push("connect");
    return {
      put: async (path) => { log.push(`put ${path}`); },
      list: async () => ["a.999", "seen.835"],
      get: async (path) => `file at ${path}`,
      close: async () => { log.push("close"); },
    };
  };
}

test("Waystar fails closed with any credential missing, and opens no connection", async () => {
  for (const missing of ["WAYSTAR_HOST", "WAYSTAR_USERNAME", "WAYSTAR_SECRET", "WAYSTAR_SUBMITTER_ID", "WAYSTAR_RECEIVER_ID", "CLAIM_PAYER_ID", "WAYSTAR_ENVIRONMENT"]) {
    const e = { ...FULL };
    delete e[missing];
    const a = clearinghouseFromEnv(e as NodeJS.ProcessEnv) as WaystarClearinghouse;
    assert.equal(a.key, "waystar");
    assert.equal(a.health().ok, false, missing);
    const log: string[] = [];
    const guarded = new WaystarClearinghouse(a.config, fakeTransport(log));
    const r = await guarded.submit("ISA~", { controlNumber: 1, claimCount: 1 });
    assert.equal(r.status, "blocked", missing);
    assert.deepEqual(await guarded.responses(new Set()), []);
    assert.deepEqual(log, [], `no connection without ${missing}`);
  }
});

test("Waystar honours CLAIMS_SUBMISSION_ENABLED: only exactly 1 sends", async () => {
  for (const flag of [undefined, "0", "true", "yes"]) {
    const a = clearinghouseFromEnv({ ...FULL, CLAIMS_SUBMISSION_ENABLED: flag } as NodeJS.ProcessEnv) as WaystarClearinghouse;
    assert.equal(a.health().ok, false, String(flag));
    assert.ok(a.health().problems.some((p) => p.includes("CLAIMS_SUBMISSION_ENABLED")));
  }
  const cfg = (clearinghouseFromEnv(FULL as NodeJS.ProcessEnv) as WaystarClearinghouse).config as WaystarConfig;
  assert.equal(cfg.port, 22);
  const log: string[] = [];
  const a = new WaystarClearinghouse(cfg, fakeTransport(log));
  assert.equal(a.health().ok, true);
  const r = await a.submit("ISA~", { controlNumber: 209, claimCount: 1 });
  assert.equal(r.status, "sent");
  assert.ok(log.some((l) => /^put inbound\/EVVORA1_000000209_\d{14}\.837$/.test(l)), log.join(", "));
  assert.equal(log.at(-1), "close");
  const files = await a.responses(new Set(["seen.835"]));
  assert.deepEqual(files.map((f) => f.name), ["a.999"]);
});

test("Waystar never sends a secret in a problem message", () => {
  const a = clearinghouseFromEnv({ ...FULL, CLAIMS_SUBMISSION_ENABLED: "0", WAYSTAR_SECRET: "hunter2-secret" } as NodeJS.ProcessEnv);
  assert.ok(!JSON.stringify(a.health()).includes("hunter2"));
});

test("837P: a 245D agency line omits 2420A and bills under the agency's 2010BB REF*G2; T1019 names its worker", () => {
  const f = build837P(provider, { name: "MN DHS", id: "MNDHS" }, env, [claim()]);
  assert.doesNotMatch(f, /NM1\*82/, "no rendering provider on a 245D waiver line");
  assert.doesNotMatch(f, /NM1\*DQ/, "the agency is never a supervising provider");
  assert.match(f, /NM1\*PR\*2\*MN DHS\*{5}PI\*MNDHS~\nREF\*G2\*A853450800~/);
  assert.equal(f.split("REF*G2").length - 1, 1, "only the agency's UMPI");
  assert.deepEqual(claimProblems(claim({ lines: [{ ...claim().lines[0], rendering: { type: "umpi", id: "", firstName: "Sam", lastName: "Nguyen" } }] })), []);

  const pca = claim({ lines: [{ ...claim().lines[0], serviceCode: "T1019", modifiers: [] }] });
  assert.match(build837P(provider, { name: "MN DHS", id: "MNDHS" }, env, [pca]), /NM1\*82\*1\*NGUYEN\*SAM~\nREF\*G2\*A8492014~/);
  assert.deepEqual(claimProblems({ ...pca, lines: [{ ...pca.lines[0], rendering: { ...pca.lines[0].rendering, id: "" } }] }), ["No caregiver NPI or UMPI on the T1019 line for 2026-11-18"]);
});

test("835: CLP02 4 is the only denial; a claim processed at $0 is paid at $0", () => {
  const base = { patientControlNumber: "X", payerClaimNumber: "ICN", chargedCents: 1000, paidCents: 0, remarks: [], serviceDate: null };
  assert.equal(claimStatusFor({ ...base, statusCode: "4", adjustments: [{ group: "CO", reason: "197", amountCents: 1000 }] }), "denied");
  assert.equal(claimStatusFor({ ...base, statusCode: "1", adjustments: [{ group: "CO", reason: "151", amountCents: 1000 }] }), "paid");
  assert.equal(claimStatusFor({ ...base, statusCode: "1", adjustments: [] }), "accepted");
});
