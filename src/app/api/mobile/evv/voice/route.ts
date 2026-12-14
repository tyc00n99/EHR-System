import { getDb } from "@/db";
import { json, problem, withCaregiver } from "@/lib/mobile/http";
import { saveVoiceClip, VOICE_MAX_BYTES, voiceFields } from "@/lib/mobile/voice";

/**
 * POST /api/mobile/evv/voice: multipart `file` plus `clientEventId`, `recordedAt`, `offline`,
 * `durationMs` and `visitId` or `clockInEventId`. Answers one sync result, the same shape as
 * /api/mobile/evv/sync; see src/lib/mobile/voice.ts.
 */
export async function POST(req: Request) {
  return withCaregiver(req, async (user) => {
    const declared = Number(req.headers.get("content-length") ?? 0);
    if (declared > VOICE_MAX_BYTES + 64 * 1024) return problem(413, "TOO_LARGE", "This recording is too long to send.");
    let form: FormData;
    try { form = await req.formData(); } catch { return problem(400, "BAD_REQUEST", "Send the clip as multipart form data."); }
    const file = form.get("file");
    if (!(file instanceof Blob)) return problem(400, "BAD_REQUEST", "Attach the recording as file.");
    const fields = voiceFields.safeParse(Object.fromEntries([...form.entries()].filter(([k, v]) => k !== "file" && typeof v === "string")));
    if (!fields.success) return problem(400, "BAD_REQUEST", fields.error.issues[0]?.message ?? "Check the clip's details.");
    const result = await saveVoiceClip(await getDb(), user, fields.data, { bytes: new Uint8Array(await file.arrayBuffer()), type: file.type || "audio/m4a" });
    return json({ result });
  });
}
