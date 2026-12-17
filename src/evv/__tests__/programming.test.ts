import { test } from "node:test";
import assert from "node:assert/strict";
import { addMonthsIso, nextProgressReview } from "../../lib/programming";

test("adding months clamps to the month's last day", () => {
  assert.equal(addMonthsIso("2026-08-31", 6), "2027-02-28");
  assert.equal(addMonthsIso("2026-03-15", 6), "2026-09-15");
});

test("after a finalized review the next one is six months past its period end, and can be overdue", () => {
  assert.deepEqual(nextProgressReview({ lastFinalEnd: "2026-09-15", serviceStart: "2025-03-15" }, "2026-12-17"), { due: "2027-03-15", overdue: false });
  assert.deepEqual(nextProgressReview({ lastFinalEnd: "2026-05-01", serviceStart: null }, "2026-12-17"), { due: "2026-11-01", overdue: true });
});

test("with no review on file it is the next six-month mark from service start", () => {
  assert.deepEqual(nextProgressReview({ lastFinalEnd: null, serviceStart: "2025-03-15" }, "2026-12-17"), { due: "2027-03-15", overdue: false });
  assert.equal(nextProgressReview({ lastFinalEnd: null, serviceStart: null }, "2026-12-17"), null);
});
