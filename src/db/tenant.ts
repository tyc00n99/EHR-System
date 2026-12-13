/**
 * Tenant scope: which agency a query runs for.
 *
 * EVVora is one database shared by many agencies. Every agency-owned table carries
 * `organization_id` (migration 0062) and Postgres row-level security (migration 0063) keeps the
 * role `evvora_app` inside one organisation. This module decides, for each query, which
 * organisation that is, and `src/db/index.ts` applies it: a tenant-scoped query runs in a
 * transaction that first does
 *
 *   SELECT set_config('app.current_org_id', <org>, true), set_config('role', 'evvora_app', true)
 *
 * so the database itself refuses rows from any other agency, whatever the query says.
 *
 * Where the scope comes from, in order:
 *  1. `runWithTenant(orgId, fn)` / `runAsSystem(fn)`: explicit, for crons (one pass per agency),
 *     scripts, tests and the sign-in paths that must look a user up before they know the agency.
 *  2. Inside a Next.js request: the `ehr_session` cookie's user's organisation (looked up once and
 *     remembered for a minute per session token).
 *  3. Otherwise (no session: the public site, sign-in pages, signing links, webhooks; or outside a
 *     request: scripts, migrations): the system scope, which runs as the database owner and is not
 *     bound by row-level security. Those paths authorise by their own token, as they always have.
 *
 * Kill switch: TENANT_RLS=off stops the role switch (no migration needed). The organisation is
 * still set, so new rows keep landing in the right agency.
 */
import { AsyncLocalStorage } from "node:async_hooks";

export type TenantScope = { kind: "tenant"; orgId: string } | { kind: "system" };

const g = globalThis as unknown as {
  __evvoraTenantAls?: AsyncLocalStorage<TenantScope>;
  __evvoraSessionOrg?: Map<string, { orgId: string | null; at: number }>;
};
const als = (g.__evvoraTenantAls ??= new AsyncLocalStorage<TenantScope>());
const sessionOrg = (g.__evvoraSessionOrg ??= new Map());
const SESSION_ORG_TTL_MS = 60_000;
export const SESSION_COOKIE_NAME = "ehr_session";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Drizzle query builders are lazy thenables: `() => db.select()…` returns a builder that only runs
 * when awaited, which would be after the scope has ended. Start it inside the scope instead.
 */
function runIn<T>(scope: TenantScope, fn: () => T): T {
  return als.run(scope, () => {
    const out = fn();
    if (out && typeof out === "object" && !(out instanceof Promise) && typeof (out as { then?: unknown }).then === "function") {
      return (out as unknown as PromiseLike<unknown>).then((v) => v) as unknown as T;
    }
    return out;
  });
}

/** Run `fn` with every query scoped to one agency. */
export function runWithTenant<T>(orgId: string, fn: () => T): T {
  if (!UUID.test(orgId)) throw new Error("runWithTenant needs an organization id.");
  return runIn({ kind: "tenant", orgId }, fn);
}

/** Run `fn` as the system: the owner role, not bound by row-level security. Keep these short and explicit. */
export function runAsSystem<T>(fn: () => T): T {
  return runIn({ kind: "system" }, fn);
}

/** The explicit scope, if one was set with runWithTenant / runAsSystem. */
export function explicitScope(): TenantScope | undefined {
  return als.getStore();
}

/** Whether tenant queries switch to the RLS-bound role. TENANT_RLS=off is the runtime kill switch. */
export function rlsEnforced(): boolean {
  return process.env.TENANT_RLS?.trim().toLowerCase() !== "off";
}

/** The statement that opens a tenant transaction, or null for the system scope. */
export function scopeStatement(scope: TenantScope): { text: string; params: string[] } | null {
  if (scope.kind !== "tenant") return null;
  return {
    text: rlsEnforced()
      ? "select set_config('app.current_org_id', $1, true), set_config('role', 'evvora_app', true)"
      : "select set_config('app.current_org_id', $1, true)",
    params: [scope.orgId],
  };
}

/** A raw query run as the owner. Supplied by `src/db/index.ts` so this module needs no driver. */
export type SystemQuery = (text: string, params: unknown[]) => Promise<Record<string, unknown>[]>;

function openAccessDev(): boolean {
  return process.env.NODE_ENV !== "production" && process.env.REQUIRE_LOGIN !== "1";
}

/** The scope a Next.js request implies, or null when this is not a request (scripts, tests). */
async function requestScope(system: SystemQuery): Promise<TenantScope | null> {
  let token: string | undefined;
  try {
    const { cookies, headers } = await import("next/headers");
    token = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
    if (!token) {
      // The caregiver app and the EVV API send the same session token as a bearer header.
      const auth = (await headers()).get("authorization");
      if (auth?.toLowerCase().startsWith("bearer ")) token = auth.slice(7).trim() || undefined;
    }
  } catch {
    return null; // not inside a request
  }
  if (!token) {
    if (!openAccessDev()) return { kind: "system" };
    // Local development with the login off arrives as the first admin; scope to that agency.
    const rows = await system(
      `select u.organization_id from users u where u.role = 'admin' and u.active = true order by u.created_at limit 1`,
      [],
    );
    const org = rows[0]?.organization_id as string | undefined;
    return org ? { kind: "tenant", orgId: org } : { kind: "system" };
  }
  const hit = sessionOrg.get(token);
  if (hit && Date.now() - hit.at < SESSION_ORG_TTL_MS) return hit.orgId ? { kind: "tenant", orgId: hit.orgId } : { kind: "system" };
  const rows = await system(
    `select u.organization_id from sessions s join users u on u.id = s.user_id where s.id = $1 and s.expires_at > now() and u.active = true limit 1`,
    [token],
  );
  const orgId = (rows[0]?.organization_id as string | undefined) ?? null;
  if (sessionOrg.size > 5000) sessionOrg.clear();
  sessionOrg.set(token, { orgId, at: Date.now() });
  return orgId ? { kind: "tenant", orgId } : { kind: "system" };
}

/** Forget a session's remembered organisation (sign-out). */
export function forgetSessionOrg(token: string): void {
  sessionOrg.delete(token);
}

/** The scope for the next query. */
export async function resolveScope(system: SystemQuery): Promise<TenantScope> {
  const explicit = als.getStore();
  if (explicit) return explicit;
  return (await requestScope(system)) ?? { kind: "system" };
}

/** The organisation the current scope names, or null in the system scope. */
export async function currentTenantId(system: SystemQuery): Promise<string | null> {
  const s = await resolveScope(system);
  return s.kind === "tenant" ? s.orgId : null;
}
