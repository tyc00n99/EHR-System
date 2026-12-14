import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { getTableName, type Table } from "drizzle-orm";
import { redirect } from "next/navigation";
import { Notice } from "@/components/kit";
import { getDb, schema } from "@/db";
import { getOrganization, listAudit, listDocumentTypes, listPeople, listRoleAbilities, listSitesWithPrograms, listStaff } from "@/db/queries";
import { getOvertimeRules, getPayRules, listPaySchedules } from "@/db/pay-queries";
import { getPayrollSettings, payrollConnectionCards } from "@/db/payroll-queries";
import { clearinghouseFromEnv, WaystarClearinghouse } from "@/billing/clearinghouse";
import { ensureBillingDefaults, routePayerId } from "@/billing/claims";
import { latestProfile, payerProfile } from "@/billing/profiles";
import { adapterFromEnv } from "@/evv/adapters";
import { getPolicy, getProfile, getRules, makeCtx } from "@/evv/context";
import { SUBMISSION } from "@/evv/labels";
import { listLiveInRelationships } from "@/evv/live-in";
import { recentSubmissions } from "@/evv/review";
import { requireUser } from "@/lib/auth";
import { CODE_ROTATION_DAYS } from "@/lib/client-code";
import { fmtDate, fmtDateTime, fullName, nowMs } from "@/lib/format";
import { currentPayPeriod } from "@/lib/pay-period";
import { OFFICE_POLICY } from "@/lib/session-policy";
import { signingCodeMessage, smsConfigured, twilioBaaSigned } from "@/lib/sms";
import { DocumentTypesEditor } from "./document-types";
import { OrgForm } from "./org-form";
import { OvertimeForm, PayScheduleEditor } from "./pay-settings";
import { AuditPane, type AuditRow } from "./panes/audit-pane";
import { EvvPane } from "./panes/evv-pane";
import { QuickBooksPane } from "./panes/quickbooks-pane";
import { ServicesPane } from "./panes/services-pane";
import { SitesPane } from "./panes/sites-pane";
import { SmsPane } from "./panes/sms-pane";
import { WaystarPane } from "./panes/waystar-pane";
import { RolesEditor } from "./roles-editor";
import { allowedSections, SECTION_KEYS, type SectionKey, type ServiceKey } from "./sections";
import { serviceStatus, type ServiceStatus } from "./service-status";
import { SettingsShell } from "./settings-shell";
import { SubscriptionCard } from "./subscription-card";

export const metadata = { title: "Settings" };

/** The tables each section writes, for its single "Last updated" line (read from the audit log). */
const TABLES: Record<SectionKey, Table[]> = {
  organization: [schema.organizations],
  roles: [schema.roleAbilities],
  documents: [schema.documentTypes],
  pay: [schema.paySchedules, schema.organizations],
  evv: [schema.evvProviderProfiles, schema.evvPolicies, schema.evvServiceRules, schema.evvPayers, schema.evvProviderIdentifiers, schema.evvLiveInRelationships],
  waystar: [schema.billingProviders, schema.payers],
  quickbooks: [schema.payrollConnections, schema.organizations],
  sms: [schema.people],
  sites: [schema.sites, schema.programs],
  services: [],
  audit: [],
};

async function lastUpdated(section: SectionKey, orgId: string): Promise<string | null> {
  if (!TABLES[section].length || section === "sms") return null;
  const db = await getDb();
  const a = schema.auditLog;
  const [row] = await db.select({ at: a.at, actor: a.actorUserId }).from(a)
    .where(and(eq(a.organizationId, orgId), inArray(a.tableName, TABLES[section].map((t) => getTableName(t))), inArray(a.action, ["insert", "update", "delete"])))
    .orderBy(desc(a.at)).limit(1);
  if (!row) return null;
  let who = "";
  if (row.actor) {
    const [u] = await db.select({ first: schema.staff.firstName, last: schema.staff.lastName, email: schema.users.email }).from(schema.users).leftJoin(schema.staff, eq(schema.staff.id, schema.users.staffId)).where(eq(schema.users.id, row.actor)).limit(1);
    who = u ? (u.first ? `${u.first} ${u.last ?? ""}`.trim() : u.email.split("@")[0]) : "";
  }
  return `Last updated ${fmtDate(row.at)}${who ? ` by ${who}` : ""}`;
}

const profileOrNull = (key: string, version: string) => { try { return payerProfile(key, version); } catch { return null; } };

export default async function SettingsPage({ searchParams }: PageProps<"/settings">) {
  const user = await requireUser();
  // Settings opens with the Settings ability; a login with only Sites & programs (supervisors by default)
  // gets just the Sites & programs and 245D services sections.
  const allowed = allowedSections(user.abilities);
  if (!allowed.length) redirect("/?denied=1");
  const full = user.abilities.includes("settings");
  const sp = await searchParams;
  const raw = typeof sp.tab === "string" ? sp.tab : "";
  // The old Integrations tab held the HHAeXchange connection; Waystar now has its own section.
  if (raw === "integrations" && full) redirect("/settings?tab=evv");
  if (raw && (SECTION_KEYS as string[]).includes(raw) && !allowed.includes(raw as SectionKey)) redirect(full ? "/settings" : "/?denied=1");
  const tab: SectionKey = allowed.includes(raw as SectionKey) ? (raw as SectionKey) : allowed[0];
  const orgId = user.organizationId;
  const keys: ServiceKey[] = ["waystar", "evv", "quickbooks", "sms"];
  const [org, statusList, updated] = await Promise.all([
    getOrganization(),
    full ? Promise.all(keys.map((k) => serviceStatus(k, orgId, user.id))) : Promise.resolve(null),
    lastUpdated(tab, orgId),
  ]);
  const statuses = statusList ? Object.fromEntries(statusList.map((s) => [s.key, s])) as Record<ServiceKey, ServiceStatus> : null;
  const userName = user.staffName ?? user.email.split("@")[0];

  return (
    <SettingsShell current={tab} allowed={allowed} org={{ name: org.name, license: org.licenseNumber ?? null, userName }} statuses={statuses} lastUpdated={updated}>
      {tab === "organization" && (
        <>
          <OrgForm org={org} sessionHours={OFFICE_POLICY.absoluteMs / 3_600_000} />
          {user.role === "admin" && <div className="pt-7"><SubscriptionCard organizationId={orgId} /></div>}
        </>
      )}
      {tab === "roles" && <RolesEditor overrides={await listRoleAbilities()} />}
      {tab === "documents" && <DocumentTypesEditor types={await listDocumentTypes()} />}
      {tab === "sites" && <SitesPane sites={await listSitesWithPrograms()} clients={await siteClients()} />}
      {tab === "services" && <ServicesPane offered={await offeredServices()} orgName={org.name} />}
      {tab === "pay" && <PayPane />}
      {tab === "audit" && <AuditPane rows={await auditRows()} now={nowMs()} />}
      {statuses && tab === "evv" && <EvvSection status={statuses.evv} orgId={orgId} userId={user.id} />}
      {statuses && tab === "waystar" && <WaystarSection status={statuses.waystar} orgId={orgId} userId={user.id} />}
      {statuses && tab === "quickbooks" && (
        <>
          {sp.payrollConnected && (sp.payrollConnected === "quickbooks" || sp.payrollConnected === "gusto") && <div className="pt-5"><Notice tone="ok">{sp.payrollConnected === "quickbooks" ? "QuickBooks Online" : "Gusto"} is connected.</Notice></div>}
          {typeof sp.payrollError === "string" && <div className="pt-5"><Notice tone="warn">{sp.payrollError.slice(0, 160)}</Notice></div>}
          <QuickBooksSection status={statuses.quickbooks} canViewPay={user.abilities.includes("view_pay")} />
        </>
      )}
      {statuses && tab === "sms" && <SmsSection status={statuses.sms} orgName={org.name} />}
    </SettingsShell>
  );
}

/** Active clients per site, by first name: a client reaches a site through an active authorization written against one of its programs. */
async function siteClients(): Promise<Record<string, string[]>> {
  const db = await getDb();
  const rows = await db.selectDistinct({ siteId: schema.programs.siteId, personId: schema.people.id, first: schema.people.firstName, preferred: schema.people.preferredName })
    .from(schema.serviceAgreements)
    .innerJoin(schema.programs, eq(schema.programs.id, schema.serviceAgreements.programId))
    .innerJoin(schema.people, eq(schema.people.id, schema.serviceAgreements.personId))
    .where(and(eq(schema.serviceAgreements.status, "active"), isNull(schema.serviceAgreements.archivedAt), eq(schema.people.status, "active")));
  const out: Record<string, string[]> = {};
  for (const r of rows) (out[r.siteId] ??= []).push(r.preferred || r.first);
  for (const k of Object.keys(out)) out[k].sort((a, b) => a.localeCompare(b));
  return out;
}

/** Service types with at least one active program at any of the agency's sites. */
async function offeredServices(): Promise<string[]> {
  const db = await getDb();
  const rows = await db.selectDistinct({ id: schema.programs.serviceTypeId }).from(schema.programs).where(eq(schema.programs.active, true));
  return rows.map((r) => r.id);
}

/** The newest 300 audit entries, reduced to what the log shows: never a before or after value, only changed field names. */
async function auditRows(): Promise<AuditRow[]> {
  const rows = await listAudit(300);
  return rows.map(({ entry: a, actorEmail }) => {
    const before = (a.before ?? {}) as Record<string, unknown>;
    const after = (a.after ?? {}) as Record<string, unknown>;
    const changed = a.action === "update" ? Object.keys(after).filter((k) => k !== "updatedAt" && JSON.stringify(before[k]) !== JSON.stringify(after[k])) : [];
    return { id: String(a.id), at: a.at.toISOString(), when: fmtDateTime(a.at), actor: actorEmail ?? null, action: a.action, table: a.tableName, record: a.recordId?.slice(0, 8) ?? "", changed: changed.join(", ") };
  });
}

async function PayPane() {
  const [rules, schedules, overtime] = await Promise.all([getPayRules(), listPaySchedules(), getOvertimeRules()]);
  const current = currentPayPeriod(rules);
  return (
    <>
      <PayScheduleEditor schedules={schedules.map((s) => ({ id: s.id, effectiveFrom: s.effectiveFrom, frequency: s.frequency, anchorDate: s.anchorDate }))} currentLabel={current.label} />
      <OvertimeForm rules={overtime} />
    </>
  );
}

async function EvvSection({ status, orgId, userId }: { status: ServiceStatus; orgId: string; userId: string }) {
  const db = await getDb();
  const ctx = makeCtx(db, orgId, userId);
  const adapter = adapterFromEnv();
  const [health, { profile, identifiers }, policy, rules, liveIns, payers, people, staff, syncs, submissions] = await Promise.all([
    adapter.health(), getProfile(ctx), getPolicy(ctx, "MN"), getRules(ctx), listLiveInRelationships(ctx),
    db.select().from(schema.evvPayers).where(eq(schema.evvPayers.organizationId, orgId)),
    listPeople(), listStaff(),
    db.select().from(schema.evvCaregiverSyncs).where(eq(schema.evvCaregiverSyncs.organizationId, orgId)),
    recentSubmissions(ctx),
  ]);
  const readiness: string[] = [];
  if (!profile.medicaidProviderId) readiness.push("Minnesota Medicaid provider ID is not entered.");
  if (!identifiers.length) readiness.push("No NPI or UMPI recorded.");
  if (!profile.federalTaxId) readiness.push("Federal tax ID is not entered.");
  if (profile.officeQualifier !== "FederalTaxID" && !profile.officeIdentifier) readiness.push(`Office ${profile.officeQualifier} is not entered.`);
  const active = payers.filter((p) => p.active);
  if (!active.length) readiness.push("No active payer.");
  for (const p of active) if (!p.externalPayerId) readiness.push(`Payer ${p.name} has no HHAeXchange payer ID.`);
  if (profile.evvSystem === "hhax_direct") readiness.push("EVV system is set to HHAeXchange directly, so EVVora will not send visits.");
  return (
    <EvvPane status={status} adapterKey={adapter.key} environment={health.environment} submissionEnabled={health.submissionEnabled}
      profile={profile} identifiers={identifiers} payers={payers} policy={policy} rules={rules} liveIns={liveIns}
      people={people.map((p) => ({ id: p.id, name: fullName(p) }))} staff={staff.map((s) => ({ id: s.id, name: `${s.firstName} ${s.lastName}` }))}
      syncs={syncs.map((s) => ({ staffId: s.staffId, status: s.status, message: s.message, syncedAt: s.syncedAt }))}
      submissions={submissions.map((s) => ({ id: s.id, evvVisitId: s.evvVisitId, visitVersion: s.visitVersion, operation: s.operation, status: s.status, statusLabel: SUBMISSION[s.status]?.label ?? s.status, attemptCount: s.attemptCount, updatedAt: s.updatedAt, rejectionMessage: s.rejectionMessage }))}
      readiness={readiness}
      sms={{ ready: smsConfigured(), reason: process.env.TWILIO_ACCOUNT_SID && !twilioBaaSigned() ? "Texting is off until a Business Associate Agreement with Twilio is signed (TWILIO_BAA_SIGNED=1)." : "Texting is off. An admin can turn it on by adding the Twilio settings to the app's environment." }} />
  );
}

/** A plan whose Minnesota contract has ended (UCare after 09/30/2026) is not offered for new billing. */
const ended = (profileKey: string) => { const last = latestProfile(profileKey)?.lastDateOfService; return Boolean(last && last < new Date().toISOString().slice(0, 10)); };

async function WaystarSection({ status, orgId, userId }: { status: ServiceStatus; orgId: string; userId: string }) {
  const db = await getDb();
  const { provider } = await ensureBillingDefaults(db, orgId, { userId });
  const [all, [org]] = await Promise.all([
    db.select().from(schema.payers).where(eq(schema.payers.organizationId, orgId)),
    db.select({ mcoEwBilling: schema.organizations.mcoEwBilling }).from(schema.organizations).where(eq(schema.organizations.id, orgId)),
  ]);
  const rows = all.filter((p) => p.active);
  const mco = { on: Boolean(org?.mcoEwBilling), plans: all.filter((p) => p.kind === "mco" && (p.active || !ended(p.profileKey))).map((p) => ({ id: p.id, name: p.name, active: p.active })).sort((a, b) => a.name.localeCompare(b.name)) };
  const ch = clearinghouseFromEnv();
  const live = ch instanceof WaystarClearinghouse ? ch.config : null;
  const env = {
    mock: !live, environment: live ? live.environment : "mock",
    host: live?.host ?? null, port: live ? live.port : null, inboundDir: live?.inboundDir ?? null, outboundDir: live?.outboundDir ?? null,
    submitterId: ch.config.submitterId, receiverId: ch.config.receiverId,
    submissionEnabled: live?.submissionEnabled ?? false, credentialsSet: Boolean(live?.username && live?.secret),
  };
  const ORDER = ["mhcp-ffs", "mn-dhs"];
  const payers = rows.map((p) => {
    const prof = profileOrNull(p.profileKey, p.profileVersion);
    return { id: p.id, name: p.name, kind: p.kind, rowPayerId: p.clearinghousePayerId, routed: prof ? routePayerId(p.clearinghousePayerId, prof, ch.config) : "", verified: Boolean(prof?.verified), profileFound: Boolean(prof) };
  }).sort((a, b) => (ORDER.includes(rows.find((r) => r.id === b.id)!.key) ? 1 : 0) - (ORDER.includes(rows.find((r) => r.id === a.id)!.key) ? 1 : 0) || a.name.localeCompare(b.name));
  return <WaystarPane status={status} env={env} payers={payers} mco={mco}
    provider={{ legalName: provider.legalName, npi: provider.npi, taxonomy: provider.taxonomy, payToAddress1: provider.payToAddress1, payToCity: provider.payToCity, payToState: provider.payToState, payToZip: provider.payToZip }} />;
}

async function QuickBooksSection({ status, canViewPay }: { status: ServiceStatus; canViewPay: boolean }) {
  const [settings, overtime, rules, cards] = await Promise.all([getPayrollSettings(), getOvertimeRules(), getPayRules(), canViewPay ? payrollConnectionCards() : Promise.resolve(null)]);
  const period = currentPayPeriod(rules);
  return <QuickBooksPane status={status} settings={settings} overtime={overtime} period={{ start: period.startDate, label: period.label }} cards={cards} canViewPay={canViewPay} />;
}

async function SmsSection({ status, orgName }: { status: ServiceStatus; orgName: string }) {
  const people = await listPeople();
  const clients = people.filter((p) => p.status === "active").map((p) => ({ id: p.id, name: fullName(p), hasMobile: Boolean(p.phone), consent: Boolean(p.smsConsent) })).sort((a, b) => a.name.localeCompare(b.name));
  return <SmsPane status={status} preview={signingCodeMessage(orgName, "Jordan", "123456")} rotationDays={CODE_ROTATION_DAYS}
    baaSigned={twilioBaaSigned()} keysSet={Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM)} clients={clients} />;
}
