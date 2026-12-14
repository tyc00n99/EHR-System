import { getDb } from "@/db";
import { checkRates, clientIp, RATE_RULES } from "@/lib/rate-limit";
import { json, problem, readBody } from "@/lib/mobile/http";
import { mobileSignIn } from "@/lib/mobile/session";

/**
 * POST /api/mobile/auth/login — `{ identifier, password }`, or `{ challenge, code }` for the second
 * step when the login uses two-step. Answers a 12-hour shift token (store it in the secure store),
 * the Face ID unlock secret, the caregiver's profile and the agency name.
 */
export async function POST(req: Request) {
  const body = await readBody(req);
  const identifier = typeof (body as { identifier?: unknown } | undefined)?.identifier === "string" ? (body as { identifier: string }).identifier : null;
  // 10 attempts per 5 minutes per network address, and per identifier wherever it is tried from.
  const limit = await checkRates([[RATE_RULES.authIp, clientIp(req.headers)], [RATE_RULES.authIdentifier, identifier]]);
  if (!limit.ok) return problem(429, "RATE_LIMITED", "Too many sign-in attempts. Wait a few minutes and try again.", { retryAfterSeconds: limit.retryAfterSec }, { "Retry-After": String(limit.retryAfterSec) });
  try {
    const r = await mobileSignIn(await getDb(), body);
    if (!r.ok) return problem(r.status, r.status === 423 ? "LOCKED_OUT" : r.status === 403 ? "FORBIDDEN" : "SIGN_IN_FAILED", r.message);
    return json(r, "twoStep" in r ? 202 : 200);
  } catch (e) {
    console.error("[mobile login] failed", e instanceof Error ? e.name : "unknown");
    return problem(500, "INTERNAL", "Could not sign in. Try again.");
  }
}
