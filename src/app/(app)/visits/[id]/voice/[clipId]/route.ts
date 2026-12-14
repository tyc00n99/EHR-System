import { and, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { getDb, schema } from "@/db";
import { canViewPerson } from "@/db/queries";
import { requireUser } from "@/lib/auth";
import { getFile } from "@/lib/storage";
import { logPhiAccess } from "@/lib/phi-log";

/**
 * A caregiver's voice clip from the phone app (Dec 14, 2026), played in the service record. The
 * office (edit_visits) after `canViewPerson`, or the caregiver who recorded it. Never cached, and
 * answers byte ranges because Safari plays audio only that way.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string; clipId: string }> }) {
  const user = await requireUser();
  const { id, clipId } = await params;
  const db = await getDb();
  const [row] = await db
    .select({ clip: schema.visitVoiceClips, personId: schema.visits.personId, staffId: schema.visits.staffId })
    .from(schema.visitVoiceClips)
    .innerJoin(schema.visits, eq(schema.visits.id, schema.visitVoiceClips.visitId))
    .where(and(eq(schema.visitVoiceClips.id, clipId), eq(schema.visitVoiceClips.visitId, id)))
    .limit(1);
  if (!row) notFound();
  const own = Boolean(user.staffId) && row.staffId === user.staffId;
  if (!own && !(user.abilities.includes("edit_visits") && (await canViewPerson(user, row.personId)))) notFound();
  const file = await getFile(row.clip.filePath);
  if (!file) notFound();
  await logPhiAccess(user.id, "view", "visit_voice_clips", row.clip.id, { visitId: id });
  const bytes = new Uint8Array(file.bytes);
  const headers: Record<string, string> = {
    "Content-Type": row.clip.contentType,
    "Content-Disposition": "inline",
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Accept-Ranges": "bytes",
  };
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range") ?? "");
  if (range && (range[1] || range[2])) {
    const size = bytes.byteLength;
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start >= size || start > end) return new Response(null, { status: 416, headers: { ...headers, "Content-Range": `bytes */${size}` } });
    return new Response(bytes.slice(start, end + 1) as unknown as BodyInit, { status: 206, headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${size}` } });
  }
  return new Response(bytes as unknown as BodyInit, { headers });
}
