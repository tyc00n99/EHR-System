import assert from "node:assert/strict";
import { test } from "node:test";
import { authorizationPace } from "../../lib/auth-pace";
import { nextCodeRotation } from "../../lib/code-rotation";

// Client Overview helpers (Dec 9, 2026). Here only because this is the folder `npm test` runs.

const year = { startDate: "2026-07-01", endDate: "2027-06-30", authorizedUnits: 12000 };

test("pace: on pace, running out early, and going unused", () => {
  assert.equal(authorizationPace({ ...year, unitsUsed: 5300 }, "2026-12-09").label, "On pace");
  const hot = authorizationPace({ ...year, unitsUsed: 6140 }, "2026-12-09");
  assert.equal(hot.tone, "hot");
  assert.match(hot.label, /^Runs out ~May \d+$/);
  const low = authorizationPace({ ...year, unitsUsed: 1000 }, "2026-12-09");
  assert.equal(low.tone, "low");
  assert.match(low.label, /units unused$/);
  assert.equal(low.unitsLeft, 11000);
});

test("pace: too early, not started, ended, used up", () => {
  assert.equal(authorizationPace({ ...year, unitsUsed: 40 }, "2026-07-05").label, "Just started");
  assert.equal(authorizationPace({ ...year, unitsUsed: 0 }, "2026-06-01").tone, "neutral");
  assert.equal(authorizationPace({ ...year, unitsUsed: 9000 }, "2027-07-02").label, "Ended");
  assert.equal(authorizationPace({ ...year, unitsUsed: 12000 }, "2027-01-02").label, "All units used");
});

test("code rotation: says why it will not rotate instead of printing a past date", () => {
  const p = { setAt: new Date("2026-10-09T15:00:00Z"), active: true, phone: "6125550150", smsConsent: true };
  assert.equal(nextCodeRotation(p, false).reason, "Not rotating: texting is off");
  assert.equal(nextCodeRotation({ ...p, phone: null }, true).on, null);
  assert.equal(nextCodeRotation({ ...p, smsConsent: false }, true).on, null);
  // Overdue code: the next Monday run, never a date in the past.
  const now = new Date("2026-12-09T06:00:00Z"); // a Wednesday
  assert.equal(nextCodeRotation(p, true, now).on?.toISOString(), "2026-12-14T14:00:00.000Z");
  // Fresh code set on a Tuesday: the first Monday run at least seven days later.
  const fresh = { ...p, setAt: new Date("2026-12-08T15:00:00Z") };
  assert.equal(nextCodeRotation(fresh, true, now).on?.toISOString(), "2026-12-21T14:00:00.000Z");
});
