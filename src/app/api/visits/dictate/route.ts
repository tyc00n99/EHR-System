import Anthropic from "@anthropic-ai/sdk";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { listAssignmentsForStaff } from "@/db/queries";
import { aiConfigured } from "@/lib/ai/extract-agreement";
import { getCurrentUser } from "@/lib/auth";
import { MAX_AUDIO_BYTES, transcribe } from "@/lib/transcribe";

/**
 * Voice to a 245D shift note (Dec 11, 2026). The phone posts `multipart/form-data`: `personId`, and
 * either `audio` (a short MediaRecorder clip) or `text` (what the browser's own recognition heard,
 * when the server has no transcription key). The words are transcribed by the agency's existing
 * speech service (Deepgram Nova-3 Medical, `DEEPGRAM_API_KEY`), then rewritten as objective,
 * third-person shift prose by the agency's AI service (`ANTHROPIC_API_KEY`), using the client's
 * active outcomes only to name what an activity worked toward. Nothing is invented: a fact that was
 * not said is not written.
 *
 * 501 with `fallback: true` means no server transcription: the phone uses the browser's recognition
 * and sends `text`. With no AI key the words come back as heard. Nothing here is logged: no audio, no
 * words, no names; errors carry a status only.
 */
const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user?.staffId) return Response.json({ error: "Sign in first." }, { status: 401, headers: NO_STORE });
  let form: FormData;
  try { form = await req.formData(); } catch { return Response.json({ error: "Send the recording as a form." }, { status: 400, headers: NO_STORE }); }
  const personId = z.uuid().safeParse(form.get("personId"));
  if (!personId.success) return Response.json({ error: "Which client is this note for?" }, { status: 400, headers: NO_STORE });
  if (!user.abilities.includes("edit_visits")) {
    const mine = (await listAssignmentsForStaff(user.staffId)).some((a) => a.assignment.active && a.person.id === personId.data);
    if (!mine) return Response.json({ error: "This client is not assigned to you." }, { status: 403, headers: NO_STORE });
  }

  let heard = String(form.get("text") ?? "").trim().slice(0, 8000);
  const audio = form.get("audio");
  if (!heard && audio instanceof Blob) {
    if (audio.size > MAX_AUDIO_BYTES) return Response.json({ error: "That recording is too long. Keep it under a few minutes." }, { status: 413, headers: NO_STORE });
    const r = await transcribe({ user, audio: await audio.arrayBuffer(), contentType: audio.type || "audio/webm" });
    if (r.status === 501) return Response.json({ error: r.error, fallback: true }, { status: 501, headers: NO_STORE });
    if (r.status !== 200) return Response.json({ error: r.error }, { status: r.status, headers: NO_STORE });
    heard = r.text.trim();
  }
  if (!heard) return Response.json({ error: "Nothing was heard. Try again a little closer to the phone." }, { status: 400, headers: NO_STORE });
  if (!aiConfigured()) return Response.json({ text: heard, formatted: false }, { headers: NO_STORE });

  const db = await getDb();
  const [[person], goals] = await Promise.all([
    db.select({ firstName: schema.people.firstName, preferredName: schema.people.preferredName }).from(schema.people).where(eq(schema.people.id, personId.data)).limit(1),
    db.select({ title: schema.goals.title }).from(schema.goals).where(and(eq(schema.goals.personId, personId.data), eq(schema.goals.status, "active"))),
  ]);
  const name = person?.preferredName || person?.firstName || "the client";
  try {
    const client = new Anthropic({ defaultHeaders: process.env.ANTHROPIC_WORKSPACE_ID ? { "anthropic-workspace-id": process.env.ANTHROPIC_WORKSPACE_ID } : undefined });
    const res = await client.messages.create({
      model: "claude-sonnet-5-5",
      max_tokens: 1500,
      thinking: { type: "disabled" },
      system: [
        `You turn a direct support professional's spoken shift update into the narrative of a Minnesota 245D daily service note about ${name}.`,
        "Write in the third person, past tense, plain and objective: what the person did, the support given (prompts, hand-over-hand, set-up, supervision), how the person responded, and anything the next shift needs. Use the person's first name.",
        "Use only facts the caregiver said. Never add an activity, a time, an amount, a mood, a medication, a quote or an outcome that was not spoken; if something is unclear, leave it out. Do not add headings, bullets, a greeting, a sign-off or a summary line.",
        "Remove filler words and false starts, fix obvious speech-recognition errors, keep numbers and names as said. Two to six sentences.",
        goals.length ? `The person's active support plan outcomes, for naming what an activity worked toward only when the caregiver described it: ${goals.map((g) => g.title).join("; ")}.` : "",
        "Return only the note text.",
      ].filter(Boolean).join("\n"),
      messages: [{ role: "user", content: heard }],
    });
    const text = res.content.filter((b) => b.type === "text").map((b) => b.text).join("").trim();
    return Response.json({ text: text || heard, formatted: Boolean(text) }, { headers: NO_STORE });
  } catch {
    // The words still arrive; only the clean-up failed.
    return Response.json({ text: heard, formatted: false }, { headers: NO_STORE });
  }
}
