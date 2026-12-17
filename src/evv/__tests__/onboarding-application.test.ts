/**
 * Caregiver onboarding application (Dec 17, 2026): the English four-step application, its
 * availability math, conditional background disclosures, optional UMPI / NPI, and the private,
 * encrypted ID files the office reads back inside its own agency only.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createWorld } from "./harness";
import { eq } from "drizzle-orm";
import { schema } from "@/db";
import { isSealedBytes, openBytes, sealBytes } from "@/lib/crypto";
import { readApplicantId, sniffIdType } from "@/lib/onboarding-files";
import {
  applyPreset, availabilitySummary, cleanFileName, defaultWeek, emptyDraft, emptyResidence, endOptions, endsNextDay, idKindsPresent,
  renderingIdKind, setStart, shiftHours, umpiOrNpiValid, validateAbout, validateApplication, validateAvailability, validateDocuments,
  validateSignature, type ApplicationDraft,
} from "@/lib/onboarding-application";

const TODAY = "2026-12-17";

function filled(): ApplicationDraft {
  const d = emptyDraft();
  return {
    ...d, firstName: "Maya", lastName: "Hassan", dob: "1995-04-02", phone: "(612) 555-0100", email: "maya@example.test",
    address1: "12 Lake St", city: "Minneapolis", zip: "55408", earliestStartDate: "2027-01-04", targetHours: "30–40 hrs/wk",
    weeklyAvailability: applyPreset("weekdays"), bgStudyConsent: true,
  };
}

test("overnight hours: 10 PM to 6 AM is eight hours and ends the next day", () => {
  assert.equal(shiftHours({ startHour: 22, endHour: 6 }), 8);
  assert.equal(shiftHours({ startHour: 8, endHour: 16 }), 8);
  assert.equal(shiftHours({ startHour: 23, endHour: 24 }), 1);
  assert.equal(endsNextDay(22, 6), true);
  assert.equal(endsNextDay(8, 16), false);
  const ends = endOptions(22);
  assert.equal(ends.length, 23);
  assert.equal(ends[0].label, "11 PM");
  assert.ok(ends.find((o) => o.value === 6)!.label.endsWith("(+1d)"));
  // Moving the start keeps a sensible window and never a zero-hour one.
  const moved = setStart({ day: "mon", enabled: true, startHour: 8, endHour: 16 }, 16);
  assert.ok(shiftHours(moved) > 0);
});

test("presets and the weekly summary", () => {
  assert.equal(availabilitySummary(defaultWeek()).dayCount, 0);
  const wk = availabilitySummary(applyPreset("weekdays"));
  assert.equal(wk.dayCount, 5);
  assert.equal(wk.totalHours, 40);
  const night = availabilitySummary(applyPreset("overnights"));
  assert.equal(night.totalHours, night.dayCount * 8);
  assert.equal(availabilitySummary(applyPreset("all")).dayCount, 7);
});

test("UMPI / NPI is the one optional field", () => {
  assert.equal(umpiOrNpiValid(""), true);
  assert.equal(umpiOrNpiValid("1234567890"), true);
  assert.equal(umpiOrNpiValid("a12345678b"), true);
  assert.equal(umpiOrNpiValid("12345"), false);
  assert.equal(renderingIdKind("1234567890"), "npi");
  assert.equal(renderingIdKind("A123456789"), "umpi");
  const d = filled();
  assert.deepEqual(validateAvailability({ ...d, umpiOrNpi: "" }), { ok: true });
  const bad = validateAvailability({ ...d, umpiOrNpi: "123" });
  assert.equal(bad.ok, false);
  assert.equal(!bad.ok && bad.field, "umpiOrNpi");
  // Everything else on the step is required.
  assert.equal(validateAvailability({ ...d, weeklyAvailability: defaultWeek() }).ok, false);
  assert.equal(validateAvailability({ ...d, earliestStartDate: "" }).ok, false);
  assert.equal(validateAvailability({ ...d, targetHours: "" }).ok, false);
});

test("about you: required fields, age, phone and ZIP", () => {
  assert.deepEqual(validateAbout(filled(), TODAY), { ok: true });
  const f = (patch: Partial<ApplicationDraft>) => { const c = validateAbout({ ...filled(), ...patch }, TODAY); return c.ok ? null : c.field; };
  assert.equal(f({ firstName: "" }), "firstName");
  assert.equal(f({ dob: "2015-01-01" }), "dob");
  assert.equal(f({ phone: "555" }), "phone");
  assert.equal(f({ email: "not-an-email" }), "email");
  assert.equal(f({ zip: "554" }), "zip");
});

test("documents: two of three IDs, consent, and conditional disclosures", () => {
  const d = filled();
  assert.equal(validateDocuments(d, [], TODAY).ok, false);
  assert.equal(validateDocuments(d, ["passport"], TODAY).ok, false);
  assert.deepEqual(validateDocuments(d, ["passport", "ssn"], TODAY), { ok: true });
  assert.deepEqual(validateDocuments(d, ["driverLicense", "passport", "ssn"], TODAY), { ok: true });
  assert.equal(validateDocuments({ ...d, bgStudyConsent: false }, ["passport", "ssn"], TODAY).ok, false);
  const ids = ["driverLicense", "ssn"] as const;

  // A Yes needs its details; a No needs none.
  const name = validateDocuments({ ...d, knownByOtherName: true, otherNames: [""] }, [...ids], TODAY);
  assert.equal(!name.ok && name.field, "otherName-0");
  assert.deepEqual(validateDocuments({ ...d, knownByOtherName: true, otherNames: ["Maya Ali"] }, [...ids], TODAY), { ok: true });
  assert.deepEqual(validateDocuments({ ...d, knownByOtherName: false, otherNames: [""] }, [...ids], TODAY), { ok: true });
  assert.equal(validateDocuments({ ...d, knownByOtherName: null }, [...ids], TODAY).ok, false);

  const home = (r: Partial<ReturnType<typeof emptyResidence>>) => validateDocuments({ ...d, livedOutOfState5Yrs: true, priorStateResidences: [{ ...emptyResidence(), ...r }] }, [...ids], TODAY);
  const fieldOf = (c: ReturnType<typeof validateDocuments>) => (c.ok ? null : c.field);
  assert.equal(fieldOf(home({})), "prior-addr-0");
  assert.equal(fieldOf(home({ address: "410 Oak St, Madison" })), "prior-state-0");
  assert.equal(fieldOf(home({ address: "410 Oak St, Madison", stateCode: "WI" })), "prior-from-0");
  assert.equal(fieldOf(home({ address: "410 Oak St, Madison", stateCode: "WI", fromYear: "2024", toYear: "2021" })), "prior-to-0");
  assert.deepEqual(home({ address: "410 Oak St, Madison", stateCode: "WI", fromYear: "2021", toYear: "2024" }), { ok: true });
  assert.equal(validateDocuments({ ...d, livedOutOfState5Yrs: null }, [...ids], TODAY).ok, false);
});

test("signature and the whole application", () => {
  assert.equal(validateSignature(null).ok, false);
  assert.equal(validateSignature({ type: "type", data: "M" }).ok, false);
  assert.deepEqual(validateSignature({ type: "type", data: "Maya Hassan" }), { ok: true });
  assert.equal(validateSignature({ type: "draw", data: "not a picture" }).ok, false);
  const png = "data:image/png;base64," + "A".repeat(400);
  assert.deepEqual(validateSignature({ type: "draw", data: png }), { ok: true });
  assert.deepEqual(validateApplication(filled(), ["passport", "ssn"], { type: "type", data: "Maya Hassan" }, TODAY), { ok: true });
  assert.equal(validateApplication(filled(), ["passport"], { type: "type", data: "Maya Hassan" }, TODAY).ok, false);
});

test("ID files: names are cleaned and the real type comes from the bytes", () => {
  assert.equal(cleanFileName("../../etc/passwd"), cleanFileName("passwd"));
  assert.ok(!cleanFileName("a/b\\c<script>.jpg").includes("/"));
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]);
  const pdf = new TextEncoder().encode("%PDF-1.7\n");
  assert.equal(sniffIdType(jpeg, "image/png"), "image/jpeg");
  assert.equal(sniffIdType(pdf, "application/pdf"), "application/pdf");
  assert.equal(sniffIdType(new TextEncoder().encode("<svg></svg>"), "image/png"), null);
  assert.equal(idKindsPresent({ passport: { path: "p", fileName: "p", contentType: "image/png", sizeBytes: 1, uploadedAt: TODAY } }).join(), "passport");
});

test("stored ID bytes are encrypted at rest and open back exactly", () => {
  const plain = new TextEncoder().encode("%PDF-1.7 social security card scan");
  const sealed = sealBytes(plain);
  assert.equal(isSealedBytes(sealed), true);
  assert.equal(isSealedBytes(plain), false);
  assert.equal(Buffer.from(sealed).includes(Buffer.from("social security")), false);
  assert.deepEqual(Buffer.from(openBytes(sealed)), Buffer.from(plain));
});

test("an applicant's ID opens only inside its own agency", async () => {
  const w = await createWorld();
  const dbA = w.dbFor(w.a);
  const [link] = await dbA.insert(schema.staffOnboardingLinks).values({ kind: "kiosk", tokenHash: "h-link", expiresAt: new Date("2027-12-31") }).returning();
  const [packet] = await dbA.insert(schema.staffOnboardingPackets).values({ linkId: link.id, tokenHash: "h-packet", formVersion: 2 }).returning();
  const path = `onboarding/${packet.id}/id-passport-test`;
  const plain = new TextEncoder().encode("%PDF-1.7 passport");
  await dbA.insert(schema.storedFiles).values({ path, contentType: "application/pdf", sizeBytes: plain.byteLength, bytes: sealBytes(plain) });
  await dbA.update(schema.staffOnboardingPackets).set({
    idDocuments: { passport: { path, fileName: "passport.pdf", contentType: "application/pdf", sizeBytes: plain.byteLength, uploadedAt: TODAY } },
  }).where(eq(schema.staffOnboardingPackets.id, packet.id));

  const mine = await readApplicantId(dbA, w.a.orgId, packet.id, "passport");
  assert.ok(mine);
  assert.deepEqual(Buffer.from(mine.bytes), Buffer.from(plain));
  assert.equal(mine.fileName, "passport.pdf");

  // Agency B cannot see A's packet, through its own handle or by naming A's org on its handle.
  assert.equal(await readApplicantId(w.dbFor(w.b), w.b.orgId, packet.id, "passport"), null);
  assert.equal(await readApplicantId(w.dbFor(w.b), w.a.orgId, packet.id, "passport"), null);
  // Unknown kinds and missing files are simply not found.
  assert.equal(await readApplicantId(dbA, w.a.orgId, packet.id, "ssn"), null);
  assert.equal(await readApplicantId(dbA, w.a.orgId, packet.id, "../etc"), null);
  // The raw row is ciphertext.
  const [raw] = await dbA.select({ bytes: schema.storedFiles.bytes }).from(schema.storedFiles).where(eq(schema.storedFiles.path, path));
  assert.equal(isSealedBytes(raw.bytes instanceof Uint8Array ? raw.bytes : new Uint8Array(raw.bytes as ArrayBuffer)), true);
});
