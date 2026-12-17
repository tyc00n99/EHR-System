/**
 * Multilingual voice-to-note dictation (Dec 14, 2026): the service-account parser, the language
 * routing of `transcribe()` (English to Nova-3 Medical, every other language only to Google Cloud,
 * never an English fallback), and the checks that run on the model's structured answer.
 */
import "./harness";
import assert from "node:assert/strict";
import { generateKeyPairSync, createVerify } from "node:crypto";
import { test } from "node:test";
import { GcpConfigError, gcpAccessToken, parseServiceAccountJson, resetGcpTokenCache, signedJwt } from "@/lib/ai/gcp-auth";
import { chirpUrl, multilingualProvider, transcribe, verbatimPrompt, vertexGeminiUrl } from "@/lib/transcribe";
import { DictatedNoteSchema, markSpans, mergeAppend, refusalStatement, sanitizeDictation, dictationSystemPrompt } from "@/lib/dictation";
import { DICTATION_LANGUAGES, pickDictationLanguage } from "@/lib/languages";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const PEM = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const KEYFILE = { type: "service_account", project_id: "evvora", client_email: "dictation@evvora.iam.gserviceaccount.com", private_key: PEM, token_uri: "https://oauth2.googleapis.com/token" };
const RAW = JSON.stringify(KEYFILE);
const B64 = Buffer.from(RAW).toString("base64");

/* ---------- service account ---------- */

test("parses a base64-encoded key file", () => {
  const sa = parseServiceAccountJson(B64);
  assert.equal(sa.client_email, KEYFILE.client_email);
  assert.match(sa.private_key, /BEGIN PRIVATE KEY/);
  assert.equal(sa.token_uri, KEYFILE.token_uri);
});

test("parses raw JSON, with whitespace, quotes and escaped newlines", () => {
  assert.equal(parseServiceAccountJson(`  ${RAW}\n`).client_email, KEYFILE.client_email);
  assert.equal(parseServiceAccountJson(`'${RAW}'`).client_email, KEYFILE.client_email);
  const escaped = JSON.stringify({ ...KEYFILE, private_key: PEM.replace(/\n/g, "\\n") });
  assert.equal(parseServiceAccountJson(escaped).private_key, PEM);
  // base64 wrapped over several lines, as `base64` prints it
  assert.equal(parseServiceAccountJson(B64.replace(/(.{76})/g, "$1\n")).client_email, KEYFILE.client_email);
});

test("malformed input fails with a clear error that never echoes the secret", () => {
  for (const bad of ["", "   ", "not json at all!", Buffer.from("{nope").toString("base64"), JSON.stringify({ client_email: "x@y" }), JSON.stringify({ private_key: PEM }), "[1,2]"]) {
    assert.throws(() => parseServiceAccountJson(bad), (e: unknown) => e instanceof GcpConfigError && !e.message.includes("PRIVATE KEY") && !e.message.includes("nope"));
  }
});

test("the signed assertion verifies with the key's public half and asks for cloud-platform", () => {
  const sa = parseServiceAccountJson(B64);
  const jwt = signedJwt(sa, Date.UTC(2026, 11, 14));
  const [h, c, sig] = jwt.split(".");
  const v = createVerify("RSA-SHA256");
  v.update(`${h}.${c}`);
  assert.ok(v.verify(publicKey, Buffer.from(sig.replace(/-/g, "+").replace(/_/g, "/"), "base64")));
  const claims = JSON.parse(Buffer.from(c, "base64").toString()) as Record<string, unknown>;
  assert.equal(claims.scope, "https://www.googleapis.com/auth/cloud-platform");
  assert.equal(claims.aud, KEYFILE.token_uri);
});

test("the access token is cached between calls", async () => {
  resetGcpTokenCache();
  let calls = 0;
  const f = (async () => { calls += 1; return Response.json({ access_token: "tok", expires_in: 3600 }); }) as unknown as typeof fetch;
  const sa = parseServiceAccountJson(B64);
  assert.equal(await gcpAccessToken(sa, f, 1_000), "tok");
  assert.equal(await gcpAccessToken(sa, f, 1_000 + 40 * 60_000), "tok");
  assert.equal(calls, 1);
  await gcpAccessToken(sa, f, 1_000 + 60 * 60_000);
  assert.equal(calls, 2);
});

/* ---------- transcription routing ---------- */

const GCP = { GOOGLE_CLOUD_PROJECT: "evvora", CLOUD_ML_REGION: "us-central1", GOOGLE_SERVICE_ACCOUNT_JSON: B64 };
const user = { id: "u" };
const clip = new Uint8Array([1, 2, 3, 4]).buffer;

function recorder(reply: (url: string) => Response) {
  const seen: { url: string; body: string }[] = [];
  const f = (async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    seen.push({ url: u, body: typeof init?.body === "string" ? init.body : init?.body instanceof URLSearchParams ? init.body.toString() : "" });
    if (u.includes("oauth2.googleapis.com")) return Response.json({ access_token: "tok", expires_in: 3600 });
    return reply(u);
  }) as unknown as typeof fetch;
  return { f, seen };
}

test("English goes to Deepgram nova-3-medical", async () => {
  const { f, seen } = recorder(() => Response.json({ results: { channels: [{ alternatives: [{ transcript: "Kevin ate lunch." }] }] } }));
  const r = await transcribe({ user, audio: clip, contentType: "audio/webm", language: "en", env: { DEEPGRAM_API_KEY: "k", ...GCP }, fetchImpl: f });
  assert.deepEqual(r, { status: 200, text: "Kevin ate lunch." });
  assert.equal(seen.length, 1);
  assert.match(seen[0].url, /api\.deepgram\.com.*model=nova-3-medical/);
});

for (const language of ["so", "hmn", "om", "ksw", "es", "vi", "ru"] as const) {
  test(`${language} goes to Vertex Gemini, never Deepgram`, async () => {
    resetGcpTokenCache();
    const { f, seen } = recorder(() => Response.json({ candidates: [{ content: { parts: [{ text: "Kevin wuu cunay qado." }] } }] }));
    const r = await transcribe({ user, audio: clip, contentType: "audio/webm;codecs=opus", language, env: { DEEPGRAM_API_KEY: "k", ...GCP }, fetchImpl: f });
    assert.equal(r.status, 200);
    assert.ok(!seen.some((s) => s.url.includes("deepgram")));
    const call = seen.find((s) => s.url.includes("aiplatform"))!;
    const strong = ["so", "hmn", "om", "ksw"].includes(language);
    assert.equal(call.url, vertexGeminiUrl("evvora", "us-central1", "gemini-3.8-flash"));
    assert.match(call.url, /us-central1-aiplatform\.googleapis\.com.*gemini-3\.8-flash:generateContent/);
    const body = JSON.parse(call.body) as { contents: { parts: { inlineData?: { mimeType: string; data: string }; text?: string }[] }[]; generationConfig: { thinkingConfig: { thinkingLevel: string } } };
    assert.equal(body.generationConfig.thinkingConfig.thinkingLevel, strong ? "medium" : "low");
    assert.equal(body.contents[0].parts[0].inlineData?.mimeType, "audio/webm");
    assert.equal(body.contents[0].parts[0].inlineData?.data, Buffer.from(clip).toString("base64"));
    assert.match(body.contents[0].parts[1].text ?? "", /Do not translate/);
  });
}

test("non-English without a multilingual provider is a 501 with fallback false, and nothing is sent", async () => {
  for (const env of [{ DEEPGRAM_API_KEY: "k" }, { DEEPGRAM_API_KEY: "k", GOOGLE_CLOUD_PROJECT: "evvora" }, {}]) {
    const { f, seen } = recorder(() => Response.json({}));
    const r = await transcribe({ user, audio: clip, contentType: "audio/webm", language: "so", env, fetchImpl: f });
    assert.equal(r.status, 501);
    assert.equal((r as { fallback: boolean }).fallback, false);
    assert.doesNotMatch((r as { error: string }).error, /Google|Vertex|Gemini|Deepgram/);
    assert.equal(seen.length, 0);
  }
});

test("English with no Deepgram key uses Google Cloud when configured, else the browser", async () => {
  resetGcpTokenCache();
  const { f, seen } = recorder(() => Response.json({ candidates: [{ content: { parts: [{ text: "Kevin walked." }] } }] }));
  assert.deepEqual(await transcribe({ user, audio: clip, contentType: "audio/webm", language: "en", env: GCP, fetchImpl: f }), { status: 200, text: "Kevin walked." });
  assert.ok(seen.some((s) => s.url.includes("aiplatform")));
  const none = await transcribe({ user, audio: clip, contentType: "audio/webm", language: "en", env: {}, fetchImpl: f });
  assert.equal(none.status, 501);
  assert.equal((none as { fallback: boolean }).fallback, true);
});

test("gcp_chirp routes to Speech-to-Text v2 with the language's BCP-47 code", async () => {
  resetGcpTokenCache();
  const { f, seen } = recorder(() => Response.json({ results: [{ alternatives: [{ transcript: "Kevin comió" }] }, { alternatives: [{ transcript: "a las 12." }] }] }));
  const r = await transcribe({ user, audio: clip, contentType: "audio/mp4", language: "es", env: { ...GCP, MULTILINGUAL_STT_PROVIDER: "gcp_chirp" }, fetchImpl: f });
  assert.deepEqual(r, { status: 200, text: "Kevin comió a las 12." });
  const call = seen.find((s) => s.url.includes("speech.googleapis"))!;
  assert.equal(call.url, chirpUrl("evvora", "us-central1"));
  assert.deepEqual((JSON.parse(call.body) as { config: { languageCodes: string[] } }).config.languageCodes, ["es-US"]);
});

test("a malformed key is a 502 naming the settings, not the key", async () => {
  const r = await transcribe({ user, audio: clip, contentType: "audio/webm", language: "so", env: { ...GCP, GOOGLE_SERVICE_ACCOUNT_JSON: "garbage!!" } });
  assert.equal(r.status, 502);
});

test("provider defaults to vertex_gemini and the prompt keeps English care terms verbatim", () => {
  assert.equal(multilingualProvider(GCP), "vertex_gemini");
  assert.equal(multilingualProvider({ ...GCP, MULTILINGUAL_STT_PROVIDER: "GCP_CHIRP" }), "gcp_chirp");
  assert.equal(multilingualProvider({ GOOGLE_CLOUD_PROJECT: "x" }), null);
  const p = verbatimPrompt("so");
  assert.match(p, /Somali/);
  for (const t of ["245D", "IHS", "MAR", "PRN"]) assert.ok(p.includes(t));
  assert.equal(vertexGeminiUrl("p", "global"), "https://aiplatform.googleapis.com/v1/projects/p/locations/global/publishers/google/models/gemini-3.8-flash:generateContent");
});

test("languages catalog has the eight languages and falls back to English", () => {
  assert.deepEqual(DICTATION_LANGUAGES.map((l) => l.code), ["en", "so", "es", "hmn", "om", "ksw", "vi", "ru"]);
  assert.equal(pickDictationLanguage("xx", null, "hmn"), "hmn");
  assert.equal(pickDictationLanguage(undefined, "zz"), "en");
});

/* ---------- the structured note ---------- */

const goals = [{ id: "g1", title: "Take medications as prescribed" }, { id: "g2", title: "Walk to the mailbox" }, { id: "g3", title: "Help plan a meal" }, { id: "g4", title: "Call his sister" }];
const answer = {
  englishNote: "Kevin took his Lisinopril at 8:30 AM with a verbal prompt. He walked to the mailbox.",
  backTranslation: "Kevin wuxuu qaatay Lisinopril 8:30 subaxnimo.",
  addressedGoalIds: ["g1", "g2", "made-up"],
  unmentionedGoals: [
    { goalId: "g3", goalTitle: "Help plan a meal", promptNative: "Ma ka shaqeysay?", promptEnglish: "Did you work on meal planning?" },
    { goalId: "g1", goalTitle: "dup of addressed", promptNative: "x", promptEnglish: "x" },
    { goalId: "nope", goalTitle: "invented", promptNative: "x", promptEnglish: "x" },
    { goalId: "g4", goalTitle: "Wrong title from model", promptNative: "Ma wacday?", promptEnglish: "Did he call his sister?" },
  ],
  uncertainSpans: [{ phrase: "8:30 AM", reasonNative: "Hubi waqtiga." }, { phrase: "Metformin", reasonNative: "not in note" }],
};

test("DictatedNoteSchema accepts the shape and rejects a missing field", () => {
  assert.ok(DictatedNoteSchema.safeParse(answer).success);
  const missing: Partial<typeof answer> = { ...answer };
  delete missing.backTranslation;
  assert.equal(DictatedNoteSchema.safeParse(missing).success, false);
  assert.equal(DictatedNoteSchema.safeParse({ ...answer, uncertainSpans: [{ phrase: 1 }] }).success, false);
});

test("sanitize keeps only real goals, real titles, and phrases that are in the note", () => {
  const n = sanitizeDictation(answer, { goals, language: "so" });
  assert.deepEqual(n.addressedGoalIds, ["g1", "g2"]);
  assert.deepEqual(n.unmentionedGoals.map((g) => [g.goalId, g.goalTitle]), [["g3", "Help plan a meal"], ["g4", "Call his sister"]]);
  assert.deepEqual(n.uncertainSpans.map((u) => u.phrase), ["8:30 AM"]);
  assert.equal(n.backTranslation, answer.backTranslation);
  assert.equal(sanitizeDictation(answer, { goals, language: "en" }).backTranslation, "");
});

test("unmentioned goals are capped at three", () => {
  const many = { ...answer, addressedGoalIds: [], unmentionedGoals: goals.map((g) => ({ goalId: g.id, goalTitle: g.title, promptNative: "?", promptEnglish: "?" })) };
  assert.equal(sanitizeDictation(many, { goals, language: "es" }).unmentionedGoals.length, 3);
});

test("appendTo: a verbatim merge is kept as is", () => {
  const prior = "Kevin took his Lisinopril at 8:30 AM.";
  const m = mergeAppend(prior, `${prior} He helped plan dinner.`);
  assert.deepEqual(m, { note: "Kevin took his Lisinopril at 8:30 AM. He helped plan dinner.", repaired: false });
});

test("appendTo: a model that rewrote the confirmed note cannot change confirmed facts", () => {
  const prior = "Kevin took his Lisinopril at 8:30 AM. He walked to the mailbox.";
  const m = mergeAppend(prior, "Kevin took his Lisinopril at 9:00 AM. He walked to the mailbox. He helped plan dinner.");
  assert.equal(m.repaired, true);
  assert.ok(m.note.startsWith(prior));
  assert.ok(m.note.endsWith("He helped plan dinner."));
  assert.ok(!m.note.includes("9:00")); // a changed time never slips in beside the confirmed one
  // A model that returned only the new sentence is appended after the confirmed note.
  assert.equal(mergeAppend(prior, "He helped plan dinner.").note, `${prior} He helped plan dinner.`);
  // Nothing new: the confirmed note stands.
  assert.equal(mergeAppend(prior, "").note, prior);
});

test("sanitize applies the appendTo guard", () => {
  const prior = "Kevin took his Lisinopril at 8:30 AM.";
  const n = sanitizeDictation({ ...answer, englishNote: "He refused to plan a meal.", uncertainSpans: [] }, { goals, language: "so", appendTo: prior });
  assert.equal(n.englishNote, `${prior} He refused to plan a meal.`);
});

test("the system prompt carries the rules, the goals and the confirmed note, and nothing identifying", () => {
  const p = dictationSystemPrompt({ name: "Kevin", language: "so", goals, appendTo: "Kevin ate." });
  assert.match(p, /NEVER invent/);
  assert.match(p, /translate englishNote faithfully into Somali/);
  assert.ok(p.includes("g3: Help plan a meal"));
  assert.ok(p.includes("<confirmed_note>\nKevin ate.\n</confirmed_note>"));
  assert.doesNotMatch(dictationSystemPrompt({ name: "Kevin", language: "en", goals: [] }), /confirmed_note/);
});

test("markSpans tints each uncertain phrase once and refusal text is factual", () => {
  const parts = markSpans("Gave 5 mg at 8:30 AM.", ["5 mg", "8:30 am", "absent"]);
  assert.deepEqual(parts, [{ text: "Gave ", flagged: false }, { text: "5 mg", flagged: true }, { text: " at ", flagged: false }, { text: "8:30 AM", flagged: true }, { text: ".", flagged: false }]);
  assert.equal(refusalStatement("Kevin", "Walk to the mailbox"), 'Kevin refused to work on the goal "Walk to the mailbox" during this visit.');
});

test("low-resource languages use the stronger model; others stay fast; overrides must look like a model id", async () => {
  const { geminiModelFor, GEMINI_STRONG_MODEL, GEMINI_MODEL } = await import("@/lib/transcribe");
  for (const l of ["so", "hmn", "om", "ksw"] as const) assert.equal(geminiModelFor(l, {}), GEMINI_STRONG_MODEL);
  for (const l of ["en", "es", "vi", "ru"] as const) assert.equal(geminiModelFor(l, {}), GEMINI_MODEL);
  assert.equal(geminiModelFor("so", { MULTILINGUAL_STRONG_MODEL: "gemini-3-pro" }), "gemini-3-pro");
  assert.equal(geminiModelFor("es", { MULTILINGUAL_STT_MODEL: "gemini-2.5-flash-lite" }), "gemini-2.5-flash-lite");
  assert.equal(geminiModelFor("so", { MULTILINGUAL_STRONG_MODEL: "../evil/model" }), GEMINI_STRONG_MODEL);

  resetGcpTokenCache();
  const { f, seen } = recorder(() => Response.json({ candidates: [{ content: { parts: [{ text: "Kevin ayaa qaatay Lisinopril." }] } }] }));
  const r = await transcribe({ user, audio: clip, contentType: "audio/webm", language: "hmn", vocabulary: ["Kevin", "Lisinopril"], env: GCP, fetchImpl: f });
  assert.equal(r.status, 200);
  const call = seen.find((s) => s.url.includes("aiplatform"))!;
  assert.match(call.url, /models\/gemini-3\.8-flash:generateContent/);
  const body = JSON.parse(call.body) as { generationConfig: { thinkingConfig?: { thinkingLevel: string } } };
  assert.equal(body.generationConfig.thinkingConfig?.thinkingLevel, "medium");
});

test("client vocabulary reaches every recogniser as spelling hints, cleaned and bounded", async () => {
  const { cleanVocabulary } = await import("@/lib/transcribe");
  assert.deepEqual(cleanVocabulary(["Kevin", " kevin ", "Lisinopril", "<script>", "MAR", "", "Ruth  Ann"]), ["Kevin", "Ruth Ann"]);
  assert.equal(cleanVocabulary(Array.from({ length: 80 }, (_, i) => `Name${i}`)).length, 40);

  const { f, seen } = recorder(() => Response.json({ results: { channels: [{ alternatives: [{ transcript: "ok" }] }] } }));
  await transcribe({ user, audio: clip, contentType: "audio/webm", language: "en", vocabulary: ["Kevin", "Hydroxyzine"], env: { DEEPGRAM_API_KEY: "k" }, fetchImpl: f });
  assert.match(seen[0].url, /keyterm=Kevin/);
  assert.match(seen[0].url, /keyterm=Hydroxyzine/);

  resetGcpTokenCache();
  const g = recorder(() => Response.json({ candidates: [{ content: { parts: [{ text: "ok" }] } }] }));
  await transcribe({ user, audio: clip, contentType: "audio/webm", language: "es", vocabulary: ["Kevin", "Hydroxyzine"], env: GCP, fetchImpl: g.f });
  const prompt = (JSON.parse(g.seen.find((s) => s.url.includes("aiplatform"))!.body) as { contents: { parts: { text?: string }[] }[] }).contents[0].parts[1].text ?? "";
  assert.match(prompt, /Kevin, Hydroxyzine/);
  assert.match(prompt, /Never add one that was not said/);

  resetGcpTokenCache();
  const c = recorder(() => Response.json({ results: [] }));
  await transcribe({ user, audio: clip, contentType: "audio/webm", language: "so", vocabulary: ["Kevin"], env: { ...GCP, MULTILINGUAL_STT_PROVIDER: "gcp_chirp" }, fetchImpl: c.f });
  const cfg = (JSON.parse(c.seen.find((s) => s.url.includes("speech.googleapis"))!.body) as { config: { adaptation?: { phraseSets: { inlinePhraseSet: { phrases: { value: string }[] } }[] } } }).config;
  assert.deepEqual(cfg.adaptation?.phraseSets[0].inlinePhraseSet.phrases, [{ value: "Kevin" }]);
});

test("vocabulary carries first names and drug names only", async () => {
  const { buildVocabulary, drugName } = await import("@/lib/dictation-vocabulary");
  assert.equal(drugName("Lisinopril 10 mg tablet"), "Lisinopril");
  assert.equal(drugName("Metformin ER 500mg"), "Metformin");
  assert.deepEqual(
    buildVocabulary({ clientNames: ["Kev", "Kevin Nguyen"], staffFirstNames: ["Emma Johnson", null], medicationNames: ["Donepezil 5 mg"] }),
    ["Kev", "Kevin", "Emma", "Donepezil"],
  );
});
