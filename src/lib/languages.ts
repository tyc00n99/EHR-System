/**
 * Languages a caregiver can dictate a shift note in (Dec 14, 2026). Client-safe.
 *
 * The note that goes into the 245D record is always English. Every other language is transcribed by
 * a server-side speech service under the agency's cloud agreement, written up in English, and then
 * translated back into the caregiver's language so they can check every fact before it is used.
 * `bcp47` picks the on-device voice for "Listen"; it is never used for recognition outside English.
 */
export const DICTATION_LANGUAGES = [
  { code: "en", englishName: "English", nativeLabel: "English", bcp47: "en-US" },
  { code: "so", englishName: "Somali", nativeLabel: "Soomaali", bcp47: "so-SO" },
  { code: "es", englishName: "Spanish", nativeLabel: "Español", bcp47: "es-US" },
  { code: "hmn", englishName: "Hmong", nativeLabel: "Hmoob", bcp47: "hmn" },
  { code: "om", englishName: "Oromo", nativeLabel: "Afaan Oromoo", bcp47: "om-ET" },
  { code: "ksw", englishName: "Karen", nativeLabel: "Karen (ကညီ)", bcp47: "ksw" },
  { code: "vi", englishName: "Vietnamese", nativeLabel: "Tiếng Việt", bcp47: "vi-VN" },
  { code: "ru", englishName: "Russian", nativeLabel: "Русский", bcp47: "ru-RU" },
] as const;

export type DictationLanguage = (typeof DICTATION_LANGUAGES)[number];
export type DictationLanguageCode = DictationLanguage["code"];

export const DICTATION_LANGUAGE_CODES = DICTATION_LANGUAGES.map((l) => l.code) as unknown as readonly [DictationLanguageCode, ...DictationLanguageCode[]];

export function isDictationLanguage(v: unknown): v is DictationLanguageCode {
  return typeof v === "string" && DICTATION_LANGUAGES.some((l) => l.code === v);
}

export function dictationLanguage(code: string | null | undefined): DictationLanguage {
  return DICTATION_LANGUAGES.find((l) => l.code === code) ?? DICTATION_LANGUAGES[0];
}

/** The first valid code among the candidates, else English. */
export function pickDictationLanguage(...candidates: unknown[]): DictationLanguageCode {
  for (const c of candidates) if (isDictationLanguage(c)) return c;
  return "en";
}
