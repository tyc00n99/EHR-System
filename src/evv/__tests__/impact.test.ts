/**
 * Pre-edit DHS impact simulator (Dec 14, 2026): what a manual time edit does to the month's
 * real-time rate, with exactly the rounding the Compliance tab uses.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { editsLeft, liveVisitsToReach, pct, simulateManualEditImpact } from "@/evv/impact";

const compliantEdit = (compliant: number, complete: number, exempt = 0) =>
  simulateManualEditImpact({ currentCompliant: compliant, currentExemptLiveIn: exempt, currentComplete: complete, visitCurrentlyCountsAsCompliant: true, visitIsLiveInExempt: false });

test("exactly 80.0% is at the floor, and one more manual edit drops below it", () => {
  const r = compliantEdit(80, 100);
  assert.equal(r.currentPercent, 80);
  assert.equal(r.projectedPercent, 79);
  assert.equal(r.deltaPoints, -1);
  assert.equal(r.alreadyBelowFloor, false);
  assert.equal(r.crossesBelowFloor, true);
  assert.equal(r.manualEditsLeftNow, 0);
  assert.equal(r.manualEditsLeftBeforeFloor, 0);
  assert.equal(r.liveVisitsToReachFloor, 5); // 84/105 = 80.0%
});

test("crossing from 80.2% to 79.8% is flagged", () => {
  const r = compliantEdit(211, 263); // 80.23% shows 80.2; 210/263 = 79.85% shows 79.8
  assert.equal(r.currentPercent, 80.2);
  assert.equal(r.projectedPercent, 79.8);
  assert.equal(r.deltaPoints, -0.4);
  assert.equal(r.crossesBelowFloor, true);
  assert.equal(r.alreadyBelowFloor, false);
  assert.equal(r.manualEditsLeftNow, 0);
  assert.equal(r.manualEditsLeftBeforeFloor, 0);
  const safe = compliantEdit(802, 1000); // 80.2% to 80.1%, still above
  assert.equal(safe.deltaPoints, -0.1);
  assert.equal(safe.crossesBelowFloor, false);
  assert.equal(safe.manualEditsLeftNow, 2);
  assert.equal(safe.manualEditsLeftBeforeFloor, 1);
});

test("remaining budget is the exact count that keeps the rounded rate at or above the floor", () => {
  const r = compliantEdit(824, 1000); // 82.4%
  assert.equal(r.currentPercent, 82.4);
  assert.equal(r.projectedPercent, 82.3);
  assert.equal(r.manualEditsLeftNow, 24);
  assert.equal(r.manualEditsLeftBeforeFloor, 23);
  // Rounding counts: 7995/10000 = 79.95 rounds to 80.0, so it is still at the floor.
  assert.equal(pct(7995, 10000), 80);
  assert.equal(editsLeft(8000, 10000, 80), 5);
  assert.equal(pct(8000 - 6, 10000), 79.9);
  // Brute force across small months.
  for (let complete = 1; complete <= 60; complete++) for (let verified = 0; verified <= complete; verified++) {
    let k = 0;
    while (k < verified && (pct(verified - k - 1, complete) ?? 0) >= 80) k++;
    const expected = (pct(verified, complete) ?? 0) >= 80 ? k : 0;
    assert.equal(editsLeft(verified, complete, 80), expected, `${verified}/${complete}`);
    let n = 0;
    while ((pct(verified + n, complete + n) ?? 0) < 80) n++;
    assert.equal(liveVisitsToReach(verified, complete, 80), n, `reach ${verified}/${complete}`);
  }
});

test("a live-in exempt visit does not reduce the rate", () => {
  const r = simulateManualEditImpact({ currentCompliant: 70, currentExemptLiveIn: 11, currentComplete: 100, visitCurrentlyCountsAsCompliant: true, visitIsLiveInExempt: true });
  assert.equal(r.exempt, true);
  assert.equal(r.currentPercent, 81);
  assert.equal(r.projectedPercent, 81);
  assert.equal(r.deltaPoints, 0);
  assert.equal(r.crossesBelowFloor, false);
  assert.equal(r.manualEditsLeftBeforeFloor, r.manualEditsLeftNow);
});

test("an already noncompliant visit has no additional impact", () => {
  const r = simulateManualEditImpact({ currentCompliant: 85, currentExemptLiveIn: 0, currentComplete: 100, visitCurrentlyCountsAsCompliant: false, visitIsLiveInExempt: false });
  assert.equal(r.alreadyNoncompliant, true);
  assert.equal(r.projectedPercent, r.currentPercent);
  assert.equal(r.deltaPoints, 0);
  assert.equal(r.manualEditsLeftBeforeFloor, 5);
});

test("an empty month has no rate and no budget", () => {
  const r = compliantEdit(0, 0);
  assert.equal(r.currentPercent, null);
  assert.equal(r.projectedPercent, null);
  assert.equal(r.deltaPoints, 0);
  assert.equal(r.crossesBelowFloor, false);
  assert.equal(r.alreadyBelowFloor, false);
  assert.equal(r.manualEditsLeftBeforeFloor, 0);
  assert.equal(r.liveVisitsToReachFloor, 0);
});

test("already below the floor reports the live visits needed, and a custom floor is honoured", () => {
  const r = compliantEdit(70, 100);
  assert.equal(r.alreadyBelowFloor, true);
  assert.equal(r.crossesBelowFloor, false);
  assert.equal(r.liveVisitsToReachFloor, 55); // 124/155 = 80.0%, 123/154 = 79.9%
  assert.equal(liveVisitsToReach(69, 100, 80), r.liveVisitsToReachFloor);
  const custom = simulateManualEditImpact({ currentCompliant: 76, currentExemptLiveIn: 0, currentComplete: 100, visitCurrentlyCountsAsCompliant: true, visitIsLiveInExempt: false, dhsMinPercent: 75 });
  assert.equal(custom.floor, 75);
  assert.equal(custom.crossesBelowFloor, false);
  assert.equal(custom.manualEditsLeftBeforeFloor, 0);
});
