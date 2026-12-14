import "server-only";
import { getDb, runWithTenant } from "@/db";
import { checkRate, RATE_RULES } from "@/lib/rate-limit";
import type { CurrentUser } from "@/lib/auth";
import { bearerToken, mobileUser } from "./session";

/**
 * Plumbing for `/api/mobile/*`. Every route but sign-in goes through `withCaregiver`: the bearer
 * token must name an active, unlocked caregiver session, and the handler then runs inside that
 * caregiver's agency (row-level security), so nothing it reads or writes can cross agencies.
 * Responses are never cached and errors carry no PHI and no stack.
 */

export const NO_STORE = { "cache-control": "no-store" } as const;

export function json(body: unknown, status = 200, headers?: Record<string, string>): Response {
  return Response.json(body, { status, headers: { ...NO_STORE, ...headers } });
}

export function problem(status: number, code: string, message: string, extra?: Record<string, unknown>, headers?: Record<string, string>): Response {
  return json({ error: { code, message, ...extra } }, status, headers);
}

export async function readBody(req: Request): Promise<unknown> {
  try { return await req.json(); } catch { return undefined; }
}

export async function withCaregiver(req: Request, fn: (user: CurrentUser & { staffId: string }) => Promise<Response>): Promise<Response> {
  try {
    const db = await getDb();
    const auth = await mobileUser(db, bearerToken(req));
    if (!auth.ok) return problem(auth.status, auth.code, auth.message);
    const limit = await checkRate(RATE_RULES.mobileUser, auth.user.id);
    if (!limit.ok) return problem(429, "RATE_LIMITED", "Too many requests. Try again in a moment.", { retryAfterSeconds: limit.retryAfterSec }, { "Retry-After": String(limit.retryAfterSec) });
    return await runWithTenant(auth.user.organizationId, () => fn(auth.user));
  } catch (e) {
    console.error("[mobile api] failed", e instanceof Error ? e.name : "unknown");
    return problem(500, "INTERNAL", "Something went wrong. Try again.");
  }
}
