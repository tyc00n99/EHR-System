"use server";

import { requireAbility } from "@/lib/auth";
import type { ServiceKey } from "./sections";
import { serviceStatus, type ServiceStatus } from "./service-status";

export interface TestResult extends ServiceStatus { ok: boolean; latencyMs: number }

const KEYS: ServiceKey[] = ["waystar", "evv", "quickbooks", "sms"];

/**
 * The ribbon's Test (Dec 14, 2026): re-reads one service's configuration and readiness and times it.
 * Fails closed: an unknown key or any error answers "not ok" with a plain sentence, and nothing about
 * a credential or a client is logged or returned.
 */
export async function testIntegrationAction(key: ServiceKey): Promise<TestResult> {
  const user = await requireAbility("settings");
  const started = performance.now();
  if (!KEYS.includes(key)) return { key: "waystar", ok: false, latencyMs: 0, tone: "off", label: "Unknown", summary: "Unknown service.", checks: [] };
  try {
    const s = await serviceStatus(key, user.organizationId, user.id);
    return { ...s, ok: s.tone === "ok", latencyMs: Math.max(1, Math.round(performance.now() - started)) };
  } catch {
    console.error(`[settings] ${key} check failed`);
    return { key, ok: false, latencyMs: Math.round(performance.now() - started), tone: "warn", label: "Check failed", summary: "The check could not finish. Try again, or email support@evvorahealth.com.", checks: [] };
  }
}
