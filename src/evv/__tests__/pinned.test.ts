import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PIN_MIN_PX, clampPinWidth, defaultPinWidth, dragWidth, parsePinParam, parsePinRef, pinAllowed, pinBounds,
  readStoredPin, settlePin, snippet, storedPin, widthVelocity,
} from "../../lib/pinned";

const ID = "3f2a91bc-1234-4abc-9def-0123456789ab";

test("width clamps between 320px and 52% of the window", () => {
  assert.deepEqual(pinBounds(1440), { min: 320, max: 749 });
  assert.equal(clampPinWidth(100, 1440), 320);
  assert.equal(clampPinWidth(2000, 1440), 749);
  assert.equal(clampPinWidth(500.4, 1440), 500);
  assert.equal(clampPinWidth(Number.NaN, 1440), defaultPinWidth(1440));
  // The dock opens at 364px (1A kit), on any desktop wide enough to hold it.
  assert.equal(defaultPinWidth(1440), 364);
  assert.equal(defaultPinWidth(1024), 364);
  // A window too narrow for 364px gets the most the bounds allow.
  assert.equal(defaultPinWidth(500), pinBounds(500).max);
  assert.ok(pinBounds(500).max >= PIN_MIN_PX);
});

test("dragging is 1:1 inside the bounds and resists past them", () => {
  assert.equal(dragWidth(500, 1440), 500);
  const over = dragWidth(749 + 200, 1440);
  assert.ok(over > 749 && over < 749 + 200, "rubber band past the max");
  const under = dragWidth(320 - 60, 1440);
  assert.ok(under < 320 && under > 260, "rubber band past the min");
  // Progressive: each extra pixel moves it less.
  assert.ok(dragWidth(749 + 400, 1440) - dragWidth(749 + 300, 1440) < dragWidth(749 + 100, 1440) - dragWidth(749, 1440));
});

test("a slow release snaps to the nearest of 34, 42 and 50%", () => {
  assert.deepEqual(settlePin(500, 0, 1440), { kind: "snap", widthPx: 490 }); // 34%
  assert.deepEqual(settlePin(590, 0, 1440), { kind: "snap", widthPx: 605 }); // 42%
  assert.deepEqual(settlePin(700, 0, 1440), { kind: "snap", widthPx: 720 }); // 50%
  // Momentum carries a gentle throw to the next snap.
  assert.deepEqual(settlePin(560, 1, 1440), { kind: "snap", widthPx: 720 });
});

test("dragged past the edge, or flicked outward, it unpins", () => {
  assert.deepEqual(settlePin(239, 0, 1440), { kind: "unpin" });
  assert.deepEqual(settlePin(420, -1.5, 1440), { kind: "unpin" });
  // A fast flick from far out is a resize, not a dismissal.
  assert.equal(settlePin(700, -1.5, 1440).kind, "snap");
  // Slow inward drift near the minimum stays pinned.
  assert.equal(settlePin(330, -0.2, 1440).kind, "snap");
});

test("velocity comes from the last 80ms of samples", () => {
  assert.equal(widthVelocity([]), 0);
  assert.equal(widthVelocity([{ t: 0, w: 500 }]), 0);
  const v = widthVelocity([{ t: 0, w: 900 }, { t: 100, w: 600 }, { t: 140, w: 560 }, { t: 180, w: 500 }]);
  assert.equal(v, -1.25); // (500 - 600) / (180 - 100)
});

test("query validation: only the three types and a UUID", () => {
  assert.deepEqual(parsePinRef("client", ID), { type: "client", id: ID });
  assert.deepEqual(parsePinRef("visit", ID.toUpperCase()), { type: "visit", id: ID });
  assert.equal(parsePinRef("person", ID), null);
  assert.equal(parsePinRef("client", "123"), null);
  assert.equal(parsePinRef("client", `${ID}' or 1=1`), null);
  assert.equal(parsePinRef(null, ID), null);
  assert.deepEqual(parsePinParam(`staff:${ID}`), { type: "staff", id: ID });
  assert.equal(parsePinParam("staff"), null);
  assert.equal(parsePinParam(null), null);
});

test("auth gating by ability", () => {
  assert.equal(pinAllowed(["all_clients"], "client"), true);
  assert.equal(pinAllowed(["review"], "client"), true);
  assert.equal(pinAllowed([], "client"), false);
  assert.equal(pinAllowed(["all_clients"], "staff"), false);
  assert.equal(pinAllowed(["view_team"], "staff"), true);
  assert.equal(pinAllowed(["edit_visits"], "visit"), true);
  assert.equal(pinAllowed(["review"], "visit"), true);
  assert.equal(pinAllowed(["all_clients", "view_team"], "visit"), false);
});

test("storage holds only { type, id } and drops anything else", () => {
  const raw = storedPin({ type: "client", id: ID });
  assert.deepEqual(Object.keys(JSON.parse(raw)).sort(), ["id", "type"]);
  // Something that slipped a name in is re-read without it.
  assert.deepEqual(readStoredPin(JSON.stringify({ type: "client", id: ID, name: "Kevin Nguyen", pmi: "12345678" })), { type: "client", id: ID });
  assert.equal(readStoredPin(JSON.stringify({ type: "client", name: "Kevin Nguyen" })), null);
  assert.equal(readStoredPin("not json"), null);
  assert.equal(readStoredPin(null), null);
});

test("narrative snippets stop at a word", () => {
  assert.equal(snippet(null), null);
  assert.equal(snippet("  short  note "), "short note");
  const s = snippet("word ".repeat(100), 40)!;
  assert.ok(s.length <= 41 && s.endsWith("…") && !s.includes("wor…"));
});
