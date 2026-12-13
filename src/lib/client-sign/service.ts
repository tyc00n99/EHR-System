/**
 * Client signing with a passkey (Face ID / Touch ID on the client's own phone).
 *
 * Two kinds of link, one table (`client_sign_challenges`):
 *  - "register": staff create it from the client record; the client opens it on their phone and
 *    sets up a passkey. Ten minutes, single use.
 *  - "sign_visit": the caregiver creates it for one completed note; it carries the note's hash.
 *    Five minutes, single use. A client without a passkey may set one up from it, but only after
 *    entering their private signing code, so a caregiver cannot enrol their own face for a client.
 *
 * The link carries a random token; only its SHA-256 is stored. The WebAuthn challenge is kept on
 * the row with a kind prefix ("reg:", "reg-pin:", "auth:") so a challenge issued for one ceremony
 * can never be replayed into another.
 *
 * Every function takes the database and the time, so the tests drive it directly. The WebAuthn
 * verifiers are injectable for the same reason; the routes use the real ones.
 */
import { signatureStyleOf, type SignatureStyle } from "@/lib/signature-styles";
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { isoBase64URL } from "@simplewebauthn/server/helpers";
import type { Db } from "@/db";
import { audited } from "@/db/audited";
import { clientPasskeys, clientSignChallenges, organizations, people, staff, visits } from "@/db/schema";
import { labelForCode } from "@/lib/hcpcs";
import { verifyPassword } from "@/lib/password";
import { ENROLL_TTL_MS, MAX_PIN_ATTEMPTS, SIGN_TTL_MS, type RelyingParty } from "./config";
import { noteHash } from "./note-hash";

export type Fail = { ok: false; status: number; message: string };
const fail = (status: number, message: string): Fail => ({ ok: false, status, message });

/** Thrown inside a transaction to roll it back and answer with a failure. */
class Abort extends Error {
  constructor(readonly result: Fail) { super(result.message); }
}

async function inTx<T>(db: Db, fn: (tx: Db) => Promise<T>): Promise<T | Fail> {
  try {
    return await db.transaction(async (tx) => fn(tx as unknown as Db));
  } catch (e) {
    if (e instanceof Abort) return e.result;
    throw e;
  }
}

type Link = typeof clientSignChallenges.$inferSelect;
type Visit = typeof visits.$inferSelect;

export interface Deps {
  verifyRegistration: typeof verifyRegistrationResponse;
  verifyAuthentication: typeof verifyAuthenticationResponse;
}
const realDeps: Deps = { verifyRegistration: verifyRegistrationResponse, verifyAuthentication: verifyAuthenticationResponse };

// ---------- tokens ----------

export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function newToken() {
  const token = randomBytes(32).toString("base64url");
  return { token, tokenHash: hashToken(token) };
}

const isToken = (t: string) => /^[A-Za-z0-9_-]{40,64}$/.test(t);

/** A live link: exists, not used, not expired. Says which in plain words when not. */
export async function findLink(db: Db, token: string, purpose: "register" | "sign_visit" | null, now: Date): Promise<{ ok: true; link: Link } | Fail> {
  if (!isToken(token)) return fail(404, "This link is not valid.");
  const [link] = await db.select().from(clientSignChallenges).where(eq(clientSignChallenges.tokenHash, hashToken(token))).limit(1);
  if (!link || (purpose && link.purpose !== purpose)) return fail(404, "This link is not valid.");
  if (link.usedAt) return fail(410, "This link has already been used.");
  if (link.expiresAt.getTime() <= now.getTime()) return fail(410, "This link has expired. Ask for a new one.");
  return { ok: true, link };
}

/** Marks a link used, only if nobody else did first. False when it lost the race or expired. */
async function consume(tx: Db, link: Link, now: Date): Promise<boolean> {
  const rows = await tx
    .update(clientSignChallenges)
    .set({ usedAt: now, updatedAt: now })
    .where(and(eq(clientSignChallenges.id, link.id), isNull(clientSignChallenges.usedAt), gt(clientSignChallenges.expiresAt, now)))
    .returning({ id: clientSignChallenges.id });
  return rows.length === 1;
}

async function setChallenge(db: Db, linkId: string, kind: "reg" | "reg-pin" | "auth", challenge: string, now: Date) {
  await db.update(clientSignChallenges).set({ challenge: `${kind}:${challenge}`, updatedAt: now }).where(eq(clientSignChallenges.id, linkId));
}

function challengeOf(link: Link, kind: "reg" | "reg-pin" | "auth"): string | null {
  const prefix = `${kind}:`;
  return link.challenge.startsWith(prefix) ? link.challenge.slice(prefix.length) : null;
}

// ---------- shared lookups ----------

async function activePasskeys(db: Db, orgId: string, personId: string) {
  return db
    .select()
    .from(clientPasskeys)
    .where(and(eq(clientPasskeys.orgId, orgId), eq(clientPasskeys.personId, personId), isNull(clientPasskeys.revokedAt)));
}

export async function hasActivePasskey(db: Db, orgId: string, personId: string): Promise<boolean> {
  return (await activePasskeys(db, orgId, personId)).length > 0;
}

async function personAndOrg(db: Db, orgId: string, personId: string) {
  const [[person], [org]] = await Promise.all([
    db.select({ firstName: people.firstName, preferredName: people.preferredName, lastName: people.lastName, signatureCodeHash: people.signatureCodeHash, signatureStyle: people.signatureStyle }).from(people).where(eq(people.id, personId)).limit(1),
    db.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, orgId)).limit(1),
  ]);
  return { person, agencyName: org?.name ?? "your agency" };
}

/** What can be signed: a completed note, not yet signed by the client, not voided or locked. */
function signable(v: Visit | undefined): Fail | null {
  if (!v) return fail(404, "Note not found.");
  if (v.status !== "completed" || !v.clockOutAt) return fail(409, "The visit has to be clocked out before the client signs.");
  if (v.clientSignedAt) return fail(409, "The client has already signed this note.");
  if (v.lockedAt) return fail(409, "This note is locked for billing. Changes go through an addendum.");
  return null;
}

// ---------- enrollment ----------

export async function createEnrollLink(db: Db, o: { orgId: string; personId: string; actorUserId: string; now: Date }) {
  const { token, tokenHash } = newToken();
  const expiresAt = new Date(o.now.getTime() + ENROLL_TTL_MS);
  await db.insert(clientSignChallenges).values({
    orgId: o.orgId, personId: o.personId, purpose: "register", tokenHash, challenge: "none:", createdBy: o.actorUserId, expiresAt, createdAt: o.now, updatedAt: o.now,
  });
  return { token, expiresAt };
}

export interface RegistrationStart {
  ok: true;
  options: PublicKeyCredentialCreationOptionsJSON;
  firstName: string;
  agencyName: string;
}

/**
 * Registration options for a link. A register link needs nothing else. A signing link needs the
 * client's private code first (`pin`); wrong codes count against the link.
 */
export async function registrationOptions(db: Db, token: string, rp: RelyingParty, now: Date, pin?: string | null): Promise<RegistrationStart | Fail> {
  const found = await findLink(db, token, null, now);
  if (!found.ok) return found;
  const link = found.link;
  const { person, agencyName } = await personAndOrg(db, link.orgId, link.personId);
  if (!person) return fail(404, "This link is not valid.");

  let kind: "reg" | "reg-pin" = "reg";
  if (link.purpose === "sign_visit") {
    if (link.attempts >= MAX_PIN_ATTEMPTS) return fail(429, "Too many wrong codes. Ask the caregiver for a new link.");
    if (!person.signatureCodeHash) return fail(409, "You do not have a signing code yet. Ask the agency to set one up.");
    if (!pin || !/^\d{6}$/.test(pin) || !(await verifyPassword(pin, person.signatureCodeHash))) {
      await db.update(clientSignChallenges).set({ attempts: link.attempts + 1, updatedAt: now }).where(eq(clientSignChallenges.id, link.id));
      return fail(403, "That code is not correct.");
    }
    kind = "reg-pin";
  }

  const existing = await activePasskeys(db, link.orgId, link.personId);
  const firstName = person.preferredName || person.firstName;
  const options = await generateRegistrationOptions({
    rpName: rp.rpName,
    rpID: rp.rpID,
    // The user handle is the person's id, so every device this client enrols belongs to one account.
    userID: new TextEncoder().encode(link.personId),
    userName: `${firstName} ${person.lastName.charAt(0)}. (${agencyName})`,
    userDisplayName: firstName,
    attestationType: "none",
    excludeCredentials: existing.map((p) => ({ id: p.credentialId, transports: (p.transports ?? undefined) as AuthenticatorTransport[] | undefined })),
    authenticatorSelection: { authenticatorAttachment: "platform", residentKey: "preferred", userVerification: "required" },
  });
  await setChallenge(db, link.id, kind, options.challenge, now);
  return { ok: true, options, firstName, agencyName };
}

/** Checks the phone's answer and stores the passkey. */
export async function verifyRegistration(
  db: Db,
  token: string,
  response: RegistrationResponseJSON,
  rp: RelyingParty,
  now: Date,
  o: { deviceLabel?: string | null } = {},
  deps: Deps = realDeps,
): Promise<{ ok: true; passkeyId: string } | Fail> {
  const found = await findLink(db, token, null, now);
  if (!found.ok) return found;
  const link = found.link;
  const expectedChallenge = challengeOf(link, link.purpose === "sign_visit" ? "reg-pin" : "reg");
  if (!expectedChallenge) return fail(409, "Start the setup again.");

  let verified;
  try {
    verified = await deps.verifyRegistration({ response, expectedChallenge, expectedOrigin: rp.origin, expectedRPID: rp.rpID, requireUserVerification: true });
  } catch {
    return fail(400, "Your phone's answer could not be verified. Try again.");
  }
  if (!verified.verified) return fail(400, "Your phone's answer could not be verified. Try again.");
  const cred = verified.registrationInfo.credential;
  const publicKey = isoBase64URL.fromBuffer(cred.publicKey);

  return inTx(db, async (tx) => {
    const [dupe] = await tx.select({ id: clientPasskeys.id }).from(clientPasskeys).where(eq(clientPasskeys.credentialId, cred.id)).limit(1);
    if (dupe) throw new Abort(fail(409, "This phone is already set up."));
    if (link.purpose === "register") {
      if (!(await consume(tx, link, now))) throw new Abort(fail(410, "This link has already been used."));
    } else {
      // A signing link stays live for the signature itself; only this challenge is spent.
      await tx.update(clientSignChallenges).set({ challenge: "none:", updatedAt: now }).where(eq(clientSignChallenges.id, link.id));
    }
    const row = await audited(tx, { userId: link.createdBy, organizationId: link.orgId }).insert(clientPasskeys, {
      orgId: link.orgId,
      personId: link.personId,
      credentialId: cred.id,
      publicKey,
      counter: cred.counter,
      transports: cred.transports ?? null,
      deviceLabel: o.deviceLabel?.trim().slice(0, 60) || null,
      createdBy: link.createdBy,
      createdAt: now,
      updatedAt: now,
    });
    return { ok: true as const, passkeyId: row.id };
  });
}

export async function revokePasskey(db: Db, o: { orgId: string; personId: string; passkeyId: string; actorUserId: string; now: Date }): Promise<{ ok: true } | Fail> {
  const [row] = await db.select().from(clientPasskeys).where(eq(clientPasskeys.id, o.passkeyId)).limit(1);
  if (!row || row.orgId !== o.orgId || row.personId !== o.personId) return fail(404, "Passkey not found.");
  if (row.revokedAt) return { ok: true };
  await audited(db, { userId: o.actorUserId, organizationId: o.orgId }).update(clientPasskeys, row.id, { revokedAt: o.now, revokedBy: o.actorUserId });
  return { ok: true };
}

// ---------- signing a note ----------

export async function createSignRequest(db: Db, o: { orgId: string; visitId: string; actorUserId: string; now: Date }) {
  const [v] = await db.select().from(visits).where(eq(visits.id, o.visitId)).limit(1);
  const bad = signable(v);
  if (bad) return bad;
  // One live link per note: a fresh request retires the earlier ones.
  await db
    .update(clientSignChallenges)
    .set({ expiresAt: o.now, updatedAt: o.now })
    .where(and(eq(clientSignChallenges.visitId, v.id), isNull(clientSignChallenges.usedAt), gt(clientSignChallenges.expiresAt, o.now)));
  const { token, tokenHash } = newToken();
  const expiresAt = new Date(o.now.getTime() + SIGN_TTL_MS);
  await db.insert(clientSignChallenges).values({
    orgId: o.orgId, personId: v.personId, visitId: v.id, purpose: "sign_visit", tokenHash, challenge: "none:", noteHash: noteHash(v), createdBy: o.actorUserId, expiresAt, createdAt: o.now, updatedAt: o.now,
  });
  return { ok: true as const, token, expiresAt, personId: v.personId, hasPasskey: await hasActivePasskey(db, o.orgId, v.personId) };
}

export interface NoteSummary {
  firstName: string;
  agencyName: string;
  date: string;
  start: string;
  stop: string;
  hours: string;
  service: string;
  caregiver: string;
  narrative: string;
  /** The client's legal name as it is stamped on the signed note, and their current handwritten style. */
  fullName: string;
  signatureStyle: SignatureStyle;
  /** The record number the printed note carries (VST- and the first eight of the visit id). */
  record: string;
}

const TZ = "America/Chicago";
const fmtDay = (d: Date) => new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "long", month: "long", day: "numeric", year: "numeric" }).format(d);
const fmtTime = (d: Date) => new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit", hour12: true }).format(d);

async function summarise(db: Db, v: Visit, firstName: string, agencyName: string, who: { fullName: string; signatureStyle: string | null }): Promise<NoteSummary> {
  const [cg] = await db.select({ firstName: staff.firstName, lastName: staff.lastName }).from(staff).where(eq(staff.id, v.staffId)).limit(1);
  const ms = v.clockOutAt!.getTime() - v.clockInAt.getTime();
  return {
    firstName,
    agencyName,
    date: fmtDay(v.clockInAt),
    start: fmtTime(v.clockInAt),
    stop: fmtTime(v.clockOutAt!),
    hours: `${(Math.round((ms / 3_600_000) * 100) / 100).toFixed(2)} hours`,
    service: labelForCode(v.serviceCode, v.modifiers),
    caregiver: cg ? `${cg.firstName} ${cg.lastName}` : "Your caregiver",
    narrative: v.shiftNote ?? "",
    fullName: who.fullName,
    signatureStyle: signatureStyleOf(who.signatureStyle),
    record: `VST-${v.id.replace(/-/g, "").slice(0, 8).toUpperCase()}`,
  };
}

/** Loads a signing link and the note behind it, refusing if the note changed since it was sent. */
async function signContext(db: Db, token: string, now: Date) {
  const found = await findLink(db, token, "sign_visit", now);
  if (!found.ok) return found;
  const link = found.link;
  const [v] = await db.select().from(visits).where(eq(visits.id, link.visitId!)).limit(1);
  const bad = signable(v);
  if (bad) return bad;
  if (noteHash(v) !== link.noteHash) return fail(409, "The note changed after this link was made. Ask the caregiver for a new one.");
  return { ok: true as const, link, visit: v };
}

export type AuthStart =
  | { ok: true; needsEnrollment: false; options: PublicKeyCredentialRequestOptionsJSON; summary: NoteSummary }
  | { ok: true; needsEnrollment: true; summary: NoteSummary; hasCode: boolean };

export async function authenticationOptions(db: Db, token: string, rp: RelyingParty, now: Date): Promise<AuthStart | Fail> {
  const ctx = await signContext(db, token, now);
  if (!ctx.ok) return ctx;
  const { person, agencyName } = await personAndOrg(db, ctx.link.orgId, ctx.link.personId);
  if (!person) return fail(404, "This link is not valid.");
  const summary = await summarise(db, ctx.visit, person.preferredName || person.firstName, agencyName, { fullName: `${person.firstName} ${person.lastName}`, signatureStyle: person.signatureStyle });
  const keys = await activePasskeys(db, ctx.link.orgId, ctx.link.personId);
  if (keys.length === 0) {
    // Marks the link as opened for the caregiver's screen. "seen:" matches no ceremony prefix, so it
    // can never be accepted as a challenge.
    if (ctx.link.challenge === "none:") await db.update(clientSignChallenges).set({ challenge: "seen:", updatedAt: now }).where(eq(clientSignChallenges.id, ctx.link.id));
    return { ok: true, needsEnrollment: true, summary, hasCode: Boolean(person.signatureCodeHash) };
  }
  const options = await generateAuthenticationOptions({
    rpID: rp.rpID,
    allowCredentials: keys.map((k) => ({ id: k.credentialId, transports: (k.transports ?? undefined) as AuthenticatorTransport[] | undefined })),
    userVerification: "required",
  });
  await setChallenge(db, ctx.link.id, "auth", options.challenge, now);
  return { ok: true, needsEnrollment: false, options, summary };
}

/** Verifies the client's Face ID signature and signs the note, all or nothing. */
export async function verifySignature(
  db: Db,
  token: string,
  response: AuthenticationResponseJSON,
  rp: RelyingParty,
  now: Date,
  deps: Deps = realDeps,
  /** The handwritten style the client picked on the signing page; saved as their preference and frozen onto the note. */
  style?: SignatureStyle | null,
): Promise<{ ok: true; visitId: string } | Fail> {
  const ctx = await signContext(db, token, now);
  if (!ctx.ok) return ctx;
  const { link } = ctx;
  const expectedChallenge = challengeOf(link, "auth");
  if (!expectedChallenge) return fail(409, "Start the signature again.");
  const keys = await activePasskeys(db, link.orgId, link.personId);
  const key = keys.find((k) => k.credentialId === response?.id);
  if (!key) return fail(403, "This phone is not set up to sign for this client.");

  let verified;
  try {
    verified = await deps.verifyAuthentication({
      response,
      expectedChallenge,
      expectedOrigin: rp.origin,
      expectedRPID: rp.rpID,
      requireUserVerification: true,
      credential: { id: key.credentialId, publicKey: isoBase64URL.toBuffer(key.publicKey), counter: key.counter, transports: (key.transports ?? undefined) as AuthenticatorTransport[] | undefined },
    });
  } catch {
    return fail(400, "Face ID could not be verified. Try again.");
  }
  if (!verified.verified) return fail(400, "Face ID could not be verified. Try again.");
  const newCounter = verified.authenticationInfo.newCounter;
  // Authenticators that keep a counter must move it forward; a step back means a cloned key or replay.
  if ((newCounter > 0 || key.counter > 0) && newCounter <= key.counter) return fail(403, "This sign-in was already used.");

  return inTx(db, async (tx) => {
    const [current] = await tx.select().from(visits).where(eq(visits.id, ctx.visit.id)).limit(1);
    const bad = signable(current);
    if (bad) throw new Abort(bad);
    const hash = noteHash(current);
    if (hash !== link.noteHash) throw new Abort(fail(409, "The note changed after this link was made. Ask the caregiver for a new one."));
    if (!(await consume(tx, link, now))) throw new Abort(fail(410, "This link has already been used."));
    const moved = await tx
      .update(clientPasskeys)
      .set({ counter: newCounter, lastUsedAt: now, updatedAt: now })
      .where(and(eq(clientPasskeys.id, key.id), eq(clientPasskeys.counter, key.counter), isNull(clientPasskeys.revokedAt)))
      .returning({ id: clientPasskeys.id });
    if (moved.length !== 1) throw new Abort(fail(409, "Try again."));
    const [who] = await tx.select({ style: people.signatureStyle }).from(people).where(eq(people.id, current.personId)).limit(1);
    const chosen = signatureStyleOf(style, who?.style);
    if (style && who && who.style !== style) await audited(tx, { userId: null, organizationId: link.orgId }).update(people, current.personId, { signatureStyle: style });
    await audited(tx, { userId: null, organizationId: link.orgId }).update(visits, current.id, {
      clientSignedAt: now,
      clientSignatureStyle: chosen,
      clientUnsignedReason: null,
      clientSignMethod: "passkey_biometric",
      clientSignCredentialId: key.credentialId,
      clientSignedNoteHash: hash,
    });
    return { ok: true as const, visitId: current.id };
  });
}

export const SIGN_METHOD_LABEL: Record<string, string> = {
  passkey_biometric: "Face ID on their phone",
  pin: "private signing code",
  sms_link: "texted link",
  unable: "unable to sign",
};
