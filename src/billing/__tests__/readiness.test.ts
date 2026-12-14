/**
 * Audit Shield readiness rules (Dec 14, 2026): impossible travel, note similarity and 245D plan
 * documents, in warn and block modes. Pure: no database.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readiness, type ReadinessFacts } from "../readiness";
import { RULES } from "../rules";
import { planDocsOn, type PlanDocType } from "../../lib/plan-docs";

const signed = new Date("2026-09-10T17:00:00Z");
function facts(o: Partial<ReadinessFacts> = {}): ReadinessFacts {
  return {
    date: "2026-09-10", personId: "p1", visitId: "v1", staffId: "s1", renderingId: "1111111111", returnedAt: null,
    units: 8, staffSignedAt: signed, clientSignedAt: signed, manualEntry: false, manualEvidenceAt: null,
    pmi: "12345678", address: { address1: "1 Elm St", city: "Minneapolis", zip: "55401" }, diagnoses: ["F84.0"],
    coverage: { id: "c1", payerId: null, payerName: "MA", waiver: "CADI", memberId: null, priority: "primary", startDate: "2026-01-01", endDate: null, relationshipToSubscriber: "18" },
    payerId: "dhs", serviceCode: "H2014", modifiers: ["UC", "U3"],
    agreement: { status: "active", startDate: "2026-01-01", endDate: "2026-12-31", serviceCode: "H2014", modifiers: ["U3", "UC"], authorizedUnits: 100, archivedAt: null },
    unitsUsed: 0,
    evv: { required: true, recorded: true, compliance: "COMPLIANT", submission: "accepted", openExceptions: 0, evvVisitId: "e1" },
    evvPolicy: { aggregator: "warn", holdNoncompliant: false },
    overlaps: { caregiver: [], service: [] },
    ...o,
  };
}
const ids = (f: ReadinessFacts) => readiness(f).map((c) => `${c.id}:${c.severity}`);

test("the three shield rules are catalogued with their sources", () => {
  assert.equal(RULES.impossible_travel.source, "integrity");
  assert.equal(RULES.note_similarity.source, "policy");
  assert.equal(RULES.client_plan_docs.source, "policy");
});

test("impossible_travel: block and warn follow the conflict, with a link to the other note", () => {
  const conflict = { otherVisitId: "v0", otherPersonName: "Jordan Abelard", direction: "after" as const, miles: 18.4, gapMinutes: 6, impliedMph: 184, severity: "block" as const };
  const [c] = readiness(facts({ travelConflict: conflict }));
  assert.equal(c.id, "impossible_travel"); assert.equal(c.severity, "block"); assert.equal(c.fix, "?visit=v0");
  assert.equal(c.message, "Clocked in 18.4 mi from Jordan's clock-out in 6 min (~184 mph)");
  assert.deepEqual(ids(facts({ travelConflict: { ...conflict, impliedMph: 72, severity: "warn" } })), ["impossible_travel:warn"]);
  assert.deepEqual(ids(facts({ travelConflict: null })), []);
});

test("note_similarity: at or over 80% warns by default, holds in block mode, nothing when off or under the line", () => {
  assert.deepEqual(ids(facts({ noteSimilarityPct: 88 })), ["note_similarity:warn"]);
  assert.deepEqual(ids(facts({ noteSimilarityPct: 80, noteSimilarityPolicy: "block" })), ["note_similarity:block"]);
  assert.deepEqual(ids(facts({ noteSimilarityPct: 95, noteSimilarityPolicy: "off" })), []);
  assert.deepEqual(ids(facts({ noteSimilarityPct: 79 })), []);
  assert.deepEqual(ids(facts({ noteSimilarityPct: null })), []);
  const [c] = readiness(facts({ noteSimilarityPct: 88 }));
  assert.equal(c.message, "Note is 88% similar to an earlier shift note; review before billing");
  assert.equal(c.fix, "?visit=v1");
});

test("client_plan_docs: missing and expired, warn by default and block when the agency says so", () => {
  const missing = { missing: ["Individual abuse prevention plan"], expired: [] };
  const [c] = readiness(facts({ clientPlanDocs: missing }));
  assert.equal(c.id, "client_plan_docs"); assert.equal(c.severity, "warn"); assert.equal(c.fix, "/clients/p1?tab=documents");
  assert.equal(c.message, "Missing current Individual abuse prevention plan on file for 2026-09-10");
  assert.deepEqual(ids(facts({ clientPlanDocs: missing, clientPlanDocsPolicy: "block" })), ["client_plan_docs:block"]);
  assert.deepEqual(ids(facts({ clientPlanDocs: { missing: [], expired: [{ label: "Support plan", expiredOn: "2026-08-01" }] } })), ["client_plan_docs:warn"]);
  assert.deepEqual(ids(facts({ clientPlanDocs: missing, clientPlanDocsPolicy: "off" })), []);
  assert.deepEqual(ids(facts({ clientPlanDocs: { missing: [], expired: [] } })), []);
});

test("planDocsOn reads the documents on the date of service, not today", () => {
  const types: PlanDocType[] = [
    { id: "t1", key: "support_plan", label: "Support plan", renewMonths: 12, active: true },
    { id: "t2", key: "iapp", label: "IAPP", renewMonths: 12, active: true },
    { id: "t3", key: "rights", label: "Rights", renewMonths: null, active: true },
  ];
  const docs = [{ typeId: "t1", effectiveOn: "2025-09-01" }, { typeId: "t2", effectiveOn: "2026-10-01" }];
  assert.deepEqual(planDocsOn("2026-08-15", docs, types), { missing: ["IAPP"], expired: [] });
  assert.deepEqual(planDocsOn("2026-10-15", docs, types), { missing: [], expired: [{ label: "Support plan", expiredOn: "2026-09-01" }] });
  // An inactive type is not required.
  assert.deepEqual(planDocsOn("2026-08-15", docs, types.map((t) => (t.key === "iapp" ? { ...t, active: false } : t))), { missing: [], expired: [] });
});
