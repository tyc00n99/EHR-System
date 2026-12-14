/**
 * QuickBooks Online 1-click payroll push (Dec 12, 2026). Built on the payroll close (locked batches from
 * `computePay`) and the OAuth foundation (`quickBooksApiRequest`, which carries the token, the zero-PHI
 * guard and the `intuit_tid` capture).
 *
 * - Roster sync reads QuickBooks' active employees and matches caregivers by email, then by a unique full
 *   name. A caregiver who already carries a payroll ID is never re-matched, and a name shared by two people
 *   on either side is left for a person to choose.
 * - The push sends one TimeActivity per caregiver for regular hours and, when there is overtime, a second
 *   one, both dated the period's last day. Each TimeActivity id is saved on the batch line the moment
 *   QuickBooks returns it, so a double click or a retry after a partial failure skips every entry already
 *   sent. Each POST also carries a `requestid` derived from the line, which QuickBooks itself uses to
 *   answer a repeated request with the original entry instead of a second one.
 * - Nothing sent names a client: a TimeActivity carries the employee's QuickBooks id, a date, hours,
 *   minutes and "EVVora Regular Hours PB-2026-1129".
 *
 * Every function takes the same optional `deps` as `payroll-oauth`, so the tests drive it on PGlite with
 * a fake fetch.
 */
import { createHash } from "node:crypto";
import { and, asc, eq, inArray } from "drizzle-orm";
import { audited, type Executor } from "@/db/audited";
import * as schema from "@/db/schema";
import { ensureBatchLines } from "@/db/payroll-batches";
import type { PayrollLine } from "./payroll-export";
import { PayrollReconnectError, quickBooksApiRequest, type PayrollDeps } from "./payroll-oauth";
import { batchLabel, buildQuickBooksTimeActivityBody } from "./payroll-phi-guard";

export const QBO_MINOR_VERSION = 75;
export const EMPLOYEE_QUERY = "SELECT Id, DisplayName, GivenName, FamilyName, PrimaryEmailAddr, Active FROM Employee WHERE Active = true MAXRESULTS 500";
/** Where a payroll admin approves the pushed hours. */
export const QBO_APPROVE_TIME_URL = "https://app.qbo.intuit.com/app/timeentries";

/** Only the abilities that may sync a roster or push hours: Settings and View pay, both. */
export function canPushPayroll(abilities: readonly string[]): boolean {
  return abilities.includes("settings") && abilities.includes("view_pay");
}

export interface QboEmployee {
  Id: string;
  DisplayName?: string;
  GivenName?: string;
  FamilyName?: string;
  PrimaryEmailAddr?: { Address?: string };
  Active?: boolean;
}
export interface RosterEntry { id: string; name: string }
export interface MatchableStaff { id: string; firstName: string; lastName: string; email: string | null; payrollExternalId: string | null }
export interface EmployeeMatch { staffId: string; qboId: string; by: "email" | "name" }

const QBO_ID = /^\d{1,20}$/;
const normName = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z]+/g, " ").trim();
const normEmail = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();
const qboName = (e: QboEmployee) => normName(e.GivenName || e.FamilyName ? `${e.GivenName ?? ""} ${e.FamilyName ?? ""}` : (e.DisplayName ?? ""));
export const rosterName = (e: QboEmployee) => (e.DisplayName?.trim() || `${e.GivenName ?? ""} ${e.FamilyName ?? ""}`.trim() || `Employee ${e.Id}`).slice(0, 120);

/** Groups values by a key, keeping only keys that occur exactly once. */
function uniqueBy<T>(items: T[], key: (t: T) => string): Map<string, T> {
  const seen = new Map<string, T | null>();
  for (const t of items) {
    const k = key(t);
    if (!k) continue;
    seen.set(k, seen.has(k) ? null : t);
  }
  return new Map([...seen].filter((e): e is [string, T] => e[1] !== null));
}

/**
 * Pure matching. Staff who already have a payroll ID are skipped; QuickBooks employees already claimed
 * by any caregiver are not offered again. Email first (case-insensitive, exact), then the full name, and
 * only where the name is unique on both sides: two "Sam Nguyen"s are never guessed between.
 */
export function matchQuickBooksEmployees(staffRows: MatchableStaff[], qboEmployees: QboEmployee[]): EmployeeMatch[] {
  const claimed = new Set(staffRows.map((s) => s.payrollExternalId).filter((x): x is string => Boolean(x)));
  let open = qboEmployees.filter((e) => QBO_ID.test(e.Id) && e.Active !== false && !claimed.has(e.Id));
  let todo = staffRows.filter((s) => !s.payrollExternalId);
  const out: EmployeeMatch[] = [];

  const qByEmail = uniqueBy(open, (e) => normEmail(e.PrimaryEmailAddr?.Address));
  const sByEmail = uniqueBy(todo, (s) => normEmail(s.email));
  for (const [email, s] of sByEmail) {
    const q = qByEmail.get(email);
    if (q) out.push({ staffId: s.id, qboId: q.Id, by: "email" });
  }
  const done = new Set(out.map((m) => m.staffId)), taken = new Set(out.map((m) => m.qboId));
  todo = todo.filter((s) => !done.has(s.id));
  open = open.filter((e) => !taken.has(e.Id));

  const qByName = uniqueBy(open, qboName);
  const sByName = uniqueBy(todo, (s) => normName(`${s.firstName} ${s.lastName}`));
  for (const [name, s] of sByName) {
    const q = qByName.get(name);
    if (q) out.push({ staffId: s.id, qboId: q.Id, by: "name" });
  }
  return out;
}

async function dbOf(deps: PayrollDeps): Promise<Executor> {
  return deps.db ?? ((await (await import("@/db")).getDb()) as unknown as Executor);
}

async function connection(db: Executor) {
  const c = schema.payrollConnections;
  const [row] = await db.select({ id: c.id, status: c.status, roster: c.employeeRoster, lastSyncedAt: c.lastSyncedAt }).from(c).where(eq(c.provider, "quickbooks")).limit(1);
  return row ?? null;
}

const failure = (what: string, status: number, tid: string | null) => `${what} (${status ? `HTTP ${status}` : "no response"}${tid ? `, intuit_tid ${tid}` : ""}).`;

/** Active QuickBooks employees, as JSON, minorversion 75. A refusal is already on `lastError` and the audit log. */
export async function fetchQuickBooksEmployees(actorUserId: string | null, deps: PayrollDeps = {}): Promise<{ employees: QboEmployee[]; intuitTid: string | null }> {
  const r = await quickBooksApiRequest(`query?query=${encodeURIComponent(EMPLOYEE_QUERY)}&minorversion=${QBO_MINOR_VERSION}`, {}, actorUserId, deps);
  if (!r.ok) throw new Error(failure("QuickBooks did not return its employee list", r.status, r.intuitTid));
  const list = (r.body as { QueryResponse?: { Employee?: unknown } } | null)?.QueryResponse?.Employee;
  const employees = (Array.isArray(list) ? list : []).filter((e): e is QboEmployee => typeof (e as QboEmployee)?.Id === "string" && QBO_ID.test((e as QboEmployee).Id));
  return { employees, intuitTid: r.intuitTid };
}

export interface SyncResult { matched: EmployeeMatch[]; rosterSize: number; mapped: number; caregivers: number; intuitTid: string | null }

/**
 * Sync employees: read the roster, save it (id and name only) for the matching menu, write every new
 * match onto `staff.payroll_external_id`, and stamp `last_synced_at`. All writes audited.
 */
export async function syncQuickBooksEmployees(actorUserId: string | null, deps: PayrollDeps = {}): Promise<SyncResult> {
  const db = await dbOf(deps);
  const { employees, intuitTid } = await fetchQuickBooksEmployees(actorUserId, deps);
  const s = schema.staff;
  const team = await db.select({ id: s.id, firstName: s.firstName, lastName: s.lastName, email: s.email, payrollExternalId: s.payrollExternalId }).from(s).where(eq(s.active, true));
  const matched = matchQuickBooksEmployees(team, employees);
  const w = audited(db, { userId: actorUserId });
  for (const m of matched) await w.update(s, m.staffId, { payrollExternalId: m.qboId });
  const conn = await connection(db);
  const roster: RosterEntry[] = employees.map((e) => ({ id: e.Id, name: rosterName(e) })).sort((a, b) => a.name.localeCompare(b.name));
  const now = deps.now?.() ?? new Date();
  if (conn) await w.update(schema.payrollConnections, conn.id, { employeeRoster: roster, lastSyncedAt: now, lastError: null });
  const ids = new Set(roster.map((r) => r.id));
  const byStaff = new Map(matched.map((m) => [m.staffId, m.qboId]));
  const mapped = team.filter((t) => ids.has(byStaff.get(t.id) ?? t.payrollExternalId ?? "")).length;
  return { matched, rosterSize: roster.length, mapped, caregivers: team.length, intuitTid };
}

/** Matches one caregiver to a QuickBooks employee by hand, from the payroll page. The id must be on the synced roster. */
export async function assignQuickBooksEmployee(actorUserId: string | null, staffId: string, qboId: string, deps: PayrollDeps = {}) {
  const db = await dbOf(deps);
  const conn = await connection(db);
  if (!conn?.roster?.some((r) => r.id === qboId)) throw new Error("That QuickBooks employee is not on the synced roster. Sync the roster and try again.");
  const [other] = await db.select({ id: schema.staff.id }).from(schema.staff).where(eq(schema.staff.payrollExternalId, qboId)).limit(1);
  if (other && other.id !== staffId) throw new Error("That QuickBooks employee is already matched to another caregiver.");
  await audited(db, { userId: actorUserId }).update(schema.staff, staffId, { payrollExternalId: qboId });
}

/** QuickBooks' own idempotency key for one part of one batch line: stable across retries, unique per line. */
export const requestIdFor = (lineId: string, part: "regular" | "overtime") => createHash("sha256").update(`${lineId}:${part}`).digest("hex").slice(0, 36);

export interface PushInput {
  periodStart: string; periodEnd: string; includeHeld: boolean; actorUserId: string | null;
  /** The caregivers to send. Anyone not already in the period's snapshot is added to it first. */
  lines: PayrollLine[];
  /** Send only these caregivers' lines (Dec 14, 2026). Omitted, every line in the snapshot is sent. */
  only?: string[];
}
export type PushResult =
  | { ok: true; batchId: string; label: string; sent: number; skipped: number; failed: number; complete: boolean; intuitTid: string | null; entries: number }
  | { ok: false; error: string; unmapped?: string[] };

const hasHours = (l: { regularHours: number; overtimeHours: number }) => l.regularHours > 0 || l.overtimeHours > 0;

/**
 * Approve, Lock & Push. Locks (or reuses) the QuickBooks batch for the period, then sends every entry not
 * already sent. A line whose entry failed keeps its error and the intuit_tid; every line that succeeded
 * keeps its TimeActivity id, so pressing Retry sends only what is missing. The batch turns `pushed` only
 * when every line is in QuickBooks.
 */
export async function pushBatchToQuickBooks(input: PushInput, deps: PayrollDeps = {}): Promise<PushResult> {
  const db = await dbOf(deps);
  const conn = await connection(db);
  if (!conn || conn.status !== "connected") return { ok: false, error: "Connect QuickBooks Online in Settings first." };
  const roster = new Set((conn.roster ?? []).map((r) => r.id));
  if (!roster.size) return { ok: false, error: "Sync the QuickBooks roster first, so each caregiver can be matched to an employee." };
  const unmapped = input.lines.filter((l) => hasHours(l) && !roster.has(l.payrollExternalId ?? "")).map((l) => l.staffName);
  if (unmapped.length) return { ok: false, error: `Match ${unmapped.length === 1 ? "this caregiver" : "these caregivers"} to a QuickBooks employee first: ${unmapped.join(", ")}.`, unmapped };
  if (!input.lines.some(hasHours)) return { ok: false, error: "There are no hours to push for this pay period." };

  const { batch } = await ensureBatchLines(db, input.actorUserId, { periodStart: input.periodStart, periodEnd: input.periodEnd, provider: "quickbooks", includeHeld: input.includeHeld, lines: input.lines });
  const label = batchLabel(batch.periodStart);
  const L = schema.payrollBatchLines;
  const onlySet = input.only ? new Set(input.only) : null;
  // A caregiver whose line already reached payroll is never sent again, whatever was ticked.
  const rows = (await db.select().from(L).where(eq(L.batchId, batch.id)).orderBy(asc(L.lastName), asc(L.firstName)))
    .filter((r) => !onlySet || onlySet.has(r.staffId));
  const entries = rows.reduce((n, r) => n + (Number(r.regularHours) > 0 ? 1 : 0) + (Number(r.overtimeHours) > 0 ? 1 : 0), 0);
  if (batch.status === "pushed") return { ok: true, batchId: batch.id, label, sent: 0, skipped: entries, failed: 0, complete: true, intuitTid: batch.externalBatchId, entries };

  // A snapshot locked before someone was matched carries no id: take today's match, on the roster only.
  const missing = rows.filter((r) => !roster.has(r.payrollExternalId ?? "")).map((r) => r.staffId);
  const current = missing.length ? await db.select({ id: schema.staff.id, ext: schema.staff.payrollExternalId }).from(schema.staff).where(inArray(schema.staff.id, missing)) : [];
  const currentId = new Map(current.map((c) => [c.id, c.ext]));

  const w = audited(db, { userId: input.actorUserId });
  let sent = 0, skipped = 0, failed = 0, lastTid: string | null = batch.externalBatchId;
  for (const row of rows) {
    const parts = ([["regular", Number(row.regularHours), row.externalLineId], ["overtime", Number(row.overtimeHours), row.externalOvertimeLineId]] as const)
      .filter(([, h]) => h > 0);
    const todo = parts.filter(([, , done]) => !done);
    skipped += parts.length - todo.length;
    if (!todo.length) continue;

    let employeeId = row.payrollExternalId;
    if (!roster.has(employeeId ?? "")) {
      const now = currentId.get(row.staffId) ?? null;
      if (!now || !roster.has(now)) {
        failed += todo.length;
        await w.update(L, row.id, { syncError: "Not matched to a QuickBooks employee." });
        continue;
      }
      employeeId = now;
      await w.update(L, row.id, { payrollExternalId: now });
    }

    for (const [part, hours] of todo) {
      const body = buildQuickBooksTimeActivityBody({
        timesheet: { externalEmployeeId: employeeId!, workDate: batch.periodEnd, regularHours: part === "regular" ? hours : 0, overtimeHours: part === "overtime" ? hours : 0, idempotencyKey: row.id },
        part, span: "period", batch: label,
      });
      let res;
      try {
        res = await quickBooksApiRequest(`timeactivity?minorversion=${QBO_MINOR_VERSION}&requestid=${requestIdFor(row.id, part)}`, { method: "POST", body }, input.actorUserId, deps);
      } catch (e) {
        failed++;
        await w.update(L, row.id, { syncError: e instanceof PayrollReconnectError ? "QuickBooks needs to be reconnected." : "QuickBooks could not be reached." });
        if (e instanceof PayrollReconnectError) return finish();
        continue;
      }
      const id = (res.body as { TimeActivity?: { Id?: unknown } } | null)?.TimeActivity?.Id;
      if (res.ok && typeof id === "string" && /^\d{1,20}$/.test(id)) {
        sent++;
        lastTid = res.intuitTid ?? lastTid;
        // Saved the moment QuickBooks answers, so a failure further down never resends this entry.
        await w.update(L, row.id, part === "regular" ? { externalLineId: id, syncError: null } : { externalOvertimeLineId: id, syncError: null });
      } else {
        failed++;
        await w.update(L, row.id, { syncError: failure(`QuickBooks refused the ${part} hours`, res.status, res.intuitTid) });
      }
    }
  }
  return finish();

  async function finish(): Promise<PushResult> {
    const after = await db.select().from(L).where(eq(L.batchId, batch.id));
    const lineDone = (r: (typeof after)[number]) => !((Number(r.regularHours) > 0 && !r.externalLineId) || (Number(r.overtimeHours) > 0 && !r.externalOvertimeLineId));
    const now = deps.now?.() ?? new Date();
    // Every entry for the line accepted: the caregiver is in payroll for this period.
    for (const r of after) if (lineDone(r) && !r.pushedAt && (r.externalLineId || r.externalOvertimeLineId)) await w.update(L, r.id, { pushedAt: now, pushedBy: input.actorUserId });
    const complete = after.every(lineDone);
    const mine = onlySet ? after.filter((r) => onlySet.has(r.staffId)) : after;
    const targetDone = mine.every(lineDone);
    if (complete) {
      await w.update(schema.payrollBatches, batch.id, { status: "pushed", externalBatchId: lastTid, exportedAt: now, exportedBy: input.actorUserId });
      if (conn) await w.update(schema.payrollConnections, conn.id, { lastSyncedAt: now });
    } else if (lastTid && lastTid !== batch.externalBatchId) {
      await w.update(schema.payrollBatches, batch.id, { externalBatchId: lastTid });
    }
    return { ok: true, batchId: batch.id, label, sent, skipped, failed, complete: targetDone, intuitTid: lastTid, entries };
  }
}

/** How many active caregivers are matched to an employee on the synced roster. */
export async function quickBooksRosterCoverage(deps: PayrollDeps = {}): Promise<{ matched: number; total: number; roster: RosterEntry[]; synced: boolean }> {
  const db = await dbOf(deps);
  const conn = await connection(db);
  const roster = conn?.roster ?? [];
  const ids = new Set(roster.map((r) => r.id));
  const team = await db.select({ ext: schema.staff.payrollExternalId }).from(schema.staff).where(and(eq(schema.staff.active, true)));
  return { matched: team.filter((t) => t.ext && ids.has(t.ext)).length, total: team.length, roster, synced: conn?.roster != null };
}
