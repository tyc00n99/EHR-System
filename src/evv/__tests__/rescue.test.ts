/**
 * Missed-punch rescue pings (Dec 14, 2026): the windows, once-only sending, zero-PHI wording, and
 * the text fallback that stays off without Twilio under a BAA and the caregiver's consent.
 */
import assert from "node:assert/strict";
import { before, beforeEach, test } from "node:test";
import { eq } from "drizzle-orm";
import { createWorld, type World } from "./harness";
import * as schema from "@/db/schema";
import { assertZeroPhiSms, dueForClockInRescue, dueForClockOutRescue, rescueSmsText, rescueWindows } from "@/evv/rescue-text";
import { assertZeroPhiPush, buildPushMessages, PUSH_TEXT } from "@/lib/mobile/push-payload";
import type { PushKind } from "@/lib/mobile/push-payload";

let w: World;
let rescue: typeof import("@/evv/rescue");
const NOW = new Date("2026-11-03T16:00:00Z");
const MIN = 60_000;
const at = (min: number) => new Date(NOW.getTime() + min * MIN);
const POLICY = { rescuePingsEnabled: true, lateClockInMinutes: 10, lateClockOutMinutes: 10, rescueSmsFallback: false };

let pushes: { kind: PushKind; staffIds: string[] }[] = [];
let texts: { to: string; body: string }[] = [];
const deps = (smsReady = false) => ({
  push: async (_db: unknown, kind: PushKind, staffIds: string[]) => { pushes.push({ kind, staffIds }); return staffIds.length; },
  sms: async (to: string, body: string) => { texts.push({ to, body }); return { sent: true, id: "SM1" }; },
  smsReady: () => smsReady,
});

before(async () => {
  w = await createWorld();
  rescue = await import("@/evv/rescue");
});
beforeEach(async () => {
  pushes = []; texts = [];
  await w.db.delete(schema.visits);
  await w.db.delete(schema.shifts);
});

async function shift(startMin: number, hours = 2, status: "scheduled" | "in_progress" = "scheduled", staffId = w.a.staffId) {
  const [s] = await w.db.insert(schema.shifts).values({ personId: w.a.personId, staffId, serviceAgreementId: w.a.agreementId, startAt: at(startMin), endAt: at(startMin + hours * 60), status }).returning();
  return s;
}
async function openVisit(shiftId: string, clockInMin: number) {
  await w.db.insert(schema.visits).values({
    personId: w.a.personId, staffId: w.a.staffId, serviceAgreementId: w.a.agreementId, providerTaxId: "41-0000001", pmi: "10000000", serviceCode: "H2014", modifiers: ["UC", "U3"],
    renderingIdType: "npi", renderingId: "1111111111", placeOfService: "12", units: 0, status: "in_progress",
    clockInAt: at(clockInMin), clockInLat: 44.97, clockInLng: -93.26, shiftId, createdBy: w.a.staffUserId, updatedBy: w.a.staffUserId,
  });
}

test("windows: clock-in from the grace minutes to 45 minutes in, clock-out to an hour after", () => {
  const win = rescueWindows(NOW, POLICY);
  assert.equal(win.clockIn.to.getTime(), at(-10).getTime());
  assert.equal(win.clockIn.from.getTime(), at(-45).getTime());
  assert.equal(win.clockOut.from.getTime(), at(-60).getTime());
  assert.equal(dueForClockInRescue(at(-9), NOW, 10), false);
  assert.equal(dueForClockInRescue(at(-10), NOW, 10), true);
  assert.equal(dueForClockInRescue(at(-45), NOW, 10), true);
  assert.equal(dueForClockInRescue(at(-46), NOW, 10), false);
  assert.equal(dueForClockOutRescue(at(-20), NOW, 20), true);
  assert.equal(dueForClockOutRescue(at(-19), NOW, 20), false);
  assert.equal(dueForClockOutRescue(at(-61), NOW, 20), false);
});

test("missed clock-in: pinged once inside the window, never early, late or after a clock-in", async () => {
  const due = await shift(-15);
  await shift(-2); // too early, and still early on the second run
  await shift(-50); // past the cutoff
  const claimed = await shift(-20);
  await openVisit(claimed.id, -19); // already clocked in
  const first = await rescue.runRescuePings(w.db, { now: NOW, policy: POLICY, orgName: "Org A" }, deps());
  assert.equal(first.lateInRescued, 1);
  assert.deepEqual(pushes, [{ kind: "missed_clock_in_rescue", staffIds: [w.a.staffId] }]);
  const [row] = await w.db.select().from(schema.shifts).where(eq(schema.shifts.id, due.id));
  assert.ok(row.lateClockInRescueSentAt);
  // Idempotent: five minutes later the same shift is still in the window, but never pinged again.
  const again = await rescue.runRescuePings(w.db, { now: at(5), policy: POLICY, orgName: "Org A" }, deps());
  assert.equal(again.lateInRescued, 0);
  assert.equal(pushes.length, 1);
});

test("missed clock-out: an open visit past the shift end is pinged once", async () => {
  const s = await shift(-140, 2, "in_progress"); // ended 20 minutes ago
  await openVisit(s.id, -139);
  const closed = await shift(-150, 2, "in_progress");
  const r1 = await rescue.runRescuePings(w.db, { now: NOW, policy: POLICY, orgName: "Org A" }, deps());
  assert.equal(r1.lateOutRescued, 1);
  assert.equal(r1.lateInRescued, 0);
  assert.equal(pushes[0].kind, "missed_clock_out_rescue");
  const r2 = await rescue.runRescuePings(w.db, { now: at(5), policy: POLICY, orgName: "Org A" }, deps());
  assert.equal(r2.lateOutRescued, 0);
  // A shift with no open visit linked is left alone.
  const [c] = await w.db.select().from(schema.shifts).where(eq(schema.shifts.id, closed.id));
  assert.equal(c.lateClockOutRescueSentAt, null);
});

test("turned off, nothing is marked or sent", async () => {
  await shift(-15);
  const r = await rescue.runRescuePings(w.db, { now: NOW, policy: { ...POLICY, rescuePingsEnabled: false }, orgName: "Org A" }, deps());
  assert.deepEqual(r, { lateInRescued: 0, lateOutRescued: 0, pushed: 0, smsSent: 0 });
  assert.equal(pushes.length, 0);
  const [row] = await w.db.select().from(schema.shifts);
  assert.equal(row.lateClockInRescueSentAt, null);
});

test("push and text words are zero-PHI", () => {
  for (const kind of ["missed_clock_in_rescue", "missed_clock_out_rescue"] as const) {
    const msgs = buildPushMessages(kind, ["ExponentPushToken[abcdefghij]"]);
    assert.doesNotThrow(() => assertZeroPhiPush(msgs, ["Client", "Client A", "Care GiverA"]));
    assert.match(PUSH_TEXT[kind].body, /EVVora/);
  }
  for (const kind of ["in", "out"] as const) {
    const text = rescueSmsText("Org A", kind);
    assert.match(text, /^Org A: /);
    assert.doesNotThrow(() => assertZeroPhiSms(text, ["Client A", "10000000", "Minneapolis"]));
    assert.doesNotMatch(text, /\d/);
  }
  // A name or PMI slipped into an agency name is caught.
  assert.throws(() => rescueSmsText("Visit for 10000000", "in"));
  assert.throws(() => assertZeroPhiSms("Org A: Client A at 1 Main St", ["Client A"]));
});

test("text fallback: only with Twilio under a BAA, the agency's switch, and the caregiver's consent", async () => {
  await w.db.update(schema.staff).set({ phone: "612-555-0100", smsConsent: true }).where(eq(schema.staff.id, w.a.staffId));
  await w.db.update(schema.staff).set({ phone: "612-555-0101", smsConsent: false }).where(eq(schema.staff.id, w.a.secondStaffId));
  const policy = { ...POLICY, rescueSmsFallback: true };

  await shift(-15);
  await shift(-15, 2, "scheduled", w.a.secondStaffId);
  // Twilio not ready (no BAA): pushes go out, no text.
  const noBaa = await rescue.runRescuePings(w.db, { now: NOW, policy, orgName: "Org A" }, deps(false));
  assert.equal(noBaa.lateInRescued, 2);
  assert.equal(noBaa.smsSent, 0);
  assert.equal(texts.length, 0);

  // Ready, but the agency switch is off.
  await w.db.delete(schema.shifts);
  await shift(-15);
  const off = await rescue.runRescuePings(w.db, { now: NOW, policy: POLICY, orgName: "Org A" }, deps(true));
  assert.equal(off.smsSent, 0);

  // Ready and on: only the caregiver who consented is texted, once.
  await w.db.delete(schema.shifts);
  await shift(-15);
  await shift(-15, 2, "scheduled", w.a.secondStaffId);
  const on = await rescue.runRescuePings(w.db, { now: NOW, policy, orgName: "Org A" }, deps(true));
  assert.equal(on.smsSent, 1);
  assert.equal(texts.length, 1);
  assert.equal(texts[0].to, "612-555-0100");
  assert.equal(texts[0].body, rescueSmsText("Org A", "in"));
  const repeat = await rescue.runRescuePings(w.db, { now: at(5), policy, orgName: "Org A" }, deps(true));
  assert.equal(repeat.smsSent, 0);
});

test("the real sms gate stays shut without TWILIO_BAA_SIGNED", async () => {
  const { smsConfigured } = await import("@/lib/sms");
  const saved = { ...process.env };
  process.env.TWILIO_ACCOUNT_SID = "AC1"; process.env.TWILIO_AUTH_TOKEN = "t"; process.env.TWILIO_FROM = "+16125550100";
  delete process.env.TWILIO_BAA_SIGNED;
  assert.equal(smsConfigured(), false);
  process.env.TWILIO_BAA_SIGNED = "1";
  assert.equal(smsConfigured(), true);
  for (const k of ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_FROM", "TWILIO_BAA_SIGNED"]) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
});
