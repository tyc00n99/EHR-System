/**
 * Staff sign-in security (Dec 12, 2026): Face ID / Touch ID passkeys and two-step verification.
 *
 * Every function takes the database and the time so the tests drive it directly; `auth.ts` wraps
 * them with cookies. Browser-held state is a random token in an httpOnly cookie; only its SHA-256
 * is stored (`auth_challenges`, `trusted_devices`).
 *
 * Rules:
 *  - Admins and supervisors must use two-step after a password or Google sign-in. Anyone else may
 *    turn it on. A passkey sign-in skips the code: it already proves the device and the person.
 *  - Five wrong codes burn the waiting sign-in; the password has to be entered again.
 *  - A code works once (the accepted 30-second step is stored); a recovery code works once.
 */
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull, lt } from "drizzle-orm";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { isoBase64URL } from "@simplewebauthn/server/helpers";
import type { Db } from "@/db";
import { audited } from "@/db/audited";
import { authChallenges, trustedDevices, userPasskeys, users } from "@/db/schema";
import type { RelyingParty } from "@/lib/client-sign/config";
import { decryptField, encryptField } from "@/lib/crypto";
import { hashRecovery, isRecoveryShape, newRecoveryCodes, newTotpSecret, verifyTotp } from "@/lib/totp";

export const MFA_TTL_MS = 10 * 60_000;
export const WEBAUTHN_TTL_MS = 5 * 60_000;
export const TRUST_DAYS = 30;
export const MAX_CODE_ATTEMPTS = 5;

export type Fail = { ok: false; message: string };
const fail = (message: string): Fail => ({ ok: false, message });

export const hashToken = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
const newToken = () => { const token = randomBytes(32).toString("base64url"); return { token, tokenHash: hashToken(token) }; };
const isToken = (t: string | undefined | null): t is string => !!t && /^[A-Za-z0-9_-]{40,64}$/.test(t);

type User = typeof users.$inferSelect;
type Challenge = typeof authChallenges.$inferSelect;

/** Roles that must use two-step. */
export const TWO_STEP_ROLES = new Set(["admin", "supervisor"]);
export const mustUseTwoStep = (u: Pick<User, "role">) => TWO_STEP_ROLES.has(u.role);
export const usesTwoStep = (u: Pick<User, "role" | "totpEnabledAt">) => mustUseTwoStep(u) || !!u.totpEnabledAt;

// ---------- challenges ----------

async function createChallenge(db: Db, v: Omit<typeof authChallenges.$inferInsert, "tokenHash">): Promise<{ token: string; row: Challenge }> {
  const { token, tokenHash } = newToken();
  // Housekeeping: rows a day past their expiry are of no use to anyone.
  await db.delete(authChallenges).where(lt(authChallenges.expiresAt, new Date(Date.now() - 86_400_000)));
  const [row] = await db.insert(authChallenges).values({ ...v, tokenHash }).returning();
  return { token, row };
}

export async function findChallenge(db: Db, token: string | undefined | null, kind: Challenge["kind"], now: Date): Promise<Challenge | null> {
  if (!isToken(token)) return null;
  const [row] = await db.select().from(authChallenges).where(eq(authChallenges.tokenHash, hashToken(token))).limit(1);
  if (!row || row.kind !== kind || row.usedAt || row.expiresAt.getTime() <= now.getTime()) return null;
  return row;
}

/** Marks a challenge used, only if nobody did first. */
async function consume(db: Db, row: Challenge, now: Date): Promise<boolean> {
  const done = await db
    .update(authChallenges)
    .set({ usedAt: now })
    .where(and(eq(authChallenges.id, row.id), isNull(authChallenges.usedAt), gt(authChallenges.expiresAt, now)))
    .returning({ id: authChallenges.id });
  return done.length === 1;
}

// ---------- two-step: waiting sign-in ----------

export async function startTwoStep(db: Db, o: { userId: string; keepLoggedIn: boolean; method: string; next: string | null; now: Date }) {
  return createChallenge(db, { kind: "mfa", userId: o.userId, keepLoggedIn: o.keepLoggedIn, method: o.method, next: o.next, expiresAt: new Date(o.now.getTime() + MFA_TTL_MS) });
}

export async function userFor(db: Db, ch: Challenge): Promise<User | null> {
  if (!ch.userId) return null;
  const [u] = await db.select().from(users).where(eq(users.id, ch.userId)).limit(1);
  return u && u.active ? u : null;
}

/** The secret being set up for this waiting sign-in; minted once and kept on the challenge. */
export async function pendingSecret(db: Db, ch: Challenge): Promise<string> {
  if (ch.pendingSecretEncrypted) return decryptField(ch.pendingSecretEncrypted);
  const secret = newTotpSecret();
  await db.update(authChallenges).set({ pendingSecretEncrypted: encryptField(secret) }).where(eq(authChallenges.id, ch.id));
  return secret;
}

async function wrongCode(db: Db, ch: Challenge): Promise<Fail> {
  const attempts = ch.attempts + 1;
  if (attempts >= MAX_CODE_ATTEMPTS) {
    await db.update(authChallenges).set({ attempts, usedAt: new Date() }).where(eq(authChallenges.id, ch.id));
    if (ch.userId) await audited(db, { userId: ch.userId }).event("login", ch.userId, "users", { twoStep: "failed", attempts });
    return fail("Too many wrong codes. Sign in again.");
  }
  await db.update(authChallenges).set({ attempts }).where(eq(authChallenges.id, ch.id));
  const left = MAX_CODE_ATTEMPTS - attempts;
  return fail(`That code didn't match. ${left} ${left === 1 ? "try" : "tries"} left.`);
}

/** First-time setup: the code proves the app has the secret; two-step turns on and recovery codes are issued. */
export async function confirmSetup(db: Db, ch: Challenge, code: string, now: Date): Promise<{ ok: true; user: User; recoveryCodes: string[] } | Fail> {
  const user = await userFor(db, ch);
  if (!user) return fail("This sign-in has expired. Sign in again.");
  if (user.totpEnabledAt) return fail("Two-step is already on for this login. Sign in again.");
  if (!ch.pendingSecretEncrypted) return fail("Scan the code first.");
  const secret = decryptField(ch.pendingSecretEncrypted);
  const step = verifyTotp(secret, code, now);
  if (step == null) return wrongCode(db, ch);
  if (!(await consume(db, ch, now))) return fail("This sign-in has expired. Sign in again.");
  const recoveryCodes = newRecoveryCodes();
  const updated = await audited(db, { userId: user.id }).update(users, user.id, {
    totpSecretEncrypted: encryptField(secret),
    totpEnabledAt: now,
    totpLastStep: step,
    totpRecoveryHashes: recoveryCodes.map(hashRecovery),
  });
  return { ok: true, user: updated, recoveryCodes };
}

/** A returning sign-in: a 6-digit app code or a recovery code. */
export async function verifyTwoStep(db: Db, ch: Challenge, code: string, now: Date): Promise<{ ok: true; user: User; usedRecovery: boolean } | Fail> {
  const user = await userFor(db, ch);
  if (!user || !user.totpSecretEncrypted || !user.totpEnabledAt) return fail("This sign-in has expired. Sign in again.");
  if (isRecoveryShape(code)) {
    const h = hashRecovery(code);
    const left = user.totpRecoveryHashes ?? [];
    if (!left.includes(h)) return wrongCode(db, ch);
    if (!(await consume(db, ch, now))) return fail("This sign-in has expired. Sign in again.");
    const updated = await audited(db, { userId: user.id }).update(users, user.id, { totpRecoveryHashes: left.filter((x) => x !== h) });
    return { ok: true, user: updated, usedRecovery: true };
  }
  const step = verifyTotp(decryptField(user.totpSecretEncrypted), code, now, user.totpLastStep);
  if (step == null) return wrongCode(db, ch);
  if (!(await consume(db, ch, now))) return fail("This sign-in has expired. Sign in again.");
  await db.update(users).set({ totpLastStep: step }).where(eq(users.id, user.id));
  return { ok: true, user, usedRecovery: false };
}

/** New recovery codes from the Login tab; the old ones stop working. */
export async function regenerateRecoveryCodes(db: Db, userId: string): Promise<string[]> {
  const codes = newRecoveryCodes();
  await audited(db, { userId }).update(users, userId, { totpRecoveryHashes: codes.map(hashRecovery) });
  return codes;
}

/** Admin reset for a lost phone: two-step is cleared and set up again at the next sign-in. Trusted computers are forgotten. */
export async function resetTwoStep(db: Db, actorUserId: string, userId: string, now: Date) {
  await audited(db, { userId: actorUserId }).update(users, userId, { totpSecretEncrypted: null, totpEnabledAt: null, totpLastStep: null, totpRecoveryHashes: null });
  await db.update(trustedDevices).set({ revokedAt: now }).where(and(eq(trustedDevices.userId, userId), isNull(trustedDevices.revokedAt)));
}

// ---------- trusted computers ----------

export async function trustDevice(db: Db, userId: string, label: string | null, now: Date) {
  const { token, tokenHash } = newToken();
  const expiresAt = new Date(now.getTime() + TRUST_DAYS * 86_400_000);
  await db.insert(trustedDevices).values({ userId, tokenHash, label, expiresAt, lastUsedAt: now });
  return { token, expiresAt };
}

export async function isTrusted(db: Db, userId: string, token: string | undefined | null, now: Date): Promise<boolean> {
  if (!isToken(token)) return false;
  const [row] = await db.select().from(trustedDevices).where(eq(trustedDevices.tokenHash, hashToken(token))).limit(1);
  if (!row || row.userId !== userId || row.revokedAt || row.expiresAt.getTime() <= now.getTime()) return false;
  await db.update(trustedDevices).set({ lastUsedAt: now }).where(eq(trustedDevices.id, row.id));
  return true;
}

export async function forgetTrustedDevices(db: Db, userId: string, now: Date) {
  await db.update(trustedDevices).set({ revokedAt: now }).where(and(eq(trustedDevices.userId, userId), isNull(trustedDevices.revokedAt)));
}

// ---------- passkeys ----------

export interface Deps {
  verifyRegistration: typeof verifyRegistrationResponse;
  verifyAuthentication: typeof verifyAuthenticationResponse;
}
const realDeps: Deps = { verifyRegistration: verifyRegistrationResponse, verifyAuthentication: verifyAuthenticationResponse };

const activeKeys = (db: Db, userId: string) =>
  db.select().from(userPasskeys).where(and(eq(userPasskeys.userId, userId), isNull(userPasskeys.revokedAt)));

/** Options for adding a passkey to a signed-in login. */
export async function passkeyRegisterOptions(db: Db, user: { id: string; email: string; displayName: string }, rp: RelyingParty, now: Date) {
  const existing = await activeKeys(db, user.id);
  const options = await generateRegistrationOptions({
    rpName: rp.rpName,
    rpID: rp.rpID,
    userName: user.email,
    userDisplayName: user.displayName,
    userID: new TextEncoder().encode(user.id),
    attestationType: "none",
    excludeCredentials: existing.map((k) => ({ id: k.credentialId, transports: (k.transports ?? undefined) as AuthenticatorTransport[] | undefined })),
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
  });
  const { token } = await createChallenge(db, { kind: "passkey_register", userId: user.id, challenge: options.challenge, expiresAt: new Date(now.getTime() + WEBAUTHN_TTL_MS) });
  return { token, options };
}

export async function passkeyRegisterVerify(
  db: Db, token: string | undefined | null, userId: string, response: RegistrationResponseJSON, rp: RelyingParty, now: Date, deviceLabel: string | null, deps: Deps = realDeps,
): Promise<{ ok: true; id: string } | Fail> {
  const ch = await findChallenge(db, token, "passkey_register", now);
  if (!ch || ch.userId !== userId || !ch.challenge) return fail("This setup has expired. Try again.");
  let v;
  try {
    v = await deps.verifyRegistration({ response, expectedChallenge: ch.challenge, expectedOrigin: rp.origin, expectedRPID: rp.rpID, requireUserVerification: true });
  } catch {
    return fail("Face ID could not be set up on this device.");
  }
  if (!v.verified || !v.registrationInfo) return fail("Face ID could not be set up on this device.");
  if (!(await consume(db, ch, now))) return fail("This setup has expired. Try again.");
  const cred = v.registrationInfo.credential;
  const [dupe] = await db.select({ id: userPasskeys.id }).from(userPasskeys).where(eq(userPasskeys.credentialId, cred.id)).limit(1);
  if (dupe) return fail("This device is already set up.");
  const row = await audited(db, { userId }).insert(userPasskeys, {
    userId,
    credentialId: cred.id,
    publicKey: isoBase64URL.fromBuffer(cred.publicKey),
    counter: cred.counter,
    transports: (response.response.transports ?? cred.transports ?? null) as string[] | null,
    deviceLabel,
  });
  return { ok: true, id: row.id };
}

/** Options for signing in with any passkey on the device (no username needed). */
export async function passkeyLoginOptions(db: Db, rp: RelyingParty, now: Date, next: string | null = null) {
  const options = await generateAuthenticationOptions({ rpID: rp.rpID, userVerification: "required", allowCredentials: [] });
  const { token } = await createChallenge(db, { kind: "passkey_login", challenge: options.challenge, next, expiresAt: new Date(now.getTime() + WEBAUTHN_TTL_MS) });
  return { token, options };
}

export async function passkeyLoginVerify(
  db: Db, token: string | undefined | null, response: AuthenticationResponseJSON, rp: RelyingParty, now: Date, deps: Deps = realDeps,
): Promise<{ ok: true; userId: string; next: string | null } | Fail> {
  const ch = await findChallenge(db, token, "passkey_login", now);
  if (!ch || !ch.challenge) return fail("That took too long. Try again.");
  const [key] = await db.select().from(userPasskeys).where(eq(userPasskeys.credentialId, response.id)).limit(1);
  if (!key || key.revokedAt) return fail("This passkey isn't set up for EVVora any more. Sign in with your password.");
  const [user] = await db.select().from(users).where(eq(users.id, key.userId)).limit(1);
  if (!user || !user.active) return fail("This login is turned off. Ask your administrator.");
  let v;
  try {
    v = await deps.verifyAuthentication({
      response,
      expectedChallenge: ch.challenge,
      expectedOrigin: rp.origin,
      expectedRPID: rp.rpID,
      requireUserVerification: true,
      credential: { id: key.credentialId, publicKey: isoBase64URL.toBuffer(key.publicKey), counter: key.counter, transports: (key.transports ?? undefined) as AuthenticatorTransport[] | undefined },
    });
  } catch {
    return fail("Face ID didn't match. Try again or use your password.");
  }
  if (!v.verified) return fail("Face ID didn't match. Try again or use your password.");
  const newCounter = v.authenticationInfo.newCounter;
  // A counter that steps back means a cloned key or a replay.
  if ((newCounter > 0 || key.counter > 0) && newCounter <= key.counter) return fail("This sign-in was already used. Try again.");
  if (!(await consume(db, ch, now))) return fail("That took too long. Try again.");
  await db.update(userPasskeys).set({ counter: newCounter, lastUsedAt: now, updatedAt: now }).where(eq(userPasskeys.id, key.id));
  return { ok: true, userId: user.id, next: ch.next };
}

export async function revokePasskey(db: Db, actorUserId: string, passkeyId: string, now: Date) {
  await audited(db, { userId: actorUserId }).update(userPasskeys, passkeyId, { revokedAt: now, revokedBy: actorUserId });
}

// ---------- the Login tab ----------

export async function securitySummary(db: Db, userId: string, now: Date) {
  const [[u], keys, trusted] = await Promise.all([
    db.select({ role: users.role, totpEnabledAt: users.totpEnabledAt, totpRecoveryHashes: users.totpRecoveryHashes }).from(users).where(eq(users.id, userId)).limit(1),
    activeKeys(db, userId),
    db.select().from(trustedDevices).where(and(eq(trustedDevices.userId, userId), isNull(trustedDevices.revokedAt), gt(trustedDevices.expiresAt, now))),
  ]);
  return {
    required: u ? mustUseTwoStep(u) : false,
    twoStepOn: !!u?.totpEnabledAt,
    twoStepSince: u?.totpEnabledAt?.toISOString() ?? null,
    recoveryLeft: u?.totpRecoveryHashes?.length ?? 0,
    passkeys: keys.map((k) => ({ id: k.id, label: k.deviceLabel, createdAt: k.createdAt.toISOString(), lastUsedAt: k.lastUsedAt?.toISOString() ?? null })),
    trusted: trusted.map((t) => ({ label: t.label, expiresAt: t.expiresAt.toISOString() })),
  };
}
export type SecuritySummary = Awaited<ReturnType<typeof securitySummary>>;

/** A short label for the device from its user agent ("iPhone", "Mac", "Windows"). Never stored beyond that. */
export function deviceLabelFrom(ua: string | null | undefined): string {
  const s = ua ?? "";
  if (/iPhone/.test(s)) return "iPhone";
  if (/iPad/.test(s)) return "iPad";
  if (/Android/.test(s)) return "Android phone";
  if (/Macintosh|Mac OS X/.test(s)) return "Mac";
  if (/Windows/.test(s)) return "Windows computer";
  return "This device";
}
