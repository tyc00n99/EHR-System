import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq, or, sql } from "drizzle-orm";
import { z } from "zod";
import { runAsSystem, runWithTenant, schema, type Db } from "@/db";
import { audited } from "@/db/audited";
import { checkSessionToken } from "@/db/session-store";
import { abilitiesFor, type CurrentUser } from "@/lib/auth";
import { lockDurationMs } from "@/lib/lockout";
import { verifyPassword } from "@/lib/password";
import { mayUseApp, SUSPENDED_MESSAGE } from "@/lib/platform/org-status";
import { evaluateSession, sessionHoursFor } from "@/lib/session-policy";
import { findChallenge, startTwoStep, usesTwoStep, userFor, verifyTwoStep } from "@/lib/staff-auth/service";

/**
 * Sign-in for the native caregiver app (Dec 13, 2026). The app has no cookie jar: it keeps the
 * session token in the phone's secure store and sends it as `Authorization: Bearer`. The token is a
 * row in the same revocable `sessions` table the browser uses, so the HIPAA logoff rules apply
 * unchanged (12 h shift session, 2 h idle lock), and an admin who turns a login off ends it at once.
 *
 * Face ID quick re-unlock: at sign-in the server also hands the phone an unlock secret, kept in the
 * keychain behind biometrics (`requireAuthentication`), and stores only its SHA-256. When the shift
 * session idle-locks, Face ID releases the secret and `unlockMobileSession` lifts the lock. It never
 * extends the session past its 12 hours; after that the caregiver signs in with the password again.
 *
 * Every function takes the database handle and the clock so the tests drive them directly.
 */

const DECOY_HASH = "scrypt$00000000000000000000000000000000$" + "0".repeat(128);
const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const token = () => randomBytes(32).toString("base64url");

export const mobileLoginInput = z.union([
  z.object({ identifier: z.string().trim().min(1).max(200), password: z.string().min(1).max(200) }),
  z.object({ challenge: z.string().min(16).max(200), code: z.string().trim().min(6).max(20) }),
]);

export interface MobileProfile {
  userId: string;
  staffId: string;
  firstName: string;
  lastName: string;
  title: string;
  email: string;
  organizationName: string;
}

export type MobileLoginResult =
  | { ok: true; token: string; unlockSecret: string; expiresAt: string; profile: MobileProfile }
  | { ok: true; twoStep: true; challenge: string }
  | { ok: false; status: 400 | 401 | 403 | 423; message: string };

type User = typeof schema.users.$inferSelect;

async function findLogin(db: Db, identifier: string): Promise<User | undefined> {
  const key = identifier.trim().toLowerCase();
  // Logins are unique across agencies, so this one lookup runs before we know the agency.
  const [u] = await runAsSystem(() =>
    db.select().from(schema.users).where(or(eq(sql`lower(${schema.users.email})`, key), eq(sql`lower(${schema.users.username})`, key))).limit(1),
  );
  return u;
}

export async function mobileSignIn(db: Db, raw: unknown, now = new Date()): Promise<MobileLoginResult> {
  const parsed = mobileLoginInput.safeParse(raw);
  if (!parsed.success) return { ok: false, status: 400, message: "Enter your email and password." };
  const d = parsed.data;

  if ("challenge" in d) {
    // Second step: the 6-digit code from the authenticator app (or a recovery code).
    const ch = await runAsSystem(() => findChallenge(db, d.challenge, "mfa", now));
    if (!ch?.userId) return { ok: false, status: 401, message: "This sign-in has expired. Sign in again." };
    const orgOf = await runAsSystem(() => userFor(db, ch));
    if (!orgOf) return { ok: false, status: 401, message: "This sign-in has expired. Sign in again." };
    return runWithTenant(orgOf.organizationId, async () => {
      const r = await verifyTwoStep(db, ch, d.code, now);
      if (!r.ok) return { ok: false as const, status: 401 as const, message: r.message };
      return issue(db, r.user, now, { method: "password", twoStep: r.usedRecovery ? "recovery_code" : "app" });
    });
  }

  const user = await findLogin(db, d.identifier);
  if (!user) {
    await verifyPassword(d.password, DECOY_HASH);
    return { ok: false, status: 401, message: "Email or password is incorrect." };
  }
  return runWithTenant(user.organizationId, async () => {
    if (user.lockedUntil && user.lockedUntil > now) {
      const minutes = Math.max(1, Math.ceil((user.lockedUntil.getTime() - now.getTime()) / 60_000));
      return { ok: false as const, status: 423 as const, message: `Too many failed sign-ins. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.` };
    }
    const valid = (await verifyPassword(d.password, user.passwordHash ?? DECOY_HASH)) && user.active;
    if (!valid) {
      const failures = user.failedLogins + 1;
      const lockMs = lockDurationMs(failures);
      await db.update(schema.users).set({ failedLogins: failures, lockedUntil: lockMs ? new Date(now.getTime() + lockMs) : null }).where(eq(schema.users.id, user.id));
      if (lockMs) await audited(db, { userId: user.id }).event("login", user.id, "users", { locked: true, failures, minutes: lockMs / 60_000, app: "mobile" });
      return { ok: false as const, status: 401 as const, message: "Email or password is incorrect." };
    }
    if (user.failedLogins > 0 || user.lockedUntil) await db.update(schema.users).set({ failedLogins: 0, lockedUntil: null }).where(eq(schema.users.id, user.id));
    if (!user.staffId) return { ok: false as const, status: 403 as const, message: "This app is for caregivers. Your login has no staff record; use EVVora on the web." };
    if (usesTwoStep(user)) {
      if (!user.totpEnabledAt) return { ok: false as const, status: 403 as const, message: "Your login needs two-step verification. Set it up once on evvorahealth.com, then sign in here." };
      const { token: challenge } = await startTwoStep(db, { userId: user.id, keepLoggedIn: false, method: "password", next: null, now });
      return { ok: true as const, twoStep: true as const, challenge };
    }
    return issue(db, user, now, { method: "password" });
  });
}

/** Creates the shift session and its unlock secret. Runs inside the user's tenant scope. */
async function issue(db: Db, user: User, now: Date, extra: Record<string, unknown>): Promise<MobileLoginResult> {
  if (!user.staffId) return { ok: false, status: 403, message: "This app is for caregivers. Your login has no staff record; use EVVora on the web." };
  const [st] = await db.select().from(schema.staff).where(eq(schema.staff.id, user.staffId)).limit(1);
  const [org] = await db.select({ name: schema.organizations.name, status: schema.organizations.status }).from(schema.organizations).where(eq(schema.organizations.id, user.organizationId)).limit(1);
  if (!mayUseApp(org?.status ?? "active", user.isPlatformAdmin)) return { ok: false, status: 403, message: SUSPENDED_MESSAGE };
  if (!st || !st.active) return { ok: false, status: 403, message: "Your staff record is inactive. Ask your supervisor." };
  const id = token();
  const unlockSecret = token();
  const expiresAt = new Date(now.getTime() + sessionHoursFor(user.role) * 3_600_000);
  await db.insert(schema.sessions).values({ id, userId: user.id, expiresAt, createdAt: now, lastActivityAt: now, unlockSecretHash: sha(unlockSecret) });
  await audited(db, { userId: user.id }).event("login", user.id, undefined, { ...extra, app: "mobile" });
  return {
    ok: true,
    token: id,
    unlockSecret,
    expiresAt: expiresAt.toISOString(),
    profile: { userId: user.id, staffId: st.id, firstName: st.firstName, lastName: st.lastName, title: st.title, email: user.email, organizationName: org?.name ?? "" },
  };
}

export type MobileAuth =
  | { ok: true; user: CurrentUser & { staffId: string } }
  | { ok: false; status: 401 | 403 | 423; code: "SIGNED_OUT" | "LOCKED" | "NOT_CAREGIVER" | "SUSPENDED"; message: string };

export function bearerToken(req: Request): string | null {
  const auth = req.headers.get("authorization");
  if (!auth?.toLowerCase().startsWith("bearer ")) return null;
  const t = auth.slice(7).trim();
  return /^[A-Za-z0-9_-]{20,200}$/.test(t) ? t : null;
}

/** The caregiver a bearer token names. Same automatic-logoff rules as the browser. */
export async function mobileUser(db: Db, tok: string | null, now = new Date()): Promise<MobileAuth> {
  if (!tok) return { ok: false, status: 401, code: "SIGNED_OUT", message: "Sign in to continue." };
  const check = await runAsSystem(() => checkSessionToken(db, tok, { now }));
  if (!check.ok) {
    if (check.reason === "locked") return { ok: false, status: 423, code: "LOCKED", message: "Unlock with Face ID or sign in again." };
    return { ok: false, status: 401, code: "SIGNED_OUT", message: "Your shift session ended. Sign in again." };
  }
  const r = check.row;
  if (!mayUseApp(r.organizationStatus, r.isPlatformAdmin)) return { ok: false, status: 403, code: "SUSPENDED", message: SUSPENDED_MESSAGE };
  if (!r.staffId) return { ok: false, status: 403, code: "NOT_CAREGIVER", message: "This app is for caregivers." };
  return {
    ok: true,
    user: {
      id: r.userId, email: r.email, role: r.role, staffId: r.staffId,
      staffName: r.firstName ? `${r.firstName} ${r.lastName}` : null,
      organizationId: r.organizationId, organizationName: r.organizationName,
      abilities: await abilitiesFor(r.role, r.organizationId),
    },
  };
}

/** Face ID released the unlock secret: lift the idle lock, never past the session's 12 hours. */
export async function unlockMobileSession(db: Db, tok: string | null, secret: unknown, now = new Date()): Promise<{ ok: true } | { ok: false; status: 401; message: string }> {
  const bad = { ok: false as const, status: 401 as const, message: "Sign in again with your password." };
  if (!tok || typeof secret !== "string" || secret.length < 20 || secret.length > 200) return bad;
  return runAsSystem(async () => {
    const [s] = await db
      .select({ id: schema.sessions.id, userId: schema.sessions.userId, createdAt: schema.sessions.createdAt, lastActivityAt: schema.sessions.lastActivityAt, lockedAt: schema.sessions.lockedAt, expiresAt: schema.sessions.expiresAt, hash: schema.sessions.unlockSecretHash, role: schema.users.role, active: schema.users.active, org: schema.users.organizationId })
      .from(schema.sessions).innerJoin(schema.users, eq(schema.users.id, schema.sessions.userId))
      .where(eq(schema.sessions.id, tok)).limit(1);
    if (!s || !s.active || !s.hash) return bad;
    const a = Buffer.from(sha(secret), "hex"), b = Buffer.from(s.hash, "hex");
    if (a.length !== b.length || !timingSafeEqual(a, b)) return bad;
    // Face ID lifts the idle lock only; the absolute limit (12 hours from sign-in) still ends the session.
    const fresh = evaluateSession({ role: s.role, createdAt: s.createdAt, lastActivityAt: now, lockedAt: null, expiresAt: s.expiresAt }, now);
    if (fresh.state !== "active") {
      await db.delete(schema.sessions).where(eq(schema.sessions.id, tok));
      return bad;
    }
    await db.update(schema.sessions).set({ lockedAt: null, lastActivityAt: now }).where(eq(schema.sessions.id, tok));
    await runWithTenant(s.org, () => audited(db, { userId: s.userId }).event("login", s.userId, undefined, { method: "biometric_unlock", app: "mobile" }));
    return { ok: true as const };
  });
}

/** Ends the session and stops pushes to this phone. */
export async function mobileSignOut(db: Db, tok: string | null, expoPushToken?: unknown): Promise<void> {
  if (!tok) return;
  await runAsSystem(async () => {
    const [s] = await db.select({ userId: schema.sessions.userId, org: schema.users.organizationId }).from(schema.sessions).innerJoin(schema.users, eq(schema.users.id, schema.sessions.userId)).where(eq(schema.sessions.id, tok)).limit(1);
    await db.delete(schema.sessions).where(eq(schema.sessions.id, tok));
    if (!s) return;
    if (typeof expoPushToken === "string") await db.update(schema.devicePushTokens).set({ active: false, updatedAt: new Date() }).where(and(eq(schema.devicePushTokens.expoPushToken, expoPushToken), eq(schema.devicePushTokens.userId, s.userId)));
    await runWithTenant(s.org, () => audited(db, { userId: s.userId }).event("logout", s.userId, undefined, { app: "mobile" }));
  });
}
