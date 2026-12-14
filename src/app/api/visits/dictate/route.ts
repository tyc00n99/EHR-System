import { dictationVocabulary } from "@/lib/dictation-vocabulary";
import { getAnthropicClient, providerModelId } from "@/lib/ai/client";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { listAssignmentsForStaff } from "@/db/queries";
import { aiConfigured } from "@/lib/ai/extract-agreement";
import { getCurrentUser, type CurrentUser } from "@/lib/auth";
import { DictatedNoteSchema, dictationSystemPrompt, sanitizeDictation } from "@/lib/dictation";
import { pickDictationLanguage, type DictationLanguageCode } from "@/lib/languages";
import { checkRate, RATE_RULES, tooManyRequests } from "@/lib/rate-limit";
import { MAX_AUDIO_BYTES, MULTILINGUAL_NOT_SET_UP, multilingualProvider, transcribe } from "@/lib/transcribe";

/**
 * Voice to a 245D shift note, in the caregiver's own language (Dec 11, 2026; multilingual Dec 14).
 *
 * POST `multipart/form-data`: `personId`; `language` (a code from src/lib/languages.ts, else the
 * caregiver's saved language, else English); either `audio` (a MediaRecorder clip) or `text` (what
 * the browser heard, English only); optional `appendTo` (the note the caregiver already confirmed,
 * when a short follow-up is recorded for a goal they had not mentioned) and `visitId`.
 *
 * The words are transcribed on the server (English: Nova-3 Medical; every other language: Google
 * Cloud under the agency's BAA, never an English recogniser), then written up by the AI service as an
 * English note with a back-translation the caregiver checks before using it. Only the client's first
 * name and active goal titles reach the model: never PMI, date of birth, last name or address.
 *
 * GET `?` answers the caregiver's saved language and which languages the server can transcribe.
 *
 * Nothing is logged: no audio, words or names. Errors carry a status only.
 */
const NO_STORE = { "Cache-Control": "no-store" };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: NO_STORE });

async function savedLanguage(user: CurrentUser): Promise<string | null> {
  if (!user.staffId) return null;
  const db = await getDb();
  const [row] = await db.select({ lang: schema.staff.preferredLanguage }).from(schema.staff).where(eq(schema.staff.id, user.staffId)).limit(1);
  return row?.lang ?? null;
}

/** The stronger model for Somali, Hmong, Oromo and Karen plus the write-up can take longer than the default. */
export const maxDuration = 60;

export async function GET() {
  const user = await getCurrentUser();
  if (!user?.staffId) return json({ error: "Sign in first." }, 401);
  return json({
    language: pickDictationLanguage(await savedLanguage(user)),
    multilingual: Boolean(multilingualProvider()) && aiConfigured(),
  });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user?.staffId) return json({ error: "Sign in first." }, 401);
  // Each call can reach speech-to-text and the AI service: 30 a minute per person, across instances.
  const limit = await checkRate(RATE_RULES.aiUser, user.id);
  if (!limit.ok) return tooManyRequests(limit.retryAfterSec);
  let form: FormData;
  try { form = await req.formData(); } catch { return json({ error: "Send the recording as a form." }, 400); }
  const personId = z.uuid().safeParse(form.get("personId"));
  if (!personId.success) return json({ error: "Which client is this note for?" }, 400);
  if (!user.abilities.includes("edit_visits")) {
    const mine = (await listAssignmentsForStaff(user.staffId)).some((a) => a.assignment.active && a.person.id === personId.data);
    if (!mine) return json({ error: "This client is not assigned to you." }, 403);
  }
  const language: DictationLanguageCode = pickDictationLanguage(form.get("language"), await savedLanguage(user));
  const appendTo = String(form.get("appendTo") ?? "").trim().slice(0, 8000) || null;

  let heard = String(form.get("text") ?? "").trim().slice(0, 8000);
  const audio = form.get("audio");
  if (!heard && audio instanceof Blob) {
    if (audio.size > MAX_AUDIO_BYTES) return json({ error: "That recording is too long. Keep it under a few minutes." }, 413);
    // Spelling hints only; a failed lookup never stops the dictation.
    const vocabulary = await dictationVocabulary(personId.data).catch(() => []);
    const r = await transcribe({ user, audio: await audio.arrayBuffer(), contentType: audio.type || "audio/webm", language, vocabulary });
    if (r.status === 501) return json({ error: r.error, fallback: r.fallback }, 501);
    if (r.status !== 200) return json({ error: r.error }, r.status);
    heard = r.text.trim();
  }
  if (!heard) return json({ error: "Nothing was heard. Try again a little closer to the phone." }, 400);
  if (!aiConfigured()) {
    // English can be used as heard. Any other language cannot go into an English record untranslated.
    if (language !== "en") return json({ error: MULTILINGUAL_NOT_SET_UP, fallback: false }, 501);
    return json({ englishNote: heard, text: heard, backTranslation: "", language, heard, addressedGoalIds: [], unmentionedGoals: [], uncertainSpans: [], formatted: false });
  }

  const db = await getDb();
  const [[person], goals] = await Promise.all([
    db.select({ firstName: schema.people.firstName, preferredName: schema.people.preferredName }).from(schema.people).where(eq(schema.people.id, personId.data)).limit(1),
    db.select({ id: schema.goals.id, title: schema.goals.title }).from(schema.goals).where(and(eq(schema.goals.personId, personId.data), eq(schema.goals.status, "active"))),
  ]);
  const name = person?.preferredName || person?.firstName || "the client";
  try {
    const client = await getAnthropicClient();
    const res = await client.messages.parse({
      model: providerModelId("claude-sonnet-5-5"),
      max_tokens: 3000,
      system: dictationSystemPrompt({ name, language, goals, appendTo }),
      messages: [{ role: "user", content: `<transcript>\n${heard}\n</transcript>` }],
      output_config: { effort: language === "en" ? "low" : "medium", format: zodOutputFormat(DictatedNoteSchema) },
    });
    const parsed = res.parsed_output;
    if (!parsed || !parsed.englishNote.trim()) throw new Error("empty");
    const note = sanitizeDictation(parsed, { goals, language, appendTo });
    if (language !== "en" && !note.backTranslation) throw new Error("no back-translation");
    // A follow-up whose merge had to be repaired no longer matches its back-translation: never show a
    // translation that differs from the English going into the record.
    if (language !== "en" && note.repaired) throw new Error("merge repaired");
    const { englishNote, backTranslation, addressedGoalIds, unmentionedGoals, uncertainSpans } = note;
    return json({ englishNote, text: englishNote, backTranslation, language, heard, addressedGoalIds, unmentionedGoals, uncertainSpans, formatted: true });
  } catch {
    // English words still arrive as heard. Another language never goes in unverified.
    if (language !== "en") return json({ error: "The note could not be written up just now. Try again." }, 502);
    return json({ englishNote: heard, text: heard, backTranslation: "", language, heard, addressedGoalIds: [], unmentionedGoals: [], uncertainSpans: [], formatted: false });
  }
}
