import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorld } from "./harness";
import { eq } from "drizzle-orm";
import * as schema from "../../db/schema";
import { fromLocalInput } from "../../lib/format";
import { computePay, type PayNote } from "../../lib/pay";
import { periodFromDates } from "../../lib/pay-period";
import { aggregatePayroll, csvField, formatPayroll, type PayrollStaffInput } from "../../lib/payroll-export";
import { batchLines, findActiveBatch, lockPayrollBatch, markBatchExported, voidPayrollBatch } from "../../db/payroll-batches";

// Payroll close and provider exports (Dec 12, 2026). node:test, like every other suite `npm test` runs.

const CLIENT = "Harold Lindqvist", PMI = "02345678";
const note = (day: string, from: string, to: string | null, extra: Partial<PayNote> = {}): PayNote => ({
  id: `${day}-${from}-${Math.random()}`, personId: "p", clientName: CLIENT, serviceCode: "S5135", modifiers: ["UC"],
  clockInAt: fromLocalInput(`${day}T${from}`), clockOutAt: to ? fromLocalInput(`${day}T${to}`) : null, open: !to,
  staffSigned: true, clientSigned: true, clientReason: null, ...extra,
});
const rules = { weeklyHours: 40, dailyHours: null, multiplier: 1.5, workweekStartDay: 3 };
const period = periodFromDates("2026-09-20", "2026-10-03");
const person = (over: Partial<PayrollStaffInput> = {}): PayrollStaffInput => ({
  staffId: "s1", firstName: "Sam", lastName: "Nguyen", title: "DSP", payrollExternalId: "000123", exempt: false,
  rates: [{ rate: 18, effectiveFrom: "2026-01-01" }, { rate: 20, effectiveFrom: "2026-09-27" }], fallbackRate: 0, hireDate: "2025-01-01", notes: [], ...over,
});
// Wed Sep 16 – Sat Sep 19 sit before the period but in the same workweek as Sep 20–22.
const crossWeek = () => [
  ...["2026-09-16", "2026-09-17", "2026-09-18", "2026-09-19"].map((d) => note(d, "08:00", "17:00")),
  note("2026-09-20", "08:00", "16:00"), note("2026-09-28", "08:00", "18:00"),
  note("2026-09-29", "08:00", "12:00", { clientSigned: false }), note("2026-09-30", "08:00", null),
];

test("hours and pay match computePay across a cross-period workweek and a mid-period raise", () => {
  const p = person({ notes: crossWeek() });
  const s = computePay({ notes: p.notes, period, rates: p.rates, rules, exempt: false });
  const { lines } = aggregatePayroll({ staff: [p], period, rules, includeHeld: true });
  assert.equal(lines[0].regularHours, Math.round(s.total.regularHours * 100) / 100);
  assert.equal(lines[0].overtimeHours, Math.round(s.total.overtimeHours * 100) / 100);
  assert.equal(lines[0].grossPay, s.total.pay);
  // Sep 20: 36 h already that workweek, so 4 regular + 4 overtime at $18; Sep 28 at the new $20.
  assert.equal(lines[0].overtimeHours, 4);
  assert.equal(lines[0].hourlyRate, 20, "rate in effect at period end");
});

test("ready only by default; includeHeld adds the held visits", () => {
  const p = person({ notes: crossWeek() });
  const ready = aggregatePayroll({ staff: [p], period, rules }).lines[0];
  const all = aggregatePayroll({ staff: [p], period, rules, includeHeld: true }).lines[0];
  const s = computePay({ notes: p.notes, period, rates: p.rates, rules, exempt: false });
  assert.equal(ready.readyVisitCount, 2);
  assert.equal(ready.heldVisitCount, 2, "unsigned and still clocked in");
  assert.equal(ready.grossPay, s.ready.pay);
  assert.equal(ready.regularHours + ready.overtimeHours, s.ready.hours);
  assert.equal(all.regularHours + all.overtimeHours, ready.regularHours + ready.overtimeHours + 4);
  assert.ok(all.grossPay > ready.grossPay);
});

test("ADP EPI: exact header, filename, and refusal without Co Code or File #", () => {
  const { lines } = aggregatePayroll({ staff: [person({ notes: crossWeek() })], period, rules });
  const ok = formatPayroll("adp", lines, { periodStart: period.startDate, periodEnd: period.endDate, adpCompanyCode: "abc", adpBatchId: "" });
  assert.ok(ok.ok);
  if (!ok.ok) return;
  assert.equal(ok.filename, "EPIABC20261003.csv");
  const [header, row] = ok.csv.split("\r\n");
  assert.equal(header, "Co Code,Batch ID,File #,Reg Hours,O/T Hours");
  assert.equal(row, `ABC,EVV,000123,${lines[0].regularHours.toFixed(2)},${lines[0].overtimeHours.toFixed(2)}`);
  const noCo = formatPayroll("adp", lines, { periodStart: period.startDate, periodEnd: period.endDate, adpCompanyCode: " " });
  assert.ok(!noCo.ok && noCo.problems.some((p) => p.kind === "company_code"));
  const noId = formatPayroll("adp", aggregatePayroll({ staff: [person({ notes: crossWeek(), payrollExternalId: null })], period, rules }).lines, { periodStart: period.startDate, periodEnd: period.endDate, adpCompanyCode: "ABC" });
  assert.ok(!noId.ok && noId.problems.some((p) => p.kind === "payroll_id" && p.staffName === "Sam Nguyen"));
  // Someone with no hours does not need a File #.
  const idle = formatPayroll("adp", aggregatePayroll({ staff: [person({ notes: [note("2026-09-29", "08:00", "12:00", { clientSigned: false })], payrollExternalId: null })], period, rules }).lines, { periodStart: period.startDate, periodEnd: period.endDate, adpCompanyCode: "ABC" });
  assert.ok(idle.ok);
});

test("Gusto and QuickBooks files, and formula injection is neutralised", () => {
  const evil = person({ firstName: "=HYPERLINK(\"x\")", lastName: "+Cmd", title: "@SUM(A1)", payrollExternalId: "-7", notes: crossWeek() });
  const { lines } = aggregatePayroll({ staff: [evil], period, rules });
  const ctx = { periodStart: period.startDate, periodEnd: period.endDate };
  const g = formatPayroll("gusto", lines, ctx);
  assert.ok(g.ok);
  if (!g.ok) return;
  assert.equal(g.filename, "gusto-hours-2026-09-20-to-2026-10-03.csv");
  assert.equal(g.csv.split("\r\n")[0], "first_name,last_name,title,payroll_id,regular_hours,overtime_hours,double_overtime_hours");
  assert.ok(g.csv.includes(`"'=HYPERLINK(""x"")",'+Cmd,'@SUM(A1),'-7,`));
  assert.ok(g.csv.trimEnd().endsWith(",0.00"));
  const q = formatPayroll("quickbooks", lines, ctx);
  assert.ok(q.ok);
  if (!q.ok) return;
  assert.equal(q.filename, "quickbooks-payroll-2026-09-20-to-2026-10-03.csv");
  assert.equal(q.csv.split("\r\n")[0], "Employee Name,Employee ID,Period Start,Period End,Regular Hours,Overtime Hours,Hourly Rate");
  assert.ok(q.csv.split("\r\n")[1].endsWith(",2026-09-20,2026-10-03," + lines[0].regularHours.toFixed(2) + "," + lines[0].overtimeHours.toFixed(2) + ",20.00"));
  for (const bad of ["=1+1", "+1", "-1", "@x", "\tx"]) assert.ok(csvField(bad).replace(/^"/, "").startsWith("'"), bad);
  assert.equal(csvField(-1), "-1", "numbers are not text");
  const s = formatPayroll("standard", lines, ctx);
  assert.ok(s.ok && s.filename === "payroll-2026-09-20.csv" && s.csv.startsWith("caregiver,payroll_id,ready_visits,held_visits,regular_hours,overtime_hours,total_hours,gross_pay\r\n"));
});

test("no client name or PMI appears in any export", () => {
  const notes = crossWeek().map((n) => ({ ...n, clientName: `${CLIENT} ${PMI}`, personId: PMI }));
  for (const includeHeld of [false, true]) {
    const { lines } = aggregatePayroll({ staff: [person({ notes })], period, rules, includeHeld });
    assert.ok(!JSON.stringify(lines).includes("Harold") && !JSON.stringify(lines).includes(PMI));
    for (const p of ["adp", "gusto", "quickbooks", "standard"] as const) {
      const out = formatPayroll(p, lines, { periodStart: period.startDate, periodEnd: period.endDate, adpCompanyCode: "ABC" });
      assert.ok(out.ok);
      if (out.ok) { assert.ok(!out.csv.includes("Harold") && !out.csv.includes("Lindqvist") && !out.csv.includes(PMI), p); }
    }
  }
});

test("locking is idempotent, the snapshot does not drift, and void frees the period", async () => {
  const w = await createWorld();
  const { lines } = aggregatePayroll({ staff: [person({ staffId: w.a.staffId, notes: crossWeek() })], period, rules });
  const input = { periodStart: period.startDate, periodEnd: period.endDate, provider: "gusto" as const, includeHeld: false, lines };
  const first = await lockPayrollBatch(w.db, w.a.adminUserId, input);
  assert.ok(first.created);
  const again = await lockPayrollBatch(w.db, w.a.adminUserId, { ...input, lines: lines.map((l) => ({ ...l, regularHours: 999 })) });
  assert.equal(again.created, false);
  assert.equal(again.batch.id, first.batch.id);
  const snap = await batchLines(w.db, first.batch.id);
  assert.equal(snap[0].regularHours, lines[0].regularHours, "the second lock did not overwrite the snapshot");
  assert.equal(snap[0].grossPay, lines[0].grossPay);
  const before = formatPayroll("gusto", snap, { periodStart: period.startDate, periodEnd: period.endDate });
  // Notes change later: the snapshot still produces the identical file.
  await w.db.update(schema.staff).set({ firstName: "Changed" }).where(eq(schema.staff.id, w.a.staffId));
  const after = formatPayroll("gusto", await batchLines(w.db, first.batch.id), { periodStart: period.startDate, periodEnd: period.endDate });
  assert.deepEqual(after, before);
  const exported = await markBatchExported(w.db, w.a.adminUserId, first.batch.id);
  assert.equal(exported?.status, "exported");
  // A different provider for the same period is its own batch.
  assert.ok((await lockPayrollBatch(w.db, w.a.adminUserId, { ...input, provider: "standard" })).created);
  await voidPayrollBatch(w.db, w.a.adminUserId, first.batch.id);
  assert.equal(await findActiveBatch(w.db, period.startDate, period.endDate, "gusto"), null);
  const rerun = await lockPayrollBatch(w.db, w.a.adminUserId, input);
  assert.ok(rerun.created && rerun.batch.id !== first.batch.id);
  const audits = await w.db.select().from(schema.auditLog).where(eq(schema.auditLog.tableName, "payroll_batches"));
  assert.ok(audits.length >= 5, "every batch write is audited");
});
