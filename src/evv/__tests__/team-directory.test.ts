import { test } from "node:test";
import assert from "node:assert/strict";
import { PERSON_PALETTE, hashKey, initialsOf, personTone } from "../../lib/person-palette";
import { complianceSignal, daysUntil, inviteState, teamFilterPass, teamNeedsAttention, type TeamRow } from "../../lib/team-directory";

test("person palette is deterministic and keyed by id, with the name as fallback", () => {
  const id = "2b7c1f8e-0000-4000-8000-000000000001";
  assert.deepEqual(personTone(id, "Amara Okafor"), personTone(id, "Someone Else"));
  assert.equal(personTone(id), personTone(id));
  assert.ok(PERSON_PALETTE.includes(personTone(id)));
  assert.deepEqual(personTone(null, "Amara Okafor"), personTone("", " amara okafor "));
  assert.equal(PERSON_PALETTE.length, 6);
  assert.equal(hashKey("abc"), hashKey("abc"));
  assert.equal(initialsOf("Amara Okafor"), "AO");
  assert.equal(initialsOf("  sam  nguyen "), "SN");
  // Many ids spread across every colour.
  const used = new Set(Array.from({ length: 60 }, (_, i) => personTone(`staff-${i}`).name));
  assert.equal(used.size, 6);
});

test("invite state is exception-only", () => {
  assert.equal(inviteState(true, null), "none");
  assert.equal(inviteState(true, { active: true, lastLoginAt: null }), "pending");
  assert.equal(inviteState(true, { active: true, lastLoginAt: new Date() }), null);
  assert.equal(inviteState(true, { active: false, lastLoginAt: null }), null, "a login turned off on purpose is not an invite");
  assert.equal(inviteState(false, null), null, "inactive staff never show invite clutter");
});

const row = (p: Partial<TeamRow>): TeamRow => ({
  id: "s1", name: "Sam Nguyen", title: null, email: null, hireDate: null, active: true, overdue: 0, dueSoon: 0,
  compliantCount: 13, totalRequired: 13, nextIssue: null, nextRenewal: null, issues: [], assignedClients: [],
  unorientedCount: 0, login: { active: true, lastLogin: "Dec 1" }, invite: null, ...p,
});

test("needs attention catches overdue, expiring and pending invites, and only active staff", () => {
  assert.equal(teamNeedsAttention(row({})), false);
  assert.equal(teamNeedsAttention(row({ overdue: 1 })), true);
  assert.equal(teamNeedsAttention(row({ dueSoon: 1 })), true);
  assert.equal(teamNeedsAttention(row({ invite: "pending" })), true);
  assert.equal(teamNeedsAttention(row({ invite: "none" })), true);
  assert.equal(teamNeedsAttention(row({ unorientedCount: 1 })), true);
  assert.equal(teamNeedsAttention(row({ active: false, overdue: 2 })), false);
  const rows = [row({ id: "a" }), row({ id: "b", invite: "pending" }), row({ id: "c", active: false })];
  assert.deepEqual(rows.filter((r) => teamFilterPass(r, "attention")).map((r) => r.id), ["b"]);
  assert.deepEqual(rows.filter((r) => teamFilterPass(r, "active")).map((r) => r.id), ["a", "b"]);
  assert.deepEqual(rows.filter((r) => teamFilterPass(r, "inactive")).map((r) => r.id), ["c"]);
  assert.equal(rows.filter((r) => teamFilterPass(r, "all")).length, 3);
});

test("compliance signal reads overdue, due soon and all current", () => {
  const today = "2026-12-12";
  assert.equal(daysUntil("2026-12-22", today), 10);
  const due = complianceSignal(row({ dueSoon: 1, nextIssue: { label: "Other training or certificate", due: "Dec 22, 2026", dueIso: "2026-12-22", status: "due_soon" } }), today);
  assert.deepEqual(due, { tone: "warn", badge: "Due in 10d", detail: "Other training or certificate, due Dec 22" });
  const over = complianceSignal(row({ overdue: 1, compliantCount: 12, nextIssue: { label: "Annual training", due: "Dec 3, 2026", dueIso: "2026-12-03", status: "overdue" } }), today);
  assert.deepEqual(over, { tone: "danger", badge: "1 overdue", detail: "Annual training, due Dec 3, 2026" });
  const missing = complianceSignal(row({ overdue: 2, nextIssue: { label: "Completed employment application", due: null, dueIso: null, status: "missing" } }), today);
  assert.equal(missing.detail, "Completed employment application, missing");
  assert.deepEqual(complianceSignal(row({ nextRenewal: "2027-03-14" }), today), { tone: "ok", badge: "All current", detail: "Next renewal Mar 2027" });
  for (const s of [due, over, missing]) assert.ok(!/[·|]/.test(`${s.badge}${s.detail}`));
});
