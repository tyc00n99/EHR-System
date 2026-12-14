import assert from "node:assert/strict";
import { test } from "node:test";
import { fromLocalInput } from "../../lib/format";
import { computePay, type PayNote } from "../../lib/pay";
import { periodFromDates } from "../../lib/pay-period";
import { caregiverShiftPayRows, MANUAL_LABEL } from "../../lib/caregiver-pay-view";

// My Hub per-shift pay view (Dec 14, 2026). Beside the EVV tests because that is the folder `npm test` runs.

const note = (id: string, day: string, from: string, to: string | null, extra: Partial<PayNote> = {}): PayNote => ({
  id, personId: "p", clientName: "Kevin Nguyen", serviceCode: "S5135", modifiers: [],
  clockInAt: fromLocalInput(`${day}T${from}`), clockOutAt: to ? fromLocalInput(`${day}T${to}`) : null, open: !to,
  staffSigned: true, clientSigned: true, clientReason: null, ...extra,
});
const MN = { weeklyHours: 48, dailyHours: null, multiplier: 1.5, workweekStartDay: 0 };
const period = periodFromDates("2026-09-20", "2026-10-03");
const RATE = [{ rate: 22, effectiveFrom: "2020-01-01" }];

const mixed = [
  note("ready-old", "2026-09-21", "08:00", "12:00"),
  note("ready-new", "2026-09-28", "08:00", "12:00"),
  note("unsigned", "2026-09-22", "08:00", "12:00", { staffSigned: false }),
  note("client", "2026-09-29", "08:00", "11:00", { clientSigned: false }),
  note("reason", "2026-09-30", "08:00", "10:00", { clientSigned: false, clientReason: "Asleep" }),
  note("open", "2026-10-01", "08:00", null),
];

test("held shifts sort first, actionable before in progress before awaiting office, newest first", () => {
  const v = caregiverShiftPayRows(computePay({ notes: mixed, period, rates: RATE, rules: MN, exempt: false }));
  assert.deepEqual(v.rows.map((r) => r.visitId), ["client", "unsigned", "open", "reason", "ready-new", "ready-old"]);
  assert.deepEqual(v.rows.map((r) => r.state), ["action_needed", "action_needed", "in_progress", "awaiting_office", "ready", "ready"]);
  assert.equal(v.held.actionableCount, 2);
  assert.equal(v.held.awaitingOfficeCount, 1);
  assert.equal(v.held.inProgressCount, 1);
});

test("dollars match computePay exactly", () => {
  const s = computePay({ notes: mixed, period, rates: RATE, rules: MN, exempt: false });
  const v = caregiverShiftPayRows(s);
  assert.equal(v.ready.pay, s.ready.pay);
  assert.equal(v.held.pay, s.held.pay);
  assert.equal(v.ready.count + v.held.count, v.rows.length);
  const sum = Math.round(v.rows.reduce((t, r) => t + (r.pay ?? 0), 0) * 100) / 100;
  assert.equal(sum, s.total.pay);
  for (const l of s.lines) assert.equal(v.rows.find((r) => r.visitId === l.note.id)!.pay, l.pay);
  assert.equal(v.held.actionablePay, 22 * 4 + 22 * 3);
});

test("each hold gets its own action and link", () => {
  const v = caregiverShiftPayRows(computePay({ notes: mixed, period, rates: RATE, rules: MN, exempt: false }), { noteHref: (id) => `/me?period=2026-09-20&visit=${id}` });
  const by = (id: string) => v.rows.find((r) => r.visitId === id)!;
  assert.equal(by("open").actionHref, "/clock");
  assert.equal(by("open").actionLabel, "Clock out to complete shift");
  assert.equal(by("unsigned").actionHref, "/me?period=2026-09-20&visit=unsigned");
  assert.equal(by("unsigned").actionLabel, "Finish note & sign to unlock pay");
  assert.equal(by("client").actionLabel, "Client signature needed");
  assert.equal(by("ready-new").actionHref, null);
});

test("client_reason is office review, client_unsigned asks for the signature", () => {
  const v = caregiverShiftPayRows(computePay({ notes: mixed, period, rates: RATE, rules: MN, exempt: false }));
  const reason = v.rows.find((r) => r.visitId === "reason")!;
  const client = v.rows.find((r) => r.visitId === "client")!;
  assert.equal(reason.reason, "client_reason");
  assert.equal(reason.actionHref, null);
  assert.match(reason.actionLabel!, /Pending office review/);
  assert.equal(client.reason, "client_unsigned");
  assert.ok(client.actionHref);
});

test("the caregiver's own signature comes before the client's when both are missing", () => {
  const v = caregiverShiftPayRows(computePay({ notes: [note("both", "2026-09-22", "08:00", "12:00", { staffSigned: false, clientSigned: false })], period, rates: RATE, rules: MN, exempt: false }));
  assert.equal(v.rows[0].reason, "caregiver_unsigned");
});

test("overtime hours carry through for the OT tag", () => {
  const notes = ["2026-09-20", "2026-09-21", "2026-09-22", "2026-09-23", "2026-09-24"].map((d) => note(d, d, "08:00", "18:00"));
  const v = caregiverShiftPayRows(computePay({ notes, period, rates: RATE, rules: MN, exempt: false }));
  const ot = v.rows.filter((r) => r.overtimeHours > 0);
  assert.equal(ot.length, 1);
  assert.equal(ot[0].overtimeHours, 2);
  assert.equal(ot[0].regularHours, 8);
});

test("a zero-rate caregiver still gets hours and states", () => {
  const v = caregiverShiftPayRows(computePay({ notes: mixed, period, rates: [{ rate: 0, effectiveFrom: "2020-01-01" }], rules: MN, exempt: false }));
  assert.equal(v.rows.length, 6);
  assert.equal(v.ready.pay, 0);
  assert.equal(v.ready.hours, 8);
  assert.equal(v.held.actionableCount, 2);
  assert.equal(v.rows.find((r) => r.visitId === "open")!.hours, null);
});

test("manual EVV time is flagged from the bulk map", () => {
  const evv = new Map([["ready-new", { status: "completed", manual: true }]]);
  const v = caregiverShiftPayRows(computePay({ notes: mixed, period, rates: RATE, rules: MN, exempt: false }), { evvByVisitId: evv });
  assert.equal(v.rows.find((r) => r.visitId === "ready-new")!.manual, true);
  assert.equal(v.rows.find((r) => r.visitId === "ready-old")!.manual, false);
  assert.match(MANUAL_LABEL, /awaiting office verification/);
});
