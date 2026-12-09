import { z } from "zod";
import { and, desc, eq, gt, isNull } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { getDb } from "@/db";
import { clientSignChallenges, visits } from "@/db/schema";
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
  // "Opened" = the client's phone loaded the live link (its page asked for a Face ID challenge).
  let opened = false;
  if (!v.clientSignedAt) {
    const [live] = await db
      .select({ challenge: clientSignChallenges.challenge, attempts: clientSignChallenges.attempts })
      .from(clientSignChallenges)
      .where(and(eq(clientSignChallenges.visitId, visitId), eq(clientSignChallenges.purpose, "sign_visit"), isNull(clientSignChallenges.usedAt), gt(clientSignChallenges.expiresAt, new Date())))
      .orderBy(desc(clientSignChallenges.createdAt))
      .limit(1);
    opened = Boolean(live && (!live.challenge.startsWith("none:") || live.attempts > 0));
  }
  return json({ ok: true, signed: Boolean(v.clientSignedAt), signedAt: v.clientSignedAt?.toISOString() ?? null, method: v.clientSignMethod, opened });
}
