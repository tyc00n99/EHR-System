/**
 * The idle banner's keep-alive (src/components/idle-guard.tsx). Counts as activity: it refreshes the
 * session's `last_activity_at` and answers how long until the idle limit. A session that already
 * ended or locked answers 401 with the reason, and the browser goes to /login.
 */
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { checkSessionToken } from "@/db/session-store";
import { forgetSessionOrg } from "@/db/tenant";
import { SESSION_COOKIE } from "@/lib/auth";
import { sessionPolicy } from "@/lib/session-policy";

export const dynamic = "force-dynamic";

export async function POST() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const noStore = { "Cache-Control": "no-store" };
  if (!token) return NextResponse.json({ ok: false, reason: "missing" }, { status: 401, headers: noStore });
  const check = await checkSessionToken(await getDb(), token, { touch: "always" });
  if (!check.ok) {
    forgetSessionOrg(token);
    return NextResponse.json({ ok: false, reason: check.reason === "locked" ? "locked" : "timeout" }, { status: 401, headers: noStore });
  }
  const p = sessionPolicy(check.row.role);
  return NextResponse.json({ ok: true, idleMs: p.idleMs, absoluteRemainingMs: check.state.absoluteRemainingMs }, { headers: noStore });
}
