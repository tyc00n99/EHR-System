import "server-only";
import { randomBytes } from "node:crypto";
import { and, eq, or, sql } from "drizzle-orm";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { getDb, runAsSystem, runWithTenant, schema } from "@/db";
import { forgetSessionOrg } from "@/db/tenant";
import { audited } from "@/db/audited";
import { checkSessionToken } from "@/db/session-store";
import { sessionHoursFor } from "./session-policy";
import { type Ability, resolveAbilities } from "./abilities";
import { lockDurationMs } from "./lockout";
import { mayUseApp, SUSPENDED_MESSAGE, type OrganizationStatus } from "./platform/org-status";
import { verifyPassword } from "./password";
import { forgetTrustedDevices, isTrusted, startTwoStep, trustDevice, TRUST_DAYS, usesTwoStep } from "./staff-auth/service";

export const SESSION_COOKIE = "ehr_session";
/** A password (or Google) that was right and now waits for its two-step code. */
export const TWO_STEP_COOKIE = "ehr_2fa";
/** "Don't ask again on this computer for 30 days." */
export const TRUST_COOKIE = "ehr_trust";
/** Tells the browser to offer Face ID once after a password sign-in. Not secret; the offer itself needs a session. */
export const PASSKEY_OFFER_COOKIE = "ehr_pk_offer";

export type SignInResult = { ok: true; twoStep?: "verify" | "setup" } | { ok: false; message: string };
// Requested lengths. A session never outlives its role's limit (src/lib/session-policy.ts): 12 hours,
// with a 30-minute idle logoff for office logins and a 2-hour idle lock for caregivers.
const SESSION_HOURS = 12;
const SHIFT_SESSION_HOURS = 12;

/**
 * Whether this deployment asks for a password.
 *
 * Off by default so the hosted link opens straight into the app. Everyone then arrives as the
 * first admin, which means every record — PMI numbers, dates of birth, addresses, medications —
 * is readable by anyone holding the URL. That is fine for the sample data in the seed, and it is a
 * reportable breach the day a real client is entered, so set REQUIRE_LOGIN=1 in Vercel before
 * anyone real goes in. Signing in still works either way: /login stays reachable, which is how you
 * look at the app as a supervisor or a caregiver.
 */
export function loginRequired(): boolean {
  // Production always requires a login; the open-access fallback exists for local development only,
  // so a redeploy that forgets the flag can never expose records.
  return process.env.NODE_ENV === "production" || process.env.REQUIRE_LOGIN === "1";
}

// A hash to verify against when the email is unknown, so a wrong email costs the same time as a wrong password.
const DECOY_HASH = "scrypt$00000000000000000000000000000000$" + "0".repeat(128);

export type Role = (typeof schema.userRole.enumValues)[number];

export interface CurrentUser {
  id: string;
  email: string;
  role: Role;
  staffId: string | null;
  staffName: string | null;
  /** The agency this login belongs to. Every query in the request is scoped to it (src/db/tenant.ts). */
  organizationId: string;
  organizationName: string;
  /** The agency's billing status; "suspended" sends every page to /suspended. */
  organizationStatus?: OrganizationStatus;
  /** EVVora founder / platform staff: may open /admin/agencies. Never granted from agency Settings. */
  isPlatformAdmin?: boolean;
  /** What this role may do, from `src/lib/abilities.ts` defaults plus the agency's overrides (Settings → Roles). */
  abilities: Ability[];
}

/** The role's abilities for this request: the defaults, adjusted by any `role_abilities` rows. */
export const abilitiesFor = cache(async (role: Role, organizationId: string): Promise<Ability[]> => {
  if (role === "admin") return resolveAbilities("admin", []);
  const db = await getDb();
  const rows = await runWithTenant(organizationId, () =>
    db.select({ role: schema.roleAbilities.role, ability: schema.roleAbilities.ability, allowed: schema.roleAbilities.allowed }).from(schema.roleAbilities).where(and(eq(schema.roleAbilities.organizationId, organizationId), eq(schema.roleAbilities.role, role))),
  );
  return resolveAbilities(role, rows);
});

/** Why the last cookie in this request stopped working, so `requireUser` can say so on /login. */
const sessionEnd = cache((): { reason: "timeout" | "locked" | null } => ({ reason: null }));

/**
 * The user a real session cookie names, with no open-access fallback. Applies automatic logoff
 * (src/lib/session-policy.ts): an idle office session ends, an idle caregiver session locks, and an
 * active one has its activity time refreshed at most every two minutes.
 */
export const getSessionUser = cache(async (): Promise<CurrentUser | null> => {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const db = await getDb();
  const check = await checkSessionToken(db, token);
  if (!check.ok) {
    if (check.reason !== "missing") {
      forgetSessionOrg(token);
      sessionEnd().reason = check.reason === "locked" ? "locked" : "timeout";
    }
    return null;
  }
  const r = check.row;
  return {
    id: r.userId,
    email: r.email,
    role: r.role,
    staffId: r.staffId,
    staffName: r.firstName ? `${r.firstName} ${r.lastName}` : null,
    organizationId: r.organizationId,
    organizationName: r.organizationName,
    organizationStatus: r.organizationStatus,
    isPlatformAdmin: r.isPlatformAdmin,
    abilities: await abilitiesFor(r.role, r.organizationId),
  };
});

/** "timeout" or "locked" when this request's session just ended on its own; null otherwise. */
export async function sessionEndReason(): Promise<"timeout" | "locked" | null> {
  await getSessionUser();
  return sessionEnd().reason;
}

/** The account an open-access visitor arrives as: the first active admin on the org. */
const firstAdmin = cache(async (): Promise<CurrentUser | null> => {
  const db = await getDb();
  const rows = await db
    .select({ id: schema.users.id, email: schema.users.email, role: schema.users.role, staffId: schema.users.staffId, firstName: schema.staff.firstName, lastName: schema.staff.lastName, organizationId: schema.users.organizationId, organizationName: schema.organizations.name, organizationStatus: schema.organizations.status, isPlatformAdmin: schema.users.isPlatformAdmin })
    .from(schema.users)
    .innerJoin(schema.organizations, eq(schema.users.organizationId, schema.organizations.id))
    .leftJoin(schema.staff, eq(schema.users.staffId, schema.staff.id))
    .where(and(eq(schema.users.role, "admin"), eq(schema.users.active, true)))
    .orderBy(schema.users.createdAt)
    .limit(1);
  const r = rows[0];
  if (!r) return null;
  return { id: r.id, email: r.email, role: r.role, staffId: r.staffId, staffName: r.firstName ? `${r.firstName} ${r.lastName}` : null, organizationId: r.organizationId, organizationName: r.organizationName, organizationStatus: r.organizationStatus, isPlatformAdmin: r.isPlatformAdmin, abilities: await abilitiesFor(r.role, r.organizationId) };
});

/** Who this request counts as. Falls back to the admin when the login is turned off. */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const signedIn = await getSessionUser();
  if (signedIn) return signedIn;
  return loginRequired() ? null : await firstAdmin();
});

/**
 * Redirects to /login when signed out. Memoised per request (React cache), so the layout and the
 * page share one answer and never look the session up twice.
 */
export const requireUser = cache(async function requireUser(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) {
    const reason = sessionEnd().reason;
    redirect(reason ? `/login?reason=${reason}` : "/login");
  }
  if (!mayUseApp(user.organizationStatus, user.isPlatformAdmin)) redirect("/suspended");
  return user;
});

/** Redirects to /login when signed out, or home when the role lacks the ability (Settings → Roles decides). */
export async function requireAbility(ability: Ability): Promise<CurrentUser> {
  const user = await requireUser();
  if (!user.abilities.includes(ability)) redirect("/?denied=1");
  return user;
}

/** UI gating. Every ability comes from Settings → Roles; "clock" needs a caregiver record, whatever the role. */
export function can(user: CurrentUser, action: Ability | "clock"): boolean {
  if (action === "clock") return user.staffId !== null;
  return user.abilities.includes(action);
}

/**
 * Password sign-in by email or username. Both are matched case-insensitively; a username never
 * contains "@", so the two cannot collide. Lockout and the decoy hash are unchanged.
 */
export async function signIn(identifier: string, password: string, opts?: { keepLoggedIn?: boolean; next?: string | null }): Promise<SignInResult> {
  const db = await getDb();
  const key = identifier.trim().toLowerCase();
  // Logins are unique across every agency, so the lookup runs before we know which agency.
  const [user] = key
    ? await runAsSystem(() =>
        db
          .select()
          .from(schema.users)
          .where(or(eq(sql`lower(${schema.users.email})`, key), eq(sql`lower(${schema.users.username})`, key)))
          .limit(1),
      )
    : [];
  if (user) return runWithTenant(user.organizationId, () => checkPassword(user, password, opts));
  await verifyPassword(password, DECOY_HASH);
  return { ok: false, message: "Username or password is incorrect." };
}

async function checkPassword(user: typeof schema.users.$inferSelect, password: string, opts?: { keepLoggedIn?: boolean; next?: string | null }): Promise<SignInResult> {
  const db = await getDb();
  if (user?.lockedUntil && user.lockedUntil > new Date()) {
    const minutes = Math.max(1, Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60_000));
    return { ok: false, message: `Too many failed sign-ins. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.` };
  }
  const valid = (await verifyPassword(password, user.passwordHash ?? DECOY_HASH)) && user.active;
  if (!valid) {
    {
      const failures = user.failedLogins + 1;
      const lockMs = lockDurationMs(failures);
      await db.update(schema.users).set({ failedLogins: failures, lockedUntil: lockMs ? new Date(Date.now() + lockMs) : null }).where(eq(schema.users.id, user.id));
      if (lockMs) await audited(db, { userId: user.id }).event("login", user.id, "users", { locked: true, failures, minutes: lockMs / 60_000 });
    }
    return { ok: false, message: "Username or password is incorrect." };
  }
  if (user.failedLogins > 0 || user.lockedUntil) await db.update(schema.users).set({ failedLogins: 0, lockedUntil: null }).where(eq(schema.users.id, user.id));

  return afterFirstFactor(user, { keepLoggedIn: opts?.keepLoggedIn ?? true, method: "password", next: opts?.next ?? null });
}

/**
 * The password (or Google) was right. Admins and supervisors, and anyone who turned two-step on,
 * now owe a code, unless this computer is trusted; everyone else gets a session.
 */
async function afterFirstFactor(
  user: typeof schema.users.$inferSelect,
  o: { keepLoggedIn: boolean; method: string; next: string | null },
): Promise<SignInResult> {
  const db = await getDb();
  const jar = await cookies();
  const now = new Date();
  if (!(await loginMayEnter(user.id))) return { ok: false, message: SUSPENDED_MESSAGE };
  if (usesTwoStep(user)) {
    if (!(user.totpEnabledAt && (await isTrusted(db, user.id, jar.get(TRUST_COOKIE)?.value, now)))) {
      const { token } = await startTwoStep(db, { userId: user.id, keepLoggedIn: o.keepLoggedIn, method: o.method, next: o.next, now });
      jar.set(TWO_STEP_COOKIE, token, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 10 * 60 });
      return { ok: true, twoStep: user.totpEnabledAt ? "verify" : "setup" };
    }
  }
  await establishSession(user.id, { method: o.method, ...(o.keepLoggedIn ? {} : { keepLoggedIn: false }), ...(usesTwoStep(user) ? { twoStep: "trusted" } : {}) }, o.keepLoggedIn ? SESSION_HOURS : SHIFT_SESSION_HOURS);
  offerPasskey(jar);
  return { ok: true };
}

function offerPasskey(jar: Awaited<ReturnType<typeof cookies>>) {
  jar.set(PASSKEY_OFFER_COOKIE, "1", { httpOnly: false, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 10 * 60 });
}

/** The two-step code was right: start the session, and remember this computer when asked. */
export async function completeTwoStep(userId: string, o: { keepLoggedIn: boolean; method: string | null; trust: boolean; usedRecovery?: boolean; ua?: string | null }): Promise<void> {
  return runWithTenant(await organizationOfUser(userId), () => completeTwoStepIn(userId, o));
}

async function completeTwoStepIn(userId: string, o: { keepLoggedIn: boolean; method: string | null; trust: boolean; usedRecovery?: boolean; ua?: string | null }): Promise<void> {
  const db = await getDb();
  const jar = await cookies();
  jar.delete(TWO_STEP_COOKIE);
  if (o.trust) {
    const { token, expiresAt } = await trustDevice(db, userId, o.ua ? shortAgent(o.ua) : null, new Date());
    jar.set(TRUST_COOKIE, token, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", expires: expiresAt });
  }
  await establishSession(userId, { method: o.method ?? "password", twoStep: o.usedRecovery ? "recovery_code" : "app", ...(o.keepLoggedIn ? {} : { keepLoggedIn: false }) }, o.keepLoggedIn ? SESSION_HOURS : SHIFT_SESSION_HOURS);
  offerPasskey(jar);
}

/** Face ID / Touch ID proved the device and the person: no two-step code. */
export async function signInWithPasskey(userId: string): Promise<SignInResult> {
  if (!(await loginMayEnter(userId))) return { ok: false, message: SUSPENDED_MESSAGE };
  await establishSession(userId, { method: "passkey" });
  return { ok: true };
}

/** False when the login's agency is suspended (and the login is not EVVora platform staff). */
export async function loginMayEnter(userId: string): Promise<boolean> {
  const db = await getDb();
  const [r] = await runAsSystem(() =>
    db
      .select({ status: schema.organizations.status, isPlatformAdmin: schema.users.isPlatformAdmin })
      .from(schema.users)
      .innerJoin(schema.organizations, eq(schema.users.organizationId, schema.organizations.id))
      .where(eq(schema.users.id, userId))
      .limit(1),
  );
  return r ? mayUseApp(r.status, r.isPlatformAdmin) : false;
}

/** A login's agency, read as the system: for sign-in steps that start before anyone is signed in. */
export async function organizationOfUser(userId: string): Promise<string> {
  const db = await getDb();
  const [u] = await runAsSystem(() => db.select({ organizationId: schema.users.organizationId }).from(schema.users).where(eq(schema.users.id, userId)).limit(1));
  if (!u) throw new Error("Unknown login.");
  return u.organizationId;
}

/** "Chrome on Mac", never the full user agent. */
function shortAgent(ua: string): string {
  const browser = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /iPhone|iPad/.test(ua) ? "iPhone" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : "computer";
  return `${browser} on ${os}`;
}

/** Forget every trusted computer for this login (Login tab, or after a reset). */
export async function forgetTrusted(userId: string): Promise<void> {
  await forgetTrustedDevices(await getDb(), userId, new Date());
}

export { TRUST_DAYS };

/** Create a session row and set the cookie — the one place a login becomes a session. */
async function establishSession(userId: string, extra?: Record<string, unknown>, hours = SESSION_HOURS): Promise<void> {
  return runWithTenant(await organizationOfUser(userId), () => establishSessionIn(userId, extra, hours));
}

async function establishSessionIn(userId: string, extra?: Record<string, unknown>, hours = SESSION_HOURS): Promise<void> {
  const db = await getDb();
  const token = randomBytes(32).toString("base64url");
  const [u] = await db.select({ role: schema.users.role }).from(schema.users).where(eq(schema.users.id, userId)).limit(1);
  const limit = sessionHoursFor(u?.role ?? "admin");
  const expiresAt = new Date(Date.now() + Math.min(hours, limit) * 60 * 60 * 1000);
  await db.insert(schema.sessions).values({ id: token, userId, expiresAt });
  await audited(db, { userId }).event("login", userId, undefined, extra);

  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });
}

/**
 * Sign in on a verified email from an identity provider (Google / Microsoft). The provider proved
 * who they are; the email still has to belong to an existing **active** login, so accounts are
 * granted and revoked only on the staff record's Login tab. Password lockout does not apply here —
 * there is no password to guess.
 */
export async function signInWithProvider(email: string, provider: string): Promise<SignInResult> {
  const db = await getDb();
  const [user] = await runAsSystem(() =>
    db
      .select()
      .from(schema.users)
      .where(eq(schema.users.email, email.trim().toLowerCase()))
      .limit(1),
  );
  if (!user || !user.active) {
    return { ok: false, message: "No active login uses that email. Ask your administrator to put it on your staff record first." };
  }
  return runWithTenant(user.organizationId, async () => {
    if (user.failedLogins > 0 || user.lockedUntil) await db.update(schema.users).set({ failedLogins: 0, lockedUntil: null }).where(eq(schema.users.id, user.id));
    return afterFirstFactor(user, { keepLoggedIn: true, method: provider, next: null });
  });
}

export async function signOut(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) {
    forgetSessionOrg(token);
    const db = await getDb();
    const [s] = await db.select().from(schema.sessions).where(eq(schema.sessions.id, token)).limit(1);
    await db.delete(schema.sessions).where(eq(schema.sessions.id, token));
    if (s) await audited(db, { userId: s.userId }).event("logout", s.userId);
  }
  jar.delete(SESSION_COOKIE);
}
