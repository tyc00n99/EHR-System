import { z } from "zod";
import type { NextRequest } from "next/server";
import { getDb } from "@/db";
import { canViewPerson } from "@/db/queries";
import { defaultOrganizationId } from "@/evv/context";
import { getCurrentUser } from "@/lib/auth";
import { body, json, qrFor, rpFor, UUID_RE } from "@/lib/client-sign/http";
import { createEnrollLink } from "@/lib/client-sign/service";

const Body = z.object({ personId: z.string().regex(UUID_RE) });

/** Staff make a ten-minute link the client opens on their own phone to set up Face ID. */
export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return json({ ok: false, message: "Sign in first." }, 401);
  if (!user.abilities.includes("manage_people") && !user.abilities.includes("edit_visits")) return json({ ok: false, message: "You cannot set up a client's phone." }, 403);
  const parsed = Body.safeParse(await body(req));
  if (!parsed.success) return json({ ok: false, message: "Choose a client." }, 400);
  if (!(await canViewPerson(user, parsed.data.personId))) return json({ ok: false, message: "Client not found." }, 404);
  const db = await getDb();
  const orgId = await defaultOrganizationId(db);
  const { token, expiresAt } = await createEnrollLink(db, { orgId, personId: parsed.data.personId, actorUserId: user.id, now: new Date() });
  const enrollUrl = `${rpFor(req).origin}/sign/enroll/${token}`;
  return json({ ok: true, enrollUrl, qrDataUrl: await qrFor(enrollUrl), expiresAt: expiresAt.toISOString() });
}
