import { test } from "node:test";
import assert from "node:assert/strict";
import { clampVisitRange, resolveVisitRange } from "../../lib/visit-range";
import { matchesNoteQuery, readNotesFilters, serviceFromParam, serviceToParam, writeNotesFilters } from "../../lib/notes-filter";
import { labelForServiceType, serviceTone, serviceTypeLabel } from "../../lib/hcpcs";
import { cardState } from "../../app/(app)/scheduling/schedule-types";

// Schedule cards and Notes filters (Dec 17, 2026): four card states, exact IHS labels, and a Notes
// range that never reaches past today.

test("a custom range ending after today is cut to today, and its parameter is rewritten", () => {
  const r = clampVisitRange(resolveVisitRange({ from: "2026-12-01", to: "2027-01-31" }, undefined, "2026-12-17"), undefined, "2026-12-17");
  assert.equal(r.to, "2026-12-17");
  assert.equal(r.param, "from=2026-12-01&to=2026-12-17");
  assert.equal(r.next, undefined);
});

test("a range entirely in the future falls back to the current pay period, cut at today", () => {
  const r = clampVisitRange(resolveVisitRange({ from: "2027-02-01", to: "2027-02-10" }, undefined, "2026-12-17"), undefined, "2026-12-17");
  assert.equal(r.kind, "period");
  assert.ok(r.from <= "2026-12-17");
  assert.equal(r.to, "2026-12-17");
});

test("a past range is untouched", () => {
  const r0 = resolveVisitRange({ from: "2026-11-01", to: "2026-11-30" }, undefined, "2026-12-17");
  assert.deepEqual(clampVisitRange(r0, undefined, "2026-12-17"), r0);
});

test("the current pay period keeps its parameter but ends today", () => {
  const r = clampVisitRange(resolveVisitRange({}, undefined, "2026-12-17"), undefined, "2026-12-17");
  assert.match(r.param, /^period=/);
  assert.equal(r.to, "2026-12-17");
});

test("Notes URL filters read the new names and the old ones", () => {
  const id = "11111111-2222-3333-4444-555555555555";
  const f = readNotesFilters({ clientIds: id, caregiverIds: id, services: "S5135_UC,H2014_UC_U3", attention: "1", q: "Hal" });
  assert.deepEqual(f.clients, [id]);
  assert.deepEqual(f.services, ["S5135 UC", "H2014 UC U3"]);
  assert.equal(f.attention, true);
  assert.equal(f.unsigned, false);
  const legacy = readNotesFilters({ client: id, service: "S5135 UC", state: "unsigned" });
  assert.deepEqual(legacy.clients, [id]);
  assert.equal(legacy.unsigned, true);
  assert.equal(serviceToParam("H2014 UC U3"), "H2014_UC_U3");
  assert.equal(serviceFromParam("H2014_UC_U3"), "H2014 UC U3");
  const p = writeNotesFilters(new URLSearchParams("period=2026-12-06&service=S5135+UC"), { services: ["S5135 UC"], unsigned: true, q: "" });
  assert.equal(p.get("services"), "S5135_UC");
  assert.equal(p.get("service"), null);
  assert.equal(p.get("unsigned"), "1");
  assert.equal(p.get("q"), null);
});

test("the / filter matches client, PMI, caregiver, service and note text", () => {
  const row = { client: "Hal Lindqvist", pmi: "12345678", staff: "Sam Nguyen", serviceLabel: "IHS w/ training", serviceKey: "H2014 UC U3", clockInIso: "2026-12-16T15:00:00.000Z", preview: "Walked to the mailbox" };
  for (const q of ["hal", "1234", "sam", "w/ training", "h2014", "mailbox"]) assert.ok(matchesNoteQuery(row, q), q);
  assert.equal(matchesNoteQuery(row, "zzz"), false);
});

test("IHS labels are the exact short names", () => {
  assert.equal(labelForServiceType("ihs-without-training"), "IHS w/o training");
  assert.equal(labelForServiceType("ihs-with-training"), "IHS w/ training");
  assert.equal(labelForServiceType("ihs-family-training"), "IHS w/ Family Training");
  assert.equal(serviceTone("ihs-without-training"), "lavender");
  assert.equal(serviceTone("night-supervision"), "stone");
  assert.equal(typeof serviceTypeLabel("S5135", ["UC"]), "string");
});

test("card state: completed, missed, live, upcoming, cancelled", () => {
  const now = Date.parse("2026-12-17T18:00:00Z");
  const past = "2026-12-17T16:00:00Z", future = "2026-12-17T21:00:00Z";
  assert.equal(cardState({ status: "scheduled", visitId: null, endIso: past }, now), "missed");
  assert.equal(cardState({ status: "scheduled", visitId: "v", endIso: past }, now), "completed");
  assert.equal(cardState({ status: "completed", visitId: "v", endIso: past }, now), "completed");
  assert.equal(cardState({ status: "missed", visitId: null, endIso: past }, now), "missed");
  assert.equal(cardState({ status: "in_progress", visitId: "v", endIso: future }, now), "live");
  assert.equal(cardState({ status: "scheduled", visitId: null, endIso: future }, now), "upcoming");
  assert.equal(cardState({ status: "cancelled", visitId: null, endIso: past }, now), "cancelled");
});
