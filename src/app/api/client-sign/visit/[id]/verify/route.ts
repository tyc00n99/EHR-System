import { z } from "zod";
import type { NextRequest } from "next/server";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { body, failed, json, rpFor } from "@/lib/client-sign/http";
import { verifySignature } from "@/lib/client-sign/service";
import { SIGNATURE_STYLES } from "@/lib/signature-styles";

const Body = z.object({
  response: z.object({
    id: z.string().min(1),
    rawId: z.string().min(1),
    type: z.literal("public-key"),
    response: z.object({ clientDataJSON: z.string(), authenticatorData: z.string(), signature: z.string() }).passthrough(),
  }).passthrough(),
  signatureStyle: z.enum(SIGNATURE_STYLES).optional(),
});

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: token } = await params;
  const parsed = Body.safeParse(await body(req));
  if (!parsed.success) return json({ ok: false, message: "Your phone's answer was incomplete. Try again." }, 400);
  const db = await getDb();
  const r = await verifySignature(db, token, parsed.data.response as unknown as AuthenticationResponseJSON, rpFor(req), new Date(), undefined, parsed.data.signatureStyle ?? null);
  if (!r.ok) return failed(r);
  revalidatePath("/visits");
  return json({ ok: true });
}
