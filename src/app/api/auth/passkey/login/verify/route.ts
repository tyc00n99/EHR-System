import type { NextRequest } from "next/server";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { signInWithPasskey } from "@/lib/auth";
import { body, json, rpFor } from "@/lib/client-sign/http";
import { isNativeApp, NATIVE_HOME, safeNext } from "@/lib/native-app";
import { passkeyLoginVerify } from "@/lib/staff-auth/service";
import { ceremonyOf, clearCeremony } from "@/lib/staff-auth/http";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const b = await body(req);
  const response = b.response as AuthenticationResponseJSON | undefined;
  if (!response || typeof response.id !== "string") return json({ ok: false, message: "Face ID didn't finish. Try again." }, 400);
  const db = await getDb();
  const r = await passkeyLoginVerify(db, ceremonyOf(req), response, rpFor(req), new Date());
  if (!r.ok) return clearCeremony(json({ ok: false, message: r.message }, 401));
  const entered = await signInWithPasskey(r.userId);
  if (!entered.ok) return clearCeremony(json({ ok: false, message: entered.message }, 403));
  const next = safeNext(typeof b.next === "string" ? b.next : null) ?? (isNativeApp(req.headers) ? NATIVE_HOME : "/");
  const [who] = await db.select({ email: schema.users.email, first: schema.staff.firstName, last: schema.staff.lastName }).from(schema.users).leftJoin(schema.staff, eq(schema.users.staffId, schema.staff.id)).where(eq(schema.users.id, r.userId)).limit(1);
  return clearCeremony(json({ ok: true, redirect: next, name: who?.first ? `${who.first} ${who.last}` : who?.email ?? null }));
}
