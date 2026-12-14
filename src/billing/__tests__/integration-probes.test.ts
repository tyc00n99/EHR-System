import "../../evv/__tests__/harness";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { clearinghouseFromEnv, MockClearinghouse, WaystarClearinghouse, type TransportFactory, type WaystarTransport } from "@/billing/clearinghouse";
import { MinnesotaHhaxAdapter, resetHhaxThrottle, type HhaxConfig, type HttpRequest, type HttpResult } from "@/evv/adapters/hhax-minnesota";
import { MockAggregatorAdapter } from "@/evv/adapters/mock";
import { maskSid, probeSms } from "@/lib/sms";

/* ------------------------------------------------------------------ Waystar */

const WAYSTAR_ENV = {
  NODE_ENV: "production", WAYSTAR_ENVIRONMENT: "test", WAYSTAR_HOST: "sftp.example.test", WAYSTAR_PORT: "22",
  WAYSTAR_USERNAME: "agency", WAYSTAR_SECRET: "sftp-secret-value", WAYSTAR_SUBMITTER_ID: "SUB1", WAYSTAR_RECEIVER_ID: "WAYSTAR",
  CLAIM_PAYER_ID: "MNDHS", WAYSTAR_PAYER_ID_UCARE: "UC1", CLAIMS_SUBMISSION_ENABLED: "1",
} as Record<string, string>;

function waystar(env: Record<string, string>, connect: TransportFactory) {
  const base = clearinghouseFromEnv(env as NodeJS.ProcessEnv) as WaystarClearinghouse;
  return new WaystarClearinghouse(base.config, connect);
}

/** A read-only fake: records every call; `put` and `get` must never be reached by a probe. */
function fake(log: string[], dirs: string[], opts: { fail?: Error; hang?: boolean } = {}): TransportFactory {
  return async (_c, o) => {
    log.push(`connect ${o?.readyTimeout} ${o?.retries}`);
    if (opts.hang) await new Promise(() => {});
    if (opts.fail) throw opts.fail;
    const t: WaystarTransport = {
      put: async () => { log.push("put"); },
      get: async () => { log.push("get"); return ""; },
      list: async () => { log.push("list"); return []; },
      exists: async (dir) => { log.push(`exists ${dir}`); return dirs.includes(dir); },
      close: async () => { log.push("close"); },
    };
    return t;
  };
}

test("Waystar probe: mock adapter answers without any SFTP call", async () => {
  const r = await new MockClearinghouse({ submitterId: "", receiverId: "", receiverName: "", usage: "T", payerId: "", payerName: "" }).probe();
  assert.equal(r.mode, "mock");
  assert.equal(r.latencyMs, null);
  assert.match(r.summary, /no SFTP call made/);
});

test("Waystar probe: missing settings answer locally and open no socket", async () => {
  for (const k of ["WAYSTAR_HOST", "WAYSTAR_USERNAME", "WAYSTAR_SECRET", "WAYSTAR_ENVIRONMENT"]) {
    const env = { ...WAYSTAR_ENV }; delete env[k];
    const log: string[] = [];
    const r = await waystar(env, fake(log, ["inbound", "outbound"])).probe();
    assert.equal(r.mode, "local", k);
    assert.equal(r.ok, false);
    assert.deepEqual(log, [], `no connection without ${k}`);
    assert.ok(r.summary.includes(k), k);
  }
});

test("Waystar probe: signs in with an 8 s ready timeout, checks both folders, writes nothing", async () => {
  const log: string[] = [];
  const r = await waystar(WAYSTAR_ENV, fake(log, ["inbound", "outbound"])).probe();
  assert.equal(r.mode, "live");
  assert.equal(r.status, "ok");
  assert.ok(r.latencyMs! >= 1);
  assert.equal(log[0], "connect 8000 0");
  assert.ok(log.includes("exists inbound") && log.includes("exists outbound"));
  assert.ok(!log.includes("put") && !log.includes("get"));
  assert.equal(log.at(-1), "close");
  assert.ok(!JSON.stringify(r).includes("sftp-secret-value"));
});

test("Waystar probe: a missing outbound folder fails the check", async () => {
  const log: string[] = [];
  const r = await waystar(WAYSTAR_ENV, fake(log, ["inbound"])).probe();
  assert.equal(r.status, "fail");
  assert.equal(r.ok, false);
  assert.match(r.summary, /outbound folder is missing/);
  assert.equal(log.at(-1), "close");
});

test("Waystar probe: auth failure and timeout are one sanitized line", async () => {
  const auth = await waystar(WAYSTAR_ENV, fake([], [], { fail: new Error("All configured authentication methods failed password=sftp-secret-value") })).probe();
  assert.equal(auth.status, "fail");
  assert.equal(auth.mode, "live");
  assert.match(auth.summary, /sign-in failed/);
  assert.ok(!JSON.stringify(auth).includes("sftp-secret-value"));

  const started = Date.now();
  const slow = await waystar(WAYSTAR_ENV, fake([], [], { hang: true })).probe(50);
  assert.ok(Date.now() - started < 2000);
  assert.equal(slow.status, "fail");
  assert.match(slow.summary, /did not answer/);
});

test("Waystar probe: CLAIMS_SUBMISSION_ENABLED off is a pre-flight warning, not a failure", async () => {
  const log: string[] = [];
  const r = await waystar({ ...WAYSTAR_ENV, CLAIMS_SUBMISSION_ENABLED: "0" }, fake(log, ["inbound", "outbound"])).probe();
  assert.equal(r.mode, "live");
  assert.equal(r.status, "warn");
  assert.equal(r.ok, true);
  assert.ok(r.checks.some((c) => c.warn && /Needs live flag/.test(c.label)));
  assert.ok(log[0].startsWith("connect"), "credentials are still tested");
});

/* ------------------------------------------------------------- HHAeXchange */

const HHAX: HhaxConfig = { environment: "sandbox", baseUrl: "https://implementation.hhaexchange.com", apiVersion: "v2", clientId: "cid", secret: "hhax-secret-value", scope: "write:aggregator", timeoutMs: 15_000, submissionEnabled: true };
const clock = { now: () => Date.now(), sleep: async () => {} };

class FakeHttp {
  requests: HttpRequest[] = [];
  constructor(private reply: () => Promise<HttpResult>) {}
  async send(req: HttpRequest) { this.requests.push(req); return this.reply(); }
}

beforeEach(() => resetHhaxThrottle());

test("HHAX probe: mock adapter makes no request", async () => {
  const r = await new MockAggregatorAdapter().probe();
  assert.equal(r.mode, "mock");
  assert.match(r.summary, /no HHAeXchange request made/);
});

test("HHAX probe: missing configuration makes no HTTP call", async () => {
  const http = new FakeHttp(async () => ({ status: 200, body: {} }));
  const r = await new MinnesotaHhaxAdapter({ ...HHAX, secret: null, scope: null }, http, clock).probe();
  assert.equal(r.mode, "local");
  assert.equal(http.requests.length, 0);
  assert.match(r.summary, /HHAX_CLIENT_SECRET, HHAX_SCOPE/);
});

test("HHAX probe: a 200 token is verified and never returned; only the token endpoint is called", async () => {
  const http = new FakeHttp(async () => ({ status: 200, body: { access_token: "tok-SECRET-123", expires_in: 1800 } }));
  const r = await new MinnesotaHhaxAdapter(HHAX, http, clock).probe();
  assert.equal(r.mode, "live");
  assert.equal(r.status, "ok");
  assert.equal(http.requests.length, 1);
  assert.equal(http.requests[0].path, "/identity/connect/token");
  assert.equal(http.requests[0].method, "POST");
  assert.ok(http.requests[0].timeoutMs <= 8000);
  assert.ok(r.checks.some((c) => /Token lifetime 30 minutes/.test(c.label)));
  const out = JSON.stringify(r);
  assert.ok(!out.includes("tok-SECRET-123") && !out.includes("hhax-secret-value"));
});

test("HHAX probe: a 401 is a credentials failure", async () => {
  const r = await new MinnesotaHhaxAdapter(HHAX, new FakeHttp(async () => ({ status: 401, body: { error: "invalid_client" } })), clock).probe();
  assert.equal(r.status, "fail");
  assert.equal(r.summary, "HHAeXchange rejected client credentials, HTTP 401.");
});

test("HHAX probe: a timeout is a concise transport error", async () => {
  const r = await new MinnesotaHhaxAdapter(HHAX, new FakeHttp(async () => { throw Object.assign(new Error("This operation was aborted"), { name: "AbortError" }); }), clock).probe();
  assert.equal(r.status, "fail");
  assert.equal(r.summary, "HHAeXchange did not answer within 8 seconds.");
});

test("HHAX probe: EVV_SUBMISSION_ENABLED off still tests credentials and warns", async () => {
  const http = new FakeHttp(async () => ({ status: 200, body: { access_token: "t", expires_in: 1800 } }));
  const r = await new MinnesotaHhaxAdapter({ ...HHAX, submissionEnabled: false }, http, clock).probe();
  assert.equal(http.requests.length, 1);
  assert.equal(r.status, "warn");
  assert.equal(r.ok, true);
  assert.ok(r.checks.some((c) => c.warn && /Needs live flag/.test(c.label)));
});

/* ------------------------------------------------------------------- Twilio */

const SID = ["AC", "0123456789abcdef".repeat(2)].join(""); // built at runtime so it never reads as a real SID
const TWILIO_ENV = { TWILIO_ACCOUNT_SID: SID, TWILIO_AUTH_TOKEN: "twilio-token-value", TWILIO_FROM: "+16125550100", TWILIO_BAA_SIGNED: "1" } as unknown as NodeJS.ProcessEnv;

function fakeFetch(fn: (url: string, init?: RequestInit) => Promise<Response>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const f = (async (url: string, init?: RequestInit) => { calls.push({ url, init }); return fn(url, init); }) as unknown as typeof fetch;
  return { f, calls };
}

test("Twilio probe: unconfigured makes no request and lists what is missing", async () => {
  const { f, calls } = fakeFetch(async () => new Response("{}"));
  const r = await probeSms(f, { TWILIO_ACCOUNT_SID: SID } as unknown as NodeJS.ProcessEnv);
  assert.equal(r.mode, "local");
  assert.equal(calls.length, 0);
  assert.match(r.summary, /TWILIO_AUTH_TOKEN, TWILIO_FROM/);
});

test("Twilio probe: an active account reads one GET with a timeout and masks the SID", async () => {
  const { f, calls } = fakeFetch(async () => new Response(JSON.stringify({ status: "active", auth_token: "leaky" }), { status: 200 }));
  const r = await probeSms(f, TWILIO_ENV);
  assert.equal(r.mode, "live");
  assert.equal(r.status, "ok");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init?.method, "GET");
  assert.ok(calls[0].url.endsWith(`/Accounts/${SID}.json`));
  assert.ok(!calls[0].url.includes("Messages"));
  assert.ok(calls[0].init?.signal);
  assert.equal(r.maskedSid, maskSid(SID));
  assert.equal(r.maskedSid, "AC01…cdef");
  const out = JSON.stringify(r);
  for (const secret of ["twilio-token-value", SID, "leaky"]) assert.ok(!out.includes(secret), secret);
});

test("Twilio probe: a suspended account fails", async () => {
  const { f } = fakeFetch(async () => new Response(JSON.stringify({ status: "suspended" }), { status: 200 }));
  const r = await probeSms(f, TWILIO_ENV);
  assert.equal(r.status, "fail");
  assert.equal(r.accountStatus, "suspended");
});

test("Twilio probe: 401 and timeout fail without leaking the token", async () => {
  const auth = await probeSms(fakeFetch(async () => new Response("{}", { status: 401 })).f, TWILIO_ENV);
  assert.equal(auth.summary, "Twilio rejected the account credentials, HTTP 401.");
  const slow = await probeSms(fakeFetch(async () => { throw new DOMException("The operation timed out.", "TimeoutError"); }).f, TWILIO_ENV);
  assert.equal(slow.summary, "Twilio did not answer within 8 seconds.");
  for (const r of [auth, slow]) assert.ok(!JSON.stringify(r).includes("twilio-token-value"));
});

test("Twilio probe: a Messaging Service SID is a valid sender, junk is not", async () => {
  const ok = fakeFetch(async () => new Response(JSON.stringify({ status: "active" }), { status: 200 })).f;
  const mg = await probeSms(ok, { ...TWILIO_ENV, TWILIO_FROM: ["MG", "0123456789abcdef".repeat(2)].join("") } as NodeJS.ProcessEnv);
  assert.equal(mg.status, "ok");
  const bad = await probeSms(ok, { ...TWILIO_ENV, TWILIO_FROM: "evvora" } as NodeJS.ProcessEnv);
  assert.equal(bad.status, "fail");
});
