/**
 * The native caregiver app's API (Dec 13, 2026): sign-in and Face ID unlock on the revocable
 * sessions table, the offline sync replay (idempotent on clientEventId, scoped to the caregiver's
 * own agency), the 1-tap open-shift claim and its guardrails (orientation, overlap, 40 hours), and
 * the zero-PHI push payload.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { before, test } from "node:test";
import { and, eq } from "drizzle-orm";
import { createWorld, type World } from "./harness";
import * as schema from "@/db/schema";
import { runWithTenant } from "@/db";
import { resolveAbilities } from "@/lib/abilities";
import type { CurrentUser } from "@/lib/auth";

let w: World;
let session: typeof import("@/lib/mobile/session");
let sync: typeof import("@/lib/mobile/sync");
let open: typeof import("@/lib/mobile/open-shifts");
let claim: typeof import("@/lib/shift-claim");
let push: typeof import("@/lib/mobile/push");
let payload: typeof import("@/lib/mobile/push-payload");
let today: typeof import("@/lib/mobile/today");
let dspA: CurrentUser & { staffId: string };

const inA = <T>(fn: () => Promise<T>) => runWithTenant(w.a.orgId, fn);
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();

before(async () => {
  w = await createWorld();
  (globalThis as unknown as { __ehrDb?: Promise<unknown> }).__ehrDb = Promise.resolve(w.sys);
  session = await import("@/lib/mobile/session");
  sync = await import("@/lib/mobile/sync");
  open = await import("@/lib/mobile/open-shifts");
  claim = await import("@/lib/shift-claim");
  push = await import("@/lib/mobile/push");
  payload = await import("@/lib/mobile/push-payload");
  today = await import("@/lib/mobile/today");
  const { hashPassword } = await import("@/lib/password");
  const hash = await hashPassword("shift-pass-1");
  for (const t of [w.a, w.b]) {
    await w.sys.update(schema.users).set({ passwordHash: hash }).where(eq(schema.users.id, t.staffUserId));
    // Agreements that stay current whatever day the suite runs.
    await w.sys.update(schema.serviceAgreements).set({ endDate: "2099-12-31" }).where(eq(schema.serviceAgreements.id, t.agreementId));
  }
  // Keep annual training current for the weeks the claim tests book into.
  const fresh = new Date().toISOString().slice(0, 10);
  await w.sys.update(schema.staffCredentials).set({ completedOn: fresh }).where(eq(schema.staffCredentials.type, "annual_training"));
  dspA = { id: w.a.staffUserId, email: "dsp-A@example.test", role: "dsp", staffId: w.a.staffId, staffName: "Care GiverA", organizationId: w.a.orgId, organizationName: "Org A", abilities: resolveAbilities("dsp", []) };
});

test("sign-in issues a 12-hour shift token on the sessions table; office logins and wrong passwords are refused", async () => {
  const r = await session.mobileSignIn(w.sys, { identifier: "DSP-A@example.test", password: "shift-pass-1" });
  assert.ok(r.ok && "token" in r);
  assert.equal(r.profile.staffId, w.a.staffId);
  assert.equal(r.profile.organizationName, "Org A");
  const hours = (new Date(r.expiresAt).getTime() - Date.now()) / 3_600_000;
  assert.ok(hours > 11.9 && hours <= 12.01, "a DSP shift session lasts 12 hours");
  const [row] = await w.sys.select().from(schema.sessions).where(eq(schema.sessions.id, r.token));
  assert.ok(row?.unlockSecretHash && row.unlockSecretHash !== r.unlockSecret, "only the unlock secret's hash is stored");

  const auth = await session.mobileUser(w.sys, r.token);
  assert.ok(auth.ok);
  assert.equal(auth.user.organizationId, w.a.orgId);

  const wrong = await session.mobileSignIn(w.sys, { identifier: "dsp-A@example.test", password: "nope" });
  assert.equal(wrong.ok, false);
  await w.sys.update(schema.users).set({ failedLogins: 0, lockedUntil: null }).where(eq(schema.users.id, w.a.staffUserId));
  // The harness admin has no staff record: not a caregiver.
  await w.sys.update(schema.users).set({ passwordHash: (await w.sys.select().from(schema.users).where(eq(schema.users.id, w.a.staffUserId)))[0].passwordHash }).where(eq(schema.users.id, w.a.adminUserId));
  const office = await session.mobileSignIn(w.sys, { identifier: "admin-A@example.test", password: "shift-pass-1" });
  assert.equal(office.ok, false);
});

test("an idle-locked shift session unlocks with the Face ID secret, and never with a wrong one", async () => {
  const r = await session.mobileSignIn(w.sys, { identifier: "dsp-A@example.test", password: "shift-pass-1" });
  assert.ok(r.ok && "token" in r);
  const later = new Date(Date.now() + 2.5 * 3_600_000);
  const locked = await session.mobileUser(w.sys, r.token, later);
  assert.equal(locked.ok, false);
  assert.equal(!locked.ok && locked.code, "LOCKED");
  assert.equal((await session.unlockMobileSession(w.sys, r.token, "x".repeat(43), later)).ok, false);
  assert.equal((await session.unlockMobileSession(w.sys, r.token, r.unlockSecret, later)).ok, true);
  assert.ok((await session.mobileUser(w.sys, r.token, later)).ok);
  // Past the 12-hour limit Face ID is not enough.
  assert.equal((await session.unlockMobileSession(w.sys, r.token, r.unlockSecret, new Date(Date.now() + 13 * 3_600_000))).ok, false);
  await session.mobileSignOut(w.sys, r.token);
  assert.equal((await w.sys.select().from(schema.sessions).where(eq(schema.sessions.id, r.token))).length, 0);
});

test("offline sync: clock-in, note and clock-out replay once; duplicates never act twice", async () => {
  const inId = randomUUID(), noteId = randomUUID(), outId = randomUUID();
  const ops = [
    { type: "clock_in", clientEventId: inId, recordedAt: ago(90), offline: true, gps: { lat: 44.9778, lng: -93.265, accuracy: 9 }, personId: w.a.personId, serviceAgreementId: w.a.agreementId, placeOfService: "12" },
    { type: "service_note", clientEventId: noteId, recordedAt: ago(40), offline: true, clockInEventId: inId, narrative: "Draft from the basement.", tasks: {} },
    { type: "clock_out", clientEventId: outId, recordedAt: ago(30), offline: true, gps: null, clockInEventId: inId, narrative: "Helped with the morning routine and a walk.", tasks: {}, signature: { mode: "unable", reason: "Client was asleep at the end of the visit." } },
  ];
  const first = await inA(() => sync.syncBatch(w.sys, dspA, ops));
  assert.deepEqual(first.map((r) => r.status), ["applied", "applied", "applied"]);
  const visitId = (first[0] as { visitId: string }).visitId;

  const again = await inA(() => sync.syncBatch(w.sys, dspA, ops));
  assert.deepEqual(again.map((r) => r.status), ["duplicate", "duplicate", "duplicate"]);
  const visits = await w.sys.select().from(schema.visits).where(eq(schema.visits.clockInKey, inId));
  assert.equal(visits.length, 1, "one visit, however often the queue replays");
  const v = visits[0];
  assert.equal(v.id, visitId);
  assert.equal(v.status, "completed");
  assert.equal(v.recordedOffline, true, "an offline punch is flagged for the EVV audit trail");
  assert.equal(v.gpsPending, true, "no clock-out fix is flagged, not blocked");
  assert.equal(Math.abs(v.clockInAt.getTime() - new Date(ops[0].recordedAt).getTime()) < 1000, true, "the device time is kept");

  const log = await w.sys.select().from(schema.mobileSyncEvents).where(eq(schema.mobileSyncEvents.userId, w.a.staffUserId));
  assert.equal(log.filter((l) => [inId, noteId, outId].includes(l.clientEventId)).length, 3);
  assert.ok(log.every((l) => l.offline && l.organizationId === w.a.orgId));
});

test("a clock-out ahead of its clock-in waits, and the queue stops there", async () => {
  const inId = randomUUID(), outId = randomUUID();
  const r = await inA(() => sync.syncBatch(w.sys, dspA, [
    { type: "clock_out", clientEventId: outId, recordedAt: ago(5), offline: true, clockInEventId: inId, narrative: "x", tasks: {}, signature: { mode: "unable", reason: "Client declined to sign today." } },
    { type: "clock_in", clientEventId: inId, recordedAt: ago(60), offline: true, personId: w.a.secondPersonId, serviceAgreementId: w.a.agreementId },
  ]));
  assert.deepEqual(r.map((x) => x.status), ["retry", "pending"]);
  assert.equal((await w.sys.select().from(schema.mobileSyncEvents).where(eq(schema.mobileSyncEvents.clientEventId, outId))).length, 0, "a retry is not recorded as final");
});

test("cross-agency: agency A's caregiver cannot clock in with agency B's client", async () => {
  const id = randomUUID();
  const [r] = await inA(() => sync.syncBatch(w.sys, dspA, [{ type: "clock_in", clientEventId: id, recordedAt: ago(1), personId: w.b.personId, serviceAgreementId: w.b.agreementId }]));
  assert.equal(r.status, "rejected");
  assert.equal((await w.sys.select().from(schema.visits).where(eq(schema.visits.clockInKey, id))).length, 0);
  // A's handle cannot even see B's sync log or tokens.
  const theirs = await inA(() => w.sys.select().from(schema.people).where(eq(schema.people.id, w.b.personId)));
  assert.equal(theirs.length, 0);
});

test("today lists only this caregiver's own clients and shifts", async () => {
  const t = await inA(() => today.mobileToday(w.a.staffId));
  const ids = t.clients.map((c) => c.personId).sort();
  assert.deepEqual(ids, [w.a.personId, w.a.secondPersonId].sort());
  assert.ok(t.clients.every((c) => c.services.every((s) => s.unitsLeft <= 1000)));
  assert.ok(!t.clients.some((c) => c.personId === w.b.personId));
});

/* ---------- open shifts ---------- */

function nextWeekday(hourUtc: number, plusDays: number) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + 7 + plusDays);
  d.setUTCHours(hourUtc, 0, 0, 0);
  return d;
}

async function offer(personId: string, start: Date, hours: number, offeredTo: string[]) {
  return inA(async () => {
    const [s] = await w.sys.insert(schema.shifts).values({ organizationId: w.a.orgId, personId, staffId: w.a.secondStaffId, serviceAgreementId: w.a.agreementId, startAt: start, endAt: new Date(start.getTime() + hours * 3_600_000) }).returning();
    const [o] = await w.sys.insert(schema.shiftOffers).values({ organizationId: w.a.orgId, shiftId: s.id, offeredStaffIds: offeredTo, status: "open", expiresAt: s.startAt }).returning();
    return { shift: s, offer: o };
  });
}

test("open shifts: listed for the caregiver it was offered to, and claimed in one tap", async () => {
  const { shift } = await offer(w.a.personId, nextWeekday(15, 1), 3, [w.a.staffId]);
  const list = await inA(() => open.openShiftsFor(w.a.staffId));
  const mine = list.find((s) => s.shiftId === shift.id);
  assert.ok(mine);
  assert.match(mine.clientName, /^Client A\.$/, "first name and last initial only");
  const r = await inA(() => open.claimShiftFor({ userId: w.a.staffUserId, staffId: w.a.staffId }, shift.id));
  assert.ok(r.ok, r.ok ? "" : r.message);
  const [after] = await w.sys.select().from(schema.shifts).where(eq(schema.shifts.id, shift.id));
  assert.equal(after.staffId, w.a.staffId);
  const twice = await inA(() => open.claimShiftFor({ userId: w.a.staffUserId, staffId: w.a.staffId }, shift.id));
  assert.ok(twice.ok, "claiming your own shift again is harmless");
  const other = await inA(() => open.claimShiftFor({ userId: w.a.adminUserId, staffId: w.a.secondStaffId }, shift.id));
  assert.equal(other.ok, false, "a caregiver it was not offered to cannot claim it");
});

test("claim guardrail: a caregiver not oriented to the client is refused", async () => {
  const [p3] = await inA(() => w.sys.insert(schema.people).values({ organizationId: w.a.orgId, firstName: "Third", lastName: "A", dob: "1982-01-01", pmi: "19999999", waiverProgram: "CADI", county: "Hennepin", caseManagerName: "CM", status: "active" }).returning());
  await inA(() => w.sys.insert(schema.assignments).values({ organizationId: w.a.orgId, staffId: w.a.staffId, personId: p3.id, active: true, orientedOn: null }));
  const { shift } = await offer(p3.id, nextWeekday(15, 2), 2, [w.a.staffId]);
  const r = await inA(() => open.claimShiftFor({ userId: w.a.staffUserId, staffId: w.a.staffId }, shift.id));
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.code, "INELIGIBLE");
  assert.match(!r.ok ? r.message : "", /oriented/);
});

test("claim guardrail: a self-claim never takes a caregiver past 40 hours in the workweek", async () => {
  assert.equal(claim.overSelfClaimLine(36, 4), false);
  assert.equal(claim.overSelfClaimLine(36, 4.5), true);
  // A week three weeks out, already holding 36 scheduled hours (four 9-hour days).
  const base = nextWeekday(13, 14);
  const sunday = new Date(base); sunday.setUTCDate(base.getUTCDate() - base.getUTCDay());
  for (let i = 1; i <= 4; i++) {
    const s = new Date(sunday); s.setUTCDate(sunday.getUTCDate() + i); s.setUTCHours(13, 0, 0, 0);
    await inA(() => w.sys.insert(schema.shifts).values({ organizationId: w.a.orgId, personId: w.a.secondPersonId, staffId: w.a.staffId, serviceAgreementId: w.a.agreementId, startAt: s, endAt: new Date(s.getTime() + 9 * 3_600_000) }));
  }
  const fri = new Date(sunday); fri.setUTCDate(sunday.getUTCDate() + 5); fri.setUTCHours(15, 0, 0, 0);
  const { shift } = await offer(w.a.personId, fri, 6, [w.a.staffId]);
  const r = await inA(() => open.claimShiftFor({ userId: w.a.staffUserId, staffId: w.a.staffId }, shift.id));
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.code, "OVERTIME", !r.ok ? r.message : "");
  const [still] = await w.sys.select().from(schema.shifts).where(eq(schema.shifts.id, shift.id));
  assert.equal(still.staffId, w.a.secondStaffId, "nothing changed");
});

/* ---------- push ---------- */

test("push payloads carry only the two fixed sentences, never a client's name", async () => {
  const msgs = payload.buildPushMessages("open_shift", ["ExponentPushToken[abcdefgh123]", "not-a-token", "ExponentPushToken[abcdefgh123]"]);
  assert.equal(msgs.length, 1);
  assert.equal(msgs[0].body, "New open shift available");
  assert.deepEqual(Object.keys(msgs[0].data).sort(), ["kind", "screen"]);
  assert.doesNotThrow(() => payload.assertZeroPhiPush(msgs, ["Client A"]));
  assert.equal(payload.buildPushMessages("shift_reminder", ["ExpoPushToken[zzzzzzzz9]"])[0].body, "Shift starting in 15 minutes");
  assert.throws(() => payload.assertZeroPhiPush([{ ...msgs[0], body: "Open shift with Client A at 12 Main St" }], ["Client A"]));
  assert.throws(() => payload.assertZeroPhiPush([{ ...msgs[0], data: { ...msgs[0].data, pmi: "10000000" } as never }]));

  await inA(() => push.registerPushToken(w.sys, { id: w.a.staffUserId, staffId: w.a.staffId, organizationId: w.a.orgId }, { expoPushToken: "ExponentPushToken[phoneA0001]", platform: "ios" }));
  let sentBody = "";
  const fakeFetch = (async (_url: string, init: { body: string }) => {
    sentBody = init.body;
    return new Response(JSON.stringify({ data: [{ status: "ok" }] }), { status: 200 });
  }) as unknown as typeof fetch;
  const n = await inA(() => push.pushToStaff(w.sys, "open_shift", [w.a.staffId], fakeFetch));
  assert.equal(n, 1);
  assert.ok(sentBody.includes("New open shift available"));
  assert.ok(!/Client|GiverA|Minneapolis|H2014|\d{8}/.test(sentBody), "nothing about the client or caregiver leaves");
  // Agency B cannot see A's token.
  const fromB = await runWithTenant(w.b.orgId, () => w.sys.select().from(schema.devicePushTokens).where(and(eq(schema.devicePushTokens.staffId, w.a.staffId))));
  assert.equal(fromB.length, 0);
});
