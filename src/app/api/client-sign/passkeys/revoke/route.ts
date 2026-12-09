import { z } from "zod";
import type { NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { canViewPerson } from "@/db/queries";
import { defaultOrganizationId } from "@/evv/context";
import { getCurrentUser } from "@/lib/auth";
import { body, failed, json, UUID_RE } from "@/lib/client-sign/http";
import { revokePasskey } from "@/lib/client-sign/service";

const Body = z.object({ personId: z.string().regex(UUID_RE), passkeyId: z.string().regex(UUID_RE) });

/** A lost or replaced phone: the passkey stops working at once. Audited. */
export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return json({ ok: false, message: "Sign in first." }, 401);
  if (!user.abilities.includes("manage_people")) return json({ ok: false, message: "You cannot change this client's phones." }, 403);
  const parsed = Body.safeParse(await body(req));
  if (!parsed.success) return json({ ok: false, message: "Choose a passkey." }, 400);
  if (!(await canViewPerson(user, parsed.data.personId))) return json({ ok: false, message: "Client not found." }, 404);
  const db = await getDb();
  const r = await revokePasskey(db, { ...parsed.data, orgId: await defaultOrganizationId(db), actorUserId: user.id, now: new Date() });
  if (!r.ok) return failed(r);
  revalidatePath(`/clients/${parsed.data.personId}`);
  return json({ ok: true });
}
