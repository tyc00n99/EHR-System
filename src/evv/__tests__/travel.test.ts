import { test } from "node:test";
import assert from "node:assert/strict";
import { driveBetween, driveMinutes, haversineMiles, roadMiles, tightGap } from "../../lib/travel";
import { zipCentroid } from "../../lib/mn-zip-centroids";

const mpls = { lat: 44.9778, lng: -93.265 };
const stPaul = { lat: 44.9537, lng: -93.09 };
const duluth = { lat: 46.7867, lng: -92.1005 };

test("haversine matches known distances", () => {
  assert.ok(Math.abs(haversineMiles(mpls, stPaul) - 8.6) < 0.3);
  assert.ok(Math.abs(haversineMiles(mpls, duluth) - 135) < 3);
  assert.equal(haversineMiles(mpls, mpls), 0);
});

test("road factor is 1.3", () => {
  assert.ok(Math.abs(roadMiles(mpls, stPaul) - haversineMiles(mpls, stPaul) * 1.3) < 1e-9);
});

test("short hops run at 30 mph, longer at 40, never under 5 minutes", () => {
  assert.equal(driveMinutes(mpls, mpls), 5);
  const near = { lat: mpls.lat + 0.05, lng: mpls.lng }; // ~3.45 mi straight, ~4.5 road
  assert.equal(driveMinutes(mpls, near), Math.ceil(((haversineMiles(mpls, near) * 1.3) / 30) * 60));
  // Minneapolis to St Paul is ~11 road miles, so 40 mph
  assert.equal(driveMinutes(mpls, stPaul), Math.ceil(((haversineMiles(mpls, stPaul) * 1.3) / 40) * 60));
  assert.ok(driveMinutes(mpls, duluth) > 200);
});

test("unknown points give no estimate, and gaps compare against drive time", () => {
  assert.equal(driveBetween(null, mpls), null);
  assert.equal(tightGap(30, 35), true);
  assert.equal(tightGap(30, 30), false);
  assert.equal(tightGap(0, null), false);
});

test("Minnesota ZIP centroids resolve offline", () => {
  const z = zipCentroid("55401-1234");
  assert.ok(z && Math.abs(z.lat - 44.98) < 0.1 && Math.abs(z.lng + 93.27) < 0.1);
  assert.equal(zipCentroid("10001"), null);
  assert.equal(zipCentroid(null), null);
});

/* ---------- impossible travel between visits (src/evv/travel.ts, Dec 14, 2026) ---------- */
import { detectImpossibleTravel, type TravelVisit } from "../travel";

const at = (hhmm: string) => new Date(`2026-09-20T${hhmm}:00-05:00`);
function v(id: string, person: string, inAt: string, outAt: string, inFix: { lat: number; lng: number; accuracy?: number } | null, outFix: { lat: number; lng: number; accuracy?: number } | null, o: Partial<TravelVisit> = {}): TravelVisit {
  return { visitId: id, personId: person, personName: `${person} Client`, clockInAt: at(inAt), clockOutAt: at(outAt), clockInCoords: inFix, clockOutCoords: outFix, ...o };
}
const north = (miles: number) => ({ lat: mpls.lat + miles / 69.05, lng: mpls.lng });

test("normal travel between clients passes", () => {
  // 8.6 miles in 40 minutes is 13 mph.
  const out = detectImpossibleTravel([v("a", "Jordan", "09:00", "11:00", mpls, mpls), v("b", "Riley", "11:40", "13:00", stPaul, stPaul)]);
  assert.equal(out.size, 0);
});

test("over 90 mph blocks and 70 mph warns, both notes carry the conflict", () => {
  const block = detectImpossibleTravel([v("a", "Jordan", "09:00", "11:00", mpls, mpls), v("b", "Riley", "11:06", "13:00", north(18.4), north(18.4))]);
  assert.equal(block.get("b")?.severity, "block");
  assert.equal(block.get("b")?.direction, "after");
  assert.equal(block.get("a")?.direction, "before");
  assert.equal(block.get("b")?.otherVisitId, "a");
  assert.ok(Math.abs(block.get("b")!.miles - 18.4) < 0.2);
  assert.equal(block.get("b")?.gapMinutes, 6);
  assert.ok(block.get("b")!.impliedMph > 170);
  const warn = detectImpossibleTravel([v("a", "Jordan", "09:00", "11:00", mpls, mpls), v("b", "Riley", "11:30", "13:00", north(35), north(35))]);
  assert.equal(warn.get("b")?.severity, "warn");
  assert.ok(warn.get("b")!.impliedMph >= 65 && warn.get("b")!.impliedMph <= 90);
});

test("a long hop with no gap at all blocks", () => {
  const out = detectImpossibleTravel([v("a", "Jordan", "09:00", "11:00", mpls, mpls), v("b", "Riley", "11:00", "13:00", north(3), north(3))]);
  assert.equal(out.get("b")?.severity, "block");
  assert.ok(Number.isFinite(out.get("b")!.impliedMph));
});

test("GPS accuracy is subtracted, so a noisy fix does not raise a false alarm", () => {
  // 2.5 raw miles in 1.5 minutes would block, but each fix is only good to 1.5 km.
  const noisy = detectImpossibleTravel([v("a", "Jordan", "09:00", "11:00", null, { ...mpls, accuracy: 1500 }), v("b", "Riley", "11:02", "13:00", { ...north(2.5), accuracy: 1500 }, null)]);
  assert.equal(noisy.size, 0);
});

test("protected addresses, missing GPS and shared care at one place are skipped", () => {
  const prot = detectImpossibleTravel([
    v("a", "Jordan", "09:00", "11:00", mpls, mpls, { clockOutLocationState: "protected_address" }),
    v("b", "Riley", "11:02", "13:00", north(20), north(20)),
  ]);
  assert.equal(prot.size, 0);
  assert.equal(detectImpossibleTravel([v("a", "Jordan", "09:00", "11:00", mpls, null), v("b", "Riley", "11:02", "13:00", north(20), north(20))]).size, 0);
  const shared = detectImpossibleTravel([
    v("a", "Jordan", "09:00", "11:00", mpls, mpls, { sharedCare: true }),
    v("b", "Riley", "11:00", "13:00", mpls, mpls, { sharedCare: true }),
  ]);
  assert.equal(shared.size, 0);
});

test("overlapping visits are left to the overlap rule; input order does not matter", () => {
  assert.equal(detectImpossibleTravel([v("a", "Jordan", "09:00", "11:00", mpls, mpls), v("b", "Riley", "10:30", "13:00", north(20), north(20))]).size, 0);
  const list = [v("c", "Sam", "14:00", "15:00", north(18.4), north(18.4)), v("a", "Jordan", "09:00", "11:00", mpls, mpls), v("b", "Riley", "11:06", "13:00", north(18.4), north(18.4))];
  const out = detectImpossibleTravel(list);
  assert.equal(out.get("b")?.otherVisitId, "a");
  assert.equal(out.has("c"), false);
  assert.deepEqual([...detectImpossibleTravel([...list].reverse()).entries()], [...out.entries()]);
});
