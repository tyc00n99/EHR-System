import "server-only";
import { isTimeout, plainError, PROBE_TIMEOUT_MS, probeStatus, type ProbeCheck, type ProbeResult } from "./integration-probe";

/**
 * Text messages, currently through Twilio. Unconfigured, every send is a no-op that reports why,
 * so the app works without an account and nothing silently pretends a message went out.
 *
 * Set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_FROM to turn it on. A text carries a
 * client's first name and signing code, which is PHI, so texting also stays off until
 * TWILIO_BAA_SIGNED=1 says a Business Associate Agreement with Twilio is in place (Dec 13, 2026).
 */

export interface SmsResult {
  sent: boolean;
  /** Provider message id when sent, so it can be recorded in the audit log. */
  id?: string;
  reason?: string;
}

export function smsConfigured(): boolean {
  return twilioBaaSigned() && Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM);
}

/** Texting carries PHI; it needs a signed BAA with Twilio, recorded as TWILIO_BAA_SIGNED=1. */
export function twilioBaaSigned(): boolean {
  return process.env.TWILIO_BAA_SIGNED === "1";
}

/** Digits only, with a leading +1 for the ten-digit US numbers this app collects. */
export function toE164(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const d = raw.replace(/\D/g, "");
  if (d.length === 10) return `+1${d}`;
  if (d.length === 11 && d.startsWith("1")) return `+${d}`;
  if (raw.trim().startsWith("+") && d.length >= 8) return `+${d}`;
  return null;
}

export async function sendSms(to: string, body: string): Promise<SmsResult> {
  const number = toE164(to);
  if (!number) return { sent: false, reason: "The phone number is not a number we can text." };
  if (!smsConfigured()) {
    return { sent: false, reason: process.env.TWILIO_ACCOUNT_SID && !twilioBaaSigned()
      ? "Texting is off until a Business Associate Agreement with Twilio is signed (TWILIO_BAA_SIGNED=1)."
      : "Texting is off. An admin can turn it on by adding the Twilio settings to the app's environment." };
  }

  const sid = process.env.TWILIO_ACCOUNT_SID!;
  const auth = Buffer.from(`${sid}:${process.env.TWILIO_AUTH_TOKEN!}`).toString("base64");
  try {
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: "POST",
      headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ To: number, From: process.env.TWILIO_FROM!, Body: body }),
    });
    const json = (await res.json()) as { sid?: string; message?: string };
    if (!res.ok) return { sent: false, reason: json.message ?? `Twilio returned ${res.status}.` };
    return { sent: true, id: json.sid };
  } catch (e) {
    return { sent: false, reason: e instanceof Error ? e.message : "The message could not be sent." };
  }
}

export type SmsProbeResult = ProbeResult & { maskedSid: string | null; accountStatus: string | null };

/** "AC12…cdef": enough to tell accounts apart, never the whole SID. */
export function maskSid(sid: string): string {
  return sid.length <= 8 ? `${sid.slice(0, 2)}…` : `${sid.slice(0, 4)}…${sid.slice(-4)}`;
}

/** A sender Twilio can text from: an E.164 number or a Messaging Service SID. */
export function validSender(from: string): boolean {
  const f = from.trim();
  if (/^MG[0-9a-f]{32}$/i.test(f)) return true;
  return /^\+?[\d\s().-]+$/.test(f) && toE164(f) !== null;
}

/**
 * Settings' connection test (Dec 14, 2026): one read-only GET of the Twilio account record. It never
 * sends a message, and neither the auth token nor the full account SID appears in the result.
 */
export async function probeSms(fetcher: typeof fetch = fetch, env: NodeJS.ProcessEnv = process.env): Promise<SmsProbeResult> {
  const sid = env.TWILIO_ACCOUNT_SID?.trim() ?? "";
  const token = env.TWILIO_AUTH_TOKEN?.trim() ?? "";
  const from = env.TWILIO_FROM?.trim() ?? "";
  const missing = [!sid && "TWILIO_ACCOUNT_SID", !token && "TWILIO_AUTH_TOKEN", !from && "TWILIO_FROM", env.TWILIO_BAA_SIGNED !== "1" && "TWILIO_BAA_SIGNED=1"].filter(Boolean) as string[];
  if (missing.length) {
    return { ok: false, status: "fail", mode: "local", latencyMs: null, maskedSid: sid ? maskSid(sid) : null, accountStatus: null, summary: `No Twilio request made. Missing ${missing.join(", ")}.`, checks: missing.map((m) => ({ label: `${m} set`, ok: false })) };
  }
  const masked = maskSid(sid);
  const sender: ProbeCheck = { label: validSender(from) ? "Sender number or Messaging Service valid" : "TWILIO_FROM is not an E.164 number or MG service SID", ok: validSender(from) };
  const started = Date.now();
  try {
    const res = await fetcher(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}.json`, {
      method: "GET",
      headers: { Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString("base64")}`, accept: "application/json" },
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    const latencyMs = Math.max(1, Date.now() - started);
    if (res.status === 401 || res.status === 403) {
      const line = `Twilio rejected the account credentials, HTTP ${res.status}.`;
      return { ok: false, status: "fail", mode: "live", latencyMs, maskedSid: masked, accountStatus: null, summary: line, checks: [{ label: line.replace(/\.$/, ""), ok: false }, sender] };
    }
    if (!res.ok) {
      const line = `Twilio answered HTTP ${res.status}.`;
      return { ok: false, status: "fail", mode: "live", latencyMs, maskedSid: masked, accountStatus: null, summary: line, checks: [{ label: line.replace(/\.$/, ""), ok: false }, sender] };
    }
    const json = (await res.json().catch(() => null)) as { status?: unknown } | null;
    const accountStatus = typeof json?.status === "string" ? json.status.slice(0, 20) : "unknown";
    const active = accountStatus === "active";
    const checks: ProbeCheck[] = [{ label: `Account ${masked} signed in`, ok: true }, { label: active ? "Account status active" : `Account status ${accountStatus}`, ok: active }, sender];
    const status = probeStatus(checks);
    const summary = !active ? `Twilio account ${masked} is ${accountStatus}, so texts cannot go out.` : !sender.ok ? `Twilio account ${masked} is active, but the sender is not valid.` : `Twilio account ${masked} is active.`;
    return { ok: status !== "fail", status, mode: "live", latencyMs, maskedSid: masked, accountStatus, summary, checks };
  } catch (e) {
    const line = isTimeout(e) ? "Twilio did not answer within 8 seconds." : `Could not reach Twilio: ${plainError(e, "network error")}`;
    return { ok: false, status: "fail", mode: "live", latencyMs: Math.max(1, Date.now() - started), maskedSid: masked, accountStatus: null, summary: line, checks: [{ label: line.replace(/\.$/, ""), ok: false }, sender] };
  }
}

/** The only message this app sends. Kept here so the wording is reviewed in one place. */
export function signingCodeMessage(org: string, firstName: string, code: string): string {
  return `${firstName}, your ${org} signing code is ${code}. Enter it on your caregiver's phone to sign each visit note. Do not share it with anyone, including staff.`;
}
