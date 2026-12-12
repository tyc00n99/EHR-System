/**
 * Client passkey signing. A small software authenticator (P-256, "none" attestation) stands in
 * for the client's phone, so the real WebAuthn verification runs end to end: no stubs.
 */
import { createWorld, type World } from "./harness";
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { createHash, createPrivateKey, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import { eq } from "drizzle-orm";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import * as schema from "@/db/schema";
import { canonicalNote, noteHash } from "@/lib/client-sign/note-hash";
import type { RelyingParty } from "@/lib/client-sign/config";
import {
  authenticationOptions,
  createEnrollLink,
  createSignRequest,
  findLink,
  registrationOptions,
  revokePasskey,
  verifyRegistration,
  verifySignature,
} from "@/lib/client-sign/service";
import { hashPassword } from "@/lib/password";

let w: World;
const RP: RelyingParty = { rpID: "evvorahealth.com", rpName: "EVVora", origin: "https://evvorahealth.com" };
const T0 = new Date("2026-12-09T15:00:00Z");
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
const b64u = (b: Uint8Array | Buffer) => Buffer.from(b).toString("base64url");
const sha = (b: Uint8Array | Buffer | string) => createHash("sha256").update(b).digest();

/** The client's phone: one P-256 key, a counter, and the two WebAuthn ceremonies. */
class Phone {
  readonly credId = randomBytes(16);
  private readonly key: KeyObject;
  private readonly cose: Uint8Array;
  counter = 0;
  constructor(private readonly origin = RP.origin, private readonly rpID = RP.rpID) {
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    this.key = createPrivateKey(privateKey.export({ format: "pem", type: "pkcs8" }));
    const jwk = publicKey.export({ format: "jwk" }) as { x: string; y: string };
    this.cose = isoCBOR.encode(new Map<number, number | Uint8Array>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, "base64url")], [-3, Buffer.from(jwk.y, "base64url")]]));
  }
  private authData(flags: number, attested: boolean) {
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(this.counter);
    const parts = [sha(this.rpID), Buffer.from([flags]), counter];
    if (attested) {
      const len = Buffer.alloc(2);
      len.writeUInt16BE(this.credId.length);
      parts.push(Buffer.alloc(16), len, this.credId, Buffer.from(this.cose));
    }
    return Buffer.concat(parts);
  }
  private clientData(type: string, challenge: string) {
    return Buffer.from(JSON.stringify({ type, challenge, origin: this.origin, crossOrigin: false }));
  }
  create(challenge: string) {
    const authData = this.authData(0x45, true); // UP | UV | AT
    const attestationObject = isoCBOR.encode(new Map<string, unknown>([["fmt", "none"], ["attStmt", new Map()], ["authData", authData]]) as never);
    return {
      id: b64u(this.credId), rawId: b64u(this.credId), type: "public-key" as const, clientExtensionResults: {},
      response: { clientDataJSON: b64u(this.clientData("webauthn.create", challenge)), attestationObject: b64u(attestationObject), transports: ["internal" as const] },
    };
  }
  get(challenge: string, { uv = true } = {}) {
    this.counter += 1;
    const authData = this.authData(uv ? 0x05 : 0x01, false);
    const cd = this.clientData("webauthn.get", challenge);
    const signature = sign("sha256", Buffer.concat([authData, sha(cd)]), this.key);
    return {
      id: b64u(this.credId), rawId: b64u(this.credId), type: "public-key" as const, clientExtensionResults: {},
      response: { clientDataJSON: b64u(cd), authenticatorData: b64u(authData), signature: b64u(signature) },
    };
  }
}

let day = 0;
async function completedNote(o: Partial<typeof schema.visits.$inferInsert> = {}) {
  day += 1;
  const d = new Date(Date.UTC(2026, 10, day, 15));
  const [p] = await w.db.select().from(schema.people).where(eq(schema.people.id, w.a.personId));
  const [v] = await w.db.insert(schema.visits).values({
    personId: w.a.personId, staffId: w.a.staffId, serviceAgreementId: w.a.agreementId, providerTaxId: "410000001", pmi: p.pmi, serviceCode: "H2014", modifiers: ["UC", "U3"],
    renderingIdType: "npi", renderingId: "1111111111", placeOfService: "12", units: 8, clockInAt: d, clockOutAt: new Date(d.getTime() + 2 * 3600_000),
    clockInLat: 44.97, clockInLng: -93.26, status: "completed", staffSignedAt: d, shiftNote: "Walked to the mailbox together.", createdBy: w.a.adminUserId, updatedBy: w.a.adminUserId, ...o,
  }).returning();
  return v;
}

/** Enrols `phone` for tenant A's client through a staff link. */
async function enrol(phone: Phone) {
  const { token } = await createEnrollLink(w.db, { orgId: w.a.orgId, personId: w.a.personId, actorUserId: w.a.adminUserId, now: T0 });
  const opts = await registrationOptions(w.db, token, RP, at(1));
  assert.ok(opts.ok);
  const r = await verifyRegistration(w.db, token, phone.create(opts.options.challenge), RP, at(2), { deviceLabel: "Test iPhone" });
  assert.ok(r.ok, JSON.stringify(r));
  return token;
}

const phoneA = new Phone();

before(async () => {
  w = await createWorld();
  await w.db.update(schema.people).set({ signatureCodeHash: await hashPassword("482913") }).where(eq(schema.people.id, w.a.secondPersonId));
});

// ---------- note hash ----------

test("the note hash is canonical: same fields, same hash; key order and line endings do not matter", () => {
  const base = { id: "v1", personId: "p1", clockInAt: new Date("2026-12-09T15:00:00Z"), clockOutAt: "2026-12-09T17:00:00.000Z", units: 8, serviceCode: "H2014", modifiers: ["UC", "U3"], shiftNote: "Line one\r\nLine two" };
  const shuffled = { shiftNote: "Line one\nLine two", modifiers: ["UC", "U3"], serviceCode: "H2014", units: 8, clockOutAt: new Date("2026-12-09T17:00:00Z"), clockInAt: "2026-12-09T15:00:00.000Z", personId: "p1", id: "v1" };
  assert.equal(noteHash(base), noteHash(shuffled));
  assert.match(noteHash(base), /^[0-9a-f]{64}$/);
  assert.equal(JSON.parse(canonicalNote(base)).visitId, "v1");
  for (const change of [{ shiftNote: "Line one\nLine 2" }, { units: 9 }, { modifiers: ["UC"] }, { serviceCode: "S5135" }, { clockOutAt: "2026-12-09T17:15:00Z" }, { personId: "p2" }]) {
    assert.notEqual(noteHash({ ...base, ...change }), noteHash(base), JSON.stringify(change));
  }
  assert.equal(noteHash({ ...base, shiftNote: null }), noteHash({ ...base, shiftNote: "" }));
});

// ---------- enrollment ----------

test("a staff enrollment link stores the passkey's public key and is single use", async () => {
  const token = await enrol(phoneA);
  const keys = await w.db.select().from(schema.clientPasskeys).where(eq(schema.clientPasskeys.personId, w.a.personId));
  assert.equal(keys.length, 1);
  assert.equal(keys[0].credentialId, b64u(phoneA.credId));
  assert.equal(keys[0].deviceLabel, "Test iPhone");
  assert.equal(keys[0].orgId, w.a.orgId);
  const again = await registrationOptions(w.db, token, RP, at(3));
  assert.equal(again.ok, false);
  assert.equal((again as { status: number }).status, 410);
});

test("an enrollment link expires after ten minutes", async () => {
  const { token } = await createEnrollLink(w.db, { orgId: w.a.orgId, personId: w.a.personId, actorUserId: w.a.adminUserId, now: T0 });
  assert.ok((await findLink(w.db, token, "register", at(9))).ok);
  const late = await registrationOptions(w.db, token, RP, at(10));
  assert.deepEqual([late.ok, (late as { status: number }).status], [false, 410]);
});

test("registration from another website is refused", async () => {
  const { token } = await createEnrollLink(w.db, { orgId: w.a.orgId, personId: w.a.personId, actorUserId: w.a.adminUserId, now: T0 });
  const opts = await registrationOptions(w.db, token, RP, at(1));
  assert.ok(opts.ok);
  const phishing = new Phone("https://evvorahealth.co");
  const r = await verifyRegistration(w.db, token, phishing.create(opts.options.challenge), RP, at(2));
  assert.equal(r.ok, false);
});

// ---------- signing ----------

test("Face ID signs the note and records method, credential and the hash it signed", async () => {
  const v = await completedNote();
  const req = await createSignRequest(w.db, { orgId: w.a.orgId, visitId: v.id, actorUserId: w.a.staffUserId, now: T0 });
  assert.ok(req.ok);
  assert.equal(req.hasPasskey, true);
  const opts = await authenticationOptions(w.db, req.token, RP, at(1));
  assert.ok(opts.ok && !opts.needsEnrollment);
  assert.equal(opts.summary.narrative, "Walked to the mailbox together.");
  assert.match(opts.summary.start, /AM|PM/);
  const r = await verifySignature(w.db, req.token, phoneA.get(opts.options.challenge), RP, at(2));
  assert.ok(r.ok, JSON.stringify(r));
  const [after] = await w.db.select().from(schema.visits).where(eq(schema.visits.id, v.id));
  assert.equal(after.clientSignMethod, "passkey_biometric");
  assert.equal(after.clientSignCredentialId, b64u(phoneA.credId));
  assert.equal(after.clientSignedNoteHash, noteHash(v));
  assert.equal(after.clientSignedAt?.toISOString(), at(2).toISOString());
  const [key] = await w.db.select().from(schema.clientPasskeys).where(eq(schema.clientPasskeys.credentialId, b64u(phoneA.credId)));
  assert.equal(key.counter, phoneA.counter);
  // Single use: the same link cannot sign twice, even with a fresh assertion.
  const replay = await verifySignature(w.db, req.token, phoneA.get(opts.options.challenge), RP, at(3));
  assert.equal(replay.ok, false);
});

test("the client's chosen signature style is saved as their preference and frozen onto the note", async () => {
  const v = await completedNote();
  const req = await createSignRequest(w.db, { orgId: w.a.orgId, visitId: v.id, actorUserId: w.a.staffUserId, now: T0 });
  assert.ok(req.ok);
  const opts = await authenticationOptions(w.db, req.token, RP, at(1));
  assert.ok(opts.ok && !opts.needsEnrollment);
  assert.ok(["classic", "bold", "natural"].includes(opts.summary.signatureStyle));
  const r = await verifySignature(w.db, req.token, phoneA.get(opts.options.challenge), RP, at(2), undefined, "natural");
  assert.ok(r.ok, JSON.stringify(r));
  const [after] = await w.db.select().from(schema.visits).where(eq(schema.visits.id, v.id));
  assert.equal(after.clientSignatureStyle, "natural");
  const [person] = await w.db.select().from(schema.people).where(eq(schema.people.id, v.personId));
  assert.equal(person.signatureStyle, "natural");
  // A later preference change never rewrites a signed note.
  await w.db.update(schema.people).set({ signatureStyle: "bold" }).where(eq(schema.people.id, v.personId));
  const [still] = await w.db.select().from(schema.visits).where(eq(schema.visits.id, v.id));
  assert.equal(still.clientSignatureStyle, "natural");
});

test("changing the note after the client was asked to sign makes the signature fail", async () => {
  const v = await completedNote();
  const req = await createSignRequest(w.db, { orgId: w.a.orgId, visitId: v.id, actorUserId: w.a.staffUserId, now: T0 });
  assert.ok(req.ok);
  const opts = await authenticationOptions(w.db, req.token, RP, at(1));
  assert.ok(opts.ok && !opts.needsEnrollment);
  await w.db.update(schema.visits).set({ shiftNote: "Walked to the mailbox together. Also went to the store." }).where(eq(schema.visits.id, v.id));
  const r = await verifySignature(w.db, req.token, phoneA.get(opts.options.challenge), RP, at(2));
  assert.equal(r.ok, false);
  assert.equal((r as { status: number }).status, 409);
  const [after] = await w.db.select().from(schema.visits).where(eq(schema.visits.id, v.id));
  assert.equal(after.clientSignedAt, null);
  // And the review page refuses to show the changed note under the old link.
  assert.equal((await authenticationOptions(w.db, req.token, RP, at(2))).ok, false);
});

test("a signing link expires after five minutes", async () => {
  const v = await completedNote();
  const req = await createSignRequest(w.db, { orgId: w.a.orgId, visitId: v.id, actorUserId: w.a.staffUserId, now: T0 });
  assert.ok(req.ok);
  const opts = await authenticationOptions(w.db, req.token, RP, at(4));
  assert.ok(opts.ok && !opts.needsEnrollment);
  const r = await verifySignature(w.db, req.token, phoneA.get(opts.options.challenge), RP, at(5));
  assert.deepEqual([r.ok, (r as { status: number }).status], [false, 410]);
});

test("a signature without Face ID (user verification) is refused", async () => {
  const v = await completedNote();
  const req = await createSignRequest(w.db, { orgId: w.a.orgId, visitId: v.id, actorUserId: w.a.staffUserId, now: T0 });
  assert.ok(req.ok);
  const opts = await authenticationOptions(w.db, req.token, RP, at(1));
  assert.ok(opts.ok && !opts.needsEnrollment);
  const r = await verifySignature(w.db, req.token, phoneA.get(opts.options.challenge, { uv: false }), RP, at(2));
  assert.equal(r.ok, false);
});

test("a fresh signing request retires the earlier link for that note", async () => {
  const v = await completedNote();
  const first = await createSignRequest(w.db, { orgId: w.a.orgId, visitId: v.id, actorUserId: w.a.staffUserId, now: T0 });
  const second = await createSignRequest(w.db, { orgId: w.a.orgId, visitId: v.id, actorUserId: w.a.staffUserId, now: at(1) });
  assert.ok(first.ok && second.ok);
  assert.equal((await findLink(w.db, first.token, "sign_visit", at(1))).ok, false);
  assert.ok((await findLink(w.db, second.token, "sign_visit", at(1))).ok);
});

test("a note that is still clocked in, or already signed, cannot be sent for signature", async () => {
  const open = await completedNote({ status: "in_progress", clockOutAt: null });
  assert.equal((await createSignRequest(w.db, { orgId: w.a.orgId, visitId: open.id, actorUserId: w.a.staffUserId, now: T0 })).ok, false);
  const signed = await completedNote({ clientSignedAt: T0, clientSignMethod: "pin" });
  assert.equal((await createSignRequest(w.db, { orgId: w.a.orgId, visitId: signed.id, actorUserId: w.a.staffUserId, now: T0 })).ok, false);
});

test("a revoked passkey can no longer sign", async () => {
  const phone = new Phone();
  await enrol(phone);
  const [key] = await w.db.select().from(schema.clientPasskeys).where(eq(schema.clientPasskeys.credentialId, b64u(phone.credId)));
  assert.ok((await revokePasskey(w.db, { orgId: w.a.orgId, personId: w.a.personId, passkeyId: key.id, actorUserId: w.a.adminUserId, now: T0 })).ok);
  const v = await completedNote();
  const req = await createSignRequest(w.db, { orgId: w.a.orgId, visitId: v.id, actorUserId: w.a.staffUserId, now: T0 });
  assert.ok(req.ok);
  const opts = await authenticationOptions(w.db, req.token, RP, at(1));
  assert.ok(opts.ok && !opts.needsEnrollment);
  assert.ok(!opts.options.allowCredentials?.some((c) => c.id === b64u(phone.credId)));
  const r = await verifySignature(w.db, req.token, phone.get(opts.options.challenge), RP, at(2));
  assert.deepEqual([r.ok, (r as { status: number }).status], [false, 403]);
});

// ---------- enrolling from a signing link ----------

test("a client with no passkey enrols from the signing link only with their own code", async () => {
  const v = await completedNote({ personId: w.a.secondPersonId });
  const req = await createSignRequest(w.db, { orgId: w.a.orgId, visitId: v.id, actorUserId: w.a.staffUserId, now: T0 });
  assert.ok(req.ok);
  assert.equal(req.hasPasskey, false);
  const first = await authenticationOptions(w.db, req.token, RP, at(1));
  assert.ok(first.ok && first.needsEnrollment);

  // An auth challenge must never be accepted as a registration challenge.
  const phone = new Phone();
  const smuggled = await verifyRegistration(w.db, req.token, phone.create("not-issued"), RP, at(1));
  assert.equal(smuggled.ok, false);

  assert.equal((await registrationOptions(w.db, req.token, RP, at(1), null)).ok, false, "no code, no enrollment");
  assert.equal((await registrationOptions(w.db, req.token, RP, at(1), "000000")).ok, false, "wrong code");
  const reg = await registrationOptions(w.db, req.token, RP, at(1), "482913");
  assert.ok(reg.ok);
  assert.ok((await verifyRegistration(w.db, req.token, phone.create(reg.options.challenge), RP, at(2))).ok);

  // The link is still good for the signature itself.
  const opts = await authenticationOptions(w.db, req.token, RP, at(2));
  assert.ok(opts.ok && !opts.needsEnrollment);
  assert.ok((await verifySignature(w.db, req.token, phone.get(opts.options.challenge), RP, at(3))).ok);
});

test("wrong codes lock enrollment on a signing link after five tries", async () => {
  const v = await completedNote({ personId: w.a.secondPersonId });
  const req = await createSignRequest(w.db, { orgId: w.a.orgId, visitId: v.id, actorUserId: w.a.staffUserId, now: T0 });
  assert.ok(req.ok);
  for (let i = 0; i < 5; i++) assert.equal((await registrationOptions(w.db, req.token, RP, at(1), "111111")).ok, false);
  const locked = await registrationOptions(w.db, req.token, RP, at(1), "482913");
  assert.deepEqual([locked.ok, (locked as { status: number }).status], [false, 429]);
});

test("a passkey from another client cannot sign this client's note", async () => {
  const v = await completedNote({ personId: w.a.secondPersonId });
  const req = await createSignRequest(w.db, { orgId: w.a.orgId, visitId: v.id, actorUserId: w.a.staffUserId, now: T0 });
  assert.ok(req.ok);
  const opts = await authenticationOptions(w.db, req.token, RP, at(1));
  assert.ok(opts.ok && !opts.needsEnrollment);
  const r = await verifySignature(w.db, req.token, phoneA.get(opts.options.challenge), RP, at(2));
  assert.deepEqual([r.ok, (r as { status: number }).status], [false, 403]);
});
