import "server-only";
import { gcpAccessToken, gcpConfig, GcpConfigError } from "@/lib/ai/gcp-auth";
import { lockCareTerms, restoreCareTerms } from "@/lib/care-terms";
import { dictationLanguage, type DictationLanguageCode } from "@/lib/languages";
import { GEMINI_MODEL, GEMINI_STRONG_MODEL, STRONG_MODEL_LANGUAGES, vertexGeminiUrl } from "@/lib/transcribe";

/**
 * Message translation (Dec 14, 2026). Text goes only to Google Cloud's Gemini on Vertex, the same
 * route and agreement multilingual dictation uses (`GOOGLE_CLOUD_PROJECT` + `GOOGLE_SERVICE_ACCOUNT_JSON`).
 * Nothing else is ever sent a message. Without that configuration translation is off and the
 * buttons say so. Never log the text: errors carry only a status code.
 *
 * Care terms are locked before translation (src/lib/care-terms.ts) and checked after it: a
 * translation that drops or changes a name, a time, a code or "EVV" is refused, never sent.
 */
type Env = Record<string, string | undefined>;

export const TRANSLATION_NOT_SET_UP = "Translation is not set up for your agency yet. Ask your admin.";

export function translationConfigured(env: Env = process.env): boolean {
  try { return gcpConfig(env) !== null; } catch { return false; }
}

export function translatePrompt(target: DictationLanguageCode, from: DictationLanguageCode | "auto"): string {
  const to = dictationLanguage(target).englishName;
  const src = from === "auto" ? "whatever language it is written in" : dictationLanguage(from).englishName;
  return [
    `Translate the message below from ${src} into ${to}. It is a work message between a Minnesota home care agency and a caregiver.`,
    "Keep every token of the form [[1]], [[2]] exactly as written, the same number of times, in the place it belongs in the sentence. Never translate, respell, remove or add one.",
    "Translate plainly and completely. Do not add greetings, explanations, notes or anything that is not in the message. Keep numbers as written.",
    "Return only the translation.",
  ].join("\n");
}

export type TranslateResult = { status: 200; text: string; terms: string[] } | { status: 501 | 502 | 422; error: string };

export async function translateMessage({ text, to, from = "auto", names = [], env = process.env, fetchImpl = fetch }: {
  text: string;
  to: DictationLanguageCode;
  from?: DictationLanguageCode | "auto";
  names?: readonly string[];
  env?: Env;
  fetchImpl?: typeof fetch;
}): Promise<TranslateResult> {
  let cfg;
  let token: string;
  try {
    cfg = gcpConfig(env);
    if (!cfg) return { status: 501, error: TRANSLATION_NOT_SET_UP };
    token = await gcpAccessToken(cfg.account, fetchImpl);
  } catch (e) {
    console.error(`[translate] sign-in: ${e instanceof GcpConfigError ? e.message : "failed"}`);
    return { status: 502, error: "Translation could not sign in. Ask your admin to check the language settings." };
  }
  const locked = lockCareTerms(text, names);
  const strong = STRONG_MODEL_LANGUAGES.includes(to) || (from !== "auto" && STRONG_MODEL_LANGUAGES.includes(from));
  const model = strong ? env.MULTILINGUAL_STRONG_MODEL?.trim() || GEMINI_STRONG_MODEL : env.MULTILINGUAL_STT_MODEL?.trim() || GEMINI_MODEL;
  const body = {
    contents: [{ role: "user", parts: [{ text: `${translatePrompt(to, from)}\n\nMessage:\n${locked.text}` }] }],
    generationConfig: strong ? { temperature: 0, maxOutputTokens: 4096, thinkingConfig: { thinkingBudget: 256 } } : { temperature: 0, maxOutputTokens: 2048 },
  };
  let res: Response;
  try {
    res = await fetchImpl(vertexGeminiUrl(cfg.project, cfg.region, model), { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    console.error("[translate] service unreachable");
    return { status: 502, error: "Translation is not reachable right now. Try again." };
  }
  if (!res.ok) {
    console.error(`[translate] service answered ${res.status}`);
    return { status: 502, error: "Translation failed. Try again." };
  }
  const data = (await res.json().catch(() => null)) as { candidates?: { content?: { parts?: { text?: string }[] } }[] } | null;
  const out = (data?.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? "").join("").trim();
  if (!out) return { status: 502, error: "Translation came back empty. Try again." };
  const restored = restoreCareTerms(locked, out);
  if (!restored.ok) return { status: 422, error: restored.error };
  return { status: 200, text: restored.text, terms: locked.terms };
}
