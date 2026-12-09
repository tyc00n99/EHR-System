import { z } from "zod";
import type { NextRequest } from "next/server";
import type { RegistrationResponseJSON } from "@simplewebauthn/server";
import { getDb } from "@/db";
import { body, failed, json, rpFor } from "@/lib/client-sign/http";
import { verifyRegistration } from "@/lib/client-sign/service";

const Body = z.object({
  response: z.object({ id: z.string().min(1), rawId: z.string().min(1), type: z.literal("public-key"), response: z.object({ clientDataJSON: z.string(), attestationObject: z.string() }).passthrough() }).passthrough(),
  deviceLabel: z.string().max(60).optional().nullable(),
});

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: token } = await params;
  const parsed = Body.safeParse(await body(req));
  if (!parsed.success) return json({ ok: false, message: "Your phone's answer was incomplete. Try again." }, 400);
  const db = await getDb();
  const r = await verifyRegistration(db, token, parsed.data.response as unknown as RegistrationResponseJSON, rpFor(req), new Date(), { deviceLabel: parsed.data.deviceLabel });
  if (!r.ok) return failed(r);
  return json({ ok: true });
}
