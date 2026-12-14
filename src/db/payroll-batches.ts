/**
 * Payroll batches (Dec 12, 2026): the locked snapshot behind every payroll export. Takes the database
 * as an argument so the tests drive it on PGlite. Every write goes through `audited`.
 *
 * Lock is idempotent: one non-void batch per period start, end and provider. A second Approve returns
 * the batch already locked instead of a fresh one, so numbers never drift between two downloads.
 * Void rewrites the key, which frees the slot for a new snapshot after notes were fixed.
 */
import { asc, desc, eq, and, inArray } from "drizzle-orm";
import { audited, type Executor } from "./audited";
import * as schema from "./schema";
import { round2, totalsOf, type PayrollLine, type PayrollProvider } from "@/lib/payroll-export";
import { catchUpOf, type FrozenLine } from "@/lib/payroll-catchup";

export const batchKey = (periodStart: string, periodEnd: string, provider: PayrollProvider) => `${periodStart}|${periodEnd}|${provider}`;

export interface LockInput {
  periodStart: string;
  periodEnd: string;
  provider: PayrollProvider;
  includeHeld: boolean;
  lines: PayrollLine[];
  companyCode?: string | null;
  providerBatchId?: string | null;
}

const n2 = (n: number) => round2(n).toFixed(2);

const lineValues = (batchId: string, l: PayrollLine) => ({
  batchId, staffId: l.staffId, staffName: l.staffName, firstName: l.firstName, lastName: l.lastName, title: l.title, payrollExternalId: l.payrollExternalId,
  regularHours: n2(l.regularHours), overtimeHours: n2(l.overtimeHours), hourlyRate: n2(l.hourlyRate), grossPay: n2(l.grossPay),
  readyVisitCount: l.readyVisitCount, heldVisitCount: l.heldVisitCount, visitIds: l.visitIds ?? null,
});

/** A batch line as the catch-up rules read it. */
export const frozenOf = (r: schema.PayrollBatchLine): FrozenLine => ({
  staffId: r.staffId, regularHours: Number(r.regularHours), overtimeHours: Number(r.overtimeHours), grossPay: Number(r.grossPay), pushedAt: r.pushedAt, visitIds: r.visitIds,
});

export async function findActiveBatch(db: Executor, periodStart: string, periodEnd: string, provider: PayrollProvider) {
  const [b] = await db.select().from(schema.payrollBatches).where(eq(schema.payrollBatches.idempotencyKey, batchKey(periodStart, periodEnd, provider))).limit(1);
  return b ?? null;
}

export async function lockPayrollBatch(db: Executor, actorUserId: string | null, input: LockInput): Promise<{ batch: schema.PayrollBatch; created: boolean }> {
  const existing = await findActiveBatch(db, input.periodStart, input.periodEnd, input.provider);
  if (existing) return { batch: existing, created: false };
  const totals = totalsOf(input.lines);
  try {
    const batch = await db.transaction(async (tx) => {
      const w = audited(tx, { userId: actorUserId });
      const b = await w.insert(schema.payrollBatches, {
        periodStart: input.periodStart, periodEnd: input.periodEnd, provider: input.provider, status: "locked", includeHeld: input.includeHeld,
        totalRegularHours: n2(totals.regularHours), totalOvertimeHours: n2(totals.overtimeHours), totalGrossPay: n2(totals.grossPay), heldVisitCount: totals.heldVisitCount,
        companyCode: input.companyCode?.trim() || null, providerBatchId: input.providerBatchId?.trim() || null,
        idempotencyKey: batchKey(input.periodStart, input.periodEnd, input.provider), lockedBy: actorUserId,
      });
      for (const l of input.lines) await w.insert(schema.payrollBatchLines, lineValues(b.id, l));
      return b;
    });
    return { batch, created: true };
  } catch (e) {
    // Two reviewers pressed Approve at once: the unique key let one through; hand the other the same batch.
    const raced = await findActiveBatch(db, input.periodStart, input.periodEnd, input.provider);
    if (raced) return { batch: raced, created: false };
    throw e;
  }
}


/**
 * Lock the period, or add to the snapshot already locked (Dec 14, 2026). Pushing some caregivers and
 * closing the period both go through here: a caregiver already in the snapshot keeps the line they
 * have, so nobody's frozen hours move, and anyone cleared since is added as a new line. A caregiver
 * whose every line reached payroll and who has cleared more hours since gets a catch-up line with only
 * the difference (`catchUpOf`). Adding a line to a batch that was fully pushed turns it back to
 * `locked`, because it is no longer all in payroll.
 */
export async function ensureBatchLines(db: Executor, actorUserId: string | null, input: LockInput): Promise<{ batch: schema.PayrollBatch; created: boolean; added: string[] }> {
  const locked = await lockPayrollBatch(db, actorUserId, input);
  if (locked.created) return { ...locked, added: input.lines.map((l) => l.staffId) };
  const L = schema.payrollBatchLines;
  const existing = (await db.select().from(L).where(eq(L.batchId, locked.batch.id))).map(frozenOf);
  const have = new Set(existing.map((r) => r.staffId));
  const fresh: PayrollLine[] = [];
  for (const l of input.lines) {
    if (!have.has(l.staffId)) { fresh.push(l); continue; }
    const extra = catchUpOf({ staffId: l.staffId, regularHours: l.regularHours, overtimeHours: l.overtimeHours, grossPay: l.grossPay, visitIds: l.visitIds }, existing);
    if (extra) fresh.push({
      ...l, regularHours: extra.regularHours, overtimeHours: extra.overtimeHours, grossPay: extra.grossPay, visitIds: extra.visitIds,
      readyVisitCount: extra.visitIds.length, heldVisitCount: 0, heldHours: 0, heldPay: 0,
    });
  }
  if (!fresh.length) return { ...locked, added: [] };
  const batch = await db.transaction(async (tx) => {
    const w = audited(tx, { userId: actorUserId });
    for (const l of fresh) await w.insert(L, lineValues(locked.batch.id, l));
    const all = await tx.select().from(L).where(eq(L.batchId, locked.batch.id));
    const sum = (k: "regularHours" | "overtimeHours" | "grossPay") => n2(all.reduce((n, r) => n + Number(r[k]), 0));
    return w.update(schema.payrollBatches, locked.batch.id, {
      totalRegularHours: sum("regularHours"), totalOvertimeHours: sum("overtimeHours"), totalGrossPay: sum("grossPay"),
      heldVisitCount: all.reduce((n, r) => n + r.heldVisitCount, 0),
      ...(locked.batch.status === "pushed" ? { status: "locked" } : {}),
    });
  });
  return { batch, created: false, added: fresh.map((l) => l.staffId) };
}

/**
 * Records that these caregivers' lines reached payroll. A line already marked keeps its first time.
 * Returns the ids of the lines marked now: the catch-up file carries exactly those, never a line sent before.
 */
export async function markLinesPushed(db: Executor, actorUserId: string | null, batchId: string, staffIds: string[], now = new Date()): Promise<string[]> {
  if (!staffIds.length) return [];
  const L = schema.payrollBatchLines;
  const rows = await db.select({ id: L.id, pushedAt: L.pushedAt }).from(L).where(and(eq(L.batchId, batchId), inArray(L.staffId, staffIds)));
  const w = audited(db, { userId: actorUserId });
  const marked: string[] = [];
  for (const r of rows) if (!r.pushedAt) { await w.update(L, r.id, { pushedAt: now, pushedBy: actorUserId }); marked.push(r.id); }
  return marked;
}

/** Every line of a batch as the catch-up rules read it. */
export async function frozenLines(db: Executor, batchId: string): Promise<FrozenLine[]> {
  return (await db.select().from(schema.payrollBatchLines).where(eq(schema.payrollBatchLines.batchId, batchId))).map(frozenOf);
}

/** Staff ids with a line in this batch that has reached payroll. */
export async function pushedStaffIds(db: Executor, batchId: string): Promise<Set<string>> {
  const L = schema.payrollBatchLines;
  const rows = await db.select({ staffId: L.staffId, pushedAt: L.pushedAt }).from(L).where(eq(L.batchId, batchId));
  return new Set(rows.filter((r) => r.pushedAt).map((r) => r.staffId));
}

export async function markBatchExported(db: Executor, actorUserId: string | null, batchId: string) {
  const [b] = await db.select().from(schema.payrollBatches).where(eq(schema.payrollBatches.id, batchId)).limit(1);
  if (!b || b.status !== "locked") return b ?? null;
  return audited(db, { userId: actorUserId }).update(schema.payrollBatches, batchId, { status: "exported", exportedAt: new Date(), exportedBy: actorUserId });
}

export async function voidPayrollBatch(db: Executor, actorUserId: string | null, batchId: string) {
  const [b] = await db.select().from(schema.payrollBatches).where(eq(schema.payrollBatches.id, batchId)).limit(1);
  if (!b) throw new Error("That payroll batch does not exist.");
  if (b.status === "void") return b;
  return audited(db, { userId: actorUserId }).update(schema.payrollBatches, batchId, { status: "void", idempotencyKey: `${b.idempotencyKey}|void|${b.id}` });
}

export async function getBatch(db: Executor, batchId: string) {
  const [b] = await db.select().from(schema.payrollBatches).where(eq(schema.payrollBatches.id, batchId)).limit(1);
  return b ?? null;
}

/**
 * The snapshot's lines, as `PayrollLine`s the formatters take. Held hours and pay were not frozen, so they
 * read 0. `lineIds` picks exact lines (the catch-up file); otherwise a caregiver with a catch-up line
 * reads as one line with their hours added together, which is what the period paid them.
 */
export async function batchLines(db: Executor, batchId: string, onlyStaff?: string[], lineIds?: string[]): Promise<PayrollLine[]> {
  const L = schema.payrollBatchLines;
  const where = lineIds?.length ? and(eq(L.batchId, batchId), inArray(L.id, lineIds))
    : onlyStaff?.length ? and(eq(L.batchId, batchId), inArray(L.staffId, onlyStaff)) : eq(L.batchId, batchId);
  const rows = await db.select().from(L).where(where).orderBy(asc(L.lastName), asc(L.firstName), asc(L.createdAt));
  const out = new Map<string, PayrollLine>();
  for (const r of rows) {
    const line: PayrollLine = {
      staffId: r.staffId, staffName: r.staffName, firstName: r.firstName, lastName: r.lastName, title: r.title, payrollExternalId: r.payrollExternalId,
      regularHours: Number(r.regularHours), overtimeHours: Number(r.overtimeHours), hourlyRate: Number(r.hourlyRate), grossPay: Number(r.grossPay),
      readyVisitCount: r.readyVisitCount, heldVisitCount: r.heldVisitCount, heldHours: 0, heldPay: 0,
    };
    const key = lineIds?.length ? r.id : r.staffId;
    const prev = out.get(key);
    out.set(key, !prev ? line : {
      ...line, readyVisitCount: prev.readyVisitCount + line.readyVisitCount, heldVisitCount: line.heldVisitCount,
      regularHours: round2(prev.regularHours + line.regularHours), overtimeHours: round2(prev.overtimeHours + line.overtimeHours), grossPay: round2(prev.grossPay + line.grossPay),
    });
  }
  return [...out.values()];
}

/** Every batch for a period, newest first, void ones included, with who locked and exported each. */
export async function listPeriodBatches(db: Executor, periodStart: string, periodEnd: string) {
  return db.select().from(schema.payrollBatches)
    .where(and(eq(schema.payrollBatches.periodStart, periodStart), eq(schema.payrollBatches.periodEnd, periodEnd)))
    .orderBy(desc(schema.payrollBatches.lockedAt));
}
