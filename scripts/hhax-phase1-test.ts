/**
 * HHAeXchange Phase 1 certification test runner (Minnesota, MNCS sandbox payer).
 *
 *   npm run hhax:phase1
 *
 * Runs the HHAX Phase 1 scenarios in order against the **sandbox only** and prints a summary table
 * for the "Phase One Testing Complete" ticket.
 *
 * Safety:
 *  - Refuses to run unless HHAX_ENVIRONMENT is "sandbox" and the base URL is the sandbox host.
 *  - Never prints the client secret, the access token, response bodies or any patient data. It
 *    prints only the test id, HTTP status, transaction id, EVVMSID, pass/fail and, for an error
 *    response, the HHAX error codes and a short scrubbed error message (see `errorSummary`).
 *  - Every request is spaced at least 200 ms apart (HHAX allows five calls a second), the same
 *    spacing the adapter uses.
 *
 * Credentials come from .env.local, falling back to the process environment. All data below is
 * HHAX's synthetic QA data for the sandbox; none of it is a real person.
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { FetchHhaxTransport, HHAX_BASE_URLS, hhaxCodesIn, readTransaction, toHhaxCaregiver, toHhaxVisit, transactionIdFrom, type HttpRequest, type HttpResult } from "../src/evv/adapters/hhax-minnesota";
import type { OutboundCaregiver, OutboundExtras, OutboundVisit } from "../src/evv/adapters/types";

/* ---------------------------------------------------------------- configuration */

const SANDBOX_URL = HHAX_BASE_URLS.sandbox; // https://implementation.hhaexchange.com
const KEYS = ["HHAX_CLIENT_ID", "HHAX_CLIENT_SECRET", "HHAX_ENVIRONMENT", "HHAX_API_VERSION", "HHAX_SCOPE", "HHAX_BASE_URL"] as const;
type Key = (typeof KEYS)[number];

/** Reads KEY=value lines from .env.local without printing anything. Quotes are stripped. */
function readEnvLocal(): Partial<Record<Key, string>> {
  const file = resolve(process.cwd(), ".env.local");
  if (!existsSync(file)) return {};
  const out: Partial<Record<Key, string>> = {};
  for (const raw of readFileSync(file, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
    if (!m || !(KEYS as readonly string[]).includes(m[1])) continue;
    out[m[1] as Key] = m[2].trim().replace(/^(['"])(.*)\1$/, "$2").trim();
  }
  return out;
}

function fail(message: string): never {
  console.error(`hhax:phase1 refused to run: ${message}`);
  process.exit(2);
}

function loadConfig() {
  const local = readEnvLocal();
  const get = (k: Key) => (local[k] ?? process.env[k] ?? "").trim();
  const environment = get("HHAX_ENVIRONMENT").toLowerCase();
  if (environment !== "sandbox") fail(`HHAX_ENVIRONMENT must be "sandbox" (got "${environment || "unset"}"). This runner never touches production.`);
  const baseUrl = (get("HHAX_BASE_URL") || SANDBOX_URL).replace(/\/+$/, "");
  if (baseUrl !== SANDBOX_URL) fail(`the base URL must be ${SANDBOX_URL}. This runner never touches production.`);
  const clientId = get("HHAX_CLIENT_ID");
  const secret = get("HHAX_CLIENT_SECRET");
  if (!clientId) fail("HHAX_CLIENT_ID is missing.");
  if (!secret) fail("HHAX_CLIENT_SECRET is missing.");
  return { baseUrl, clientId, secret, apiVersion: get("HHAX_API_VERSION") || "v2", scope: get("HHAX_SCOPE") || "write:aggregator", timeoutMs: 30_000 };
}

/* ---------------------------------------------------------------- transport */

/** The adapter's own fetch transport, spaced 200 ms apart (five calls a second at most). */
class ThrottledTransport {
  private next = 0;
  constructor(private inner: FetchHhaxTransport) {}
  async send(req: HttpRequest): Promise<HttpResult> {
    const now = Date.now();
    const at = Math.max(now, this.next);
    this.next = at + 200;
    if (at > now) await sleep(at - now);
    return this.inner.send(req);
  }
}
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/* ---------------------------------------------------------------- synthetic QA data */

const TAX_ID = "874696482";
const PAYER = "MNCS";

const PATIENTS = [
  { pmi: "911111111", admission: "900001", dob: "1978-01-01", line1: "22900 Johnson ST", city: "Bethel", zip: "55005", lat: 45.4033, lng: -93.2678 },
  { pmi: "922222222", admission: "900002", dob: "1988-02-02", line1: "10951 Bush Lake Rd", city: "Minneapolis", zip: "55438", lat: 44.8086, lng: -93.3802 },
  { pmi: "933333333", admission: "900003", dob: "1987-03-03", line1: "4130 Berkshire Ln", city: "Minneapolis", zip: "55446", lat: 45.0326, lng: -93.4719 },
  { pmi: "944444444", admission: "900004", dob: "1976-04-04", line1: "7500 Highway 5", city: "Side Lake", zip: "55781", lat: 47.6697, lng: -92.9963 },
  { pmi: "955555555", admission: "900005", dob: "1990-05-05", line1: "20 Pickens St", city: "Emily", zip: "56441", lat: 46.7311, lng: -93.9577 },
] as const;
type Patient = (typeof PATIENTS)[number];

/** Unique per run, so a re-run does not collide with records an earlier run created. */
const RUN = Date.now().toString(36).toUpperCase();
const CAREGIVER_ID = `QA-CG-${RUN}`.slice(0, 20);

const caregiver: OutboundCaregiver = {
  staffId: CAREGIVER_ID, externalId: CAREGIVER_ID, providerTaxId: TAX_ID,
  firstName: "Phase", lastName: "Onetest", dateOfBirth: "1985-06-15", gender: "Other",
  email: null, phone: null, umpi: null, hireDate: "2020-10-01",
  address: { line1: "10951 Bush Lake Rd", line2: null, city: "Minneapolis", state: "MN", zip: "55438" },
};

/** Yesterday (UTC) at the given hour and minute, as a UTC ISO instant. Always in the past. */
function yesterdayAt(hour: number, minute = 0): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - 1);
  d.setUTCHours(hour, minute, 0, 0);
  return d.toISOString();
}

function visit(o: { key: string; patient: Patient; start: string; end: string; clockIn: boolean; clockOut: boolean; evvmsid?: string; extras?: Partial<OutboundExtras> }): OutboundVisit {
  const p = o.patient;
  const call = (atUtc: string) => ({ atUtc, method: "mobile" as const, lat: p.lat, lng: p.lng, phone: null });
  const externalVisitId = `QA-${RUN}-${o.key}`.slice(0, 30);
  return {
    schema: "evvora-canonical/1", operation: "create", visitId: externalVisitId, version: 1, externalReferenceId: null,
    provider: { taxId: TAX_ID, medicaidProviderId: null, billingIdType: null, billingId: null, aggregatorProviderId: null },
    member: { memberId: p.pmi },
    caregiver: { staffId: CAREGIVER_ID, npi: null, umpi: null },
    service: { code: "S5135", modifiers: ["UC"], payerId: PAYER, unitType: "15min" },
    times: { clockInUtc: o.start, clockOutUtc: o.clockOut ? o.end : null, serviceDate: o.start.slice(0, 10), timeZone: "America/Chicago", durationMinutes: null, units: null },
    locations: { clockIn: null, clockOut: null },
    verification: { method: "mobile", liveIn: false, manualEntry: false, corrected: false, sharedCare: false, sharedCareUnitsAllocated: null, complianceStatus: "compliant", complianceReasons: [] },
    voided: null,
    extras: {
      office: { qualifier: "FederalTaxID", identifier: TAX_ID },
      payerExternalId: PAYER,
      caregiverExternalId: CAREGIVER_ID,
      externalVisitId,
      externalEvvmsid: o.evvmsid ?? `~${externalVisitId}`,
      serviceAddress: { line1: p.line1, line2: null, city: p.city, state: "MN", zip: p.zip },
      locationType: "Home",
      clockIn: o.clockIn ? call(o.start) : null,
      clockOut: o.clockOut ? call(o.end) : null,
      visitStartUtc: o.start,
      visitEndUtc: o.clockOut ? o.end : null,
      scheduleStartUtc: o.start,
      scheduleEndUtc: o.end,
      edit: null,
      residingCaregiver: false,
      performedTasks: [],
      billing: null,
      memberAdmissionId: p.admission,
      memberDateOfBirth: p.dob,
      ...o.extras,
    },
  };
}

/* ---------------------------------------------------------------- runner */

interface Row { id: string; name: string; expected: string; actual: string; tx: string; evvmsid: string; pass: boolean; error?: ErrorInfo }
interface ErrorInfo { codes: string[]; message: string }

/**
 * The HHAX error codes and error message text from an error body, never the body itself. Only
 * string fields named like a message are kept, and anything that could echo request data (long
 * digit runs other than HHAX codes, emails, dates) is masked before it is printed.
 */
function errorSummary(body: unknown): ErrorInfo {
  const codes = new Set(hhaxCodesIn(body));
  const messages: string[] = [];
  const walkBody = (o: unknown) => {
    if (Array.isArray(o)) { o.forEach(walkBody); return; }
    if (!o || typeof o !== "object") return;
    for (const [k, v] of Object.entries(o)) {
      if (/^(error)?code$/i.test(k) && (typeof v === "string" || typeof v === "number") && String(v).length <= 12) codes.add(String(v));
      else if (/^(title|detail|message|errormessage|description|reason)$/i.test(k) && typeof v === "string" && v.trim()) messages.push(v.trim());
      else walkBody(v);
    }
  };
  if (typeof body === "string") messages.push(body.trim());
  else walkBody(body);
  const scrub = (t: string) => t
    .replace(/[^\s@]+@[^\s@]+/g, "[email]")
    .replace(/\b\d{1,4}[-/]\d{1,2}[-/]\d{1,4}(T[\d:.]+Z?)?\b/g, "[date]")
    .replace(/\d{6,}/g, (m) => (/^10[12]\d{3}$/.test(m) ? m : "[number]"))
    .replace(/\s+/g, " ");
  const message = scrub([...new Set(messages)].join(" · ")).slice(0, 300);
  return { codes: [...codes], message };
}
const rows: Row[] = [];

function record(row: Row) {
  rows.push(row);
  console.log(`${row.pass ? "PASS" : "FAIL"}  ${row.id.padEnd(6)} ${row.name.padEnd(28)} HTTP ${row.actual.padEnd(4)} tx ${row.tx || "-"}  evvmsid ${row.evvmsid || "-"}`);
  if (row.error) console.log(`      HHAX error: code ${row.error.codes.join(", ") || "-"}  ${row.error.message || "(no message)"}`);
}

/** Every value of a field named evvmsid anywhere in a response body. Bodies themselves are never printed. */
function evvmsidsIn(body: unknown): string[] {
  const found: string[] = [];
  const walk = (o: unknown) => {
    if (Array.isArray(o)) { o.forEach(walk); return; }
    if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) { if (/^evvms_?id$/i.test(k) && typeof v === "string" && v) found.push(v); walk(v); }
  };
  walk(body);
  return [...new Set(found)];
}

async function main() {
  const cfg = loadConfig();
  const transport = new ThrottledTransport(new FetchHhaxTransport(cfg.baseUrl));
  const api = (path: string) => `/api/${cfg.apiVersion}${path}`;
  let token = "";

  /** One request. Network errors come back as status 0 with no detail that could carry data. */
  async function send(req: Omit<HttpRequest, "timeoutMs" | "bearer">, auth = true): Promise<HttpResult> {
    try { return await transport.send({ ...req, bearer: auth ? token : undefined, timeoutMs: cfg.timeoutMs }); }
    catch (e) { return { status: 0, body: e instanceof Error ? (e.cause instanceof Error ? `${e.name}/${(e.cause as NodeJS.ErrnoException).code ?? e.cause.name}` : e.name) : "error" }; }
  }

  /** A step that expects one status and a transaction id. */
  async function step(id: string, name: string, expected: number, req: Omit<HttpRequest, "timeoutMs" | "bearer">): Promise<string> {
    const res = await send(req);
    const tx = res.status >= 200 && res.status < 500 ? transactionIdFrom(res.body) ?? "" : "";
    const error = res.status >= 400 || res.status === 0 ? errorSummary(res.body) : undefined;
    record({ id, name, expected: String(expected), actual: String(res.status), tx, evvmsid: "", pass: res.status === expected && !!tx, error });
    return tx;
  }

  /** Poll a transaction every 3 s for up to 30 s while it answers 204 or reads as pending. */
  async function poll(id: string, name: string, tx: string): Promise<string[]> {
    if (!tx) { record({ id, name, expected: "200", actual: "skip", tx: "", evvmsid: "", pass: false }); return []; }
    let res: HttpResult = { status: 0, body: null };
    for (let waited = 0; waited <= 30_000; waited += 3_000) {
      res = await send({ method: "GET", path: api(`/visits/transactions/${encodeURIComponent(tx)}`) });
      if (res.status === 200 && readTransaction(200, res.body).kind !== "pending") break;
      if (res.status !== 204 && res.status !== 200) break;
      if (waited < 30_000) await sleep(3_000);
    }
    const ids = res.status === 200 ? evvmsidsIn(res.body) : [];
    const ack = readTransaction(res.status, res.body);
    const error = res.status >= 400 || res.status === 0 || ack.kind === "rejected" ? errorSummary(res.body) : undefined;
    record({ id, name, expected: "200", actual: String(res.status), tx, evvmsid: ids.join(", "), pass: res.status === 200 && ids.length > 0 && ack.kind !== "rejected", error });
    return ids;
  }

  console.log(`HHAX Phase 1 — sandbox ${cfg.baseUrl}, API ${cfg.apiVersion}, run ${RUN}\n`);

  // 1-001 Authenticate
  const auth = await send({ method: "POST", path: "/identity/connect/token", form: { grant_type: "client_credentials", client_id: cfg.clientId, client_secret: cfg.secret, scope: cfg.scope } }, false);
  token = (auth.body as { access_token?: string } | null)?.access_token ?? "";
  // The token body is never inspected beyond access_token; on failure only the OAuth error fields are read.
  const authError = token ? undefined : auth.status === 0 ? { codes: [], message: `no HTTP response (network ${String(auth.body)}): the host did not answer` } : { codes: [String((auth.body as { error?: unknown } | null)?.error ?? "-")], message: String((auth.body as { error_description?: unknown } | null)?.error_description ?? "").slice(0, 200) };
  record({ id: "1-001", name: "Authenticate", expected: "200", actual: String(auth.status), tx: "", evvmsid: "", pass: auth.status === 200 && !!token, error: authError });
  if (!token) { summary(); process.exit(1); }

  // 2-001 Create caregiver; 3-001 update the same record's hire date.
  const cg = toHhaxCaregiver(caregiver);
  await step("2-001", "Create caregiver", 200, { method: "POST", path: api("/caregivers"), json: cg });
  await step("3-001", "Update caregiver", 200, { method: "POST", path: api("/caregivers"), json: toHhaxCaregiver({ ...caregiver, hireDate: "2020-10-07" }) });

  // 4-001 Five clock-in + clock-out visits in one batch, two hours apart so the caregiver never overlaps.
  const batch = PATIENTS.map((patient, i) => visit({ key: `B${i + 1}`, patient, start: yesterdayAt(13 + 2 * i), end: yesterdayAt(14 + 2 * i), clockIn: true, clockOut: true }));
  const tx4001 = await step("4-001", "Batch of 5 visits", 202, { method: "POST", path: api("/visits"), json: { visits: batch.map(toHhaxVisit) } });
  await poll("4-002", "Poll batch", tx4001);

  // 5-001 One visit with a clock-in only (patient 1, after the batch visit).
  const single = visit({ key: "S1", patient: PATIENTS[0], start: yesterdayAt(22), end: yesterdayAt(23), clockIn: true, clockOut: false });
  const tx5001 = await step("5-001", "Create single visit", 202, { method: "POST", path: api("/visits"), json: { visits: [toHhaxVisit(single)] } });
  const ids5002 = await poll("5-002", "Poll single visit", tx5001);
  const evvmsid5002 = ids5002[0] ?? single.extras!.externalEvvmsid;

  // 6-001 Missed visit: no clock data.
  const missed = visit({ key: "M1", patient: PATIENTS[1], start: yesterdayAt(22), end: yesterdayAt(23), clockIn: false, clockOut: false, extras: { missed: { reasonCode: "601", actionCode: "501", notes: "Phase 1 QA missed visit test" } } });
  await step("6-001", "Create missed visit", 202, { method: "POST", path: api("/visits"), json: { visits: [toHhaxVisit(missed)] } });

  // 7-001 Edit the confirmed visit from 5-001: the clock-in stays as sent, the end is confirmed by edit.
  const edited = visit({ key: "S1", patient: PATIENTS[0], start: yesterdayAt(22), end: yesterdayAt(23), clockIn: true, clockOut: false, evvmsid: evvmsid5002, extras: { visitEndUtc: yesterdayAt(23), edit: { reasonCode: "209", actionCode: "123", notes: "Phase 1 QA edit test" } } });
  await step("7-001", "Edit confirmed visit", 202, { method: "PUT", path: api(`/visits/${encodeURIComponent(evvmsid5002)}`), json: toHhaxVisit(edited) });

  // 8-001 Delete the same visit.
  await step("8-001", "Delete visit", 202, { method: "DELETE", path: api(`/visits/${encodeURIComponent(evvmsid5002)}`) });

  // 9-001 Negative: caregiver with no provider tax ID. 10-001 Negative: hire date as DD-MM-YYYY.
  const { providerTaxId: _omit, ...noProvider } = cg;
  void _omit;
  await step("9-001", "Negative: missing provider", 400, { method: "POST", path: api("/caregivers"), json: noProvider });
  await step("10-001", "Negative: invalid date", 400, { method: "POST", path: api("/caregivers"), json: { ...cg, hireDate: "01-10-2020" } });

  summary();
  process.exit(rows.every((r) => r.pass) ? 0 : 1);
}

function summary() {
  const head = ["Test", "Expected", "Actual", "Transaction ID", "EVVMSID", "Pass/Fail"];
  const body = rows.map((r) => [r.id, r.expected, r.actual, r.tx || "-", r.evvmsid || "-", r.pass ? "Pass" : "Fail"]);
  const esc = (s: string) => s.replace(/\|/g, "\\|");
  console.log(`\n| ${head.join(" | ")} |`);
  console.log(`| ${head.map(() => "---").join(" | ")} |`);
  for (const r of body) console.log(`| ${r.map(esc).join(" | ")} |`);
  const errs = rows.filter((r) => r.error);
  if (errs.length) {
    console.log(`\n| Test | HTTP | HHAX error code | Message |`);
    console.log(`| --- | --- | --- | --- |`);
    for (const r of errs) console.log(`| ${r.id} | ${r.actual} | ${esc(r.error!.codes.join(", ") || "-")} | ${esc(r.error!.message || "-")} |`);
  }
  const passed = rows.filter((r) => r.pass).length;
  console.log(`\n${passed} of ${rows.length} passed.`);
}

main().catch((e) => {
  // Only the error's name: a message could carry request data.
  console.error(`hhax:phase1 stopped: ${e instanceof Error ? e.name : "error"}`);
  process.exit(1);
});
