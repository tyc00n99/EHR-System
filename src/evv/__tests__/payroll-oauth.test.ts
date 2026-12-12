import assert from "node:assert/strict";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { createWorld, type World } from "./harness";
import * as schema from "../../db/schema";
import { decryptField, encryptField } from "../../lib/crypto";
import {
  buildPayrollAuthorizeUrl, checkState, getValidPayrollToken, PayrollReconnectError, revokeAndDisconnectPayroll,
  savePayrollConnection, type PayrollProviderConfig,
} from "../../lib/payroll-oauth";
import { assertZeroPhiPayload, buildGustoTimeSheetBody, buildQuickBooksTimeActivityBody, PayrollPhiError, sanitizePayrollTimesheetPayload } from "../../lib/payroll-phi-guard";

// Payroll OAuth and the zero-PHI guard (Dec 12, 2026). node:test, like every other suite `npm test` runs.

const qbo: PayrollProviderConfig = {
  provider: "quickbooks", environment: "sandbox", configured: true, clientId: "cid", clientSecret: "secret",
  authorizeUrl: "https://appcenter.intuit.com/connect/oauth2", tokenUrl: "https://oauth.test/token", revokeUrl: "https://oauth.test/revoke",
  apiBase: "https://sandbox-quickbooks.api.intuit.com", scope: "com.intuit.quickbooks.accounting",
};
const gusto: PayrollProviderConfig = { ...qbo, provider: "gusto", environment: "demo", tokenUrl: "https://gusto.test/oauth/token", revokeUrl: "https://gusto.test/oauth/revoke", apiBase: "https://gusto.test", scope: "" };

interface Call { url: string; init: RequestInit }
function fakeFetch(respond: (url: string, init: RequestInit) => { status: number; body?: unknown }) {
  const calls: Call[] = [];
  const f = (async (url: string | URL, init: RequestInit = {}) => {
    calls.push({ url: String(url), init });
    const r = respond(String(url), init);
    return new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status, headers: { "Content-Type": "application/json" } });
  }) as unknown as typeof fetch;
  return { f, calls };
}

async function connect(w: World, cfg: PayrollProviderConfig, expiresIn = 3600) {
  await savePayrollConnection(cfg.provider, w.a.adminUserId, {
    tokens: { access_token: "access-1", refresh_token: "refresh-1", expires_in: expiresIn, x_refresh_token_expires_in: 8_640_000 },
    companyId: "9130354", companyName: "Sample Co",
  }, { db: w.db, now: w.now, config: cfg });
  const [row] = await w.db.select().from(schema.payrollConnections).where(eq(schema.payrollConnections.provider, cfg.provider));
  return row;
}

test("tokens are stored encrypted, decrypt back, and are redacted from the audit log", async () => {
  assert.equal(decryptField(encryptField("tok-abc")), "tok-abc");
  const w = await createWorld();
  const row = await connect(w, qbo);
  assert.notEqual(row.accessTokenEncrypted, "access-1");
  assert.match(row.accessTokenEncrypted!, /^v1:/);
  assert.equal(decryptField(row.accessTokenEncrypted!), "access-1");
  assert.equal(decryptField(row.refreshTokenEncrypted!), "refresh-1");
  assert.equal(row.status, "connected");
  assert.equal(row.environment, "sandbox");
  const logs = await w.db.select().from(schema.auditLog).where(eq(schema.auditLog.tableName, "payroll_connections"));
  assert.ok(logs.length >= 1);
  for (const l of logs) {
    const text = JSON.stringify(l.after);
    assert.ok(!text.includes("v1:"), "no ciphertext in the audit log");
    assert.equal((l.after as Record<string, unknown>).accessTokenEncrypted, "[redacted]");
    assert.equal((l.after as Record<string, unknown>).refreshTokenEncrypted, "[redacted]");
  }
});

test("state is checked in constant time and a mismatch is rejected", () => {
  const { cookie, state, verifier, url } = buildPayrollAuthorizeUrl(qbo, "https://app.test/api/integrations/quickbooks/callback");
  assert.match(state, /^[0-9a-f]{64}$/);
  assert.match(url, /code_challenge_method=S256/);
  assert.match(url, /scope=com.intuit.quickbooks.accounting/);
  assert.deepEqual(checkState(cookie, state), { ok: true, verifier });
  assert.equal(checkState(cookie, state.replace(/.$/, (c) => (c === "0" ? "1" : "0"))).ok, false);
  assert.equal(checkState(cookie, state.slice(1)).ok, false);
  assert.equal(checkState(undefined, state).ok, false);
  assert.equal(checkState(cookie, null).ok, false);
});

test("a fresh token is used as is; a token near expiry is refreshed and both tokens rotate", async () => {
  const w = await createWorld();
  await connect(w, qbo, 3600);
  const idle = fakeFetch(() => ({ status: 500 }));
  const fresh = await getValidPayrollToken("quickbooks", w.a.adminUserId, { db: w.db, fetch: idle.f, now: w.now, config: qbo });
  assert.equal(fresh.accessToken, "access-1");
  assert.equal(idle.calls.length, 0);

  w.advance(57); // under five minutes left
  const net = fakeFetch(() => ({ status: 200, body: { access_token: "access-2", refresh_token: "refresh-2", expires_in: 3600, x_refresh_token_expires_in: 8_640_000 } }));
  const got = await getValidPayrollToken("quickbooks", w.a.adminUserId, { db: w.db, fetch: net.f, now: w.now, config: qbo });
  assert.equal(got.accessToken, "access-2");
  assert.equal(net.calls.length, 1);
  const sent = new URLSearchParams(String(net.calls[0].init.body));
  assert.equal(sent.get("grant_type"), "refresh_token");
  assert.equal(sent.get("refresh_token"), "refresh-1");
  assert.match(String((net.calls[0].init.headers as Record<string, string>).Authorization), /^Basic /);
  const [row] = await w.db.select().from(schema.payrollConnections);
  assert.equal(decryptField(row.accessTokenEncrypted!), "access-2");
  assert.equal(decryptField(row.refreshTokenEncrypted!), "refresh-2");
});

test("a refused refresh marks the connection needs_reauth with a clean error and no token in it", async () => {
  for (const reply of [{ status: 401, body: { error: "invalid_client" } }, { status: 400, body: { error: "invalid_grant", error_description: "refresh-1 is expired" } }]) {
    const w = await createWorld();
    await connect(w, gusto, 60);
    const net = fakeFetch(() => reply);
    await assert.rejects(getValidPayrollToken("gusto", w.a.adminUserId, { db: w.db, fetch: net.f, now: w.now, config: gusto }), PayrollReconnectError);
    const [row] = await w.db.select().from(schema.payrollConnections);
    assert.equal(row.status, "needs_reauth");
    assert.ok(row.lastError && !row.lastError.includes("refresh-1"));
    assert.match(row.lastError!, /HTTP (401|400)/);
    // Gusto takes client credentials in the body, not a Basic header.
    assert.equal(new URLSearchParams(String(net.calls[0].init.body)).get("client_id"), "cid");
    // A needs_reauth connection does not try again.
    await assert.rejects(getValidPayrollToken("gusto", w.a.adminUserId, { db: w.db, fetch: net.f, now: w.now, config: gusto }), PayrollReconnectError);
  }
});

test("disconnect calls revoke and nulls both tokens", async () => {
  const w = await createWorld();
  await connect(w, qbo);
  const net = fakeFetch(() => ({ status: 200 }));
  const r = await revokeAndDisconnectPayroll("quickbooks", w.a.adminUserId, { db: w.db, fetch: net.f, now: w.now, config: qbo });
  assert.equal(r.revoked, true);
  assert.equal(net.calls[0].url, qbo.revokeUrl);
  assert.deepEqual(JSON.parse(String(net.calls[0].init.body)), { token: "refresh-1" });
  const [row] = await w.db.select().from(schema.payrollConnections);
  assert.equal(row.accessTokenEncrypted, null);
  assert.equal(row.refreshTokenEncrypted, null);
  assert.equal(row.status, "disconnected");
  assert.equal(row.disconnectedBy, w.a.adminUserId);
  assert.ok(row.disconnectedAt);

  // A failed revoke still wipes the tokens locally.
  const w2 = await createWorld();
  await connect(w2, gusto);
  const down = fakeFetch(() => ({ status: 503 }));
  const r2 = await revokeAndDisconnectPayroll("gusto", w2.a.adminUserId, { db: w2.db, fetch: down.f, now: w2.now, config: gusto });
  assert.equal(r2.revoked, false);
  const [row2] = await w2.db.select().from(schema.payrollConnections);
  assert.equal(row2.accessTokenEncrypted, null);
  assert.equal(row2.status, "disconnected");
});

const sheet = { externalEmployeeId: "55", workDate: "2026-12-07", regularHours: 8, overtimeHours: 1.5, idempotencyKey: "3f2a91bc-1234-4000-8000-123456789012" };

test("the PHI guard passes a valid timesheet and the provider bodies built from it", () => {
  const clean = sanitizePayrollTimesheetPayload({ ...sheet, unknownExtra: "dropped" });
  assert.deepEqual(Object.keys(clean).sort(), ["externalEmployeeId", "idempotencyKey", "overtimeHours", "regularHours", "workDate"]);
  const q = buildQuickBooksTimeActivityBody({ timesheet: clean, part: "overtime" });
  assert.deepEqual([q.Hours, q.Minutes, q.TxnDate], [1, 30, "2026-12-07"]);
  const g = buildGustoTimeSheetBody({ timesheet: { ...clean, externalEmployeeId: "4a8b2c1d-9f00-4e1a-b2c3-000011112222" } });
  assert.equal((g.entries as unknown[]).length, 2);
  assert.doesNotThrow(() => assertZeroPhiPayload({ EmployeeRef: { value: "12345678" } }));
});

test("the PHI guard throws on PHI keys and SSN or PMI shaped values", () => {
  for (const key of ["clientName", "personId", "pmi", "dob", "ssn", "ssnLast4", "diagnosis", "address", "note", "narrative", "medicaidId", "serviceNotes", "client_name", "PMI"]) {
    assert.throws(() => sanitizePayrollTimesheetPayload({ ...sheet, [key]: "x" }), PayrollPhiError, key);
    assert.throws(() => assertZeroPhiPayload({ entries: [{ [key]: "x" }] }), PayrollPhiError, key);
  }
  assert.throws(() => assertZeroPhiPayload({ Description: "Visit for 02345678" }), PayrollPhiError);
  assert.throws(() => assertZeroPhiPayload({ Description: "SSN 123-45-6789" }), PayrollPhiError);
  assert.throws(() => assertZeroPhiPayload({ memo: "123456789" }), PayrollPhiError);
  assert.throws(() => assertZeroPhiPayload({ EmployeeRef: { value: "123-45-6789" } }), PayrollPhiError);
  assert.throws(() => sanitizePayrollTimesheetPayload({ ...sheet, externalEmployeeId: "123-45-6789" }), PayrollPhiError);
  assert.throws(() => sanitizePayrollTimesheetPayload({ ...sheet, regularHours: 30 }), PayrollPhiError);
  assert.throws(() => sanitizePayrollTimesheetPayload({ ...sheet, workDate: "12/07/2026" }), PayrollPhiError);
});
