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
