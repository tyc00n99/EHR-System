import { z } from "zod";
import type { NextRequest } from "next/server";
import type { RegistrationResponseJSON } from "@simplewebauthn/server";
import { getDb } from "@/db";
import { body, failed, json, rpFor } from "@/lib/client-sign/http";
import { registrationOptions, verifyRegistration } from "@/lib/client-sign/service";

const Body = z.discriminatedUnion("step", [
  z.object({ step: z.literal("options"), pin: z.string().regex(/^\d{6}$/) }),
  z.object({
    step: z.literal("verify"),
    response: z.object({ id: z.string().min(1), rawId: z.string().min(1), type: z.literal("public-key"), response: z.object({ clientDataJSON: z.string(), attestationObject: z.string() }).passthrough() }).passthrough(),
    deviceLabel: z.string().max(60).optional().nullable(),
  }),
]);

/**
 * A client with no passkey sets one up from the signing link itself. The first step needs the
 * client's private signing code, so only the client can enrol a phone this way.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: token } = await params;
  const parsed = Body.safeParse(await body(req));
  if (!parsed.success) return json({ ok: false, message: "Enter your 6-digit code." }, 400);
  const db = await getDb();
  const rp = rpFor(req);
  if (parsed.data.step === "options") {
    const r = await registrationOptions(db, token, rp, new Date(), parsed.data.pin);
    if (!r.ok) return failed(r);
    return json({ ok: true, options: r.options });
  }
  const r = await verifyRegistration(db, token, parsed.data.response as unknown as RegistrationResponseJSON, rp, new Date(), { deviceLabel: parsed.data.deviceLabel });
  if (!r.ok) return failed(r);
  return json({ ok: true });
}
