import assert from "node:assert/strict";
import { test } from "node:test";
import { dateVariants, findOnPage, needlesFor, parseCodeMods, parseUsDate, usDate, type PlacedText } from "../../lib/extract-review";

// Split-pane document review (Dec 12, 2026). Lives beside the EVV tests because that is the folder
// `npm test` runs.

const item = (str: string, x: number, y: number, w = str.length * 6, h = 10): PlacedText => ({ str, x, y, w, h });

test("finds a value split across pdf.js runs, ignoring spacing and case", () => {
  const items = [item("RECIPIENT ID:", 10, 100), item("0591", 100, 100, 24), item("8244", 124, 100, 24)];
  const boxes = findOnPage(items, "05918244");
  assert.ok(boxes);
  assert.equal(boxes.length, 1);
  assert.equal(boxes[0].x, 100);
  assert.equal(boxes[0].w, 48);
});

test("trims a partial run to the matched characters", () => {
  const items = [item("S5130 TG  140", 0, 50, 78)];
  const [b] = findOnPage(items, "s5130 tg")!;
  assert.equal(b.x, 0);
  assert.ok(b.w > 40 && b.w < 50, `width ${b.w}`);
});

test("a match over two lines gives two boxes", () => {
  const items = [item("Kowalski,", 0, 10), item("Grace M.", 0, 24)];
  assert.equal(findOnPage(items, "Kowalski, Grace")!.length, 2);
});

test("missing text and one-character needles find nothing", () => {
  assert.equal(findOnPage([item("Hennepin", 0, 0)], "Ramsey"), null);
  assert.equal(findOnPage([item("A", 0, 0)], "A"), null);
});

test("dates are searched the ways letters print them", () => {
  assert.deepEqual(dateVariants("2026-07-01").slice(0, 3), ["07/01/2026", "07/01/26", "7/1/2026"]);
  assert.deepEqual(dateVariants(null), []);
  assert.equal(parseUsDate("7/1/26"), "2026-07-01");
  assert.equal(parseUsDate("13/01/2026"), null);
  assert.equal(usDate("2026-12-31"), "12/31/2026");
});

test("the model's own pointer comes before value fallbacks", () => {
  const r = needlesFor("pmi", [{ field: "pmi", text: "0591 8244", page: 2 }], ["05918244", "x"]);
  assert.deepEqual(r.needles, ["0591 8244", "05918244"]);
  assert.equal(r.page, 2);
});

test("code and modifiers split from one box", () => {
  assert.deepEqual(parseCodeMods("s5130 tg"), { code: "S5130", modifiers: ["TG"] });
  assert.deepEqual(parseCodeMods("S5135-UC-U3"), { code: "S5135", modifiers: ["UC", "U3"] });
});
