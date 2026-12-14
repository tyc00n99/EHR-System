import "server-only";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { clearinghouseFromEnv, WaystarClearinghouse } from "@/billing/clearinghouse";
import { payerProfile } from "@/billing/profiles";
import { routePayerId } from "@/billing/claims";
import { getOrganization } from "@/db/queries";
import { getPayRules } from "@/db/pay-queries";
import { payrollConnectionCards } from "@/db/payroll-queries";
import { adapterFromEnv } from "@/evv/adapters";
import { getProfile, makeCtx } from "@/evv/context";
import { currentPayPeriod } from "@/lib/pay-period";
import { smsConfigured, twilioBaaSigned } from "@/lib/sms";
import type { ProbeCheck } from "@/lib/integration-probe";
import type { Health, ServiceKey } from "./sections";

/**
 * What each connected service looks like right now (Dec 14, 2026): one tone, a short label for the
 * ribbon cell, a one-line summary for the popover, and the checks behind it. Reads configuration and
 * the agency's own rows only: no credential, token or client detail is ever put in the result, and
 * nothing is sent anywhere.
 */
export interface ServiceStatus { key: ServiceKey; tone: Health; label: string; summary: string; checks: ProbeCheck[] }

export async function serviceStatus(key: ServiceKey, orgId: string, userId: string): Promise<ServiceStatus> {
  if (key === "waystar") return waystar(orgId);
  if (key === "evv") return evv(orgId, userId);
  if (key === "quickbooks") return quickbooks();
  return sms(orgId);
}

const profileOrNull = (key: string, version: string) => { try { return payerProfile(key, version); } catch { return null; } };

async function waystar(orgId: string): Promise<ServiceStatus> {
  const ch = clearinghouseFromEnv();
  const db = await getDb();
  const rows = await db.select().from(schema.payers).where(and(eq(schema.payers.organizationId, orgId), eq(schema.payers.active, true)));
  const cfg = ch.config;
  const unrouted = rows.filter((p) => { const prof = profileOrNull(p.profileKey, p.profileVersion); return !prof || !routePayerId(p.clearinghousePayerId, prof, cfg); });
  if (!(ch instanceof WaystarClearinghouse)) {
    return { key: "waystar", tone: "warn", label: "Mock", summary: "Mock clearinghouse: claims are built but nothing leaves the server.", checks: [{ label: "Live Waystar adapter selected", ok: false }, { label: `${rows.length - unrouted.length} of ${rows.length} payers routed`, ok: unrouted.length === 0 }] };
  }
  const h = ch.health();
  const c = ch.config;
  const checks = [
    { label: c.host ? `SFTP host ${c.host}:${c.port}` : "SFTP host set", ok: Boolean(c.host) },
    { label: `Folders /${c.inboundDir.replace(/^\/+/, "")} and /${c.outboundDir.replace(/^\/+/, "")}`, ok: Boolean(c.inboundDir && c.outboundDir) },
    { label: "Username and secret set", ok: Boolean(c.username && c.secret) },
    { label: c.submitterId ? `Submitter ID ${c.submitterId}` : "Submitter ID set", ok: Boolean(c.submitterId) },
    { label: "Live transmission switched on", ok: c.submissionEnabled },
    { label: `${rows.length - unrouted.length} of ${rows.length} payers routed`, ok: unrouted.length === 0 },
  ];
  if (c.environment === "off" && !c.host) return { key: "waystar", tone: "off", label: "Not set up", summary: "Waystar SFTP is not configured yet, so claims download as 837P files.", checks };
  if (!h.ok) return { key: "waystar", tone: "warn", label: "Needs setup", summary: `${h.problems[0] ?? "A setting is missing"}${h.problems.length > 1 ? `, plus ${h.problems.length - 1} more` : ""}.`, checks };
  if (unrouted.length) return { key: "waystar", tone: "warn", label: "Payer gaps", summary: `SFTP settings complete, ${unrouted.length} payer routing gap${unrouted.length === 1 ? "" : "s"} block automatic submission.`, checks };
  return { key: "waystar", tone: "ok", label: c.environment === "production" ? "Production" : "Test", summary: `SFTP settings complete for ${c.environment}, every active payer routed.`, checks };
}

async function evv(orgId: string, userId: string): Promise<ServiceStatus> {
  const adapter = adapterFromEnv();
  const db = await getDb();
  const ctx = makeCtx(db, orgId, userId);
  const [health, { profile, identifiers }, payers] = await Promise.all([adapter.health(), getProfile(ctx), db.select().from(schema.evvPayers).where(eq(schema.evvPayers.organizationId, orgId))]);
  const activePayers = payers.filter((p) => p.active);
  const checks = [
    { label: "MN Medicaid provider ID entered", ok: Boolean(profile.medicaidProviderId) },
    { label: "Federal tax ID entered", ok: Boolean(profile.federalTaxId) },
    { label: `${identifiers.filter((i) => i.active).length} active NPI or UMPI`, ok: identifiers.some((i) => i.active) },
    { label: `${activePayers.length} active payer${activePayers.length === 1 ? "" : "s"}`, ok: activePayers.length > 0 },
    { label: "Aggregator credentials configured", ok: health.configured },
    { label: "Submission flag on", ok: health.submissionEnabled },
  ];
  const gaps = checks.filter((c) => !c.ok).length;
  if (adapter.key === "mock") return { key: "evv", tone: "warn", label: "Mock", summary: "Mock aggregator: visits are queued and checked, nothing is sent to HHAeXchange.", checks };
  if (!health.configured) return { key: "evv", tone: "off", label: "Not set up", summary: health.problems[0] ?? "HHAeXchange credentials are not set.", checks };
  if (!health.ok || gaps) return { key: "evv", tone: "warn", label: "Needs setup", summary: health.problems[0] ?? `${gaps} enrollment item${gaps === 1 ? "" : "s"} still missing.`, checks };
  return { key: "evv", tone: "ok", label: health.environment === "production" ? "Production" : "Sandbox", summary: `HHAeXchange ${health.environment} configured, enrollment complete.`, checks };
}

async function quickbooks(): Promise<ServiceStatus> {
  const db = await getDb();
  const [cards, org, rules, team] = await Promise.all([payrollConnectionCards(), getOrganization(), getPayRules(), db.select({ id: schema.staff.id }).from(schema.staff).where(eq(schema.staff.active, true))]);
  const qb = cards.find((c) => c.provider === "quickbooks")!;
  const period = currentPayPeriod(rules);
  const checks = [
    { label: `${team.length} active staff record${team.length === 1 ? "" : "s"}`, ok: team.length > 0 },
    { label: `Pay period ${period.label}`, ok: true },
    { label: "Payroll CSV export ready", ok: true },
    { label: qb.status === "connected" ? `Connected${qb.companyName ? ` to ${qb.companyName}` : ""}` : "QuickBooks Online connected", ok: qb.status === "connected" },
  ];
  if (qb.status === "connected") return { key: "quickbooks", tone: "ok", label: "Connected", summary: `Connected${qb.roster ? `, ${qb.roster.matched} of ${qb.roster.total} caregivers matched` : ""}. Hours push from Reports, Payroll.`, checks };
  if (qb.status === "needs_reauth") return { key: "quickbooks", tone: "warn", label: "Reconnect", summary: "The QuickBooks connection expired or was revoked. Connect it again to push hours.", checks };
  return { key: "quickbooks", tone: "off", label: "CSV", summary: `Not connected. Payroll exports as ${org.payrollProvider === "quickbooks" ? "a QuickBooks" : "a"} CSV each period.`, checks };
}

async function sms(orgId: string): Promise<ServiceStatus> {
  const db = await getDb();
  const rows = await db.select({ consent: schema.people.smsConsent, phone: schema.people.phone }).from(schema.people).where(and(eq(schema.people.organizationId, orgId), eq(schema.people.status, "active")));
  const consented = rows.filter((r) => r.consent).length;
  const keys = Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM);
  const checks = [
    { label: "Twilio account, token and sender set", ok: keys },
    { label: "Business Associate Agreement recorded", ok: twilioBaaSigned() },
    { label: `${consented} of ${rows.length} active clients consented`, ok: consented > 0 },
  ];
  if (smsConfigured()) return { key: "sms", tone: "ok", label: "Connected", summary: `Twilio configured, ${consented} active client${consented === 1 ? "" : "s"} consented to texts.`, checks };
  if (keys) return { key: "sms", tone: "warn", label: "BAA needed", summary: "Twilio keys are set, but texting stays off until the BAA is recorded.", checks };
  return { key: "sms", tone: "off", label: "Off", summary: "Texting is off. Codes are read out from the review queue instead.", checks };
}
