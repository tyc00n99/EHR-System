/**
 * Which build-time maintenance scripts may run (Dec 13, 2026). A production build is
 * `migrate && next build` and nothing else; the two scripts that can change live data are opt-in.
 *
 * - The demo reseed wipes every agency table. It needs ALLOW_DEMO_RESEED=1 *and* a DEMO_RESEED
 *   value, and it never runs against a production deployment (VERCEL_ENV=production, or
 *   EVVORA_ENV=production on a container host), whatever else is set.
 * - The admin password reset is the recovery path for a hosted database nobody can sign in to.
 *   It touches one login and needs ALLOW_ADMIN_RESET=1 plus ADMIN_RESET_EMAIL and
 *   ADMIN_RESET_PASSWORD. It is allowed in production, because that is where you get locked out.
 */
type Env = Record<string, string | undefined>;

export function isProductionDeploy(env: Env): boolean {
  return env.VERCEL_ENV === "production" || env.EVVORA_ENV === "production";
}

export function demoReseedAllowed(env: Env): { ok: true } | { ok: false; reason: string } {
  if (!env.DEMO_RESEED?.trim()) return { ok: false, reason: "DEMO_RESEED is not set" };
  if (env.ALLOW_DEMO_RESEED !== "1") return { ok: false, reason: "ALLOW_DEMO_RESEED is not 1" };
  if (isProductionDeploy(env)) return { ok: false, reason: "this is a production deployment; the demo reseed never runs there" };
  return { ok: true };
}

export function adminResetAllowed(env: Env): { ok: true } | { ok: false; reason: string } {
  if (!env.ADMIN_RESET_EMAIL?.trim() || !env.ADMIN_RESET_PASSWORD?.trim()) return { ok: false, reason: "ADMIN_RESET_EMAIL and ADMIN_RESET_PASSWORD are not both set" };
  if (env.ALLOW_ADMIN_RESET !== "1") return { ok: false, reason: "ALLOW_ADMIN_RESET is not 1" };
  return { ok: true };
}
