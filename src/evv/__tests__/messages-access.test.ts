/**
 * Messages keep HIPAA's minimum necessary (Dec 10, 2026): a client's care-team channel is open
 * only to staff actively assigned to that client and to office logins, nobody can add anyone to
 * it, caregivers message management rather than each other, and only managers make channels.
 * Also: the transcription endpoint refuses strangers and falls back when no key is set.
 */
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { createWorld, type World } from "./harness";
import * as schema from "@/db/schema";
import { ABILITY_KEYS } from "@/lib/abilities";

let w: World;
let q: typeof import("@/db/message-queries");
let tr: typeof import("@/lib/transcribe");
type Me = import("@/db/message-queries").Me;
let admin: Me, dsp: Me, otherDsp: Me, unassigned: Me;
let channelA: string, channelSecond: string;

before(async () => {
  w = await createWorld();
  (globalThis as unknown as { __ehrDb?: Promise<unknown> }).__ehrDb = Promise.resolve(w.db);
  q = await import("@/db/message-queries");
  tr = await import("@/lib/transcribe");
  admin = { userId: w.a.adminUserId, role: "admin", abilities: [...ABILITY_KEYS], staffId: null };
  dsp = { userId: w.a.staffUserId, role: "dsp", abilities: [], staffId: w.a.staffId };
  // The second caregiver is assigned to the first client only, not to "Second A".
  const [u2] = await w.db.insert(schema.users).values({ email: "other-a@example.test", passwordHash: "x", role: "dsp", staffId: w.a.secondStaffId }).returning();
  otherDsp = { userId: u2.id, role: "dsp", abilities: [], staffId: w.a.secondStaffId };
  // A caregiver with a login and no assignments at all.
  const [st] = await w.db.insert(schema.staff).values({ firstName: "New", lastName: "Hire", dob: "1995-01-01", gender: "female", ssnEncrypted: "x", ssnLast4: "0000", payRate: "18.00", address1: "1 St", city: "Minneapolis", zip: "55401", umpi: "C000000001", hireDate: "2026-12-01", title: "DSP" }).returning();
  const [u3] = await w.db.insert(schema.users).values({ email: "new-hire@example.test", passwordHash: "x", role: "dsp", staffId: st.id }).returning();
  unassigned = { userId: u3.id, role: "dsp", abilities: [], staffId: st.id };
  await q.ensureClientChannels(w.a.adminUserId);
  const chans = await w.db.select().from(schema.chatChannels);
  channelA = chans.find((c) => c.personId === w.a.personId)!.id;
  channelSecond = chans.find((c) => c.personId === w.a.secondPersonId)!.id;
});

test("an unassigned caregiver cannot see, open or post in a client's care team", async () => {
  const seen = (await q.visibleChannels(unassigned)).map((c) => c.id);
  assert.ok(!seen.includes(channelA));
  assert.equal(await q.channelFor(unassigned, channelA), null);
  const home = await q.ensureChannelHome(admin, channelA);
  assert.ok(home);
  assert.equal(await q.threadFor(unassigned, home!), null);
  assert.match((await q.writeProblem(unassigned, { threadId: home })) ?? "", /not open to you/);
  assert.equal(await q.conversationDetails(unassigned, { kind: "channel", id: channelA }), null);
});

test("a caregiver assigned to one client cannot read another client's care team", async () => {
  assert.ok(await q.channelFor(otherDsp, channelA), "assigned to Client A");
  assert.equal(await q.channelFor(otherDsp, channelSecond), null, "not assigned to Second A");
  const home = await q.ensureChannelHome(admin, channelSecond);
  assert.equal(await q.writeProblem(otherDsp, { threadId: home }), "That thread is not open to you.");
  assert.equal(await q.writeProblem(dsp, { threadId: home }), null, "the assigned caregiver can post");
});

test("membership follows assignments: unassigning removes access at once", async () => {
  const [a] = await w.db.select().from(schema.assignments).where((await import("drizzle-orm")).and(
    (await import("drizzle-orm")).eq(schema.assignments.staffId, w.a.secondStaffId), (await import("drizzle-orm")).eq(schema.assignments.personId, w.a.personId)));
  await w.db.update(schema.assignments).set({ active: false }).where((await import("drizzle-orm")).eq(schema.assignments.id, a.id));
  assert.equal(await q.channelFor(otherDsp, channelA), null);
  await w.db.update(schema.assignments).set({ active: true }).where((await import("drizzle-orm")).eq(schema.assignments.id, a.id));
  assert.ok(await q.channelFor(otherDsp, channelA));
});

test("nobody can invite anyone into a client's care team, not even an admin", async () => {
  assert.match((await q.channelEditProblem(admin, channelA)) ?? "", /follows their assignments/);
  assert.match((await q.channelEditProblem(dsp, channelA)) ?? "", /follows their assignments/);
  assert.equal(await q.channelEditProblem(unassigned, channelA), "That channel is not open to you.");
});

test("caregivers message management, not each other; office can message anyone", async () => {
  assert.equal(await q.dmProblemFor(dsp, otherDsp.userId), "Caregivers message management, not each other.");
  assert.equal(await q.dmProblemFor(dsp, admin.userId), null);
  assert.equal(await q.dmProblemFor(admin, dsp.userId), null);
  assert.ok(!(await q.listMessageContacts(dsp)).some((c) => c.role === "dsp"));
});

test("only managers create agency channels, and caregivers see one only when added", async () => {
  assert.equal(q.canCreateChannels(dsp), false);
  assert.equal(q.canCreateChannels(admin), true);
  const [ch] = await w.db.insert(schema.chatChannels).values({ name: "all-staff", icon: "team", tint: "primary", isPrivate: false, createdBy: admin.userId }).returning();
  assert.ok(!(await q.visibleChannels(dsp)).some((c) => c.id === ch.id), "not a member yet");
  assert.equal(await q.channelEditProblem(dsp, ch.id), "That channel is not open to you.");
  await w.db.insert(schema.chatChannelMembers).values({ channelId: ch.id, userId: dsp.userId, addedBy: admin.userId });
  const seen = (await q.visibleChannels(dsp)).find((c) => c.id === ch.id);
  assert.ok(seen);
  assert.equal(seen!.canManage, false, "a caregiver member cannot manage it");
  assert.equal(await q.channelEditProblem(dsp, ch.id), "Only a channel manager can change this channel.");
  assert.equal(await q.channelEditProblem(admin, ch.id), null);
});

test("the inbox lists only what visibleChannels allows", async () => {
  const keys = (await q.listInbox(unassigned)).map((r) => r.key);
  assert.ok(!keys.includes(`channel:${channelA}`));
  assert.ok((await q.listInbox(dsp)).some((r) => r.key === `channel:${channelA}`));
});

test("transcription refuses a caller who is not signed in", async () => {
  let called = false;
  const r = await tr.transcribe({ user: null, audio: new ArrayBuffer(10), contentType: "audio/webm", env: { DEEPGRAM_API_KEY: "k" }, fetchImpl: (async () => { called = true; return new Response("{}"); }) as typeof fetch });
  assert.equal(r.status, 401);
  assert.equal(called, false);
});

test("transcription falls back to the device when no key is set, and never calls out", async () => {
  let called = false;
  const r = await tr.transcribe({ user: { id: "u" }, audio: new ArrayBuffer(10), contentType: "audio/webm;codecs=opus", env: {}, fetchImpl: (async () => { called = true; return new Response("{}"); }) as typeof fetch });
  assert.equal(r.status, 501);
  assert.ok("fallback" in r && r.fallback);
  assert.equal(called, false);
  assert.equal(tr.transcriptionConfigured({}), false);
});

test("transcription refuses anything that is not audio, and empty recordings", async () => {
  assert.equal((await tr.transcribe({ user: { id: "u" }, audio: new ArrayBuffer(10), contentType: "text/plain", env: {} })).status, 415);
  assert.equal((await tr.transcribe({ user: { id: "u" }, audio: new ArrayBuffer(0), contentType: "audio/mp4", env: {} })).status, 400);
});

test("with a key, transcription asks Nova-3 Medical server-side and returns its words", async () => {
  let url = "", auth = "";
  const fake = (async (u: string, init: RequestInit) => {
    url = u; auth = (init.headers as Record<string, string>).Authorization;
    return Response.json({ results: { channels: [{ alternatives: [{ transcript: "Lisinopril 10 mg given at 8:00 AM." }] }] } });
  }) as unknown as typeof fetch;
  const r = await tr.transcribe({ user: { id: "u" }, audio: new ArrayBuffer(10), contentType: "audio/webm", env: { DEEPGRAM_API_KEY: "secret" }, fetchImpl: fake });
  assert.deepEqual(r, { status: 200, text: "Lisinopril 10 mg given at 8:00 AM." });
  assert.match(url, /model=nova-3-medical/);
  assert.match(url, /keyterm=HHAeXchange/);
  assert.equal(auth, "Token secret");
});
