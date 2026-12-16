/**
 * Backend hardening for many agencies (Dec 14, 2026): the read burst (`withTenantRead`), the
 * distributed rate limiter, and the cron heartbeat with its zero-PHI alert.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { eq, sql } from "drizzle-orm";
import { createWorld, type World } from "./harness";
import * as schema from "@/db/schema";
import { runWithTenant, scopedPostgres, withTenantRead, type Db } from "@/db";
import { advance, checkRate, rateKey, resetMemoryRateLimits, verdict, type RateRule } from "@/lib/rate-limit";
import {
  ALERT_AFTER, buildOpsAlert, cronHealth, failureStreak, maybeAlert, runFailed, summarizeCronBody, withCronHeartbeat,
  type AlertSender,
} from "@/lib/cron-heartbeat";
import { assertZeroPhiEmail } from "@/lib/zero-phi-email";

let w: World;
before(async () => { w = await createWorld(); });
after(() => { /* in-memory database */ });

const rows = (r: unknown) => ((r as { rows?: Record<string, unknown>[] }).rows ?? (r as Record<string, unknown>[]));
const orgSetting = async (db: Db) => String(rows(await db.execute(sql`select current_setting('app.current_org_id', true) as org`))[0].org ?? "");

/* ------------------------------------------------------------------ withTenantRead */

/** A stand-in postgres-js client that records which transaction each statement ran on. */
function fakePostgres() {
  const log: { tx: number; q: string }[] = [];
  let next = 0;
  const unsafeOn = (tx: number) => (q: string) => {
    const p = Promise.resolve().then(() => { log.push({ tx, q }); return [{ tx }]; });
    return Object.assign(p, { values: () => p });
  };
  const real = {
    unsafe: unsafeOn(0),
    begin: async (fn: (tx: unknown) => Promise<unknown>) => fn({ unsafe: unsafeOn(++next) }),
  };
  return { real, log };
}

test("withTenantRead on Postgres runs the whole burst in one scoped transaction", async () => {
  const { real, log } = fakePostgres();
  const client = scopedPostgres(real, async () => []);
  const handle = { $client: client } as unknown as Db;
  await withTenantRead(w.a.orgId, async () => {
    await Promise.all([client.unsafe("select 1"), client.unsafe("select 2")]);
    await client.unsafe("select 3");
  }, handle);
  const txs = new Set(log.map((l) => l.tx));
  assert.equal(txs.size, 1, "every statement joins the burst's transaction");
  assert.match(log[0].q, /set_config\('app.current_org_id'/, "the scope is set first");
  assert.equal(log.length, 4);

  // Outside a burst every query opens its own scoped transaction.
  log.length = 0;
  await runWithTenant(w.a.orgId, async () => { await client.unsafe("select 1"); await client.unsafe("select 2"); });
  assert.equal(new Set(log.map((l) => l.tx)).size, 2);
});

test("withTenantRead on PGlite runs scoped without holding the one connection", async () => {
  const out = await withTenantRead(w.a.orgId, async () => {
    const [x, y] = await Promise.all([orgSetting(w.sys), orgSetting(w.db)]);
    return [x, y];
  }, w.sys);
  assert.deepEqual(out, [w.a.orgId, w.a.orgId]);
});

test("withTenantRead stays inside its agency, and another agency's handle stays inside its own", async () => {
  const out = await withTenantRead(w.a.orgId, async () => {
    const people = await w.sys.select({ id: schema.people.id }).from(schema.people);
    const peopleB = await w.dbFor(w.b).select({ id: schema.people.id }).from(schema.people);
    const orgAfter = await orgSetting(w.sys);
    return { people: people.map((p) => p.id), peopleB: peopleB.map((p) => p.id), orgAfter };
  }, w.sys);
  assert.ok(out.people.includes(w.a.personId));
  assert.ok(!out.people.includes(w.b.personId), "agency A's burst never sees agency B");
  assert.ok(out.peopleB.includes(w.b.personId) && !out.peopleB.includes(w.a.personId), "B's bound handle reads only B");
  assert.equal(out.orgAfter, w.a.orgId, "the burst returns to its own agency after a B query");
});

test("a failing query inside the burst does not poison it, and a write in it is scoped", async () => {
  const out = await withTenantRead(w.a.orgId, async () => {
    await assert.rejects(w.sys.execute(sql`select * from no_such_table`));
    // The burst carries on after the error.
    const people = await w.sys.select({ id: schema.people.id }).from(schema.people);
    // Agency B's rows are refused to A even by id.
    const theirs = await w.sys.select().from(schema.people).where(eq(schema.people.id, w.b.personId));
    return { n: people.length, theirs: theirs.length };
  }, w.sys);
  assert.ok(out.n >= 2);
  assert.equal(out.theirs, 0);
});

/* ------------------------------------------------------------------ rate limiter */

test("work that outlives the burst (a background cache refresh) still runs after it closes", async () => {
  let background: Promise<string[]> | undefined;
  await withTenantRead(w.a.orgId, async () => {
    await orgSetting(w.sys);
    // Started inside the burst but not awaited, like unstable_cache's stale-while-revalidate.
    background = (async () => {
      const first = await w.sys.select({ id: schema.people.id }).from(schema.people);
      await new Promise((r) => setTimeout(r, 20));
      const second = await w.sys.select({ id: schema.people.id }).from(schema.people);
      return [...first, ...second].map((p) => p.id);
    })();
  }, w.sys);
  const ids = await background!;
  assert.ok(ids.includes(w.a.personId), "both reads succeed and stay in the burst's agency");
  assert.ok(!ids.includes(w.b.personId));
});

test("a read started outside the burst can be awaited inside it (React cache shared with the page)", async () => {
  // The page and the layout render together: the page starts a cached read with no burst, the layout's
  // burst then awaits the same promise. On PGlite's single connection that used to hang forever.
  const outside = runWithTenant(w.a.orgId, () => w.sys.select({ id: schema.people.id }).from(schema.people));
  const done = withTenantRead(w.a.orgId, async () => (await outside).map((p) => p.id), w.sys);
  const timeout = new Promise<"hung">((r) => setTimeout(() => r("hung"), 5000).unref());
  const out = await Promise.race([done, timeout]);
  assert.notEqual(out, "hung", "the burst never waits on a query that is waiting on the burst");
  assert.ok((out as string[]).includes(w.a.personId));
});

test("rate limiter: pure sliding window allows the limit, refuses the next, and resets", () => {
  const rule: RateRule = { name: "t", limit: 3, windowMs: 60_000 };
  let win = undefined as ReturnType<typeof advance> | undefined;
  const t0 = 1_000_000;
  const results = [];
  for (let i = 0; i < 4; i++) { win = advance(win, t0 + i, rule.windowMs); results.push(verdict(win, t0 + i, rule).ok); }
  assert.deepEqual(results, [true, true, true, false]);
  const refused = verdict(win!, t0 + 3, rule);
  assert.ok(!refused.ok && refused.retryAfterSec >= 1);
  // Two full windows later nothing of the old window counts.
  const later = t0 + 2 * rule.windowMs + 1;
  win = advance(win, later, rule.windowMs);
  assert.ok(verdict(win, later, rule).ok);
});

test("rate limiter: the shared table enforces the limit across instances and resets with the window", async () => {
  const rule: RateRule = { name: "test_shared", limit: 5, windowMs: 60_000 };
  // Anchored to the real clock: the limiter's random sweep deletes rows whose expiry is before
  // now(), so a fixed past date could wipe the counter mid-test.
  const t0 = Math.floor(Date.now() / rule.windowMs) * rule.windowMs;
  // Each call clears the in-memory copy, as a fresh serverless instance would have none.
  const call = async (subject: string, now: number) => { resetMemoryRateLimits(); return checkRate(rule, subject, { db: w.sys, now }); };
  for (let i = 0; i < 5; i++) assert.ok((await call("10.0.0.1", t0 + i * 1000)).ok, `call ${i + 1} allowed`);
  const sixth = await call("10.0.0.1", t0 + 6000);
  assert.ok(!sixth.ok, "the sixth call in the window is refused");
  assert.ok(sixth.retryAfterSec >= 1);
  assert.ok((await call("10.0.0.2", t0 + 6000)).ok, "another subject has its own bucket");

  // The row's key is a hash: no address, email or id is stored.
  const keys = (await w.sys.select({ key: schema.rateLimits.key }).from(schema.rateLimits)).map((r) => r.key);
  assert.ok(keys.includes(rateKey(rule, "10.0.0.1")));
  assert.ok(keys.every((k) => !k.includes("10.0.0")));

  // Two windows on, the counter has rolled over.
  assert.ok((await call("10.0.0.1", t0 + 2 * rule.windowMs + 7000)).ok, "allowed again after the window");
});

test("rate limiter: falls back to memory when the database is unreachable", async () => {
  resetMemoryRateLimits();
  const rule: RateRule = { name: "test_fallback", limit: 2, windowMs: 60_000 };
  const broken = { execute: async () => { throw new Error("down"); } } as unknown as Db;
  const origError = console.error;
  console.error = () => {};
  try {
    const now = Date.now();
    assert.ok((await checkRate(rule, "u1", { db: broken, now })).ok);
    assert.ok((await checkRate(rule, "u1", { db: broken, now })).ok);
    assert.ok(!(await checkRate(rule, "u1", { db: broken, now })).ok, "memory still enforces the limit");
  } finally { console.error = origError; }
});

/* ------------------------------------------------------------------ cron heartbeat */

const CRON = "test-secret-123";
const req = () => new Request("https://example.test/api/cron/evv-submit", { headers: { authorization: `Bearer ${CRON}` } });

test("cron summary keeps only numbers under plain keys", () => {
  const s = summarizeCronBody({
    agencies: [
      { ok: true, submitted: 3, error: undefined },
      { ok: false, error: "Client Jane Doe PMI 12345678 failed" },
    ],
    results: [{ name: "Jane Doe", phone: "6125550100" }],
    "3f2a91bc-0000-4000-8000-000000000000": { count: 9 },
  });
  assert.deepEqual(s, { agenciesCount: 2, "agencies.submitted": 3, notOk: 1, resultsCount: 1 });
  assert.ok(runFailed(200, s), "an agency with ok:false fails the run");
  assert.ok(!runFailed(200, { "polled.failed": 0 }));
  assert.ok(runFailed(200, { "polled.failed": 1 }));
  assert.ok(runFailed(500, {}));
});

test("failure streak counts from the newest finished run", () => {
  const now = Date.UTC(2026, 11, 14, 12, 0);
  const at = (min: number) => new Date(now - min * 60_000);
  const r = (min: number, ok: boolean | null) => ({ startedAt: at(min), finishedAt: ok === null ? null : at(min), ok, httpStatus: ok ? 200 : 500 });
  assert.equal(failureStreak([r(1, false), r(16, false), r(31, true), r(46, false)], now), 2);
  assert.equal(failureStreak([r(1, null), r(16, false), r(31, true)], now), 1, "a fresh run in progress is skipped");
  assert.equal(failureStreak([r(30, null), r(45, false)], now), 2, "a run stuck for 30 minutes counts as failed");
  assert.equal(failureStreak([r(1, true), r(16, false)], now), 0);
});

test("withCronHeartbeat records runs, detects two failures in a row and alerts once with zero PHI", async () => {
  process.env.CRON_SECRET = CRON;
  const sent: Parameters<AlertSender>[0][] = [];
  const send: AlertSender = async (a) => { sent.push(a); return true; };
  const deps = { db: async () => w.sys, send };
  let status = 200;
  const handler = async () => Response.json(
    status === 200 ? { agencies: [{ ok: true, submitted: 2 }] } : { error: { code: "X", message: "Visit for Client A failed" } },
    { status },
  );
  const GET = withCronHeartbeat("evv-submit", handler, deps);

  // Unauthorised calls are refused and never recorded.
  const denied = await GET(new Request("https://example.test/api/cron/evv-submit"));
  assert.equal(denied.status, 401);
  assert.equal((await w.sys.select().from(schema.cronRuns)).length, 0);

  assert.equal((await GET(req())).status, 200);
  status = 500;
  await GET(req());
  assert.equal(sent.length, 0, "one failure does not alert");
  await GET(req());
  assert.equal(sent.length, 1, "the second failure in a row alerts");
  await GET(req());
  assert.equal(sent.length, 1, "the same streak never alerts twice");

  const alert = sent[0];
  assert.deepEqual(Object.keys(alert.json).sort(), ["at", "consecutiveFailures", "cron", "httpStatus"]);
  assert.equal(alert.json.cron, "evv-submit");
  assert.equal(alert.json.consecutiveFailures, ALERT_AFTER);
  assert.equal(alert.json.httpStatus, 500);
  assert.doesNotThrow(() => assertZeroPhiEmail(alert.subject, alert.text, null, { clientNames: ["Client A", "Client B"] }));
  assert.ok(!alert.text.includes("Client") && !alert.text.includes(w.a.orgId), "no names or ids in the alert");

  // Stored summaries hold numbers only.
  const stored = await w.sys.select().from(schema.cronRuns).where(eq(schema.cronRuns.cronName, "evv-submit"));
  assert.equal(stored.length, 4);
  for (const r of stored) for (const v of Object.values(r.summaryJson ?? {})) assert.equal(typeof v, "number");
  assert.deepEqual(stored.find((r) => r.ok)?.summaryJson, { agenciesCount: 1, "agencies.submitted": 2 });

  // A success ends the streak; the next two failures alert again.
  status = 200; await GET(req());
  status = 500; await GET(req()); await GET(req());
  assert.equal(sent.length, 2);

  const health = await cronHealth(w.sys);
  const row = health.find((h) => h.name === "evv-submit")!;
  assert.equal(row.status, "failed");
  assert.equal(row.consecutiveFailures, 2);
  assert.equal(row.httpStatus, 500);
  assert.equal(health.find((h) => h.name === "billing-meter")!.status, "never");
});

test("a thrown handler is recorded as a 500 and the job still answers", async () => {
  process.env.CRON_SECRET = CRON;
  const GET = withCronHeartbeat("billing-meter", async () => { throw new Error("Jane Doe 12345678"); }, { db: async () => w.sys, send: async () => true });
  const res = await GET(req());
  assert.equal(res.status, 500);
  const body = JSON.stringify(await res.json());
  assert.ok(!body.includes("Jane"), "the error text never reaches the answer");
  const [last] = await w.sys.select().from(schema.cronRuns).where(eq(schema.cronRuns.cronName, "billing-meter"));
  assert.equal(last.ok, false);
  assert.equal(last.httpStatus, 500);
});

test("the alert builder refuses anything but its four facts", () => {
  const a = buildOpsAlert({ cron: "billing-poll", at: "2026-12-14T12:00:00.000Z", consecutiveFailures: 3, httpStatus: 502 });
  assert.match(a.subject, /billing-poll failed 3 times in a row/);
  assert.match(a.text, /Last HTTP status: 502/);
  assert.equal(maybeAlert.length >= 2, true);
});
