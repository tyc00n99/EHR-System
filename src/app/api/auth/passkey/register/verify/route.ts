import type { NextRequest } from "next/server";
import type { RegistrationResponseJSON } from "@simplewebauthn/server";
import { getDb } from "@/db";
import { getSessionUser } from "@/lib/auth";
import { body, json, rpFor } from "@/lib/client-sign/http";
import { deviceLabelFrom, passkeyRegisterVerify } from "@/lib/staff-auth/service";
import { ceremonyOf, clearCeremony } from "@/lib/staff-auth/http";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const user = await getSessionUser();
  if (!user) return json({ ok: false, message: "Sign in first." }, 401);
  const b = await body(req);
  const response = b.response as RegistrationResponseJSON | undefined;
  if (!response || typeof response.id !== "string") return json({ ok: false, message: "Face ID setup didn't finish. Try again." }, 400);
  const label = deviceLabelFrom(req.headers.get("user-agent"));
  const r = await passkeyRegisterVerify(await getDb(), ceremonyOf(req), user.id, response, rpFor(req), new Date(), label);
  if (!r.ok) return clearCeremony(json({ ok: false, message: r.message }, 400));
  return clearCeremony(json({ ok: true, label, name: user.staffName ?? user.email }));
}
