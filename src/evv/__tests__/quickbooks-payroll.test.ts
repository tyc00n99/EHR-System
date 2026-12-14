import assert from "node:assert/strict";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { createWorld, type World } from "./harness";
import * as schema from "../../db/schema";
import { savePayrollConnection, type PayrollProviderConfig } from "../../lib/payroll-oauth";
import { assertZeroPhiPayload, buildQuickBooksTimeActivityBody, hoursToHoursMinutes, PayrollPhiError } from "../../lib/payroll-phi-guard";
import type { PayrollLine } from "../../lib/payroll-export";
import {
  assignQuickBooksEmployee, canPushPayroll, matchQuickBooksEmployees, pushBatchToQuickBooks, requestIdFor, syncQuickBooksEmployees,
  type MatchableStaff, type QboEmployee,
} from "../../lib/quickbooks-payroll";

// QuickBooks 1-click payroll push (Dec 12, 2026). node:test, like every other suite `npm test` runs.

const qbo: PayrollProviderConfig = {
  provider: "quickbooks", environment: "sandbox", configured: true, clientId: "cid", clientSecret: "secret",
  authorizeUrl: "https://appcenter.intuit.com/connect/oauth2", tokenUrl: "https://oauth.test/token", revokeUrl: "https://oauth.test/revoke",
  apiBase: "https://sandbox-quickbooks.api.intuit.com", scope: "com.intuit.quickbooks.accounting",
};

interface Call { url: string; init: RequestInit }
function fakeFetch(respond: (url: string, init: RequestInit, n: number) => { status: number; body?: unknown; headers?: Record<string, string> }) {
  const calls: Call[] = [];
  const f = (async (url: string | URL, init: RequestInit = {}) => {
    calls.push({ url: String(url), init });
    const r = respond(String(url), init, calls.length);
    return new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status, headers: { "Content-Type": "application/json", ...(r.headers ?? {}) } });
  }) as unknown as typeof fetch;
  return { f, calls };
}

async function connected(w: World) {
  await savePayrollConnection("quickbooks", w.a.adminUserId, {
    tokens: { access_token: "access-1", refresh_token: "refresh-1", expires_in: 3600, x_refresh_token_expires_in: 8_640_000 },
    companyId: "9130354", companyName: "Sample Co",
  }, { db: w.db, now: w.now, config: qbo });
}

const staff = (id: string, first: string, last: string, email: string | null = null, ext: string | null = null): MatchableStaff => ({ id, firstName: first, lastName: last, email, payrollExternalId: ext });
const emp = (Id: string, GivenName: string, FamilyName: string, email?: string): QboEmployee => ({ Id, GivenName, FamilyName, DisplayName: `${GivenName} ${FamilyName}`, Active: true, ...(email ? { PrimaryEmailAddr: { Address: email } } : {}) });

test("matching: email first, then a unique full name; duplicates and already-mapped staff are left alone", () => {
  const rows = [
    staff("s1", "Mustafa", "Ali", "Mustafa.Ali@Example.com"),
    staff("s2", "Amina", "Hassan"),
    staff("s3", "Sam", "Nguyen"),
    staff("s4", "Sam", "Nguyen"),
    staff("s5", "David", "Chen", null, "115"),
    staff("s6", "Nadia", "Okafor"),
  ];
  const qboRows = [
    emp("104", "Mustafa", "Ali Jr", "mustafa.ali@example.com"),
    emp("108", "Amina", "Hassan"),
    emp("119", "Sam", "Nguyen"),
    emp("115", "David", "Chen"),
    emp("112", "Nadia", "Okafor"), emp("113", "Nadia", "Okafor"),
  ];
  const m = matchQuickBooksEmployees(rows, qboRows);
  assert.deepEqual(m.map((x) => [x.staffId, x.qboId, x.by]).sort(), [["s1", "104", "email"], ["s2", "108", "name"]]);
});

test("decimal hours become QuickBooks hours and minutes without a 60-minute remainder", () => {
  assert.deepEqual(hoursToHoursMinutes(8.5), { Hours: 8, Minutes: 30 });
  assert.deepEqual(hoursToHoursMinutes(39.99), { Hours: 39, Minutes: 59 });
  assert.deepEqual(hoursToHoursMinutes(39.995), { Hours: 40, Minutes: 0 });
  assert.deepEqual(hoursToHoursMinutes(7.9999), { Hours: 8, Minutes: 0 });
  assert.deepEqual(hoursToHoursMinutes(0.25), { Hours: 0, Minutes: 15 });
  const body = buildQuickBooksTimeActivityBody({ timesheet: { externalEmployeeId: "104", workDate: "2026-12-12", regularHours: 80.5, overtimeHours: 0, idempotencyKey: "k1" }, part: "regular", span: "period", batch: "PB-2026-1129" });
  assert.deepEqual(body, { NameOf: "Employee", EmployeeRef: { value: "104" }, TxnDate: "2026-12-12", Hours: 80, Minutes: 30, BillableStatus: "NotBillable", Description: "EVVora Regular Hours PB-2026-1129" });
  assert.throws(() => buildQuickBooksTimeActivityBody({ timesheet: { externalEmployeeId: "104", workDate: "2026-12-12", regularHours: 30, overtimeHours: 0, idempotencyKey: "k1" }, part: "regular" }), PayrollPhiError, "a single day stays capped at 24 hours");
  assert.throws(() => buildQuickBooksTimeActivityBody({ timesheet: { externalEmployeeId: "104", workDate: "2026-12-12", regularHours: 3, overtimeHours: 0, idempotencyKey: "k1" }, part: "regular", span: "period", batch: "Harold Lindqvist" }), PayrollPhiError);
});

test("the zero-PHI guard stops a client field before anything is fetched", async () => {
  assert.throws(() => assertZeroPhiPayload({ NameOf: "Employee", Description: "Visit with client", clientName: "Harold Lindqvist" }), PayrollPhiError);
  assert.throws(() => assertZeroPhiPayload({ Description: "PMI 02345678" }), PayrollPhiError);
  const w = await createWorld();
  await connected(w);
  const { f, calls } = fakeFetch(() => ({ status: 200, body: {} }));
  const { quickBooksApiRequest } = await import("../../lib/payroll-oauth");
  await assert.rejects(quickBooksApiRequest("timeactivity", { method: "POST", body: { EmployeeRef: { value: "104" }, pmi: "02345678" } }, w.a.adminUserId, { db: w.db, fetch: f, now: w.now, config: qbo }), PayrollPhiError);
  assert.equal(calls.length, 0, "nothing left the building");
});

test("only Settings and View pay together may sync or push", () => {
  assert.equal(canPushPayroll(["settings", "view_pay"]), true);
  assert.equal(canPushPayroll(["settings"]), false);
  assert.equal(canPushPayroll(["view_pay", "billing"]), false);
  assert.equal(canPushPayroll([]), false);
});

test("roster sync reads JSON with minorversion 75, saves matches and the roster, and keeps the intuit_tid", async () => {
  const w = await createWorld();
  await connected(w);
  const { f, calls } = fakeFetch((url) => url.includes("/query?") ? {
    status: 200, headers: { intuit_tid: "1-sync-tid" },
    body: { QueryResponse: { Employee: [emp("104", "Care", "GiverA"), emp("108", "Other", "GiverA"), emp("109", "Other", "GiverA"), emp("201", "Care", "GiverB")] } },
  } : { status: 404 });
  const r = await syncQuickBooksEmployees(w.a.adminUserId, { db: w.db, fetch: f, now: w.now, config: qbo });
  assert.equal(r.intuitTid, "1-sync-tid");
  assert.match(calls[0].url, /\/v3\/company\/9130354\/query\?query=SELECT%20Id.*Employee%20WHERE%20Active%20%3D%20true%20MAXRESULTS%20500&minorversion=75$/);
  assert.equal((calls[0].init.headers as Record<string, string>).Accept, "application/json");
  const [a] = await w.db.select().from(schema.staff).where(eq(schema.staff.id, w.a.staffId));
  const [a2] = await w.db.select().from(schema.staff).where(eq(schema.staff.id, w.a.secondStaffId));
  assert.equal(a.payrollExternalId, "104");
  assert.equal(a2.payrollExternalId, null, "two QuickBooks employees named Other GiverA: not guessed");
  assert.equal((await w.db.select().from(schema.staff).where(eq(schema.staff.id, w.b.staffId))).length, 0, "agency B's caregivers are not even visible");
  const [b] = await w.sys.select().from(schema.staff).where(eq(schema.staff.id, w.b.staffId));
  assert.equal(b.payrollExternalId, null, "agency A's roster sync never touches agency B's Care GiverB");
  const [conn] = await w.db.select().from(schema.payrollConnections).where(eq(schema.payrollConnections.provider, "quickbooks"));
  assert.equal(conn.employeeRoster?.length, 4);
  assert.deepEqual(Object.keys(conn.employeeRoster![0]).sort(), ["id", "name"], "no email kept");
  assert.ok(conn.lastSyncedAt);
  const logs = await w.db.select().from(schema.auditLog).where(eq(schema.auditLog.tableName, "staff"));
  assert.ok(logs.some((l) => (l.after as Record<string, unknown>)?.payrollExternalId === "104"), "the match is audited");

  await assert.rejects(assignQuickBooksEmployee(w.a.adminUserId, w.b.staffId, "201", { db: w.db }), /not found/, "another agency's caregiver cannot be matched");
  await assignQuickBooksEmployee(w.a.adminUserId, w.a.secondStaffId, "108", { db: w.db });
  await assert.rejects(assignQuickBooksEmployee(w.a.adminUserId, w.a.staffId, "108", { db: w.db }), /already matched/);
  await assert.rejects(assignQuickBooksEmployee(w.a.adminUserId, w.a.secondStaffId, "999", { db: w.db }), /not on the synced roster/);
});

test("a failed roster read records the intuit_tid on lastError", async () => {
  const w = await createWorld();
  await connected(w);
  const { f } = fakeFetch(() => ({ status: 500, headers: { intuit_tid: "1-err-tid" }, body: { Fault: { Error: [{ Detail: "boom" }] } } }));
  await assert.rejects(syncQuickBooksEmployees(w.a.adminUserId, { db: w.db, fetch: f, now: w.now, config: qbo }), /intuit_tid 1-err-tid/);
  const [conn] = await w.db.select().from(schema.payrollConnections).where(eq(schema.payrollConnections.provider, "quickbooks"));
  assert.match(conn.lastError!, /HTTP 500, intuit_tid 1-err-tid/);
});

async function pushWorld() {
  const w = await createWorld();
  await connected(w);
  const [conn] = await w.db.select().from(schema.payrollConnections).where(eq(schema.payrollConnections.provider, "quickbooks"));
  await w.db.update(schema.payrollConnections).set({ employeeRoster: [{ id: "104", name: "A" }, { id: "108", name: "B" }, { id: "112", name: "C" }] }).where(eq(schema.payrollConnections.id, conn.id));
  const ids = [w.a.staffId, w.a.secondStaffId, w.b.staffId];
  const ext = ["104", "108", "112"];
  for (let i = 0; i < 3; i++) await w.db.update(schema.staff).set({ payrollExternalId: ext[i] }).where(eq(schema.staff.id, ids[i]));
  const line = (i: number, regular: number, overtime: number): PayrollLine => ({
    staffId: ids[i], staffName: `Staff ${i}`, firstName: "Staff", lastName: `${i}`, title: "DSP", payrollExternalId: ext[i],
    regularHours: regular, overtimeHours: overtime, hourlyRate: 20, grossPay: regular * 20 + overtime * 30, readyVisitCount: 3, heldVisitCount: 0, heldHours: 0, heldPay: 0,
  });
  const input = { periodStart: "2026-11-29", periodEnd: "2026-12-12", includeHeld: false, actorUserId: w.a.adminUserId, lines: [line(0, 40, 4.5), line(1, 38.5, 0), line(2, 29, 0)] };
  return { w, input };
}

test("push: partial failure keeps what succeeded, retry sends only the rest, and a double click sends nothing", async () => {
  const { w, input } = await pushWorld();
  let failEmployee: string | null = "108", seq = 8840;
  const { f, calls } = fakeFetch((url, init) => {
    if (!url.includes("/timeactivity?")) return { status: 404 };
    const body = JSON.parse(String(init.body));
    if (body.EmployeeRef.value === failEmployee) return { status: 429, headers: { intuit_tid: "1-rate-limited" }, body: { Fault: {} } };
    return { status: 200, headers: { intuit_tid: `1-ok-${seq + 1}` }, body: { TimeActivity: { Id: String(++seq) } } };
  });
  const deps = { db: w.db, fetch: f, now: w.now, config: qbo };

  const first = await pushBatchToQuickBooks(input, deps);
  assert.ok(first.ok);
  assert.equal(first.complete, false);
  assert.equal(first.sent, 3, "regular and overtime for 104, regular for 112");
  assert.equal(first.failed, 1);
  const posts = calls.filter((c) => c.url.includes("/timeactivity?"));
  assert.equal(posts.length, 4);
  for (const p of posts) {
    assert.match(p.url, /timeactivity\?minorversion=75&requestid=[0-9a-f]{36}$/);
    const b = JSON.parse(String(p.init.body));
    assert.equal(b.NameOf, "Employee");
    assert.equal(b.TxnDate, "2026-12-12");
    assert.equal(b.BillableStatus, "NotBillable");
    assert.match(b.Description, /^EVVora (Regular|Overtime) Hours PB-2026-1129$/);
    assert.ok(!JSON.stringify(b).includes("Staff"), "no names in the body");
  }
  const ot = JSON.parse(String(posts.find((p) => JSON.parse(String(p.init.body)).Description.includes("Overtime"))!.init.body));
  assert.deepEqual([ot.Hours, ot.Minutes], [4, 30]);

  const L = schema.payrollBatchLines;
  let rows = await w.db.select().from(L);
  const failed = rows.find((r) => r.payrollExternalId === "108")!;
  assert.equal(failed.externalLineId, null);
  assert.match(failed.syncError!, /HTTP 429, intuit_tid 1-rate-limited/);
  const ok = rows.find((r) => r.payrollExternalId === "104")!;
  assert.ok(ok.externalLineId && ok.externalOvertimeLineId);
  let [batch] = await w.db.select().from(schema.payrollBatches).where(eq(schema.payrollBatches.id, first.batchId));
  assert.notEqual(batch.status, "pushed");

  failEmployee = null;
  const before = calls.length;
  const retry = await pushBatchToQuickBooks(input, deps);
  assert.ok(retry.ok && retry.complete);
  assert.equal(retry.sent, 1);
  assert.equal(retry.skipped, 3);
  assert.equal(calls.length - before, 1, "only the failed line went again");
  assert.equal(JSON.parse(String(calls.at(-1)!.init.body)).EmployeeRef.value, "108");
  assert.equal(calls.at(-1)!.url.split("requestid=")[1], requestIdFor(failed.id, "regular"), "QuickBooks sees the same requestid as the failed try");
  rows = await w.db.select().from(L);
  assert.ok(rows.every((r) => r.syncError === null));
  [batch] = await w.db.select().from(schema.payrollBatches).where(eq(schema.payrollBatches.id, first.batchId));
  assert.equal(batch.status, "pushed");
  assert.equal(batch.externalBatchId, retry.intuitTid);
  assert.match(batch.externalBatchId!, /^1-ok-/);
  const [conn] = await w.db.select().from(schema.payrollConnections).where(eq(schema.payrollConnections.provider, "quickbooks"));
  assert.ok(conn.lastSyncedAt);

  const again = calls.length;
  const dbl = await pushBatchToQuickBooks(input, deps);
  assert.ok(dbl.ok && dbl.complete);
  assert.equal(dbl.sent, 0);
  assert.equal(calls.length, again, "a double click never reaches QuickBooks");
});

test("push refuses while a caregiver with hours is not matched to a roster employee", async () => {
  const { w, input } = await pushWorld();
  const { f, calls } = fakeFetch(() => ({ status: 200, body: {} }));
  const r = await pushBatchToQuickBooks({ ...input, lines: input.lines.map((l, i) => i === 2 ? { ...l, payrollExternalId: "ADP-77" } : l) }, { db: w.db, fetch: f, now: w.now, config: qbo });
  assert.equal(r.ok, false);
  assert.match(!r.ok ? r.error : "", /Staff 2/);
  assert.equal(calls.length, 0);
  const batches = await w.db.select().from(schema.payrollBatches);
  assert.equal(batches.length, 0, "nothing is locked either");
});

test("push only the ticked caregivers, then catch up later without sending anyone twice", async () => {
  const { w, input } = await pushWorld();
  let seq = 9100;
  const { f, calls } = fakeFetch((url, init) => {
    if (!url.includes("/timeactivity?")) return { status: 404 };
    void init;
    return { status: 200, headers: { intuit_tid: `1-ok-${seq + 1}` }, body: { TimeActivity: { Id: String(++seq) } } };
  });
  const deps = { db: w.db, fetch: f, now: w.now, config: qbo };
  const [a, b, c] = input.lines;
  const L = schema.payrollBatchLines;
  const posted = () => calls.filter((x) => x.url.includes("/timeactivity?")).map((x) => JSON.parse(String(x.init.body)).EmployeeRef.value as string);

  // Two of three ticked: only they are locked into the snapshot and sent.
  const first = await pushBatchToQuickBooks({ ...input, lines: [a, b], only: [a.staffId, b.staffId] }, deps);
  assert.ok(first.ok && first.complete);
  assert.deepEqual(posted().sort(), ["104", "104", "108"]);
  let rows = await w.db.select().from(L);
  assert.equal(rows.length, 2);
  assert.ok(rows.every((r) => r.pushedAt), "each sent caregiver is marked as in payroll");
  let [batch] = await w.db.select().from(schema.payrollBatches);
  assert.equal(batch.status, "pushed", "everyone in the snapshot is in QuickBooks");

  // The third clears later. The catch-up push adds only them; ticking an already-sent caregiver again sends nothing for them.
  const second = await pushBatchToQuickBooks({ ...input, lines: [a, c], only: [a.staffId, c.staffId] }, deps);
  assert.ok(second.ok && second.complete);
  assert.deepEqual(posted().sort(), ["104", "104", "108", "112"], "only 112 went out");
  rows = await w.db.select().from(L);
  assert.equal(rows.length, 3);
  assert.ok(rows.every((r) => r.pushedAt));
  [batch] = await w.db.select().from(schema.payrollBatches);
  assert.equal(batch.status, "pushed");
  assert.equal(Number(batch.totalRegularHours), 107.5, "totals follow the added line");
});

test("closing after a partial push adds only the caregivers not yet in the snapshot", async () => {
  const { w, input } = await pushWorld();
  const { ensureBatchLines, markLinesPushed, pushedStaffIds } = await import("../../db/payroll-batches");
  const [a, b] = input.lines;
  const base = { periodStart: input.periodStart, periodEnd: input.periodEnd, provider: "gusto" as const, includeHeld: false };
  const one = await ensureBatchLines(w.db, w.a.adminUserId, { ...base, lines: [a] });
  assert.equal(one.created, true);
  await markLinesPushed(w.db, w.a.adminUserId, one.batch.id, [a.staffId]);
  const two = await ensureBatchLines(w.db, w.a.adminUserId, { ...base, lines: [a, b] });
  assert.equal(two.created, false);
  assert.deepEqual(two.added, [b.staffId], "a caregiver already in the snapshot keeps their frozen line");
  const done = await pushedStaffIds(w.db, one.batch.id);
  assert.deepEqual([...done], [a.staffId]);
});

test("hours that clear after a caregiver was pushed go as a catch-up line with only the new hours", async () => {
  const { w, input } = await pushWorld();
  const { ensureBatchLines, markLinesPushed, batchLines, frozenLines } = await import("../../db/payroll-batches");
  const { payrollStatus } = await import("../../lib/payroll-catchup");
  const [a] = input.lines;
  const base = { periodStart: input.periodStart, periodEnd: input.periodEnd, provider: "gusto" as const, includeHeld: false };
  const first = { ...a, regularHours: 40, overtimeHours: 0, grossPay: 800, visitIds: ["00000000-0000-4000-8000-000000000001"] };
  const one = await ensureBatchLines(w.db, w.a.adminUserId, { ...base, lines: [first] });
  const sentFirst = await markLinesPushed(w.db, w.a.adminUserId, one.batch.id, [a.staffId]);
  assert.equal(sentFirst.length, 1);

  // Nothing new: closing again adds nothing, and the caregiver reads as in payroll.
  assert.deepEqual((await ensureBatchLines(w.db, w.a.adminUserId, { ...base, lines: [first] })).added, []);
  assert.deepEqual(payrollStatus([first], await frozenLines(w.db, one.batch.id)).pushed, [a.staffId]);

  // A held 10 h shift clears: 50 h now, 2 of them over the 48 h line.
  const now = { ...a, regularHours: 48, overtimeHours: 2, grossPay: 1020, visitIds: [...first.visitIds, "00000000-0000-4000-8000-000000000002"] };
  const status = payrollStatus([now], await frozenLines(w.db, one.batch.id));
  assert.deepEqual(status.pending, [a.staffId]);
  assert.deepEqual(status.extras, [{ staffId: a.staffId, regularHours: 8, overtimeHours: 2, grossPay: 220, visitIds: ["00000000-0000-4000-8000-000000000002"] }]);

  const two = await ensureBatchLines(w.db, w.a.adminUserId, { ...base, lines: [now] });
  assert.deepEqual(two.added, [a.staffId]);
  const marked = await markLinesPushed(w.db, w.a.adminUserId, one.batch.id, [a.staffId]);
  assert.equal(marked.length, 1, "only the catch-up line is marked now");
  const file = await batchLines(w.db, one.batch.id, undefined, marked);
  assert.deepEqual(file.map((l) => [l.regularHours, l.overtimeHours, l.grossPay]), [[8, 2, 220]], "the catch-up file carries only the new hours");
  const whole = await batchLines(w.db, one.batch.id);
  assert.deepEqual(whole.map((l) => [l.regularHours, l.overtimeHours, l.grossPay]), [[48, 2, 1020]], "the period's file reads one line per caregiver");

  // Sent: in payroll again, and a third close or push adds nothing.
  assert.deepEqual(payrollStatus([now], await frozenLines(w.db, one.batch.id)).pushed, [a.staffId]);
  assert.deepEqual((await ensureBatchLines(w.db, w.a.adminUserId, { ...base, lines: [now] })).added, []);
  // A note corrected down after the push is never sent as negative hours.
  assert.deepEqual(payrollStatus([{ ...now, regularHours: 45, grossPay: 960 }], await frozenLines(w.db, one.batch.id)).extras, []);
});

test("a QuickBooks catch-up push sends only the new hours, with their own request ids", async () => {
  const { w, input } = await pushWorld();
  let seq = 9300;
  const { f, calls } = fakeFetch((url) => {
    if (!url.includes("/timeactivity?")) return { status: 404 };
    return { status: 200, headers: { intuit_tid: `1-ok-${seq + 1}` }, body: { TimeActivity: { Id: String(++seq) } } };
  });
  const deps = { db: w.db, fetch: f, now: w.now, config: qbo };
  const posts = () => calls.filter((x) => x.url.includes("/timeactivity?"));
  const posted = () => posts().map((x) => JSON.parse(String(x.init.body)).Hours as number);
  const [a] = input.lines;
  const first = { ...a, regularHours: 40, overtimeHours: 0, grossPay: 800, visitIds: ["00000000-0000-4000-8000-000000000001"] };
  const one = await pushBatchToQuickBooks({ ...input, lines: [first], only: [a.staffId] }, deps);
  assert.ok(one.ok && one.complete);
  const before = posted().length;
  const now = { ...a, regularHours: 48, overtimeHours: 2, grossPay: 1020, visitIds: [...first.visitIds, "00000000-0000-4000-8000-000000000002"] };
  const two = await pushBatchToQuickBooks({ ...input, lines: [now], only: [a.staffId] }, deps);
  assert.ok(two.ok && two.complete);
  assert.equal(posted().length - before, 2, "8 regular hours and 2 overtime hours, nothing resent");
  assert.deepEqual(posted().slice(before).sort(), [2, 8]);
  assert.equal(new Set(posts().map((x) => x.url)).size, posts().length, "every entry carries its own request id");
  const again = await pushBatchToQuickBooks({ ...input, lines: [now], only: [a.staffId] }, deps);
  assert.ok(again.ok && again.complete);
  assert.equal(posted().length - before, 2, "a third press sends nothing");
  const rows = await w.db.select().from(schema.payrollBatchLines);
  assert.equal(rows.length, 2);
  assert.ok(rows.every((r) => r.pushedAt));
});
