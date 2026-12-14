"use server";

import { headers } from "next/headers";
import { requestPasswordReset } from "@/lib/reset";
import { checkRates, clientIp, RATE_RULES } from "@/lib/rate-limit";
import type { ActionState } from "@/lib/validation";

export async function forgotAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const email = String(fd.get("email") ?? "").trim();
  if (!email) return { message: "Enter the email on your staff record." };

  const h = await headers();
  // Reset-flood guard: a few requests per address and per email. Over the limit the answer is the
  // same "check your email" as always (so the form still never confirms a login); no email is sent.
  const limit = await checkRates([[RATE_RULES.resetIp, clientIp(h)], [RATE_RULES.resetIdentifier, email]]);
  if (!limit.ok) return { ok: true };
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  await requestPasswordReset(email, `${proto}://${host}`);

  // The same answer whether or not the email exists — this form must never confirm a login.
  return { ok: true };
}
