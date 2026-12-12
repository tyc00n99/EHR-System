import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluateGuardrail, medsInWindow, type GuardrailFacts } from "../../lib/shift-guardrail";

const base: GuardrailFacts = {
  staffFirst: "Amara", clientFirst: "Hal", shiftDate: "2026-12-10", startMin: 480, endMin: 720,
  background: { submittedOn: "2026-01-02", resultsOn: "2026-01-09" }, annualTrainingOn: "2026-01-01", hireDate: "2025-12-01",
  medCert: null,
  meds: [{ name: "Lisinopril", times: ["08:00", "20:00"], startDate: "2026-01-01", endDate: null }, { name: "Metformin", times: ["08:00"], startDate: "2026-01-01", endDate: null }],
  assigned: true, orientedOn: null, orientationBlocks: false,
};

test("meds inside the window block a caregiver with no Med Cert", () => {
  const r = evaluateGuardrail(base);
  const med = r.checks.find((c) => c.key === "medication")!;
  assert.equal(med.state, "blocker");
  assert.equal(med.detail, "Hal has 8:00 AM scheduled meds (Lisinopril, Metformin). Amara lacks active Med Cert.");
  assert.equal(r.blocked, true);
});

test("an active Med Cert clears it; no meds in window means not needed", () => {
  assert.equal(evaluateGuardrail({ ...base, medCert: { completedOn: "2026-02-01", expiresOn: "2027-02-01" } }).checks[1].state, "ok");
  assert.equal(evaluateGuardrail({ ...base, startMin: 780, endMin: 960 }).checks[1].status, "Not needed");
});

test("an overnight shift picks up the next morning's dose", () => {
  assert.deepEqual(medsInWindow({ ...base, startMin: 22 * 60, endMin: 33 * 60 }).map((d) => d.time), ["8:00 AM"]);
});

test("expired annual training and missing clearance are blockers", () => {
  const r = evaluateGuardrail({ ...base, shiftDate: "2027-01-05", background: { submittedOn: "2026-01-02", resultsOn: null }, medCert: { completedOn: "2026-02-01", expiresOn: null } });
  assert.equal(r.checks[0].state, "blocker");
  assert.match(r.checks[0].detail, /clearance not received/);
  assert.match(r.checks[0].detail, /expired Jan 1, 2027/);
});

test("orientation is Pending or a blocker by agency setting", () => {
  const ok = { ...base, medCert: { completedOn: "2026-02-01", expiresOn: null } };
  const pending = evaluateGuardrail(ok);
  assert.equal(pending.blocked, false);
  assert.equal(pending.pending, true);
  assert.equal(evaluateGuardrail({ ...ok, orientationBlocks: true }).blocked, true);
  assert.equal(evaluateGuardrail({ ...ok, assigned: false }).checks[2].key, "care_team");
});

test("a medication saved from a referral with no times yet asks for no doses", () => {
  const meds = [{ name: "Levetiracetam", times: [] as string[], startDate: "2026-01-01", endDate: null }];
  assert.deepEqual(medsInWindow({ meds, startMin: 0, endMin: 24 * 60, shiftDate: "2026-06-01" }), []);
});
