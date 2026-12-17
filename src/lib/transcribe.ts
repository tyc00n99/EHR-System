import "server-only";
import { gcpAccessToken, gcpConfig, GcpConfigError, type GcpConfig } from "@/lib/ai/gcp-auth";
import { dictationLanguage, type DictationLanguageCode } from "@/lib/languages";

/**
 * Speech to text for Messages (Dec 10, 2026): dictation into the message box and the transcript
 * under a voice note. The audio goes from our server to Deepgram's Nova-3 Medical model, so the
 * key never reaches a browser and no audio passes through a third party the agency has not signed
 * a business associate agreement with. Set `DEEPGRAM_API_KEY` (with Deepgram's HIPAA BAA in place)
 * to turn it on; without it the route answers 501 with `fallback: true` and the composer uses the
 * browser's own recognition, on the device where the browser offers that.
 *
 * Never log the audio or the words. Errors carry only a status code.
 *
 * Languages (Dec 14, 2026). English stays on Nova-3 Medical; with no Deepgram key it may use the
 * Google Cloud route below, then the browser. Somali, Spanish, Hmong, Oromo, Karen, Vietnamese and
 * Russian go only to Google Cloud under the agency's BAA (`MULTILINGUAL_STT_PROVIDER`: `vertex_gemini`,
 * the default, sends the clip to Gemini on Vertex AI with a verbatim-only instruction; `gcp_chirp`
 * uses Speech-to-Text v2 Chirp). Without that, a non-English clip answers 501 with `fallback: false`:
 * it is never sent to an English recogniser, on the server or in the browser.
 */

/** Terms Nova-3 should expect: Minnesota 245D vocabulary, our own names, and common medications. */
export const KEYTERMS = [
  "EVVora", "HHAeXchange", "245D", "IHS", "CADI", "BI", "DD", "PMI", "MA", "EVV", "DSP", "MNITS", "Waystar", "CSSP", "MAR", "PRN",
  "Lisinopril", "Levetiracetam", "Metformin", "Donepezil", "Metoprolol", "Atorvastatin", "Sertraline", "Risperidone", "Quetiapine", "Divalproex", "Lamotrigine", "Clonazepam",
];

export const MAX_AUDIO_BYTES = 4 * 1024 * 1024; // under Vercel's 4.5 MB request cap; minutes of Opus
const AUDIO = /^audio\/(webm|mp4|m4a|x-m4a|ogg|mpeg|wav|aac)(;.*)?$/i;

export const transcriptionConfigured = (env: Record<string, string | undefined> = process.env) => Boolean(env.DEEPGRAM_API_KEY?.trim());

export type TranscribeResult =
  | { status: 200; text: string }
  | { status: 400 | 401 | 413 | 415 | 502; error: string }
  | { status: 501; error: string; fallback: boolean };

export interface TranscribeInput {
  /** The signed-in person, or null. */
  user: { id: string } | null;
  audio: ArrayBuffer;
  contentType: string;
  /** The language spoken. Default English. */
  language?: DictationLanguageCode;
  /**
   * Words this recording is likely to contain: the client's first or preferred name, the care
   * team's first names and the client's medication names (see `buildVocabulary`). Never a last
   * name, PMI, date of birth or address. Spellings only: a recogniser uses them as hints.
   */
  vocabulary?: string[];
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
}

type Env = Record<string, string | undefined>;
export type MultilingualProvider = "vertex_gemini" | "gcp_chirp";

/** Which Google Cloud route serves non-English dictation, or null when none is configured. */
export function multilingualProvider(env: Env = process.env): MultilingualProvider | null {
  if (!env.GOOGLE_CLOUD_PROJECT?.trim() || !env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim()) return null;
  return env.MULTILINGUAL_STT_PROVIDER?.trim().toLowerCase() === "gcp_chirp" ? "gcp_chirp" : "vertex_gemini";
}

/** Copy for the caregiver: no vendor names on screen. */
export const MULTILINGUAL_NOT_SET_UP = "Dictation in this language is not set up for your agency yet. Ask your admin, or switch to English.";

/**
 * Google retired every Gemini 2.5 model on Vertex on Oct 20, 2026: from then on they answer 404,
 * which is why dictation and translation stopped (found Dec 17, 2026). The current generally
 * available model is Gemini 3.8 Flash; GA models fall under the agency's Google Cloud BAA
 * (preview models do not). When Google retires this one, change these and the fallback list.
 */
export const GEMINI_MODEL = "gemini-3.8-flash";
/**
 * For languages with little speech data anywhere (Somali, Hmong, Oromo, Karen): the same GA model,
 * asked to think a little more before it answers.
 */
export const GEMINI_STRONG_MODEL = "gemini-3.8-flash";
/** Tried in order when the chosen model answers 404 (retired, or not served in this region). */
export const GEMINI_FALLBACK_MODELS: readonly string[] = ["gemini-3.5-flash"];
/** Somali, Hmong, Oromo and Karen: the low-resource languages that get the stronger model. */
export const STRONG_MODEL_LANGUAGES: readonly DictationLanguageCode[] = ["so", "hmn", "om", "ksw"];

const MODEL_ID = /^[a-z0-9][a-z0-9.\-]{2,63}$/;

/**
 * Which Gemini model transcribes this language. `MULTILINGUAL_STT_MODEL` overrides the fast one,
 * `MULTILINGUAL_STRONG_MODEL` the strong one (for example when Google ships a newer GA model);
 * anything that does not look like a model id is ignored.
 */
export function geminiModelFor(language: DictationLanguageCode, env: Env = process.env): string {
  const strong = STRONG_MODEL_LANGUAGES.includes(language);
  const override = (strong ? env.MULTILINGUAL_STRONG_MODEL : env.MULTILINGUAL_STT_MODEL)?.trim().toLowerCase();
  if (override && MODEL_ID.test(override)) return override;
  return strong ? GEMINI_STRONG_MODEL : GEMINI_MODEL;
}

/**
 * One Gemini call on Vertex that survives a retired model: on a 404 it tries the fallback models,
 * then the `global` endpoint, before giving up. Any other answer (good or bad) is returned as is.
 * Logs carry only the status and the model id, never the request.
 */
export async function vertexGenerate(cfg: { project: string; region: string }, token: string, model: string, body: unknown, fetchImpl: typeof fetch, tag: string): Promise<Response | null> {
  const models = [model, ...GEMINI_FALLBACK_MODELS.filter((m) => m !== model)];
  const regions = cfg.region === "global" ? ["global"] : [cfg.region, "global"];
  const payload = JSON.stringify(body);
  let last: Response | null = null;
  for (const region of regions) {
    for (const m of models) {
      try {
        last = await fetchImpl(vertexGeminiUrl(cfg.project, region, m), { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: payload });
      } catch {
        console.error(`[${tag}] service unreachable`);
        return null;
      }
      if (last.status !== 404) return last;
      console.error(`[${tag}] ${m} in ${region} answered 404`);
    }
  }
  return last;
}

/** The Vertex endpoint for a region; `global` has no regional host. */
export function vertexGeminiUrl(project: string, region: string, model: string = GEMINI_MODEL): string {
  const host = region === "global" ? "aiplatform.googleapis.com" : `${region}-aiplatform.googleapis.com`;
  return `https://${host}/v1/projects/${encodeURIComponent(project)}/locations/${encodeURIComponent(region)}/publishers/google/models/${encodeURIComponent(model)}:generateContent`;
}

const VOCAB_TERM = /^[\p{L}\p{N}][\p{L}\p{N} .'\-]{0,39}$/u;
const MAX_VOCAB = 40;

/** Trim, dedupe and bound the hint list, dropping anything that is not a plain word or name. */
export function cleanVocabulary(terms: readonly string[] | undefined): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of terms ?? []) {
    const t = String(raw ?? "").replace(/\s+/g, " ").trim();
    if (!t || !VOCAB_TERM.test(t)) continue;
    const k = t.toLowerCase();
    if (seen.has(k) || KEYTERMS.some((x) => x.toLowerCase() === k)) continue;
    seen.add(k);
    out.push(t);
    if (out.length >= MAX_VOCAB) break;
  }
  return out;
}

/** Chirp is regional; a `global` region falls back to us-central1, where chirp_2 is served. */
export function chirpUrl(project: string, region: string): string {
  const r = region === "global" ? "us-central1" : region;
  return `https://${r}-speech.googleapis.com/v2/projects/${encodeURIComponent(project)}/locations/${r}/recognizers/_:recognize`;
}

/** The verbatim-only instruction sent with the audio. Exported for tests. */
export function verbatimPrompt(language: DictationLanguageCode, vocabulary: readonly string[] = []): string {
  const l = dictationLanguage(language);
  return [
    `Transcribe this recording exactly as spoken. The speaker is a home care worker in Minnesota speaking mostly ${l.englishName}${l.code === "en" ? "" : `, and may switch into English for some words`}.`,
    `Write the words in ${l.englishName} as they were said. Do not translate, summarise, correct, explain or add anything, and do not invent words that were not clearly said; write [unclear] where a word cannot be made out.`,
    `Keep English care terms, abbreviations, medication names and numbers exactly as spoken, for example: ${KEYTERMS.join(", ")}.`,
    ...(vocabulary.length
      ? [`Names and medications that may come up in this recording, with their correct spelling: ${vocabulary.join(", ")}. When you hear one of these, write it with this spelling. Never add one that was not said.`]
      : []),
    "Return only the transcript text, with no heading, label, quotes or commentary. If nothing was said, return an empty response.",
  ].join("\n");
}

async function geminiTranscribe(cfg: GcpConfig, token: string, audio: ArrayBuffer, mime: string, language: DictationLanguageCode, vocabulary: string[], env: Env, fetchImpl: typeof fetch): Promise<TranscribeResult> {
  const model = geminiModelFor(language, env);
  const strong = STRONG_MODEL_LANGUAGES.includes(language);
  const body = {
    contents: [{ role: "user", parts: [{ inlineData: { mimeType: mime, data: Buffer.from(audio).toString("base64") } }, { text: verbatimPrompt(language, vocabulary) }] }],
    // Low-resource languages think a little more; both leave room for the transcript after thinking.
    generationConfig: { temperature: 0, maxOutputTokens: 8192, thinkingConfig: { thinkingLevel: strong ? "medium" : "low" } },
  };
  const res = await vertexGenerate(cfg, token, model, body, fetchImpl, "transcribe");
  if (!res) return { status: 502, error: "Transcription is not reachable right now. Try again." };
  if (!res.ok) {
    console.error(`[transcribe] multilingual service answered ${res.status}`);
    return { status: 502, error: "Transcription failed. Try again." };
  }
  const data = (await res.json().catch(() => null)) as { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[] } | null;
  const text = (data?.candidates?.[0]?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? "").join("").trim();
  return { status: 200, text };
}

async function chirpTranscribe(cfg: GcpConfig, token: string, audio: ArrayBuffer, language: DictationLanguageCode, vocabulary: string[], fetchImpl: typeof fetch): Promise<TranscribeResult> {
  const config: Record<string, unknown> = { autoDecodingConfig: {}, model: "chirp_2", languageCodes: [dictationLanguage(language).bcp47] };
  // Speech adaptation: an inline phrase set biases Chirp toward this client's names and medications.
  if (vocabulary.length) config.adaptation = { phraseSets: [{ inlinePhraseSet: { phrases: vocabulary.map((value) => ({ value })) } }] };
  const body = { config, content: Buffer.from(audio).toString("base64") };
  let res: Response;
  try {
    res = await fetchImpl(chirpUrl(cfg.project, cfg.region), { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    console.error("[transcribe] multilingual service unreachable");
    return { status: 502, error: "Transcription is not reachable right now. Try again." };
  }
  if (!res.ok) {
    console.error(`[transcribe] multilingual service answered ${res.status}`);
    return { status: 502, error: "Transcription failed. Try again." };
  }
  const data = (await res.json().catch(() => null)) as { results?: { alternatives?: { transcript?: string }[] }[] } | null;
  const text = (data?.results ?? []).map((r) => r.alternatives?.[0]?.transcript?.trim() ?? "").filter(Boolean).join(" ");
  return { status: 200, text };
}

async function googleTranscribe(audio: ArrayBuffer, mime: string, language: DictationLanguageCode, vocabulary: string[], env: Env, fetchImpl: typeof fetch): Promise<TranscribeResult> {
  const provider = multilingualProvider(env);
  let cfg: GcpConfig | null;
  let token: string;
  try {
    cfg = gcpConfig(env);
    if (!cfg || !provider) return { status: 501, error: MULTILINGUAL_NOT_SET_UP, fallback: false };
    token = await gcpAccessToken(cfg.account, fetchImpl);
  } catch (e) {
    // The message names the configuration problem only, never the key.
    console.error(`[transcribe] multilingual sign-in: ${e instanceof GcpConfigError ? e.message : "failed"}`);
    return { status: 502, error: "Transcription could not sign in. Ask your admin to check the speech settings." };
  }
  return provider === "gcp_chirp" ? chirpTranscribe(cfg, token, audio, language, vocabulary, fetchImpl) : geminiTranscribe(cfg, token, audio, mime, language, vocabulary, env, fetchImpl);
}

export function deepgramUrl(vocabulary: readonly string[] = []): string {
  const q = new URLSearchParams({ model: "nova-3-medical", smart_format: "true", punctuate: "true", filler_words: "false", language: "en-US" });
  for (const k of [...KEYTERMS, ...vocabulary]) q.append("keyterm", k);
  return `https://api.deepgram.com/v1/listen?${q.toString()}`;
}

export async function transcribe({ user, audio, contentType, language = "en", vocabulary, env = process.env, fetchImpl = fetch }: TranscribeInput): Promise<TranscribeResult> {
  if (!user) return { status: 401, error: "Sign in first." };
  const type = (contentType || "").toLowerCase();
  if (!AUDIO.test(type)) return { status: 415, error: "Send the recording as audio." };
  if (audio.byteLength === 0) return { status: 400, error: "Nothing was recorded." };
  if (audio.byteLength > MAX_AUDIO_BYTES) return { status: 413, error: "That recording is too long to transcribe. Keep it under a few minutes." };
  const mime = type.split(";")[0];
  const vocab = cleanVocabulary(vocabulary);
  // Anything but English goes only to the BAA-covered multilingual route, never to an English model.
  if (language !== "en") return googleTranscribe(audio, mime, language, vocab, env, fetchImpl);
  const key = env.DEEPGRAM_API_KEY?.trim();
  if (!key) {
    if (multilingualProvider(env)) return googleTranscribe(audio, mime, "en", vocab, env, fetchImpl);
    return { status: 501, error: "Transcription is done on this device.", fallback: true };
  }
  let res: Response;
  try {
    res = await fetchImpl(deepgramUrl(vocab), { method: "POST", headers: { Authorization: `Token ${key}`, "Content-Type": mime }, body: audio });
  } catch {
    console.error("[transcribe] Deepgram unreachable");
    return { status: 502, error: "Transcription is not reachable right now. Try again." };
  }
  if (!res.ok) {
    console.error(`[transcribe] Deepgram answered ${res.status}`);
    return { status: 502, error: "Transcription failed. Try again." };
  }
  const data = (await res.json().catch(() => null)) as { results?: { channels?: { alternatives?: { transcript?: string }[] }[] } } | null;
  const text = data?.results?.channels?.[0]?.alternatives?.[0]?.transcript?.trim() ?? "";
  return { status: 200, text };
}
