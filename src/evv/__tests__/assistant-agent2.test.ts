/**
 * EVVora AI Agent 2.0 (Dec 12, 2026): the live Central clock in the model's situation, the new
 * lookups refusing roles that lack them, and `executeApproved` — refusing anything unconfirmed,
 * keeping each action inside the approver's abilities, writing an "approve" audit entry for every
 * approved action, and never submitting a claim. Synthetic data only.
 */
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { and, eq } from "drizzle-orm";
import { createWorld, type World } from "./harness";
import * as schema from "@/db/schema";
import { ensureBillingDefaults, runClaims } from "@/billing/claims";
import { MockClearinghouse } from "@/billing/clearinghouse";
import { ABILITY_KEYS } from "@/lib/abilities";
import type { CurrentUser } from "@/lib/auth";
import type { ApproveOps } from "@/lib/ai/assistant/execute";
import type { ToolScope } from "@/lib/ai/assistant/tools";

let w: World;
let tools: typeof import("@/lib/ai/assistant/tools");
let exec: typeof import("@/lib/ai/assistant/execute");
let run: typeof import("@/lib/ai/assistant/run");
let admin: CurrentUser;
let supervisor: CurrentUser;
let dsp: CurrentUser;

const scope = (user: CurrentUser): ToolScope => ({ user, context: {}, sources: new Map(), drafts: [], summaries: [], people: new Set(), ids: new Map(), facts: [], actions: [] });
const call = async (s: ToolScope, name: string, input: unknown) => {
  const t = tools.toolsFor(s.user).byName.get(name);
  if (!t) return { ok: false, content: "not offered", status: "" };
  return tools.runTool(s, t, input);
};
const approvals = (action: string) => w.db.select().from(schema.auditLog).where(and(eq(schema.auditLog.action, "approve")))
  .then((rows) => rows.filter((r) => (r.after as { action?: string } | null)?.action === action));

const okOps: ApproveOps & { calls: string[] } = {
  calls: [],
  async assignCover(shiftId, staffId) { this.calls.push(`assign:${shiftId}:${staffId}`); return { ok: true, message: "Covered." }; },
  async offerShift(shiftId) { this.calls.push(`offer:${shiftId}`); return { ok: true, message: "Offered to 2 eligible DSPs." }; },
};

before(async () => {
  w = await createWorld();
  (globalThis as unknown as { __ehrDb?: Promise<unknown> }).__ehrDb = Promise.resolve(w.db);
  tools = await import("@/lib/ai/assistant/tools");
  exec = await import("@/lib/ai/assistant/execute");
  run = await import("@/lib/ai/assistant/run");
  admin = { id: w.a.adminUserId, email: "admin@example.test", role: "admin", staffId: null, staffName: "Admin", abilities: [...ABILITY_KEYS] };
  // A supervisor who reviews notes but has no billing or client-management rights.
  supervisor = { id: w.a.adminUserId, email: "sup@example.test", role: "supervisor", staffId: null, staffName: "Sup", abilities: ["all_clients", "edit_visits", "view_team", "review", "schedule"] };
  dsp = { id: w.a.staffUserId, email: "dsp@example.test", role: "dsp", staffId: w.a.staffId, staffName: "Care GiverA", abilities: [] };
});

test("the situation carries the live Central date and time", () => {
  const s = run.centralNow(new Date("2026-12-12T21:17:00Z"));
  assert.equal(s, "Saturday, December 12, 2026 at 3:17 PM CST");
});

test("the new lookups refuse roles that lack them", async () => {
  const names = [...tools.toolsFor(dsp).byName.keys()];
  for (const n of ["list_staff", "get_billing_and_denials", "propose_action"]) assert.ok(!names.includes(n), `${n} offered to a caregiver`);
  const t = tools.toolsFor(admin).byName.get("get_billing_and_denials")!;
  const denied = await tools.runTool(scope(dsp), t, {});
  assert.equal(denied.ok, false);
  assert.match(denied.content, /Not permitted/);
  // A supervisor without billing may propose actions, but not a corrected claim.
  const r = await call(scope(supervisor), "propose_action", { kind: "stage_corrected_claim", claim_id: "00000000-0000-0000-0000-000000000001" });
  assert.equal(r.ok, false);
  assert.match(r.content, /outside what your role can do/);
});

test("a caregiver's live EVV lookup shows only their own open visit", async () => {
  const at = new Date(Date.now() - 95 * 60_000);
  const base = { serviceAgreementId: w.a.agreementId, providerTaxId: "41-0000001", pmi: "10000000", serviceCode: "H2014", modifiers: ["UC"], renderingIdType: "npi" as const, renderingId: "1111111111", placeOfService: "12", units: 0, status: "in_progress" as const, clockInAt: at, createdBy: w.a.adminUserId, updatedBy: w.a.adminUserId };
  await w.db.insert(schema.visits).values([{ ...base, personId: w.a.personId, staffId: w.a.staffId }, { ...base, personId: w.a.secondPersonId, staffId: w.a.secondStaffId }]);
  const mine = JSON.parse((await call(scope(dsp), "get_evv_status", {})).content) as { clockedInNow: { caregiver: string; elapsed: string }[]; complianceRate?: string };
  assert.equal(mine.clockedInNow.length, 1);
  assert.equal(mine.clockedInNow[0].elapsed, "1h 35m");
  assert.equal(mine.complianceRate, undefined, "agency rate is not a caregiver's to see");
  const all = JSON.parse((await call(scope(admin), "get_evv_status", {})).content) as { clockedInNow: unknown[]; centralTime: string };
  assert.ok(all.clockedInNow.length >= 2);
  assert.match(all.centralTime, /C[SD]T$/);
});

test("an unconfirmed approval is refused and changes nothing", async () => {
  const before = (await w.db.select().from(schema.auditLog)).length;
  const r = await exec.executeApproved(w.db, admin, { kind: "send_message", recipientUserId: w.a.staffUserId, body: "Hi" }, okOps);
  assert.equal(r.ok, false);
  assert.match(r.message, /Approve the card first/);
  const r2 = await exec.executeApproved(w.db, admin, { kind: "send_message", confirmed: "yes", recipientUserId: w.a.staffUserId, body: "Hi" }, okOps);
  assert.equal(r2.ok, false);
  assert.equal((await w.db.select().from(schema.auditLog)).length, before);
});

test("approved shift cover runs the Schedule screen's own action and is audited", async () => {
  const [s] = await w.db.insert(schema.shifts).values({ personId: w.a.personId, staffId: w.a.staffId, serviceAgreementId: w.a.agreementId, startAt: new Date(Date.now() + 86_400_000), endAt: new Date(Date.now() + 90_000_000) }).returning();
  const denied = await exec.executeApproved(w.db, dsp, { kind: "cover_shift", confirmed: true, shiftId: s.id, staffId: w.a.secondStaffId }, okOps);
  assert.equal(denied.ok, false, "a caregiver cannot assign cover");
  const r = await exec.executeApproved(w.db, admin, { kind: "cover_shift", confirmed: true, shiftId: s.id, staffId: w.a.secondStaffId }, okOps);
  assert.ok(r.ok, r.message);
  assert.deepEqual(okOps.calls, [`assign:${s.id}:${w.a.secondStaffId}`]);
  const [entry] = await approvals("cover_shift");
  assert.equal(entry.recordId, s.id);
  assert.equal((entry.after as { approvedVia: string }).approvedVia, "EVVora AI action card");
});

test("a held note is returned with a message to its caregiver, never accepted", async () => {
  const [v] = await w.db.insert(schema.visits).values({
    personId: w.a.personId, staffId: w.a.staffId, serviceAgreementId: w.a.agreementId, providerTaxId: "41-0000001", pmi: "10000000", serviceCode: "H2014", modifiers: ["UC"],
    renderingIdType: "npi", renderingId: "1111111111", placeOfService: "12", units: 8, status: "completed", clockInAt: new Date(Date.now() - 2 * 86_400_000), clockOutAt: new Date(Date.now() - 2 * 86_400_000 + 7_200_000),
    staffSignedAt: new Date(), approvedAt: new Date(), createdBy: w.a.staffUserId, updatedBy: w.a.staffUserId, shiftNote: "Short.",
  }).returning();
  const r = await exec.executeApproved(w.db, supervisor, { kind: "return_held_note", confirmed: true, visitId: v.id, message: "Please record which outcome you addressed and capture the client's signing code." }, okOps);
  assert.ok(r.ok, r.message);
  const [after] = await w.db.select().from(schema.visits).where(eq(schema.visits.id, v.id));
  assert.ok(after.returnedAt);
  assert.equal(after.approvedAt, null, "returning clears acceptance; nothing signs or accepts");
  assert.equal(after.clientSignedAt, null);
  const msgs = await w.db.select().from(schema.messages).where(eq(schema.messages.recipientId, w.a.staffUserId));
  assert.ok(msgs.some((m) => m.body.startsWith("Please record which outcome")));
  assert.equal((await approvals("return_held_note")).length, 1);
});

test("signing codes are issued, never returned to the browser, and each is audited", async () => {
  await w.db.update(schema.people).set({ signatureCodeHash: null, status: "active" }).where(eq(schema.people.id, w.a.personId));
  const noRight = await exec.executeApproved(w.db, supervisor, { kind: "send_signing_codes", confirmed: true, personIds: [w.a.personId] }, okOps);
  assert.equal(noRight.ok, false, "issuing codes needs manage_people");
  await w.db.update(schema.people).set({ status: "discharged" }).where(eq(schema.people.id, w.a.secondPersonId));
  const r = await exec.executeApproved(w.db, admin, { kind: "send_signing_codes", confirmed: true, personIds: [w.a.personId, w.a.secondPersonId] }, okOps);
  assert.ok(r.ok, r.message);
  assert.doesNotMatch(JSON.stringify(r), /\b\d{6}\b/, "no plain code in the result");
  const [p] = await w.db.select().from(schema.people).where(eq(schema.people.id, w.a.personId));
  assert.ok(p.signatureCodeHash);
  const entries = await approvals("send_signing_codes");
  assert.equal(entries.length, 1, "a discharged client was skipped");
  assert.equal(entries[0].recordId, w.a.personId);
});

test("staging a corrected claim never submits it", async () => {
  await w.db.update(schema.organizations).set({ address1: "100 Main St", city: "Minneapolis", zip: "55401", phone: "6125550100", taxId: "410000001" }).where(eq(schema.organizations.id, w.a.orgId));
  await w.db.update(schema.people).set({ address1: "1 Elm St", city: "Minneapolis", zip: "55401", sexAtBirth: "male" }).where(eq(schema.people.id, w.a.personId));
  await w.db.insert(schema.clientDiagnoses).values({ personId: w.a.personId, icdCode: "F84.0", description: "Autism", isPrimary: true });
  await w.db.insert(schema.clientFundingSources).values({ personId: w.a.personId, payer: "Elderly Waiver", waiver: "EW", memberId: null, startDate: "2026-01-01" });
  await ensureBillingDefaults(w.db, w.a.orgId);
  const d = new Date(Date.UTC(2026, 8, 3, 15));
  const [p] = await w.db.select().from(schema.people).where(eq(schema.people.id, w.a.personId));
  const [v] = await w.db.insert(schema.visits).values({
    personId: w.a.personId, staffId: w.a.staffId, serviceAgreementId: w.a.agreementId, providerTaxId: "410000001", pmi: p.pmi, serviceCode: "H2014", modifiers: ["UC", "U3"],
    renderingIdType: "npi", renderingId: "1111111111", placeOfService: "12", units: 8, clockInAt: d, clockOutAt: new Date(d.getTime() + 7_200_000),
    clockInLat: 44.97, clockInLng: -93.26, status: "completed", staffSignedAt: d, clientSignedAt: d, createdBy: w.a.adminUserId, updatedBy: w.a.adminUserId,
  }).returning();
  const sent = await runClaims(w.db, { orgId: w.a.orgId, actor: { userId: w.a.adminUserId }, adapter: new MockClearinghouse({ submitterId: "T", receiverId: "M", receiverName: "W", usage: "T", payerId: "MNDHS", payerName: "MN" }), visitIds: [v.id], method: "clearinghouse", now: new Date("2026-10-01T15:00:00Z") });
  assert.ok(sent.ok, JSON.stringify(sent).slice(0, 600));
  if (!sent.ok) return;
  const [claim] = await w.db.select().from(schema.claims).where(eq(schema.claims.batchId, sent.batchId));
  await w.db.update(schema.claims).set({ status: "denied", payerClaimNumber: "ICN-SYNTH-9" }).where(eq(schema.claims.id, claim.id));

  const noRight = await exec.executeApproved(w.db, supervisor, { kind: "stage_corrected_claim", confirmed: true, claimId: claim.id, remittanceClaimId: null }, okOps);
  assert.equal(noRight.ok, false, "staging needs billing");
  const r = await exec.executeApproved(w.db, admin, { kind: "stage_corrected_claim", confirmed: true, claimId: claim.id, remittanceClaimId: null }, okOps);
  assert.ok(r.ok, r.message);
  assert.match(r.message, /Nothing was sent/);
  const [after] = await w.db.select().from(schema.claims).where(eq(schema.claims.id, claim.id));
  assert.equal(after.status, "denied", "the claim stays where it was; nothing went to Waystar");
  const versions = await w.db.select().from(schema.claimVersions).where(eq(schema.claimVersions.claimId, claim.id));
  assert.equal(versions.filter((x) => x.frequencyCode === "7").length, 1);
  const [entry] = await approvals("stage_corrected_claim");
  assert.equal((entry.after as { submitted: boolean }).submitted, false);
});

test("a caregiver cannot message another caregiver through a card", async () => {
  const r = await exec.executeApproved(w.db, dsp, { kind: "send_message", confirmed: true, recipientUserId: w.a.staffUserId, body: "Hello" }, okOps);
  assert.equal(r.ok, false);
  const ok = await exec.executeApproved(w.db, admin, { kind: "send_message", confirmed: true, recipientUserId: w.a.staffUserId, body: "Can you take Friday?" }, okOps);
  assert.ok(ok.ok, ok.message);
  assert.equal((await approvals("send_message")).length, 1);
});
