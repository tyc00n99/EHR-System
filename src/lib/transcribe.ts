import "server-only";

/**
 * Speech to text for Messages (Dec 10, 2026): dictation into the message box and the transcript
 * under a voice note. The audio goes from our server to Deepgram's Nova-3 Medical model, so the
 * key never reaches a browser and no audio passes through a third party the agency has not signed
 * a business associate agreement with. Set `DEEPGRAM_API_KEY` (with Deepgram's HIPAA BAA in place)
 * to turn it on; without it the route answers 501 with `fallback: true` and the composer uses the
 * browser's own recognition, on the device where the browser offers that.
 *
 * Never log the audio or the words. Errors carry only a status code.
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
  | { status: 501; error: string; fallback: true };

export interface TranscribeInput {
  /** The signed-in person, or null. */
  user: { id: string } | null;
  audio: ArrayBuffer;
  contentType: string;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
}

export function deepgramUrl(): string {
  const q = new URLSearchParams({ model: "nova-3-medical", smart_format: "true", punctuate: "true", filler_words: "false", language: "en-US" });
  for (const k of KEYTERMS) q.append("keyterm", k);
  return `https://api.deepgram.com/v1/listen?${q.toString()}`;
}

export async function transcribe({ user, audio, contentType, env = process.env, fetchImpl = fetch }: TranscribeInput): Promise<TranscribeResult> {
  if (!user) return { status: 401, error: "Sign in first." };
  const type = (contentType || "").toLowerCase();
  if (!AUDIO.test(type)) return { status: 415, error: "Send the recording as audio." };
  if (audio.byteLength === 0) return { status: 400, error: "Nothing was recorded." };
  if (audio.byteLength > MAX_AUDIO_BYTES) return { status: 413, error: "That recording is too long to transcribe. Keep it under a few minutes." };
  const key = env.DEEPGRAM_API_KEY?.trim();
  if (!key) return { status: 501, error: "Transcription is done on this device.", fallback: true };
  let res: Response;
  try {
    res = await fetchImpl(deepgramUrl(), { method: "POST", headers: { Authorization: `Token ${key}`, "Content-Type": type.split(";")[0] }, body: audio });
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
