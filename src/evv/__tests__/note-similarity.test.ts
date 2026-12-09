import { test } from "node:test";
import assert from "node:assert/strict";
import { bestMatch, fingerprint, overlapRanges, ruleHits, ruleTriggered, segments, textSimilarity } from "../../lib/note-similarity";

const A = "Arrived at 8:00 AM; Hal was awake and in good spirits. With one verbal prompt he completed his morning hygiene routine, prepared oatmeal for breakfast, and walked to the mailbox. Tidied kitchen prior to 12:00 PM handoff.";

test("identical notes score 100, punctuation and case ignored", () => {
  assert.equal(textSimilarity(A, A.toUpperCase().replace(/[.;,]/g, "")), 100);
});

test("a reused note with one sentence changed lands in the high-overlap band", () => {
  const B = A.replace("Tidied kitchen prior to 12:00 PM handoff.", "Reviewed calendar at 11:45a.");
  const pct = textSimilarity(A, B);
  assert.ok(pct >= 75 && pct < 100, `got ${pct}`);
});

test("different visits score low", () => {
  const C = "Hal asked to add sliced strawberries, used the stove timer on his own, and marked next Tuesday's county check-in on the kitchen calendar.";
  assert.ok(textSimilarity(A, C) < 40);
});

test("empty text scores 0", () => {
  assert.equal(textSimilarity("", A), 0);
});

test("bestMatch picks the closest baseline", () => {
  const r = bestMatch(A, [{ id: "x", fp: fingerprint("Completely unrelated words about a library trip.") }, { id: "y", fp: fingerprint(A) }]);
  assert.equal(r?.match.id, "y");
  assert.equal(r?.pct, 100);
});

test("overlap ranges mark only shared phrasing", () => {
  const B = "Hal was awake and in good spirits. He chose strawberries today.";
  const segs = segments(B, overlapRanges(B, A));
  assert.equal(segs[0].hit, true);
  assert.match(segs[0].text, /^Hal was awake and in good spirits\.$/);
  assert.equal(segs.some((s) => s.hit && /strawberries/.test(s.text)), false);
});

test("rolling rule: 2 of the last 7 at 80% or more", () => {
  assert.equal(ruleHits([86, 29, 83, 41, 34, 28, 31]), 2);
  assert.equal(ruleTriggered([86, 29, 83, 41, 34, 28, 31]), true);
  assert.equal(ruleTriggered([86, 29, 40, null, 34, 28, 31, 95]), false);
});
