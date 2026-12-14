import { test } from "node:test";
import assert from "node:assert/strict";
import {
  RENEWAL_GRACE_DAYS, bridgeEndDate, coversDay, onBridge, renewalStanding, serviceEndDate, uncoveredVisits, visitsForRenewal,
} from "@/lib/renewal-bridge";

const ag = { startDate: "2026-01-01", endDate: "2026-06-30" };

test("no renewal pending: the agreement's own dates, no bridge", () => {
  assert.equal(bridgeEndDate(ag), null);
  assert.equal(serviceEndDate(ag), "2026-06-30");
  assert.equal(coversDay(ag, "2026-06-30"), true);
  assert.equal(coversDay(ag, "2026-07-01"), false);
  assert.equal(onBridge(ag, "2026-07-01"), false);
});

test("a pending renewal stretches care 90 days past the end date", () => {
  const p = { ...ag, renewalRequestedOn: "2026-06-15" };
  assert.equal(RENEWAL_GRACE_DAYS, 90);
  assert.equal(bridgeEndDate(p), "2026-09-28");
  assert.equal(coversDay(p, "2026-09-28"), true);
  assert.equal(coversDay(p, "2026-09-29"), false);
  assert.equal(coversDay(p, "2025-12-31"), false, "never before the start");
  assert.equal(onBridge(p, "2026-06-30"), false, "the last authorized day is not bridge care");
  assert.equal(onBridge(p, "2026-07-01"), true);
});

test("standing: quiet while waiting, a follow-up at 30 days, urgent in the last two weeks", () => {
  const p = { ...ag, renewalRequestedOn: "2026-06-15" };
  assert.equal(renewalStanding(p, "2026-07-01").tone, "ok");
  const due = renewalStanding(p, "2026-07-15");
  assert.equal(due.followUpDue, true);
  assert.equal(due.daysWaiting, 30);
  assert.equal(due.tone, "warn");
  const late = renewalStanding(p, "2026-09-20");
  assert.equal(late.bridgeDaysLeft, 8);
  assert.equal(late.tone, "danger");
  assert.equal(renewalStanding(ag, "2026-07-15").pending, false);
});

test("uncovered notes: outside the dates, and the part past the units in date order", () => {
  const a = { ...ag, authorizedUnits: 100, priorUnitsUsed: 20 };
  const list = uncoveredVisits(a, [
    { id: "c", date: "2026-03-01", units: 40 },
    { id: "a", date: "2026-02-01", units: 30 },
    { id: "d", date: "2026-07-02", units: 16 },
    { id: "b", date: "2026-02-15", units: 20 },
  ]);
  // 20 prior + a 30 + b 20 = 70, then c 40 → 110: 10 of c's units are past the 100.
  assert.deepEqual(list.map((v) => [v.id, v.reason, v.uncoveredUnits]), [["c", "over_units", 10], ["d", "after_end", 16]]);
});

test("a renewal takes only the dated gap notes inside it", () => {
  const a = { ...ag, authorizedUnits: 1000 };
  const list = uncoveredVisits(a, [{ id: "x", date: "2026-07-05", units: 8 }, { id: "y", date: "2026-12-05", units: 8 }]);
  const moving = visitsForRenewal({ startDate: "2026-07-01", endDate: "2026-11-30" }, list);
  assert.deepEqual(moving.map((v) => v.id), ["x"]);
});
