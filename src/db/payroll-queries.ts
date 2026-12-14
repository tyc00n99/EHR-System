import "server-only";
import { and, asc, desc, eq, gte, inArray, lte, ne } from "drizzle-orm";
import { getDb, schema } from "./index";
import { getOrganization } from "./queries";
import { getOvertimeRules } from "./pay-queries";
import { aggregatePayroll, asProvider, pushableLines, type PayrollStaffInput, type PayrollProvider } from "@/lib/payroll-export";
import { workweekStart, type PayNote } from "@/lib/pay";
import { currentPayPeriod, shiftPayPeriod, type PayPeriod, type PayRule } from "@/lib/pay-period";
import { fromLocalInput } from "@/lib/format";
import { buildPayrollDirectory, type PayrollDirectoryRow } from "@/lib/payroll-directory";
import type { BatchInfo, PushRecord } from "@/lib/payroll-register";
import { payrollStatus, type CatchUpExtra, type ClearedNow, type PayrollStatus } from "@/lib/payroll-catchup";
import { frozenOf } from "./payroll-batches";

/** The agency's payroll provider settings. */
export async function getPayrollSettings(): Promise<{ provider: PayrollProvider | null; adpCompanyCode: string | null; adpBatchId: string }> {
  const org = await getOrganization();
  return { provider: asProvider(org.payrollProvider), adpCompanyCode: org.adpCompanyCode, adpBatchId: org.adpBatchId?.trim() || "EVV" };
}

/**
 * Every caregiver's notes and rates for one pay period, read in three queries. Notes start at the
 * workweek holding the period's first day, as the Pay tab reads them. Deliberately no join to
 * `people`: payroll never needs a client's name, so it never reads one.
 */
export async function loadPayrollInputs(period: PayPeriod, opts: { clientNames?: boolean } = {}): Promise<PayrollStaffInput[]> {
  const db = await getDb();
  const ot = await getOvertimeRules();
  const from = fromLocalInput(`${workweekStart(period.startDate, ot.workweekStartDay)}T00:00`);
  const v = schema.visits;
  const notes = await db
    .select({ id: v.id, staffId: v.staffId, personId: v.personId, serviceCode: v.serviceCode, modifiers: v.modifiers, clockInAt: v.clockInAt, clockOutAt: v.clockOutAt, status: v.status, staffSignedAt: v.staffSignedAt, clientSignedAt: v.clientSignedAt, clientUnsignedReason: v.clientUnsignedReason })
    .from(v)
    .where(and(ne(v.status, "void"), gte(v.clockInAt, from), lte(v.clockInAt, period.end)))
    .orderBy(asc(v.clockInAt));
  // The Payroll page shows who each shift was with; exports never ask, so they never read a name.
  const personIds = opts.clientNames ? [...new Set(notes.map((n) => n.personId))] : [];
  const names = new Map<string, string>();
  if (personIds.length) {
    const p = schema.people;
    for (const r of await db.select({ id: p.id, first: p.firstName, last: p.lastName, preferred: p.preferredName }).from(p).where(inArray(p.id, personIds))) names.set(r.id, `${r.preferred || r.first} ${r.last}`);
  }
  const staffIds = [...new Set(notes.map((n) => n.staffId))];
  if (!staffIds.length) return [];
  const [team, rates] = await Promise.all([
    db.select().from(schema.staff).where(inArray(schema.staff.id, staffIds)),
    db.select().from(schema.staffPayRates).where(inArray(schema.staffPayRates.staffId, staffIds)).orderBy(asc(schema.staffPayRates.effectiveFrom), asc(schema.staffPayRates.createdAt)),
  ]);
  return team.map((s) => ({
    staffId: s.id, firstName: s.firstName, lastName: s.lastName, title: s.title, payrollExternalId: s.payrollExternalId, exempt: s.overtimeExempt,
    rates: rates.filter((r) => r.staffId === s.id).map((r) => ({ rate: Number(r.rate), effectiveFrom: r.effectiveFrom })),
    fallbackRate: Number(s.payRate ?? 0), hireDate: s.hireDate,
    notes: notes.filter((n) => n.staffId === s.id).map((r): PayNote => ({
      id: r.id, personId: r.personId, clientName: names.get(r.personId) ?? "", serviceCode: r.serviceCode, modifiers: r.modifiers ?? [],
      clockInAt: r.clockInAt, clockOutAt: r.clockOutAt, open: r.status === "in_progress" || !r.clockOutAt,
      staffSigned: Boolean(r.staffSignedAt), clientSigned: Boolean(r.clientSignedAt), clientReason: r.clientUnsignedReason,
    })),
  }));
}

export async function payrollForPeriod(period: PayPeriod, includeHeld: boolean) {
  const [staff, rules] = await Promise.all([loadPayrollInputs(period), getOvertimeRules()]);
  return aggregatePayroll({ staff, period, rules, includeHeld });
}

/** The Payroll page's rows: caregivers, their clients and every shift in the period (Dec 14, 2026). */
export async function payrollDirectory(period: PayPeriod) {
  const [staff, rules] = await Promise.all([loadPayrollInputs(period, { clientNames: true }), getOvertimeRules()]);
  return { ...buildPayrollDirectory({ staff, period, rules }), rules };
}

export async function userNames(ids: (string | null)[]) {
  const want = [...new Set(ids.filter((x): x is string => Boolean(x)))];
  if (!want.length) return new Map<string, string>();
  const db = await getDb();
  const rows = await db.select({ id: schema.users.id, email: schema.users.email, first: schema.staff.firstName, last: schema.staff.lastName })
    .from(schema.users).leftJoin(schema.staff, eq(schema.users.staffId, schema.staff.id)).where(inArray(schema.users.id, want));
  return new Map(rows.map((r) => [r.id, r.first ? `${r.first} ${r.last}` : r.email]));
}

export interface PayrollConnectionCard {
  provider: "quickbooks" | "gusto";
  label: string;
  /** Client id and secret are set for this provider. */
  configured: boolean;
  /** The environment the keys point at now. */
  environment: "sandbox" | "demo" | "production";
  envHint: string;
  status: "not_configured" | "ready" | "connected" | "needs_reauth";
  /** The environment the saved connection was made in, when connected. */
  connectedEnvironment: string | null;
  companyName: string | null;
  connectedAt: Date | null;
  lastSyncedAt: Date | null;
  /** Sanitized: an HTTP status, an OAuth error code and Intuit's `intuit_tid`, never a token or body. */
  lastError: string | null;
  /** QuickBooks only, once connected: active caregivers matched to an employee on the synced roster. */
  roster: { matched: number; total: number; synced: boolean } | null;
}

/** What the Settings cards show. Tokens are never selected. */
export async function payrollConnectionCards(): Promise<PayrollConnectionCard[]> {
  const { PAYROLL_OAUTH_PROVIDERS, PAYROLL_OAUTH_LABEL, payrollProviderConfig } = await import("@/lib/payroll-oauth");
  const db = await getDb();
  const c = schema.payrollConnections;
  const rows = await db
    .select({ provider: c.provider, environment: c.environment, status: c.status, name: c.externalCompanyName, id: c.externalCompanyId, connectedAt: c.connectedAt, lastSyncedAt: c.lastSyncedAt, lastError: c.lastError, roster: c.employeeRoster })
    .from(c);
  const team = await db.select({ ext: schema.staff.payrollExternalId }).from(schema.staff).where(eq(schema.staff.active, true));
  return PAYROLL_OAUTH_PROVIDERS.map((p) => {
    const cfg = payrollProviderConfig(p);
    const row = rows.find((r) => r.provider === p);
    const live = row && (row.status === "connected" || row.status === "needs_reauth");
    const status: PayrollConnectionCard["status"] = !cfg.configured
      ? "not_configured"
      : row?.status === "needs_reauth" || (row?.status === "connected" && row.environment !== cfg.environment)
        ? "needs_reauth"
        : row?.status === "connected" ? "connected" : "ready";
    return {
      provider: p,
      label: PAYROLL_OAUTH_LABEL[p],
      configured: cfg.configured,
      environment: cfg.environment,
      envHint: p === "quickbooks" ? "Set QUICKBOOKS_CLIENT_ID, QUICKBOOKS_CLIENT_SECRET and QUICKBOOKS_ENV in Vercel." : "Set GUSTO_CLIENT_ID, GUSTO_CLIENT_SECRET and GUSTO_ENV in Vercel.",
      status,
      connectedEnvironment: live ? row.environment : null,
      companyName: live ? (row.name ?? (p === "quickbooks" && row.id ? `Company ${row.id}` : null)) : null,
      connectedAt: live ? row.connectedAt : null,
      lastSyncedAt: live ? row.lastSyncedAt : null,
      lastError: cfg.configured ? (row?.lastError ?? null) : null,
      roster: p === "quickbooks" && status === "connected" ? (() => {
        const ids = new Set((row?.roster ?? []).map((r) => r.id));
        return { matched: team.filter((t) => t.ext && ids.has(t.ext)).length, total: team.length, synced: row?.roster != null };
      })() : null,
    };
  });
}

/** A Payroll directory row's cleared hours, as the catch-up rules read them. */
export function clearedOf(r: PayrollDirectoryRow): ClearedNow {
  return {
    staffId: r.staffId, regularHours: Math.round((r.readyHours - r.readyOvertimeHours) * 100) / 100, overtimeHours: r.readyOvertimeHours, grossPay: r.readyPay,
    visitIds: r.weeks.flatMap((w) => w.shifts.filter((s) => !s.held.length).map((s) => s.visitId)),
  };
}

/** Where every cleared caregiver stands against a batch: in payroll, waiting, or pushed with hours cleared since. */
export async function batchStatus(batchId: string, cleared: ClearedNow[]): Promise<PayrollStatus> {
  const db = await getDb();
  const lines = await db.select().from(schema.payrollBatchLines).where(eq(schema.payrollBatchLines.batchId, batchId));
  return payrollStatus(cleared, lines.map(frozenOf));
}

/**
 * Catch-up (Dec 14, 2026): on a period that already has a payroll snapshot, the caregivers who are
 * cleared now and not fully in payroll: never pushed, or pushed and with more hours cleared since.
 * Someone still clocked in is never counted: they are not pushable until the visit is clocked out at
 * the client's home.
 */
export async function payrollCatchUp(period: PayPeriod): Promise<{ batchId: string; pending: string[]; extras: CatchUpExtra[] } | null> {
  const db = await getDb();
  const B = schema.payrollBatches;
  const [batch] = await db.select({ id: B.id }).from(B)
    .where(and(eq(B.periodStart, period.startDate), eq(B.periodEnd, period.endDate), ne(B.status, "void")))
    .orderBy(desc(B.lockedAt)).limit(1);
  if (!batch) return null;
  const { lines } = await payrollForPeriod(period, false);
  const status = await batchStatus(batch.id, pushableLines(lines).filter((l) => l.regularHours > 0 || l.overtimeHours > 0));
  return { batchId: batch.id, pending: status.pending, extras: status.extras };
}

/** For the sidebar's Pay period card: the current or last period with someone cleared and not yet pushed. */
export async function payrollCatchUpNotice(rules: PayRule[]): Promise<{ period: string; count: number } | null> {
  const current = currentPayPeriod(rules);
  for (const p of [shiftPayPeriod(current, -1, rules), current]) {
    const c = await payrollCatchUp(p);
    if (c?.pending.length) return { period: p.startDate, count: c.pending.length };
  }
  return null;
}

/**
 * Everything the Payroll Register and Pay Stub PDFs need for one period (Dec 14, 2026): the directory
 * rows (with client names, as the Payroll page has them), the newest snapshot that is not void, and
 * which caregivers on it reached payroll, when and by whom.
 */
export async function payrollPdfContext(period: PayPeriod): Promise<{ rows: PayrollDirectoryRow[]; batch: BatchInfo | null; pushes: PushRecord[]; extras: CatchUpExtra[] }> {
  const db = await getDb();
  const B = schema.payrollBatches, L = schema.payrollBatchLines;
  const [{ rows }, [b]] = await Promise.all([
    payrollDirectory(period),
    db.select().from(B).where(and(eq(B.periodStart, period.startDate), eq(B.periodEnd, period.endDate), ne(B.status, "void"))).orderBy(desc(B.lockedAt)).limit(1),
  ]);
  if (!b) return { rows, batch: null, pushes: [], extras: [] };
  const all = await db.select().from(L).where(eq(L.batchId, b.id));
  const lines = all.map((l) => ({ staffId: l.staffId, pushedAt: l.pushedAt, pushedBy: l.pushedBy }));
  // Hours cleared after a caregiver was pushed are waiting, not paid: the register keeps them apart.
  const cleared = rows.filter((r) => r.pushable).map(clearedOf);
  const frozen = all.map(frozenOf);
  const { extras } = payrollStatus(cleared, frozen);
  return {
    rows, extras,
    batch: { provider: b.provider, lockedAt: b.lockedAt, lockedBy: b.lockedBy, staffIds: lines.map((l) => l.staffId) },
    pushes: lines.filter((l) => l.pushedAt).map((l) => ({ staffId: l.staffId, pushedAt: l.pushedAt as Date, pushedBy: l.pushedBy })),
  };
}

const ROLE_LABEL: Record<string, string> = { admin: "Admin", supervisor: "Supervisor", dsp: "Caregiver" };

/** Who signs the authorization stamp: their name, role and saved signature style. */
export async function payrollSigner(userId: string | null): Promise<{ name: string; role: string; style: string | null } | null> {
  if (!userId) return null;
  const db = await getDb();
  const [r] = await db.select({ email: schema.users.email, role: schema.users.role, first: schema.staff.firstName, last: schema.staff.lastName, style: schema.staff.signatureStyle })
    .from(schema.users).leftJoin(schema.staff, eq(schema.users.staffId, schema.staff.id)).where(eq(schema.users.id, userId)).limit(1);
  if (!r) return null;
  return { name: r.first ? `${r.first} ${r.last}`.trim() : r.email, role: ROLE_LABEL[r.role] ?? r.role, style: r.style };
}

/** The register's letterhead line: street, city, state, and the 245D license when one is on file. Commas only. */
export function agencyAddressLine(org: { address1: string | null; city: string | null; state: string | null; licenseNumber: string | null }) {
  return [org.address1, org.city, org.state, org.licenseNumber ? `245D License #${org.licenseNumber}` : null].filter((x) => x && x.trim()).join(", ");
}
