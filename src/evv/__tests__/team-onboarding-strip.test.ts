import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import QRCode from "qrcode";
import { RoundedQr } from "@/components/rounded-qr";
import { QR_QUIET, alignmentCentres, inFinder, qrModel } from "@/lib/rounded-qr";
import { parseContact, rowProgress, stripSummary, type StripRow } from "@/lib/onboarding-strip";
import { StripActions, StripSummary } from "@/app/(app)/staff/onboarding-strip-view";

const URL = "https://evvorahealth.com/onboard/abcDEF0123456789abcDEF0123456789abcDEF0123";

test("rounded QR: real matrix, three squircle eyes, rounded dots, nothing in the centre", () => {
  const m = QRCode.create(URL, { errorCorrectionLevel: "M" }).modules;
  const model = qrModel(URL);
  assert.equal(model.size, m.size);
  assert.equal(model.box, m.size + QR_QUIET * 2);
  const qr = QRCode.create(URL, { errorCorrectionLevel: "M" });
  const centres = alignmentCentres(qr.version);
  assert.equal(model.aligns.length, centres.length);
  // Each alignment pattern really is one in the matrix: dark ring, light gap, dark centre.
  for (const [cx, cy] of centres) {
    assert.ok(m.get(cx, cy) && m.get(cx - 2, cy - 2) && m.get(cx + 2, cy) && !m.get(cx - 1, cy) && !m.get(cx + 1, cy + 1));
  }
  const inAlign = (x: number, y: number) => centres.some(([a, b]) => Math.abs(x - a) <= 2 && Math.abs(y - b) <= 2);
  // Every other dark module is a dot, and nothing else is.
  let dark = 0;
  for (let y = 0; y < m.size; y++) for (let x = 0; x < m.size; x++) if (m.get(x, y) && !inFinder(m.size, x, y) && !inAlign(x, y)) dark++;
  assert.equal(model.dots.length, dark);
  const set = new Set(model.dots.map(([x, y]) => `${x - QR_QUIET},${y - QR_QUIET}`));
  // The centre is drawn exactly as the matrix says: no cutout.
  const c = Math.floor(m.size / 2);
  for (let y = c - 3; y <= c + 3; y++) for (let x = c - 3; x <= c + 3; x++) if (!inAlign(x, y)) assert.equal(set.has(`${x},${y}`), Boolean(m.get(x, y)));

  const svg = renderToStaticMarkup(createElement(RoundedQr, { value: URL, label: "Walk-in onboarding QR code" }));
  assert.equal((svg.match(/data-qr-finder/g) ?? []).length, 3);
  assert.equal((svg.match(/rx="0.34"/g) ?? []).length, dark);
  assert.equal((svg.match(/width="0.72"/g) ?? []).length, dark);
  assert.equal((svg.match(/rx="1.05"/g) ?? []).length, 3);
  assert.match(svg, /A2\.1 2\.1/);
  assert.doesNotMatch(svg, /<image|<text|<foreignObject|<use/);
  assert.equal((svg.match(/data-qr-align/g) ?? []).length, centres.length);
  assert.equal((svg.match(/<rect/g) ?? []).length, 1 + 3 + centres.length + dark); // background, pupils, alignment centres, the dots
});

const row = (over: Partial<StripRow>): StripRow => ({ name: "Fatima Nur", status: "started", done: { about: true, availability: false, documents: false, sign: false }, ...over });

test("strip: zero in progress", () => {
  const html = renderToStaticMarkup(createElement(StripSummary, { rows: [] }));
  assert.match(html, /Mobile self-onboarding/);
  assert.match(html, />0 in progress</);
  assert.match(html, /#B4AEA7/);
  const actions = renderToStaticMarkup(createElement(StripActions, { count: 0, panel: null, qrOpen: false }));
  assert.match(actions, /Send invite/);
  assert.match(actions, /Scan to join/);
  assert.doesNotMatch(actions, /Review/);
  assert.equal((actions.match(/data-scan-to-join/g) ?? []).length, 1);
  assert.ok(actions.indexOf("Send invite") < actions.indexOf("Scan to join"));
});

test("strip: N in progress with Review N, one Scan to join, no Copy link", () => {
  const rows = [row({}), row({ name: "Abdi Warsame", status: "waiting", done: { about: false, availability: false, documents: false, sign: false } })];
  const html = renderToStaticMarkup(createElement(StripSummary, { rows }));
  assert.match(html, /2 in progress/);
  assert.match(html, /Fatima Nur \(25%\), Abdi Warsame \(0%\)/);
  assert.match(html, /#B85A3F/);
  const actions = renderToStaticMarkup(createElement(StripActions, { count: 2, panel: "review", qrOpen: true }));
  const order = ["Send invite", "Scan to join", "Review"].map((t) => actions.indexOf(t));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  assert.ok(order.every((i) => i >= 0));
  assert.equal((actions.match(/data-scan-to-join/g) ?? []).length, 1);
  assert.doesNotMatch(actions, /Copy link/);
  assert.doesNotMatch(html + actions, /245D|§/);
});

test("row progress and contact parsing", () => {
  assert.deepEqual(rowProgress(row({})), { pct: 25, step: "On Availability" });
  assert.deepEqual(rowProgress(row({ status: "submitted" })), { pct: 100, step: "Ready to approve" });
  assert.equal(rowProgress(row({ status: "waiting" })).pct, 0);
  assert.equal(stripSummary([1, 2, 3, 4].map((n) => row({ name: `P${n}` }))).preview, "P1 (25%), P2 (25%), P3 (25%), 1 more");
  assert.deepEqual(parseContact(" Fatima@Example.org "), { kind: "email", value: "fatima@example.org" });
  assert.deepEqual(parseContact("(612) 555-0142"), { kind: "phone", value: "(612) 555-0142" });
  assert.ok("error" in parseContact("555-0142"));
  assert.ok("error" in parseContact("fatima@"));
  assert.ok("error" in parseContact(""));
});
