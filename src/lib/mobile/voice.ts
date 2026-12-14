import "server-only";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { schema, type Db } from "@/db";
import { audited } from "@/db/audited";
import type { CurrentUser } from "@/lib/auth";
import { putFile } from "@/lib/storage";
import type { SyncOutcome } from "./sync";

/**
 * `POST /api/mobile/evv/voice` (Dec 14, 2026): a voice clip the caregiver recorded on the phone,
 * uploaded from the offline queue once its visit's clock-out has gone. Additive only: the clip is
 * filed against the visit and never changes the note, the times or the signature. Idempotent on
 * `clientEventId`, so a lost response or a resend never files the same clip twice.
 */

/** Under Vercel's 4.5 MB request cap. About eight minutes of the phone's voice-quality recording. */
export const VOICE_MAX_BYTES = 4 * 1024 * 1024;
export const VOICE_TYPES: Record<string, string> = {
  "audio/m4a": "m4a", "audio/x-m4a": "m4a", "audio/mp4": "m4a", "audio/aac": "aac",
  "audio/mpeg": "mp3", "audio/3gpp": "3gp", "audio/webm": "webm", "audio/wav": "wav",
};

const eventId = z.string().regex(/^[A-Za-z0-9-]{8,80}$/);
export const voiceFields = z.object({
  clientEventId: eventId,
  recordedAt: z.string().datetime({ offset: true }),
  offline: z.enum(["true", "false"]).default("false").transform((v) => v === "true"),
  visitId: z.uuid().optional(),
  clockInEventId: eventId.optional(),
  durationMs: z.coerce.number().int().min(0).max(30 * 60_000).optional(),
}).refine((v) => v.visitId || v.clockInEventId, { message: "Which visit is this clip for?" });
export type VoiceFields = z.infer<typeof voiceFields>;

type Caregiver = CurrentUser & { staffId: string };

export async function saveVoiceClip(db: Db, user: Caregiver, f: VoiceFields, file: { bytes: Uint8Array; type: string }, now = new Date()): Promise<SyncOutcome> {
  const id = f.clientEventId;
  const [seen] = await db.select().from(schema.visitVoiceClips)
    .where(and(eq(schema.visitVoiceClips.userId, user.id), eq(schema.visitVoiceClips.clientEventId, id))).limit(1);
  if (seen) return { clientEventId: id, status: "duplicate", visitId: seen.visitId };

  const type = file.type.split(";")[0].trim().toLowerCase();
  const ext = VOICE_TYPES[type];
  if (!ext) return { clientEventId: id, status: "rejected", message: "This recording format is not supported." };
  if (file.bytes.byteLength === 0) return { clientEventId: id, status: "rejected", message: "The recording is empty." };
  if (file.bytes.byteLength > VOICE_MAX_BYTES) return { clientEventId: id, status: "rejected", message: "This recording is too long to send. Keep voice notes under eight minutes." };

  const [v] = f.visitId
    ? await db.select().from(schema.visits).where(eq(schema.visits.id, f.visitId)).limit(1)
    : await db.select().from(schema.visits).where(and(eq(schema.visits.clockInKey, f.clockInEventId!), eq(schema.visits.staffId, user.staffId))).limit(1);
  if (!v) return { clientEventId: id, status: "retry", message: "The visit has not reached the agency yet." };
  if (v.staffId !== user.staffId) return { clientEventId: id, status: "rejected", message: "This is not your visit." };

  const path = `visits/${v.id}/voice/${randomUUID()}.${ext}`;
  try {
    await db.transaction(async (tx) => {
      await putFile(path, file.bytes, type, tx);
      await audited(tx, { userId: user.id }).insert(schema.visitVoiceClips, {
        visitId: v.id, staffId: user.staffId, userId: user.id, clientEventId: id, filePath: path, contentType: type,
        sizeBytes: file.bytes.byteLength, durationMs: f.durationMs ?? null, recordedAt: new Date(f.recordedAt), offline: f.offline,
      });
      await tx.insert(schema.mobileSyncEvents).values({
        organizationId: user.organizationId, userId: user.id, clientEventId: id, kind: "voice_note", visitId: v.id,
        recordedAt: new Date(f.recordedAt), receivedAt: now, offline: f.offline, status: "applied",
      }).onConflictDoNothing();
    });
  } catch (e) {
    // A concurrent resend of the same clip won the unique index: answer as the duplicate it is.
    const [again] = await db.select({ visitId: schema.visitVoiceClips.visitId }).from(schema.visitVoiceClips)
      .where(and(eq(schema.visitVoiceClips.userId, user.id), eq(schema.visitVoiceClips.clientEventId, id))).limit(1);
    if (again) return { clientEventId: id, status: "duplicate", visitId: again.visitId };
    throw e;
  }
  return { clientEventId: id, status: "applied", visitId: v.id };
}
