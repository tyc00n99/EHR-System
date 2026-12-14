import assert from "node:assert/strict";
import { test } from "node:test";
import { fromLocalInput } from "../../lib/format";
import type { PayNote } from "../../lib/pay";
import { periodFromDates } from "../../lib/pay-period";
import { aggregatePayroll, pushableLines, type PayrollStaffInput } from "../../lib/payroll-export";
import { buildPayrollDirectory, holdPhrase } from "../../lib/payroll-directory";

// The Payroll page's rows (Dec 14, 2026): ready vs held, the clock-in lock, workweeks and their tones.

const note = (id: string, day: string, from: string, to: string | null, extra: Partial<PayNote> = {}): PayNote => ({
  id, personId: "p1", clientName: "Harold Lindqvist", serviceCode: "S5135", modifiers: ["UA"],
  clockInAt: fromLocalInput(`${day}T${from}`), clockOutAt: to ? fromLocalInput(`${day}T${to}`) : null, open: !to,
  staffSigned: true, clientSigned: true, clientReason: null, ...extra,
});
const MN = { weeklyHours: 48, dailyHours: null, multiplier: 1.5, workweekStartDay: 0 };
const period = periodFromDates("2026-12-06", "2026-12-19");
const person = (staffId: string, first: string, notes: PayNote[]): PayrollStaffInput => ({
  staffId, firstName: first, lastName: "Test", title: "DSP", payrollExternalId: null, exempt: false,
  rates: [{ rate: 20, effectiveFrom: "2020-01-01" }], fallbackRate: 20, hireDate: "2020-01-01", notes,
});

const staff = [
  person("a", "Amara", [note("a1", "2026-12-06", "08:00", "16:00"), note("a2", "2026-12-13", "08:00", "16:00")]),
  person("e", "Elena", [note("e1", "2026-12-07", "08:00", "12:00"), note("e2", "2026-12-14", "08:00", null)]),
  person("s", "Sam", [note("s1", "2026-12-08", "08:00", "18:00"), note("s2", "2026-12-09", "08:00", "11:00", { clientSigned: false })]),
];

test("ready hours and pay leave held shifts out, and name the hold", () => {
  const { rows } = buildPayrollDirectory({ staff, period, rules: MN });
  const sam = rows.find((r) => r.staffId === "s")!;
  assert.equal(sam.readyHours, 10);
  assert.equal(sam.readyPay, 200);
  assert.equal(sam.heldCount, 1);
  assert.equal(sam.heldPay, 60);
  assert.equal(sam.unsignedVisitId, "s2");
  assert.equal(holdPhrase(sam.heldReasons), "client signature missing");
  assert.equal(sam.pushable, true);
});

test("a caregiver still clocked in is locked out, even with ready hours", () => {
  const { rows, totals } = buildPayrollDirectory({ staff, period, rules: MN });
  const elena = rows.find((r) => r.staffId === "e")!;
  assert.equal(elena.open, true);
  assert.equal(elena.readyHours, 4);
  assert.equal(elena.pushable, false);
  assert.equal(elena.weeks[1].tone, "danger");
  assert.equal(totals.pushable, 2);
  assert.equal(totals.pay, 320 + 200);
  assert.equal(totals.onHold, 2);
  assert.equal(totals.cleared, 1);
});

test("weeks split the period with tones and the busiest week drives the bar", () => {
  const { rows } = buildPayrollDirectory({ staff, period, rules: MN });
  const amara = rows.find((r) => r.staffId === "a")!;
  assert.deepEqual(amara.weeks.map((w) => [w.startDate, w.endDate, w.readyHours, w.tone]), [["2026-12-06", "2026-12-12", 8, "ok"], ["2026-12-13", "2026-12-19", 8, "ok"]]);
  assert.equal(amara.loadPct, Math.round((8 / 48) * 100));
  const sam = rows.find((r) => r.staffId === "s")!;
  assert.deepEqual(sam.weeks.map((w) => w.tone), ["warn", "empty"]);
});

test("exports and closes skip anyone still clocked in", () => {
  const { lines } = aggregatePayroll({ staff, period, rules: MN });
  assert.equal(lines.find((l) => l.staffId === "e")!.openVisitCount, 1);
  assert.deepEqual(pushableLines(lines).map((l) => l.staffId).sort(), ["a", "s"]);
});
