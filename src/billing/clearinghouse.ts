/**
 * The clearinghouse boundary. EVVora builds the 837P; an adapter hands it to the clearinghouse and
 * reads the answers back: the 999 (file accepted), the 277CA (each claim accepted by the payer's
 * front end) and the 835 (paid or denied). Waystar is the agency's clearinghouse; it forwards claims
 * to MN-ITS (DHS fee-for-service) and to the Minnesota MCOs by payer ID.
 *
 * The Waystar adapter speaks EDI over SFTP: it drops each 837P in the account's inbound folder and
 * collects response files from the outbound folder. It fails closed: with any setting missing, or
 * CLAIMS_SUBMISSION_ENABLED not exactly "1", `health()` is not ok and `submit()` returns `blocked`
 * without opening a connection. Credentials and file contents are never logged.
 *
 * The mock adapter takes every file and reports nothing back on its own. Tests stage synthetic
 * responses with `stage()` and `stageFile()`. It is the default only outside production.
 */

import { isTimeout, plainError, PROBE_TIMEOUT_MS, probeStatus, withTimeout, type ProbeCheck, type ProbeResult } from "@/lib/integration-probe";
import { MN_MCOS } from "./profiles/mn-mco";

export interface ClearinghouseConfig {
  submitterId: string;
  receiverId: string;
  receiverName: string;
  usage: "T" | "P";
  payerId: string;
  payerName: string;
  /** Waystar payer IDs for the MCOs, by env var name (WAYSTAR_PAYER_ID_UCARE…). */
  payerIds?: Record<string, string>;
}

export type SubmitOutcome =
  | { status: "sent"; externalId: string; message?: string }
  | { status: "blocked"; problems: string[] }
  | { status: "failed"; message: string };

export interface ClaimStatusUpdate {
  patientControlNumber: string;
  status: "accepted" | "rejected" | "paid" | "denied";
  message?: string;
  payerClaimNumber?: string;
  /** Integer cents. */
  paidCents?: number;
}

export interface Health { ok: boolean; problems: string[] }

/** Settings' read-only connection test (Dec 14, 2026). Never uploads or downloads a file. */
export type ClearinghouseProbeResult = ProbeResult;

export interface ClearinghouseAdapter {
  key: "mock" | "waystar";
  label: string;
  config: ClearinghouseConfig;
  health(): Health;
  submit(file: string, meta: { controlNumber: number; claimCount: number }): Promise<SubmitOutcome>;
  /** Synthetic status changes (the mock's); real adapters return [] and answer through `responses`. */
  statusUpdates(open: { patientControlNumber: string }[]): Promise<ClaimStatusUpdate[]>;
  /** Response files (999, 277CA, 835) not yet seen, by name. */
  responses(seen: Set<string>): Promise<ResponseFile[]>;
  /** Signs in and checks the folders exist, read-only. Runs even with CLAIMS_SUBMISSION_ENABLED off. */
  probe(): Promise<ClearinghouseProbeResult>;
}

export interface ResponseFile { name: string; text: string }

export class MockClearinghouse implements ClearinghouseAdapter {
  key = "mock" as const;
  label = "Mock clearinghouse";
  constructor(public config: ClearinghouseConfig) {}
  health(): Health { return { ok: true, problems: [] }; }
  async probe(): Promise<ClearinghouseProbeResult> {
    return { ok: true, status: "ok", mode: "mock", latencyMs: null, summary: "Mock clearinghouse active, no SFTP call made.", checks: [{ label: "Mock clearinghouse selected", ok: true }] };
  }
  private staged: ClaimStatusUpdate[] = [];
  async submit(_file: string, meta: { controlNumber: number }): Promise<SubmitOutcome> {
    return { status: "sent", externalId: `MOCK-${meta.controlNumber}`, message: "Kept by the mock clearinghouse. Not sent to Waystar." };
  }
  /** Synthetic responses for tests and demos; handed out once by the next poll. */
  stage(...updates: ClaimStatusUpdate[]) { this.staged.push(...updates); }
  private files: ResponseFile[] = [];
  /** A synthetic 999, 277CA or 835 file for the next poll. */
  stageFile(...files: ResponseFile[]) { this.files.push(...files); }
  async responses(seen: Set<string>): Promise<ResponseFile[]> {
    const out = this.files.filter((f) => !seen.has(f.name));
    this.files = [];
    return out;
  }
  async statusUpdates(open: { patientControlNumber: string }[]): Promise<ClaimStatusUpdate[]> {
    const known = new Set(open.map((c) => c.patientControlNumber));
    const out = this.staged.filter((u) => known.has(u.patientControlNumber));
    this.staged = this.staged.filter((u) => !known.has(u.patientControlNumber));
    return out;
  }
}

export interface WaystarConfig extends ClearinghouseConfig {
  environment: "test" | "production" | "off";
  host: string | null;
  port: number;
  username: string | null;
  secret: string | null;
  /** Where 837P files are dropped, and where 999 / 277CA / 835 files come back. Confirm with Waystar onboarding. */
  inboundDir: string;
  outboundDir: string;
  submissionEnabled: boolean;
}

export function waystarProblems(c: WaystarConfig): string[] {
  const p: string[] = [];
  if (c.environment === "off") p.push("WAYSTAR_ENVIRONMENT is not set to test or production");
  if (!c.host) p.push("WAYSTAR_HOST missing");
  if (!Number.isInteger(c.port) || c.port < 1 || c.port > 65535) p.push("WAYSTAR_PORT is not a port number");
  if (!c.username) p.push("WAYSTAR_USERNAME missing");
  if (!c.secret) p.push("WAYSTAR_SECRET missing");
  if (!c.submitterId) p.push("WAYSTAR_SUBMITTER_ID missing");
  if (!c.receiverId) p.push("WAYSTAR_RECEIVER_ID missing");
  if (!c.payerId) p.push("CLAIM_PAYER_ID missing (Minnesota DHS's payer ID on Waystar's payer list)");
  if (!c.submissionEnabled) p.push("CLAIMS_SUBMISSION_ENABLED is not 1");
  return p;
}

/** The file-transfer channel to Waystar. The default is SFTP; tests pass a fake. */
export interface WaystarTransport {
  put(path: string, content: string): Promise<void>;
  list(dir: string): Promise<string[]>;
  get(path: string): Promise<string>;
  /** Read-only: true when `dir` exists and is a folder. Used by the connection test. */
  exists?(dir: string): Promise<boolean>;
  close(): Promise<void>;
}
export interface TransportOptions { readyTimeout?: number; retries?: number }
export type TransportFactory = (c: WaystarConfig, opts?: TransportOptions) => Promise<WaystarTransport>;

const MAX_RESPONSE_BYTES = 10 * 1024 * 1024;
const MAX_FILES_PER_POLL = 50;

/** SFTP over ssh2, loaded only when a connection is actually made (server side). */
export const sftpTransport: TransportFactory = async (c, opts) => {
  const { default: SftpClient } = await import("ssh2-sftp-client");
  const sftp = new SftpClient("waystar");
  try {
    await sftp.connect({ host: c.host!, port: c.port, username: c.username!, password: c.secret!, readyTimeout: opts?.readyTimeout ?? 20_000, retries: opts?.retries ?? 1 });
  } catch (e) {
    await sftp.end().catch(() => undefined);
    throw e;
  }
  return {
    put: async (path, content) => { await sftp.put(Buffer.from(content, "utf8"), path); },
    list: async (dir) => (await sftp.list(dir)).filter((f) => f.type === "-" && f.size <= MAX_RESPONSE_BYTES).map((f) => f.name),
    get: async (path) => {
      const got = await sftp.get(path);
      return Buffer.isBuffer(got) ? got.toString("utf8") : String(got);
    },
    exists: async (dir) => (await sftp.exists(dir)) === "d",
    close: async () => { await sftp.end().catch(() => undefined); },
  };
};

const join = (dir: string, name: string) => `${dir.replace(/\/+$/, "")}/${name}`;
/** Connection errors can carry the host but never the secret; trim them to one plain line. */
const plain = (e: unknown) => (e instanceof Error ? e.message : "Waystar connection failed").replace(/\s+/g, " ").slice(0, 200);

export class WaystarClearinghouse implements ClearinghouseAdapter {
  key = "waystar" as const;
  label = "Waystar";
  constructor(public config: WaystarConfig, private connect: TransportFactory = sftpTransport) {}
  health(): Health {
    const problems = waystarProblems(this.config);
    return { ok: problems.length === 0, problems };
  }
  /** The 837P file name in Waystar's inbound folder; unique per control number. */
  fileName(controlNumber: number, now = new Date()) {
    const stamp = now.toISOString().replace(/\D/g, "").slice(0, 14);
    return `${this.config.submitterId}_${String(controlNumber).padStart(9, "0")}_${stamp}.837`;
  }
  async submit(file: string, meta: { controlNumber: number; claimCount: number }): Promise<SubmitOutcome> {
    const h = this.health();
    if (!h.ok) return { status: "blocked", problems: h.problems };
    let t: WaystarTransport | null = null;
    try {
      t = await this.connect(this.config);
      const name = this.fileName(meta.controlNumber);
      await t.put(join(this.config.inboundDir, name), file);
      return { status: "sent", externalId: name, message: `Delivered to Waystar (${this.config.environment})` };
    } catch (e) {
      return { status: "failed", message: plain(e) };
    } finally {
      await t?.close();
    }
  }
  async statusUpdates(): Promise<ClaimStatusUpdate[]> { return []; }

  /**
   * Settings' connection test: signs in over SFTP and checks both folders exist, nothing more. No
   * file is written or read. With a connection setting missing it answers `local` without opening a
   * socket. The live flag being off is a warning, not a failure, so credentials can be checked first.
   */
  async probe(timeoutMs = PROBE_TIMEOUT_MS): Promise<ClearinghouseProbeResult> {
    const c = this.config;
    const missing: string[] = [];
    if (c.environment === "off") missing.push("WAYSTAR_ENVIRONMENT (test or production)");
    if (!c.host) missing.push("WAYSTAR_HOST");
    if (!Number.isInteger(c.port) || c.port < 1 || c.port > 65535) missing.push("WAYSTAR_PORT");
    if (!c.username) missing.push("WAYSTAR_USERNAME");
    if (!c.secret) missing.push("WAYSTAR_SECRET");
    if (missing.length) {
      return { ok: false, status: "fail", mode: "local", latencyMs: null, summary: `No SFTP call made. Missing ${missing.join(", ")}.`, checks: missing.map((m) => ({ label: `${m} set`, ok: false })) };
    }
    const routing = Object.keys(c.payerIds ?? {}).length;
    const tail = [
      { label: c.payerId ? `Payer routing ready, CLAIM_PAYER_ID and ${routing} MCO payer ID${routing === 1 ? "" : "s"}` : "CLAIM_PAYER_ID set for payer routing", ok: Boolean(c.payerId), warn: !c.payerId },
      { label: c.submissionEnabled ? "Live transmission flag on" : "Needs live flag, CLAIMS_SUBMISSION_ENABLED is not 1", ok: c.submissionEnabled, warn: !c.submissionEnabled },
    ];
    const started = Date.now();
    let t: WaystarTransport | null = null;
    try {
      const run = async () => {
        t = await this.connect(c, { readyTimeout: timeoutMs, retries: 0 });
        const has = async (dir: string) => (t!.exists ? t!.exists(dir) : t!.list(dir).then(() => true, () => false));
        const [inbound, outbound] = await Promise.all([has(c.inboundDir), has(c.outboundDir)]);
        return { inbound, outbound };
      };
      const { inbound, outbound } = await withTimeout(run(), timeoutMs, () => { void (t as WaystarTransport | null)?.close(); });
      const latencyMs = Math.max(1, Date.now() - started);
      const checks: ProbeCheck[] = [
        { label: `SFTP sign-in accepted at ${c.host}:${c.port}`, ok: true },
        { label: inbound ? `Inbound folder /${c.inboundDir.replace(/^\/+/, "")} found` : `Inbound folder /${c.inboundDir.replace(/^\/+/, "")} not found`, ok: inbound },
        { label: outbound ? `Outbound folder /${c.outboundDir.replace(/^\/+/, "")} found` : `Outbound folder /${c.outboundDir.replace(/^\/+/, "")} not found`, ok: outbound },
        ...tail,
      ];
      const status = probeStatus(checks);
      const summary = status === "fail" ? `Signed in to Waystar ${c.environment}, but ${!inbound && !outbound ? "both folders are" : !inbound ? "the inbound folder is" : "the outbound folder is"} missing.`
        : !c.submissionEnabled ? `Signed in to Waystar ${c.environment} and found both folders. Live transmission is still off.`
        : `Signed in to Waystar ${c.environment} and found both folders.`;
      return { ok: status !== "fail", status, mode: "live", latencyMs, summary, checks };
    } catch (e) {
      const latencyMs = Math.max(1, Date.now() - started);
      const line = isTimeout(e) ? `Waystar did not answer within ${Math.round(timeoutMs / 1000)} seconds.` : `Waystar SFTP sign-in failed: ${plainError(e, "connection failed")}`;
      return { ok: false, status: "fail", mode: "live", latencyMs, summary: line, checks: [{ label: line.replace(/\.$/, ""), ok: false }, ...tail] };
    } finally {
      await (t as WaystarTransport | null)?.close().catch(() => undefined);
    }
  }

  async responses(seen: Set<string>): Promise<ResponseFile[]> {
    if (!this.health().ok) return [];
    const t = await this.connect(this.config);
    try {
      const names = (await t.list(this.config.outboundDir)).filter((n) => !seen.has(n)).sort().slice(0, MAX_FILES_PER_POLL);
      const out: ResponseFile[] = [];
      for (const name of names) out.push({ name, text: await t.get(join(this.config.outboundDir, name)) });
      return out;
    } finally {
      await t.close();
    }
  }
}

const env = (e: NodeJS.ProcessEnv, k: string) => e[k]?.trim() || "";

export function clearinghouseFromEnv(e: NodeJS.ProcessEnv = process.env): ClearinghouseAdapter {
  const fallback = e.NODE_ENV === "production" ? "waystar" : "mock";
  const which = (e.CLEARINGHOUSE_ADAPTER ?? fallback).toLowerCase();
  const environment = env(e, "WAYSTAR_ENVIRONMENT").toLowerCase();
  const base: ClearinghouseConfig = {
    submitterId: env(e, "WAYSTAR_SUBMITTER_ID"),
    receiverId: env(e, "WAYSTAR_RECEIVER_ID"),
    receiverName: "WAYSTAR",
    usage: environment === "production" ? "P" : "T",
    payerId: env(e, "CLAIM_PAYER_ID"),
    payerName: env(e, "CLAIM_PAYER_NAME") || "MINNESOTA DEPARTMENT OF HUMAN SERVICES",
    payerIds: Object.fromEntries(Object.keys(e).filter((k) => k.startsWith("WAYSTAR_PAYER_ID_") && env(e, k)).map((k) => [k, env(e, k)])),
  };
  if (which === "mock") {
    const mockIds = Object.fromEntries(MN_MCOS.map((m) => [m.waystarPayerIdEnv, `MOCK${m.waystarPayerIdEnv.replace("WAYSTAR_PAYER_ID_", "")}`]));
    return new MockClearinghouse({ ...base, submitterId: base.submitterId || "EVVORATEST", receiverId: base.receiverId || "MOCKCH", payerId: base.payerId || "MOCKPAYER", payerIds: { ...mockIds, ...base.payerIds } });
  }
  return new WaystarClearinghouse({
    ...base,
    environment: environment === "test" || environment === "production" ? environment : "off",
    host: env(e, "WAYSTAR_HOST") || null,
    port: env(e, "WAYSTAR_PORT") ? Number(env(e, "WAYSTAR_PORT")) : 22,
    inboundDir: env(e, "WAYSTAR_INBOUND_DIR") || "inbound",
    outboundDir: env(e, "WAYSTAR_OUTBOUND_DIR") || "outbound",
    username: env(e, "WAYSTAR_USERNAME") || null,
    secret: env(e, "WAYSTAR_SECRET") || null,
    submissionEnabled: e.CLAIMS_SUBMISSION_ENABLED === "1",
  });
}
