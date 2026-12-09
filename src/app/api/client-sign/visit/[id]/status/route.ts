import { z } from "zod";
import { eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { getDb } from "@/db";
import { visits } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { json, UUID_RE } from "@/lib/client-sign/http";

/** What the caregiver's screen polls while the client signs on their own phone. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: visitId } = await params;
  const user = await getCurrentUser();
  if (!user) return json({ ok: false, message: "Sign in first." }, 401);
  if (!z.string().regex(UUID_RE).safeParse(visitId).success) return json({ ok: false, message: "Note not found." }, 404);
  const db = await getDb();
  const [v] = await db
    .select({ staffId: visits.staffId, clientSignedAt: visits.clientSignedAt, clientSignMethod: visits.clientSignMethod })
    .from(visits)
    .where(eq(visits.id, visitId))
    .limit(1);
  if (!v || (v.staffId !== user.staffId && !user.abilities.includes("edit_visits"))) return json({ ok: false, message: "Note not found." }, 404);
  return json({ ok: true, signed: Boolean(v.clientSignedAt), signedAt: v.clientSignedAt?.toISOString() ?? null, method: v.clientSignMethod });
}
