/**
 * Offline field conditions for the caregiver app (Dec 14, 2026): a replayed queue never creates a
 * second visit or a second voice clip, and a record that arrives after the office voided, closed
 * or edited the visit is kept for review rather than overwriting the office's version.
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
import { CAREGIVER_IDLE_LOCK_MS, CAREGIVER_SESSION_MS } from "../../../apps/mobile/src/lib/idle-policy";
import { SHIFT_POLICY } from "@/lib/session-policy";

let w: World;
let sync: typeof import("@/lib/mobile/sync");
let voice: typeof import("@/lib/mobile/voice");
let dsp: CurrentUser & { staffId: string };

const inA = <T>(fn: () => Promise<T>) => runWithTenant(w.a.orgId, fn);
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();

const clockIn = (id: string, at: string) => ({ type: "clock_in", clientEventId: id, recordedAt: at, offline: false, gps: { lat: 44.98, lng: -93.27, accuracy: 12 }, personId: w.a.personId, serviceAgreementId: w.a.agreementId, placeOfService: "12" });
const clockOut = (id: string, inId: string, at: string, extra: Record<string, unknown> = {}) => ({
  type: "clock_out", clientEventId: id, recordedAt: at, offline: true, gps: { lat: 44.981, lng: -93.271, accuracy: 30 }, clockInEventId: inId,
  narrative: "Walked to the mailbox together and made lunch.", tasks: {}, signature: { mode: "pin", code: "482113" }, ...extra,
});
const note = (id: string, inId: string, at: string, narrative: string) => ({ type: "service_note", clientEventId: id, recordedAt: at, offline: true, clockInEventId: inId, narrative, tasks: {} });

async function startVisit(at: string): Promise<{ inId: string; visitId: string }> {
  const inId = randomUUID();
  const [r] = await inA(() => sync.syncBatch(w.sys, dsp, [clockIn(inId, at)]));
  assert.equal(r.status, "applied", JSON.stringify(r));
  return { inId, visitId: (r as { visitId: string }).visitId };
}

async function officeEdit(visitId: string, changes: Record<string, { from: unknown; to: unknown }>, patch: Partial<typeof schema.visits.$inferInsert>) {
  await w.sys.update(schema.visits).set(patch).where(eq(schema.visits.id, visitId));
  await w.sys.insert(schema.visitEdits).values({ organizationId: w.a.orgId, visitId, editedBy: w.a.adminUserId, reason: "Office correction", changes });
}

before(async () => {
  w = await createWorld();
  (globalThis as unknown as { __ehrDb?: Promise<unknown> }).__ehrDb = Promise.resolve(w.sys);
  sync = await import("@/lib/mobile/sync");
  voice = await import("@/lib/mobile/voice");
  await w.sys.update(schema.serviceAgreements).set({ endDate: "2099-12-31" }).where(eq(schema.serviceAgreements.id, w.a.agreementId));
  const fresh = new Date().toISOString().slice(0, 10);
  await w.sys.update(schema.staffCredentials).set({ completedOn: fresh }).where(eq(schema.staffCredentials.type, "annual_training"));
  dsp = { id: w.a.staffUserId, email: "dsp-A@example.test", role: "dsp", staffId: w.a.staffId, staffName: "Care GiverA", organizationId: w.a.orgId, organizationName: "Org A", abilities: resolveAbilities("dsp", []) };
});

test("office voided the visit: the offline note and clock-out are kept for review, never applied", async () => {
  const { inId, visitId } = await startVisit(ago(600));
  await officeEdit(visitId, { status: { from: "in_progress", to: "void" } }, { status: "void" });

  const noteId = randomUUID(), outId = randomUUID();
  const ops = [note(noteId, inId, ago(560), "Basement note, written offline."), clockOut(outId, inId, ago(550))];
  const r = await inA(() => sync.syncBatch(w.sys, dsp, ops));
  assert.deepEqual(r.map((x) => x.status), ["conflict", "conflict"]);
  assert.deepEqual(r.map((x) => (x as { reason?: string }).reason), ["voided", "voided"]);

  const [v] = await w.sys.select().from(schema.visits).where(eq(schema.visits.id, visitId));
  assert.equal(v.status, "void", "the office's void stands");
  assert.equal(v.clockOutAt, null, "the caregiver's clock-out did not close it");
  assert.notEqual(v.shiftNote, "Basement note, written offline.");

  const kept = await w.sys.select().from(schema.mobileSyncConflicts).where(eq(schema.mobileSyncConflicts.visitId, visitId));
  assert.equal(kept.length, 2);
  const out = kept.find((k) => k.clientEventId === outId)!;
  assert.equal(out.reason, "voided");
  assert.equal((out.payload as { narrative: string }).narrative, "Walked to the mailbox together and made lunch.");
  assert.equal(Math.abs(new Date(out.recordedAt).getTime() - new Date(ops[1].recordedAt).getTime()) < 1000, true, "the device time is kept");
  assert.equal((out.payload as { gps: { accuracy: number } }).gps.accuracy, 30, "GPS accuracy is kept");
  assert.ok(!JSON.stringify(out.payload).includes("482113"), "the client's signing code is never stored");

  const tasks = await w.sys.select().from(schema.adminTasks).where(and(eq(schema.adminTasks.dedupeKey, `mobile_conflict:${visitId}`), eq(schema.adminTasks.status, "open")));
  assert.equal(tasks.length, 1, "one open task for the office per visit");

  const again = await inA(() => sync.syncBatch(w.sys, dsp, ops));
  assert.deepEqual(again.map((x) => x.status), ["conflict", "conflict"], "a replay answers the same conflict");
  assert.equal((await w.sys.select().from(schema.mobileSyncConflicts).where(eq(schema.mobileSyncConflicts.visitId, visitId))).length, 2, "and keeps one copy");
});

test("office closed the visit first: the caregiver's clock-out is kept, the office's times stand", async () => {
  const { inId, visitId } = await startVisit(ago(500));
  const officeOut = new Date(Date.now() - 460 * 60_000);
  await officeEdit(visitId, { clockOutAt: { from: null, to: officeOut } }, { status: "completed", clockOutAt: officeOut });

  const [r] = await inA(() => sync.syncBatch(w.sys, dsp, [clockOut(randomUUID(), inId, ago(450))]));
  assert.equal(r.status, "conflict");
  assert.equal((r as { reason: string }).reason, "closed");
  const [v] = await w.sys.select().from(schema.visits).where(eq(schema.visits.id, visitId));
  assert.equal(v.clockOutAt?.getTime(), officeOut.getTime(), "the office's clock-out time is untouched");
});

test("an office fix to the clock-in time alone does not block the caregiver's clock-out", async () => {
  const { inId, visitId } = await startVisit(ago(400));
  const fixed = new Date(Date.now() - 405 * 60_000);
  await officeEdit(visitId, { clockInAt: { from: ago(400), to: fixed } }, { clockInAt: fixed });

  const [r] = await inA(() => sync.syncBatch(w.sys, dsp, [clockOut(randomUUID(), inId, ago(380), { signature: { mode: "unable", reason: "Client was asleep at the end of the visit." } })]));
  assert.equal(r.status, "applied");
  const [v] = await w.sys.select().from(schema.visits).where(eq(schema.visits.id, visitId));
  assert.equal(v.status, "completed");
  assert.equal(v.clockInAt.getTime(), fixed.getTime(), "the office's clock-in fix stands");

  // The office then rewrites the note; a later offline note from the phone must not overwrite it.
  await officeEdit(visitId, { shiftNote: { from: v.shiftNote, to: "Office corrected narrative." } }, { shiftNote: "Office corrected narrative." });
  const [n] = await inA(() => sync.syncBatch(w.sys, dsp, [note(randomUUID(), inId, ago(370), "Phone's later note.")]));
  assert.equal(n.status, "conflict");
  assert.equal((n as { reason: string }).reason, "edited_by_office");
  const [after] = await w.sys.select().from(schema.visits).where(eq(schema.visits.id, visitId));
  assert.equal(after.shiftNote, "Office corrected narrative.");
});

test("idempotency: the same clock-in replayed in one batch and across batches makes one visit", async () => {
  const inId = randomUUID(), outId = randomUUID();
  const batch = [clockIn(inId, ago(300)), clockIn(inId, ago(300)), clockOut(outId, inId, ago(270), { signature: { mode: "unable", reason: "Client declined to sign today." } })];
  const first = await inA(() => sync.syncBatch(w.sys, dsp, batch));
  assert.deepEqual(first.map((x) => x.status), ["applied", "duplicate", "applied"]);
  for (let i = 0; i < 3; i++) {
    const again = await inA(() => sync.syncBatch(w.sys, dsp, batch));
    assert.deepEqual(again.map((x) => x.status), ["duplicate", "duplicate", "duplicate"]);
  }
  assert.equal((await w.sys.select().from(schema.visits).where(eq(schema.visits.clockInKey, inId))).length, 1);
  assert.equal((await w.sys.select().from(schema.mobileSyncEvents).where(eq(schema.mobileSyncEvents.clientEventId, inId))).length, 1);
});

test("voice clips: filed once against the visit however often the phone resends, and wait for the visit", async () => {
  const { inId, visitId } = await startVisit(ago(200));
  const clipId = randomUUID();
  const bytes = new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112, 77, 52, 65, 32]);
  const fields = voice.voiceFields.parse({ clientEventId: clipId, recordedAt: ago(190), offline: "true", clockInEventId: inId, durationMs: "42000" });
  const a = await inA(() => voice.saveVoiceClip(w.sys, dsp, fields, { bytes, type: "audio/m4a" }));
  const b = await inA(() => voice.saveVoiceClip(w.sys, dsp, fields, { bytes, type: "audio/m4a" }));
  assert.equal(a.status, "applied");
  assert.equal(b.status, "duplicate");
  const clips = await w.sys.select().from(schema.visitVoiceClips).where(eq(schema.visitVoiceClips.visitId, visitId));
  assert.equal(clips.length, 1);
  assert.equal(clips[0].durationMs, 42000);
  assert.equal((await w.sys.select().from(schema.storedFiles).where(eq(schema.storedFiles.path, clips[0].filePath))).length, 1);

  const early = voice.voiceFields.parse({ clientEventId: randomUUID(), recordedAt: ago(5), clockInEventId: randomUUID() });
  assert.equal((await inA(() => voice.saveVoiceClip(w.sys, dsp, early, { bytes, type: "audio/m4a" }))).status, "retry", "a clip ahead of its clock-in waits");
  const bad = voice.voiceFields.parse({ clientEventId: randomUUID(), recordedAt: ago(5), visitId });
  assert.equal((await inA(() => voice.saveVoiceClip(w.sys, dsp, bad, { bytes, type: "text/html" }))).status, "rejected");
});

test("the phone's idle lock and session length match the server's caregiver policy", () => {
  assert.equal(CAREGIVER_IDLE_LOCK_MS, SHIFT_POLICY.idleMs);
  assert.equal(CAREGIVER_SESSION_MS, SHIFT_POLICY.absoluteMs);
});
