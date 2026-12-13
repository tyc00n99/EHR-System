import { getDb } from "@/db";
import { rateLimit } from "@/evv/api";
import { json, problem, readBody } from "@/lib/mobile/http";
import { mobileSignIn } from "@/lib/mobile/session";

/**
 * POST /api/mobile/auth/login — `{ identifier, password }`, or `{ challenge, code }` for the second
 * step when the login uses two-step. Answers a 12-hour shift token (store it in the secure store),
 * the Face ID unlock secret, the caregiver's profile and the agency name.
 */
export async function POST(req: Request) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  if (!rateLimit(`mlogin:${ip}`)) return problem(429, "RATE_LIMITED", "Too many sign-in attempts. Wait a minute.");
  try {
    const r = await mobileSignIn(await getDb(), await readBody(req));
    if (!r.ok) return problem(r.status, r.status === 423 ? "LOCKED_OUT" : r.status === 403 ? "FORBIDDEN" : "SIGN_IN_FAILED", r.message);
    return json(r, "twoStep" in r ? 202 : 200);
  } catch (e) {
    console.error("[mobile login] failed", e instanceof Error ? e.name : "unknown");
    return problem(500, "INTERNAL", "Could not sign in. Try again.");
  }
}
