import { getDb } from "@/db";
import { json, readBody } from "@/lib/mobile/http";
import { bearerToken, mobileSignOut } from "@/lib/mobile/session";

/** POST /api/mobile/auth/logout — ends the shift session and stops pushes to `{ expoPushToken }`. */
export async function POST(req: Request) {
  const body = (await readBody(req)) as { expoPushToken?: unknown } | undefined;
  try { await mobileSignOut(await getDb(), bearerToken(req), body?.expoPushToken); }
  catch (e) { console.error("[mobile logout] failed", e instanceof Error ? e.name : "unknown"); }
  return json({ ok: true });
}
