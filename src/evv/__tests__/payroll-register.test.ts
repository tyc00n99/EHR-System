import assert from "node:assert/strict";
import { test } from "node:test";
import { fromLocalInput } from "../../lib/format";
import type { PayNote } from "../../lib/pay";
import { periodFromDates } from "../../lib/pay-period";
import { buildPayrollDirectory } from "../../lib/payroll-directory";
import type { PayrollStaffInput } from "../../lib/payroll-export";
import { buildRegister, buildStub, runIdFor } from "../../lib/payroll-register";

// Payroll Register and Pay Stub model (Dec 14, 2026): which caregivers print where, the regular and
// overtime split at the agency's own line, and when the authorization stamp appears.

const period = periodFromDates("2026-12-06", "2026-12-19");
const rules = { weeklyHours: 48, dailyHours: null, multiplier: 1.5, workweekStartDay: 0 };
let n = 0;
const note = (day: string, from: string, to: string | null, extra: Partial<PayNote> = {}): PayNote => ({
  id: `n${n++}`, personId: "p1", clientName: "Harold Lindqvist", serviceCode: "S5135", modifiers: ["U3"],
  clockInAt: fromLocalInput(`${day}T${from}`), clockOutAt: to ? fromLocalInput(`${day}T${to}`) : null, open: !to,
  staffSigned: true, clientSigned: true, clientReason: null, ...extra,
});
const staff = (id: string, first: string, rate: number, notes: PayNote[], exempt = false): PayrollStaffInput => ({
  staffId: id, firstName: first, lastName: "Test", title: null, payrollExternalId: null, exempt,
  rates: [{ rate, effectiveFrom: "2020-01-01" }], fallbackRate: rate, hireDate: "2020-01-01", notes,
});
// Sam works 5 x 10 h in week 1 (50 h: 2 over the agency's 48) plus one unsigned 3 h shift in week 2.
const sam = staff("sam", "Sam", 20, [
  ...["07", "08", "09", "10", "11"].map((d) => note(`2026-12-${d}`, "08:00", "18:00")),
  note("2026-12-15", "09:00", "12:00", { clientSigned: false }),
]);
const amara = staff("amara", "Amara", 25, [note("2026-12-14", "08:00", "16:00")]);
const elena = staff("elena", "Elena", 22, [note("2026-12-16", "08:00", null)]);
const { rows } = buildPayrollDirectory({ staff: [sam, amara, elena], period, rules });
const at = new Date("2026-12-13T22:18:00Z");

test("regular and overtime split at the agency's weekly line, not 40", () => {
  const m = buildRegister({ rows, periodStart: period.startDate, batch: null, pushes: [] });
  const s = m.earnings.find((e) => e.staffId === "sam")!;
  assert.equal(s.regHours, 48);
  assert.equal(s.otHours, 2);
  assert.equal(s.regAmt, 960);
  assert.equal(s.otAmt, 60);
  assert.equal(s.gross, 1020);
  assert.deepEqual(s.weeks, [50, 0]);
});

test("open: every cleared caregiver, no stamp, the run marked open", () => {
  const m = buildRegister({ rows, periodStart: period.startDate, batch: null, pushes: [] });
  assert.equal(m.state, "open");
  assert.equal(m.open, true);
  assert.equal(m.stamp, null);
  assert.deepEqual(m.earnings.map((e) => e.staffId).sort(), ["amara", "sam"]);
  assert.equal(m.totalsLabel, "Company Totals (2 Cleared)");
  assert.deepEqual(m.exceptions.map((e) => [e.staffId, e.kind]), [["sam", "unsigned"], ["elena", "open"]]);
  assert.match(m.exceptions[1].detail, /\(EVV excluded\)$/);
  assert.equal(runIdFor("2026-12-06"), "PR-2026-1206");
});

const batch = { provider: "quickbooks", lockedAt: at, lockedBy: "closer", staffIds: ["sam", "amara"] };

test("partial push: only pushed caregivers in the register, the rest waiting as exceptions", () => {
  const m = buildRegister({ rows, periodStart: period.startDate, batch, pushes: [{ staffId: "sam", pushedAt: at, pushedBy: "pusher" }] });
  assert.equal(m.state, "partial");
  assert.deepEqual(m.earnings.map((e) => e.staffId), ["sam"]);
  assert.equal(m.totalsLabel, "Company Totals (1 Pushed)");
  assert.equal(m.exceptions[0].kind, "unpushed");
  assert.equal(m.exceptions[0].staffId, "amara");
  assert.equal(m.exceptions[0].detail, "Cleared shifts awaiting payroll push");
  assert.deepEqual(m.stamp && { label: m.stamp.label, userId: m.stamp.userId }, { label: "Partial push (1 of 2)", userId: "pusher" });
});

test("full push and CSV-only closure carry their own stamp", () => {
  const all = [{ staffId: "sam", pushedAt: at, pushedBy: "pusher" }, { staffId: "amara", pushedAt: new Date(at.getTime() + 60_000), pushedBy: "later" }];
  const pushed = buildRegister({ rows, periodStart: period.startDate, batch, pushes: all });
  assert.equal(pushed.state, "pushed");
  assert.equal(pushed.stamp?.label, "Pushed to QuickBooks");
  assert.equal(pushed.stamp?.userId, "later");
  assert.equal(pushed.totalsLabel, "Company Totals (2 Paid)");
  const closed = buildRegister({ rows, periodStart: period.startDate, batch: { ...batch, provider: "standard" }, pushes: [] });
  assert.equal(closed.state, "closed");
  assert.equal(closed.open, false);
  assert.deepEqual(closed.stamp && { label: closed.stamp.label, userId: closed.stamp.userId }, { label: "Period closed", userId: "closer" });
});

test("a stub is stamped only once that caregiver reached payroll or the period closed", () => {
  const amaraRow = rows.find((r) => r.staffId === "amara")!;
  const waiting = buildStub({ row: amaraRow, periodStart: period.startDate, batch, pushes: [{ staffId: "sam", pushedAt: at, pushedBy: "pusher" }] });
  assert.equal(waiting.stamp, null);
  assert.deepEqual(waiting.exceptions.map((e) => e.kind), ["unpushed"]);
  const open = buildStub({ row: amaraRow, periodStart: period.startDate, batch: null, pushes: [] });
  assert.equal(open.stamp, null);
  assert.equal(open.exceptions.length, 0);
  const done = buildStub({ row: amaraRow, periodStart: period.startDate, batch, pushes: [{ staffId: "amara", pushedAt: at, pushedBy: "pusher" }] });
  assert.equal(done.stamp?.label, "Pushed to QuickBooks");
  const samStub = buildStub({ row: rows.find((r) => r.staffId === "sam")!, periodStart: period.startDate, batch: null, pushes: [] });
  assert.match(samStub.exceptions[0].detail, /^Tue Dec 15, /);
  assert.doesNotMatch(samStub.exceptions[0].detail, /Harold/);
});

test("hours cleared after the push stay out of the register until the catch-up push", () => {
  const amaraRow = rows.find((r) => r.staffId === "amara")!;
  const pushes = [{ staffId: "sam", pushedAt: at, pushedBy: "u1" }, { staffId: "amara", pushedAt: at, pushedBy: "u1" }];
  // Amara's 8 h shift on Dec 14 cleared after she was pushed with nothing.
  const extra = { staffId: "amara", regularHours: 8, overtimeHours: 0, grossPay: 200, visitIds: [amaraRow.weeks[1].shifts[0].visitId] };
  const m = buildRegister({ rows, periodStart: period.startDate, batch: { provider: "quickbooks", lockedAt: at, lockedBy: "u1", staffIds: ["sam", "amara", "amara"] }, pushes, extras: [extra] });
  assert.equal(m.state, "partial");
  const a = m.earnings.find((e) => e.staffId === "amara")!;
  assert.deepEqual([a.weeks, a.regHours, a.gross], [[0, 0], 0, 0], "only what reached payroll prints as paid");
  const ex = m.exceptions.find((e) => e.staffId === "amara")!;
  assert.deepEqual([ex.kind, ex.detail, ex.hours, ex.amount], ["unpushed", "Hours cleared after the push, awaiting catch-up", 8, 200]);
  assert.equal(m.stamp?.label, "Partial push (1 of 2)");
  const stub = buildStub({ row: amaraRow, periodStart: period.startDate, batch: null, pushes, extras: [extra] });
  assert.ok(stub.exceptions.some((e) => e.detail === "Hours cleared after the push, awaiting catch-up"));
});
