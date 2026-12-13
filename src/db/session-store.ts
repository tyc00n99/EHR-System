/**
 * Reads a session token and applies the automatic-logoff rules (src/lib/session-policy.ts):
 * an idle office session is deleted, an idle caregiver session is locked, an active one has its
 * `last_activity_at` refreshed (at most every two minutes unless `touch: "always"`).
 *
 * Shared by the cookie sign-in (`getSessionUser`) and the EVV API's bearer tokens, so the phone app
 * and the browser follow one rule. Takes the database handle: the caller decides the tenant scope.
 */
import { and, eq } from "drizzle-orm";
import type { Db } from "./index";
import * as schema from "./schema";
import { auditLog } from "./schema";
import { evaluateSession, shouldTouch, type SessionState } from "@/lib/session-policy";

export interface SessionRow {
  userId: string;
  email: string;
  role: (typeof schema.userRole.enumValues)[number];
  staffId: string | null;
  firstName: string | null;
  lastName: string | null;
  organizationId: string;
  organizationName: string;
  organizationStatus: (typeof schema.organizationStatus.enumValues)[number];
  isPlatformAdmin: boolean;
}

export type SessionCheck =
  | { ok: true; row: SessionRow; state: Extract<SessionState, { state: "active" }> }
  | { ok: false; reason: "missing" | "timeout" | "absolute" | "locked" };

export async function checkSessionToken(db: Db, token: string, opts: { now?: Date; touch?: "throttled" | "always" | "never" } = {}): Promise<SessionCheck> {
  const now = opts.now ?? new Date();
  const [r] = await db
    .select({
      userId: schema.users.id,
      email: schema.users.email,
      role: schema.users.role,
      staffId: schema.users.staffId,
      firstName: schema.staff.firstName,
      lastName: schema.staff.lastName,
      organizationId: schema.users.organizationId,
      organizationName: schema.organizations.name,
      organizationStatus: schema.organizations.status,
      isPlatformAdmin: schema.users.isPlatformAdmin,
      createdAt: schema.sessions.createdAt,
      lastActivityAt: schema.sessions.lastActivityAt,
      lockedAt: schema.sessions.lockedAt,
      expiresAt: schema.sessions.expiresAt,
    })
    .from(schema.sessions)
    .innerJoin(schema.users, eq(schema.sessions.userId, schema.users.id))
    .innerJoin(schema.organizations, eq(schema.users.organizationId, schema.organizations.id))
    .leftJoin(schema.staff, eq(schema.users.staffId, schema.staff.id))
    .where(and(eq(schema.sessions.id, token), eq(schema.users.active, true)))
    .limit(1);
  if (!r) return { ok: false, reason: "missing" };

  const state = evaluateSession({ role: r.role, createdAt: r.createdAt, lastActivityAt: r.lastActivityAt, lockedAt: r.lockedAt, expiresAt: r.expiresAt }, now);
  const row: SessionRow = { userId: r.userId, email: r.email, role: r.role, staffId: r.staffId, firstName: r.firstName, lastName: r.lastName, organizationId: r.organizationId, organizationName: r.organizationName, organizationStatus: r.organizationStatus, isPlatformAdmin: r.isPlatformAdmin };

  if (state.state === "expired") {
    await db.delete(schema.sessions).where(eq(schema.sessions.id, token));
    await db.insert(auditLog).values({ actorUserId: r.userId, organizationId: r.organizationId, action: "logout", tableName: "users", recordId: r.userId, after: { automatic: true, reason: state.reason } });
    return { ok: false, reason: state.reason };
  }
  if (state.state === "locked") {
    if (!r.lockedAt) {
      await db.update(schema.sessions).set({ lockedAt: now }).where(eq(schema.sessions.id, token));
      await db.insert(auditLog).values({ actorUserId: r.userId, organizationId: r.organizationId, action: "logout", tableName: "users", recordId: r.userId, after: { automatic: true, reason: "idle_lock" } });
    }
    return { ok: false, reason: "locked" };
  }
  const touch = opts.touch ?? "throttled";
  if (touch === "always" || (touch === "throttled" && shouldTouch(r.lastActivityAt, now))) {
    await db.update(schema.sessions).set({ lastActivityAt: now }).where(eq(schema.sessions.id, token));
  }
  return { ok: true, row, state };
}
