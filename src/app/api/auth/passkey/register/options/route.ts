import type { NextRequest } from "next/server";
import { getDb } from "@/db";
import { getSessionUser } from "@/lib/auth";
import { json, rpFor } from "@/lib/client-sign/http";
import { passkeyRegisterOptions } from "@/lib/staff-auth/service";
import { setCeremony } from "@/lib/staff-auth/http";

export const runtime = "nodejs";

/** Options for adding Face ID to the signed-in login. Only ever for yourself. */
export async function POST(req: NextRequest) {
  const user = await getSessionUser();
  if (!user) return json({ ok: false, message: "Sign in first." }, 401);
  const { options, token } = await passkeyRegisterOptions(await getDb(), { id: user.id, email: user.email, displayName: user.staffName ?? user.email }, rpFor(req), new Date());
  return setCeremony(json({ ok: true, options }), token);
}
