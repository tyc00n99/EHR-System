import { getDb } from "@/db";
import { rateLimit } from "@/evv/api";
import { json, problem, readBody } from "@/lib/mobile/http";
import { bearerToken, unlockMobileSession } from "@/lib/mobile/session";

/**
 * POST /api/mobile/auth/unlock — `{ unlockSecret }`, which the phone's keychain released only after
 * Face ID / Touch ID. Lifts the 2-hour idle lock; never extends the 12-hour shift session.
 */
export async function POST(req: Request) {
  const tok = bearerToken(req);
  if (!rateLimit(`munlock:${tok ?? "none"}`)) return problem(429, "RATE_LIMITED", "Too many attempts. Sign in with your password.");
  const body = (await readBody(req)) as { unlockSecret?: unknown } | undefined;
  try {
    const r = await unlockMobileSession(await getDb(), tok, body?.unlockSecret);
    return r.ok ? json({ ok: true }) : problem(r.status, "SIGNED_OUT", r.message);
  } catch (e) {
    console.error("[mobile unlock] failed", e instanceof Error ? e.name : "unknown");
    return problem(500, "INTERNAL", "Could not unlock. Sign in with your password.");
  }
}
