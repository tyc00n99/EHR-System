import { z } from "zod";
import { eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { getDb } from "@/db";
import { people, visits } from "@/db/schema";
import { defaultOrganizationId } from "@/evv/context";
import { getCurrentUser } from "@/lib/auth";
import { body, failed, json, qrFor, rpFor, UUID_RE } from "@/lib/client-sign/http";
import { createSignRequest } from "@/lib/client-sign/service";
import { sendSms, smsConfigured } from "@/lib/sms";

const Body = z.object({ text: z.boolean().optional() });

/**
 * The caregiver asks the client to sign a completed note on the client's own phone. Answers with
 * the link and its QR code; with `text: true`, also texts the link when texting is on and the
 * client agreed to texts.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: visitId } = await params;
  const user = await getCurrentUser();
  if (!user) return json({ ok: false, message: "Sign in first." }, 401);
  if (!z.string().regex(UUID_RE).safeParse(visitId).success) return json({ ok: false, message: "Note not found." }, 404);
  const parsed = Body.safeParse(await body(req));
  const db = await getDb();
  const [v] = await db.select({ staffId: visits.staffId, personId: visits.personId }).from(visits).where(eq(visits.id, visitId)).limit(1);
  if (!v) return json({ ok: false, message: "Note not found." }, 404);
  if (v.staffId !== user.staffId && !user.abilities.includes("edit_visits")) return json({ ok: false, message: "This is not your visit." }, 403);
  const orgId = await defaultOrganizationId(db);
  const r = await createSignRequest(db, { orgId, visitId, actorUserId: user.id, now: new Date() });
  if (!r.ok) return failed(r);
  const signUrl = `${rpFor(req).origin}/sign/${r.token}`;

  let texted: { sent: boolean; reason?: string } | null = null;
  if (parsed.success && parsed.data.text) {
    const [p] = await db.select({ phone: people.phone, smsConsent: people.smsConsent, firstName: people.firstName, preferredName: people.preferredName }).from(people).where(eq(people.id, v.personId)).limit(1);
    if (!smsConfigured()) texted = { sent: false, reason: "Texting is off for this agency." };
    else if (!p?.phone || !p.smsConsent) texted = { sent: false, reason: "This client has no mobile number with consent to texts." };
    else {
      const res = await sendSms(p.phone, `${p.preferredName || p.firstName}, please review and sign today's visit note: ${signUrl} (link works for 5 minutes)`);
      texted = res.sent ? { sent: true } : { sent: false, reason: res.reason };
    }
  }
  return json({ ok: true, signUrl, qrDataUrl: await qrFor(signUrl), expiresAt: r.expiresAt.toISOString(), hasPasskey: r.hasPasskey, texted });
}
