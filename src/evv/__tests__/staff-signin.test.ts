/**
 * Staff sign-in security: authenticator codes (against RFC 6238's own vectors), two-step setup and
 * verification, recovery codes, trusted computers, and Face ID passkeys with a software
 * authenticator, so the real WebAuthn verification runs end to end.
 */
import { createWorld, type World } from "./harness";
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { createHash, createPrivateKey, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import { eq } from "drizzle-orm";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import * as schema from "@/db/schema";
import type { RelyingParty } from "@/lib/client-sign/config";
import { decryptField } from "@/lib/crypto";
import {
  confirmSetup, findChallenge, isTrusted, MAX_CODE_ATTEMPTS, passkeyLoginOptions, passkeyLoginVerify, passkeyRegisterOptions, passkeyRegisterVerify,
  pendingSecret, resetTwoStep, revokePasskey, securitySummary, startTwoStep, trustDevice, usesTwoStep, verifyTwoStep,
} from "@/lib/staff-auth/service";
import { base32Decode, base32Encode, hashRecovery, stepAt, totpAt, verifyTotp } from "@/lib/totp";

let w: World;
const RP: RelyingParty = { rpID: "evvorahealth.com", rpName: "EVVora", origin: "https://evvorahealth.com" };
const T0 = new Date("2026-12-12T18:00:00Z");
const at = (sec: number) => new Date(T0.getTime() + sec * 1000);
const b64u = (b: Uint8Array | Buffer) => Buffer.from(b).toString("base64url");
const sha = (b: Uint8Array | Buffer | string) => createHash("sha256").update(b).digest();

class Device {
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
    const attestationObject = isoCBOR.encode(new Map<string, unknown>([["fmt", "none"], ["attStmt", new Map()], ["authData", this.authData(0x45, true)]]) as never);
    return { id: b64u(this.credId), rawId: b64u(this.credId), type: "public-key" as const, clientExtensionResults: {}, response: { clientDataJSON: b64u(this.clientData("webauthn.create", challenge)), attestationObject: b64u(attestationObject), transports: ["internal" as const] } };
  }
  get(challenge: string, { uv = true } = {}) {
    this.counter += 1;
    const authData = this.authData(uv ? 0x05 : 0x01, false);
    const cd = this.clientData("webauthn.get", challenge);
    const signature = sign("sha256", Buffer.concat([authData, sha(cd)]), this.key);
    return { id: b64u(this.credId), rawId: b64u(this.credId), type: "public-key" as const, clientExtensionResults: {}, response: { clientDataJSON: b64u(cd), authenticatorData: b64u(authData), signature: b64u(signature) } };
  }
}

const user = async (id: string) => (await w.db.select().from(schema.users).where(eq(schema.users.id, id)))[0];

before(async () => { w = await createWorld(); });

// ---------- codes ----------

test("authenticator codes match RFC 6238's SHA-1 vectors", () => {
  const secret = base32Encode(Buffer.from("12345678901234567890"));
  assert.equal(secret, "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  assert.equal(base32Decode(secret).toString(), "12345678901234567890");
  // RFC values are 8 digits; the 6-digit code is the last six.
  for (const [t, code] of [[59, "94287082"], [1111111109, "07081804"], [1234567890, "89005924"], [2000000000, "69279037"]] as const) {
    assert.equal(totpAt(secret, Math.floor(t / 30), 8), code);
    assert.equal(totpAt(secret, Math.floor(t / 30)), code.slice(2));
  }
});

test("a code is accepted one step either side, and never twice", () => {
  const secret = base32Encode(Buffer.from("12345678901234567890"));
  const now = new Date(1234567890 * 1000);
  const step = stepAt(now);
  assert.equal(verifyTotp(secret, totpAt(secret, step), now), step);
  assert.equal(verifyTotp(secret, totpAt(secret, step - 1), now), step - 1);
  assert.equal(verifyTotp(secret, totpAt(secret, step + 1), now), step + 1);
  assert.equal(verifyTotp(secret, totpAt(secret, step - 2), now), null);
  assert.equal(verifyTotp(secret, totpAt(secret, step), now, step), null, "replay of the same step");
  assert.equal(verifyTotp(secret, "12345", now), null);
});

// ---------- two-step ----------

test("admins and supervisors must use two-step; caregivers only if they turned it on", () => {
  assert.equal(usesTwoStep({ role: "admin", totpEnabledAt: null }), true);
  assert.equal(usesTwoStep({ role: "supervisor", totpEnabledAt: null }), true);
  assert.equal(usesTwoStep({ role: "dsp", totpEnabledAt: null }), false);
  assert.equal(usesTwoStep({ role: "dsp", totpEnabledAt: new Date() }), true);
});

test("setup: the first right code turns two-step on and issues eight recovery codes; the secret is stored encrypted", async () => {
  const { token } = await startTwoStep(w.db, { userId: w.a.adminUserId, keepLoggedIn: true, method: "password", next: null, now: T0 });
  const ch = (await findChallenge(w.db, token, "mfa", at(5)))!;
  const secret = await pendingSecret(w.db, ch);
  assert.equal(await pendingSecret(w.db, (await findChallenge(w.db, token, "mfa", at(6)))!), secret, "same secret on reload");

  const wrong = await confirmSetup(w.db, (await findChallenge(w.db, token, "mfa", at(10)))!, "000000", at(10));
  assert.equal(wrong.ok, false);

  const r = await confirmSetup(w.db, (await findChallenge(w.db, token, "mfa", at(20)))!, totpAt(secret, stepAt(at(20))), at(20));
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(r.recoveryCodes.length, 8);
  const u = await user(w.a.adminUserId);
  assert.ok(u.totpEnabledAt);
  assert.notEqual(u.totpSecretEncrypted, secret);
  assert.equal(decryptField(u.totpSecretEncrypted!), secret);
  assert.deepEqual(u.totpRecoveryHashes, r.recoveryCodes.map(hashRecovery));
  assert.equal(await findChallenge(w.db, token, "mfa", at(21)), null, "single use");
  // The audit log never holds the secret.
  const rows = await w.db.select().from(schema.auditLog).where(eq(schema.auditLog.recordId, w.a.adminUserId));
  assert.ok(rows.length > 0);
  assert.ok(!JSON.stringify(rows).includes(secret));
});

test("sign-in: an app code works once; a recovery code works once; five wrong codes end the attempt", async () => {
  const u = await user(w.a.adminUserId);
  const secret = decryptField(u.totpSecretEncrypted!);

  const t1 = await startTwoStep(w.db, { userId: u.id, keepLoggedIn: false, method: "password", next: "/clients", now: at(120) });
  const code = totpAt(secret, stepAt(at(125)));
  const ok = await verifyTwoStep(w.db, (await findChallenge(w.db, t1.token, "mfa", at(125)))!, code, at(125));
  assert.ok(ok.ok);

  const t2 = await startTwoStep(w.db, { userId: u.id, keepLoggedIn: true, method: "password", next: null, now: at(126) });
  const replay = await verifyTwoStep(w.db, (await findChallenge(w.db, t2.token, "mfa", at(127)))!, code, at(127));
  assert.equal(replay.ok, false, "the same code cannot be used twice");

  const [rc] = (await user(u.id)).totpRecoveryHashes!;
  assert.ok(rc);
  const setupCodes = (await w.db.select().from(schema.users).where(eq(schema.users.id, u.id)))[0].totpRecoveryHashes!;
  assert.equal(setupCodes.length, 8);

  const t3 = await startTwoStep(w.db, { userId: u.id, keepLoggedIn: true, method: "password", next: null, now: at(200) });
  for (let i = 1; i < MAX_CODE_ATTEMPTS; i++) {
    const r = await verifyTwoStep(w.db, (await findChallenge(w.db, t3.token, "mfa", at(200 + i)))!, "000000", at(200 + i));
    assert.equal(r.ok, false);
  }
  const last = await verifyTwoStep(w.db, (await findChallenge(w.db, t3.token, "mfa", at(210)))!, "000000", at(210));
  assert.equal(last.ok, false);
  assert.match((last as { message: string }).message, /Too many/);
  assert.equal(await findChallenge(w.db, t3.token, "mfa", at(211)), null, "burned");
});

test("a recovery code signs in once and is then gone", async () => {
  // Make a fresh supervisor with known recovery codes by running setup.
  const [sup] = await w.db.insert(schema.users).values({ email: "sup-2fa@example.com", passwordHash: "x", role: "supervisor" }).returning();
  const s = await startTwoStep(w.db, { userId: sup.id, keepLoggedIn: true, method: "password", next: null, now: T0 });
  const secret = await pendingSecret(w.db, (await findChallenge(w.db, s.token, "mfa", T0))!);
  const set = await confirmSetup(w.db, (await findChallenge(w.db, s.token, "mfa", at(1)))!, totpAt(secret, stepAt(at(1))), at(1));
  assert.ok(set.ok);
  const code = set.recoveryCodes[3].toLowerCase().replace("-", " ");

  const a = await startTwoStep(w.db, { userId: sup.id, keepLoggedIn: true, method: "password", next: null, now: at(60) });
  const r = await verifyTwoStep(w.db, (await findChallenge(w.db, a.token, "mfa", at(61)))!, code, at(61));
  assert.ok(r.ok && r.usedRecovery);
  assert.equal((await user(sup.id)).totpRecoveryHashes!.length, 7);

  const b = await startTwoStep(w.db, { userId: sup.id, keepLoggedIn: true, method: "password", next: null, now: at(90) });
  const again = await verifyTwoStep(w.db, (await findChallenge(w.db, b.token, "mfa", at(91)))!, code, at(91));
  assert.equal(again.ok, false);

  // A lost phone: the admin resets it; trusted computers are forgotten too.
  const trusted = await trustDevice(w.db, sup.id, "Safari on Mac", at(100));
  assert.equal(await isTrusted(w.db, sup.id, trusted.token, at(101)), true);
  assert.equal(await isTrusted(w.db, w.a.adminUserId, trusted.token, at(101)), false, "another login's cookie never counts");
  await resetTwoStep(w.db, w.a.adminUserId, sup.id, at(120));
  const after = await user(sup.id);
  assert.equal(after.totpEnabledAt, null);
  assert.equal(after.totpSecretEncrypted, null);
  assert.equal(await isTrusted(w.db, sup.id, trusted.token, at(121)), false);
});

test("a trusted computer lapses after 30 days", async () => {
  const t = await trustDevice(w.db, w.a.staffUserId, null, T0);
  assert.equal(await isTrusted(w.db, w.a.staffUserId, t.token, new Date(T0.getTime() + 29 * 86_400_000)), true);
  assert.equal(await isTrusted(w.db, w.a.staffUserId, t.token, new Date(T0.getTime() + 31 * 86_400_000)), false);
  assert.equal(await isTrusted(w.db, w.a.staffUserId, "short", T0), false);
});

// ---------- Face ID ----------

const phone = new Device();

test("Face ID: a signed-in caregiver adds a passkey, then signs in with it and no password", async () => {
  const uid = w.a.staffUserId;
  const reg = await passkeyRegisterOptions(w.db, { id: uid, email: "sam@example.com", displayName: "Sam N" }, RP, T0);
  assert.equal(reg.options.authenticatorSelection?.userVerification, "required");
  const done = await passkeyRegisterVerify(w.db, reg.token, uid, phone.create(reg.options.challenge) as never, RP, at(5), "iPhone");
  assert.ok(done.ok, JSON.stringify(done));
  const s = await securitySummary(w.db, uid, at(6));
  assert.equal(s.passkeys.length, 1);
  assert.equal(s.passkeys[0].label, "iPhone");

  const login = await passkeyLoginOptions(w.db, RP, at(30), "/clock");
  const r = await passkeyLoginVerify(w.db, login.token, phone.get(login.options.challenge) as never, RP, at(31));
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(r.userId, uid);
  assert.equal(r.next, "/clock");

  // The ceremony is single use.
  const replay = await passkeyLoginVerify(w.db, login.token, phone.get(login.options.challenge) as never, RP, at(32));
  assert.equal(replay.ok, false);
});

test("Face ID refuses a registration token for someone else, another site's origin, no face check, and a removed device", async () => {
  const uid = w.a.staffUserId;
  const other = new Device();
  const reg = await passkeyRegisterOptions(w.db, { id: uid, email: "sam@example.com", displayName: "Sam N" }, RP, T0);
  assert.equal((await passkeyRegisterVerify(w.db, reg.token, w.a.adminUserId, other.create(reg.options.challenge) as never, RP, at(1), null)).ok, false, "token bound to its user");

  const evil = new Device("https://evil.example", "evvorahealth.com");
  const reg2 = await passkeyRegisterOptions(w.db, { id: uid, email: "sam@example.com", displayName: "Sam N" }, RP, T0);
  assert.equal((await passkeyRegisterVerify(w.db, reg2.token, uid, evil.create(reg2.options.challenge) as never, RP, at(1), null)).ok, false, "phishing origin");

  const login = await passkeyLoginOptions(w.db, RP, at(40));
  assert.equal((await passkeyLoginVerify(w.db, login.token, phone.get(login.options.challenge, { uv: false }) as never, RP, at(41))).ok, false, "user verification required");

  const [key] = await w.db.select().from(schema.userPasskeys).where(eq(schema.userPasskeys.userId, uid));
  await revokePasskey(w.db, w.a.adminUserId, key.id, at(50));
  const l2 = await passkeyLoginOptions(w.db, RP, at(60));
  const gone = await passkeyLoginVerify(w.db, l2.token, phone.get(l2.options.challenge) as never, RP, at(61));
  assert.equal(gone.ok, false);
  assert.match((gone as { message: string }).message, /isn't set up/);
});

test("a turned-off login cannot sign in with Face ID", async () => {
  const [u] = await w.db.insert(schema.users).values({ email: "leaver@example.com", passwordHash: "x", role: "dsp" }).returning();
  const d = new Device();
  const reg = await passkeyRegisterOptions(w.db, { id: u.id, email: u.email, displayName: "Leaver" }, RP, T0);
  assert.ok((await passkeyRegisterVerify(w.db, reg.token, u.id, d.create(reg.options.challenge) as never, RP, at(1), null)).ok);
  await w.db.update(schema.users).set({ active: false }).where(eq(schema.users.id, u.id));
  const l = await passkeyLoginOptions(w.db, RP, at(10));
  const r = await passkeyLoginVerify(w.db, l.token, d.get(l.options.challenge) as never, RP, at(11));
  assert.equal(r.ok, false);
});
