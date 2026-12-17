/**
 * Message translation (Dec 14, 2026): names, shift times, service codes and EVV words are locked
 * before the text leaves, put back word for word, and a translation that drops or changes one is
 * refused rather than sent.
 */
import "./harness";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { test } from "node:test";
import { resetGcpTokenCache } from "@/lib/ai/gcp-auth";
import { languageBadge, lockCareTerms, restoreCareTerms, termsPreserved } from "@/lib/care-terms";
import { translateMessage } from "@/lib/translate";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const KEYFILE = { type: "service_account", project_id: "evvora", client_email: "t@evvora.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(), token_uri: "https://oauth2.googleapis.com/token" };
const ENV = { GOOGLE_CLOUD_PROJECT: "evvora", GOOGLE_SERVICE_ACCOUNT_JSON: Buffer.from(JSON.stringify(KEYFILE)).toString("base64") };

const DRAFT = "Can you cover Hal Lindqvist 2:00 PM to 6:00 PM? Bill it as H2015 U3 and clock in through EVV.";

/** A fake translator: echoes the placeholders through `transform`. */
function fakeFetch(transform: (locked: string) => string) {
  return (async (url: string, init: { body: string }) => {
    if (String(url).includes("oauth2")) return Response.json({ access_token: "tok", expires_in: 3600 });
    const prompt = JSON.parse(init.body).contents[0].parts[0].text as string;
    const locked = prompt.split("Message:\n")[1];
    return Response.json({ candidates: [{ content: { parts: [{ text: transform(locked) }] } }] });
  }) as unknown as typeof fetch;
}

test("names, times, HCPCS codes with modifiers and EVV are locked", () => {
  const l = lockCareTerms(DRAFT, ["Hal Lindqvist"]);
  assert.deepEqual(l.terms, ["Hal Lindqvist", "2:00 PM", "6:00 PM", "H2015 U3", "EVV"]);
  for (const term of l.terms) assert.ok(!l.text.includes(term), term);
  assert.match(l.text, /\[\[1\]\].*\[\[5\]\]/);
});

test("a faithful translation gets every term back verbatim", () => {
  const l = lockCareTerms(DRAFT, ["Hal Lindqvist"]);
  const out = restoreCareTerms(l, "Koj puas pab tau [[1]] [[2]] txog [[3]]? Sau nqi ua [[4]] thiab nkag siv [[5]].");
  assert.ok(out.ok);
  assert.ok(termsPreserved(l.terms, out.ok ? out.text : ""));
  assert.match(out.ok ? out.text : "", /Hal Lindqvist 2:00 PM txog 6:00 PM\? Sau nqi ua H2015 U3/);
});

test("a dropped or duplicated placeholder is refused", () => {
  const l = lockCareTerms(DRAFT, ["Hal Lindqvist"]);
  const dropped = restoreCareTerms(l, "Koj puas pab tau [[1]] [[2]] txog [[3]]? Sau nqi ua thiab nkag siv [[5]].");
  assert.equal(dropped.ok, false);
  assert.deepEqual(dropped.ok ? [] : dropped.missing, ["H2015 U3"]);
  assert.equal(restoreCareTerms(l, "[[1]] [[1]] [[2]] [[3]] [[4]] [[5]]").ok, false);
  assert.equal(restoreCareTerms(l, "[[1]] [[2]] [[3]] [[4]] [[5]] [[6]]").ok, false);
});

test("translateMessage keeps care terms through the service, and refuses when the model mangles one", async () => {
  resetGcpTokenCache();
  const ok = await translateMessage({ text: DRAFT, to: "hmn", from: "en", names: ["Hal Lindqvist"], env: ENV, fetchImpl: fakeFetch((t) => `TXLATED ${t}`) });
  assert.equal(ok.status, 200);
  if (ok.status === 200) {
    for (const term of ["Hal Lindqvist", "2:00 PM", "6:00 PM", "H2015 U3", "EVV"]) assert.ok(ok.text.includes(term), term);
    assert.ok(termsPreserved(ok.terms, ok.text));
  }
  const bad = await translateMessage({ text: DRAFT, to: "so", from: "en", names: ["Hal Lindqvist"], env: ENV, fetchImpl: fakeFetch((t) => t.replace("[[4]]", "H2015")) });
  assert.equal(bad.status, 422);
});

test("without the agency's cloud translation, nothing is sent anywhere", async () => {
  let called = false;
  const r = await translateMessage({ text: DRAFT, to: "es", env: {}, fetchImpl: (async () => { called = true; return Response.json({}); }) as unknown as typeof fetch });
  assert.equal(r.status, 501);
  assert.equal(called, false);
});

test("language badges", () => {
  assert.equal(languageBadge("hmn"), "HMN");
  assert.equal(languageBadge("so"), "SO");
  assert.equal(languageBadge("es"), "ES");
  assert.equal(languageBadge("en"), null);
  assert.equal(languageBadge(null), null);
});

test("a retired model (404) falls back to the next model, then the global endpoint", async () => {
  resetGcpTokenCache();
  const urls: string[] = [];
  const f = (async (url: string, init: { body: string }) => {
    if (String(url).includes("oauth2")) return Response.json({ access_token: "tok", expires_in: 3600 });
    urls.push(String(url));
    // Only the global endpoint still serves anything.
    if (!String(url).includes("locations/global")) return new Response("{}", { status: 404 });
    const prompt = JSON.parse(init.body).contents[0].parts[0].text as string;
    return Response.json({ candidates: [{ content: { parts: [{ text: prompt.split("Message:\n")[1] }] } }] });
  }) as unknown as typeof fetch;
  const r = await translateMessage({ text: "See you at 2:00 PM", to: "so", from: "en", env: { ...ENV, CLOUD_ML_REGION: "us-central1" }, fetchImpl: f });
  assert.equal(r.status, 200);
  assert.ok(urls[0].includes("us-central1") && urls[0].includes("gemini-3.8-flash"));
  assert.ok(urls.some((u) => u.includes("us-central1") && u.includes("gemini-3.5-flash")));
  assert.ok(urls.at(-1)!.includes("locations/global"));
});

test("a draft can be translated into English from another language", async () => {
  resetGcpTokenCache();
  let prompt = "";
  const f = (async (url: string, init: { body: string }) => {
    if (String(url).includes("oauth2")) return Response.json({ access_token: "tok", expires_in: 3600 });
    prompt = JSON.parse(init.body).contents[0].parts[0].text as string;
    return Response.json({ candidates: [{ content: { parts: [{ text: "I will be there at [[1]]" }] } }] });
  }) as unknown as typeof fetch;
  const r = await translateMessage({ text: "Waxaan imanayaa 2:00 PM.", to: "en", from: "so", env: ENV, fetchImpl: f });
  assert.equal(r.status, 200);
  if (r.status === 200) assert.equal(r.text, "I will be there at 2:00 PM.");
  assert.match(prompt, /from Somali into English/);
});

test("translation asks for minimal thinking, and retries at low when the model refuses minimal", async () => {
  resetGcpTokenCache();
  const levels: string[] = [];
  const f = (async (url: string, init: { body: string }) => {
    if (String(url).includes("oauth2")) return Response.json({ access_token: "tok", expires_in: 3600 });
    const body = JSON.parse(init.body);
    const level = body.generationConfig.thinkingConfig.thinkingLevel as string;
    levels.push(level);
    if (level === "minimal") return new Response("bad level", { status: 400 });
    const locked = body.contents[0].parts[0].text.split("Message:\n")[1];
    return Response.json({ candidates: [{ content: { parts: [{ text: `ES ${locked}` }] } }] });
  }) as unknown as typeof fetch;
  const r = await translateMessage({ text: "See you at the house.", to: "es", from: "en", env: ENV, fetchImpl: f });
  assert.equal(r.status, 200);
  assert.deepEqual(levels, ["minimal", "low"]);
  levels.length = 0;
  await translateMessage({ text: "See you at the house.", to: "hmn", from: "en", env: ENV, fetchImpl: f });
  assert.deepEqual(levels, ["low"]);
});
