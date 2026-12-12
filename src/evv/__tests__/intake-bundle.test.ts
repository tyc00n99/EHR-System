import { test } from "node:test";
import assert from "node:assert/strict";
import { parseMedication } from "../../lib/intake-bundle";

test("a referral medication line splits into name, dose and frequency", () => {
  assert.deepEqual(parseMedication("Levetiracetam 500mg BID"), { name: "Levetiracetam", dose: "500mg", route: "oral", frequency: "Twice daily" });
  assert.deepEqual(parseMedication("Melatonin 3 mg QHS"), { name: "Melatonin", dose: "3mg", route: "oral", frequency: "At bedtime" });
});

test("nothing is invented when the line has no dose or frequency", () => {
  const m = parseMedication("Vitamin D");
  assert.equal(m.name, "Vitamin D");
  assert.equal(m.dose, "To be confirmed");
  assert.equal(m.frequency, "As directed");
});
