"use server";

import { clearinghouseFromEnv } from "@/billing/clearinghouse";
import { adapterFromEnv } from "@/evv/adapters";
import { requireAbility } from "@/lib/auth";
import { probeStatus, type ProbeCheck, type ProbeMode, type ProbeResult, type ProbeStatus } from "@/lib/integration-probe";
import { probeSms } from "@/lib/sms";
import type { Health, ServiceKey } from "./sections";
import { serviceStatus, type ServiceStatus } from "./service-status";

export interface TestResult extends ServiceStatus { ok: boolean; status: ProbeStatus; mode: ProbeMode; latencyMs: number | null }

const KEYS: ServiceKey[] = ["waystar", "evv", "quickbooks", "sms"];
const COOLDOWN_MS = 3_000;
/** Per user and service: a second click inside three seconds gets the last answer, not a new probe. */
const recent = new Map<string, { at: number; result: TestResult }>();

/**
 * Settings' Test, Retest and Test connection (Dec 14, 2026). Waystar signs in over SFTP and checks its
 * folders, HHAeXchange runs one OAuth2 token handshake, Twilio reads its account record; QuickBooks
 * stays a local check. Every probe is read-only and capped at eight seconds. The page itself never
 * calls this: its first render reads configuration only. Nothing about a credential or a client is
 * logged or returned, and any error answers "not ok" with one plain sentence.
 */
export async function testIntegrationAction(key: ServiceKey): Promise<TestResult> {
  const user = await requireAbility("settings");
  if (!KEYS.includes(key)) return unknown();
  return runOne(key, user.organizationId, user.id);
}

/** Test all: the four checks at once on the server, so a slow endpoint never holds up the others. */
export async function testAllIntegrationsAction(): Promise<Record<ServiceKey, TestResult>> {
  const user = await requireAbility("settings");
  const settled = await Promise.allSettled(KEYS.map((k) => runOne(k, user.organizationId, user.id)));
  return Object.fromEntries(settled.map((s, i) => [KEYS[i], s.status === "fulfilled" ? s.value : failed(KEYS[i])])) as Record<ServiceKey, TestResult>;
}

async function runOne(key: ServiceKey, orgId: string, userId: string): Promise<TestResult> {
  const slot = `${userId}:${key}`;
  const now = Date.now();
  const last = recent.get(slot);
  if (last && now - last.at < COOLDOWN_MS) return last.result;
  let result: TestResult;
  try {
    const local = await serviceStatus(key, orgId, userId);
    if (key === "waystar") result = await waystar(local);
    else if (key === "evv") result = await evv(local);
    else if (key === "sms") result = await sms(local);
    else result = quickbooks(local);
  } catch {
    console.error(`[settings] ${key} check failed`);
    result = failed(key);
  }
  recent.set(slot, { at: Date.now(), result });
  if (recent.size > 500) for (const [k, v] of recent) if (now - v.at > 60_000) recent.delete(k);
  return result;
}

const TONE: Record<ProbeStatus, Health> = { ok: "ok", warn: "warn", fail: "warn" };

/** Joins a probe with the local status. Mock and local results keep the local label; live ones say what happened. */
function merge(local: ServiceStatus, probe: ProbeResult, extra: ProbeCheck[], okLabel: string): TestResult {
  if (probe.mode === "mock") return { ...local, ok: true, status: "ok", mode: "mock", latencyMs: null, label: "Mock", summary: probe.summary };
  const checks = [...probe.checks, ...extra];
  if (probe.mode === "local") return { ...local, ok: false, status: "fail", mode: "local", latencyMs: null, summary: probe.summary, checks };
  const status = probe.status === "fail" ? "fail" : probeStatus(checks);
  const flagOff = checks.some((c) => c.warn && !c.ok && /live flag/i.test(c.label));
  const label = status === "fail" ? "Failed" : status === "ok" ? okLabel : flagOff ? "Needs live flag" : "Needs setup";
  return { key: local.key, ok: status !== "fail", status, mode: "live", latencyMs: probe.latencyMs, tone: TONE[status], label, summary: probe.summary, checks };
}

async function waystar(local: ServiceStatus): Promise<TestResult> {
  const ch = clearinghouseFromEnv();
  const probe = await ch.probe();
  const routed = local.checks.filter((c) => /payers? routed/.test(c.label)).map((c) => ({ ...c, warn: !c.ok }));
  const env = "environment" in ch.config ? (ch.config as { environment: string }).environment : "test";
  return merge(local, probe, routed, env === "production" ? "Production" : "Test");
}

async function evv(local: ServiceStatus): Promise<TestResult> {
  const adapter = adapterFromEnv();
  const probe = await adapter.probe();
  const enrollment = local.checks.filter((c) => !/credentials configured|Submission flag/i.test(c.label)).map((c) => ({ ...c, warn: !c.ok }));
  return merge(local, probe, enrollment, adapter.environment === "production" ? "Production" : "Sandbox");
}

async function sms(local: ServiceStatus): Promise<TestResult> {
  const probe = await probeSms();
  const consent = local.checks.filter((c) => /consented/.test(c.label)).map((c) => ({ ...c, warn: !c.ok }));
  return merge(local, probe, consent, "Active");
}

/** QuickBooks is never called from here: hours push from Reports, Payroll, and this only reads our own rows. */
function quickbooks(local: ServiceStatus): TestResult {
  const ready = local.checks.every((c) => c.ok || /QuickBooks Online connected/.test(c.label));
  return { ...local, ok: ready, status: ready ? "ok" : "warn", mode: "local", latencyMs: null, summary: ready ? "Local export ready, no remote QuickBooks API call." : "Local export not ready yet, no remote QuickBooks API call.", checks: local.checks };
}

function failed(key: ServiceKey): TestResult {
  return { key, ok: false, status: "fail", mode: "local", latencyMs: null, tone: "warn", label: "Check failed", summary: "The check could not finish. Try again, or email support@evvorahealth.com.", checks: [] };
}

function unknown(): TestResult {
  return { key: "waystar", ok: false, status: "fail", mode: "local", latencyMs: null, tone: "off", label: "Unknown", summary: "Unknown service.", checks: [] };
}
