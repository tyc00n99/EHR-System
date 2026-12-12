/**
 * The zero-PHI guard for anything EVVora sends to a payroll provider (Dec 12, 2026).
 *
 * A payroll provider needs to know who worked and for how long. It never needs to know whom they
 * cared for. Every outbound timesheet is built from an allowlist (`sanitizePayrollTimesheetPayload`)
 * and the finished request body is checked again (`assertZeroPhiPayload`) for forbidden keys and for
 * anything shaped like an SSN or a PMI, so a future field added by mistake fails loudly here instead
 * of leaving the building.
 */

export interface PayrollTimesheetPayload {
  externalEmployeeId: string;
  externalJobId?: string;
  /** YYYY-MM-DD */
  workDate: string;
  regularHours: number;
  overtimeHours: number;
  /** ISO timestamps, optional. */
  shiftStartedAt?: string;
  shiftEndedAt?: string;
  idempotencyKey: string;
}

export class PayrollPhiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PayrollPhiError";
  }
}

/** Keys that must never appear anywhere in an outbound payroll payload, compared case- and separator-insensitively. */
export const FORBIDDEN_PAYROLL_KEYS = [
  "clientName", "personId", "pmi", "dob", "ssn", "ssnLast4", "diagnosis", "address", "note", "narrative", "medicaidId", "serviceNotes",
] as const;
const FORBIDDEN = new Set(FORBIDDEN_PAYROLL_KEYS.map((k) => k.toLowerCase()));
const norm = (k: string) => k.toLowerCase().replace(/[^a-z0-9]/g, "");

/** 123-45-6789, 123 45 6789, or nine bare digits. */
const SSN = /\b\d{3}[- ]\d{2}[- ]\d{4}\b|(?<!\d)\d{9}(?!\d)/;
/** A Minnesota PMI is eight digits. */
const PMI = /(?<!\d)\d{8}(?!\d)/;
/** Identifier fields: a provider's own ids and our UUID keys may contain digit runs, but never a dashed SSN. */
const ID_FIELDS = new Set(["externalemployeeid", "externaljobid", "idempotencykey", "value", "employeeuuid", "jobuuid", "id"]);

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
const SAFE_ID = /^[A-Za-z0-9._:-]{1,80}$/;
const DASHED_SSN = /\b\d{3}-\d{2}-\d{4}\b/;

function hours(v: unknown, name: string, max = 24): number {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > max) throw new PayrollPhiError(`${name} must be a number of hours between 0 and ${max}.`);
  return Math.round(v * 100) / 100;
}

/**
 * Builds a timesheet payload from the allowlist only. Unknown keys are dropped, forbidden keys
 * throw, and each kept value is checked for its shape.
 */
/** A whole pay period summed into one entry: a month of round-the-clock shifts is 744 hours. */
export const MAX_PERIOD_HOURS = 744;

export function sanitizePayrollTimesheetPayload(input: Record<string, unknown>, opts: { maxHours?: number } = {}): PayrollTimesheetPayload {
  for (const k of Object.keys(input)) if (FORBIDDEN.has(norm(k))) throw new PayrollPhiError(`"${k}" may not be sent to a payroll provider.`);
  const id = (v: unknown, name: string) => {
    if (typeof v !== "string" || !SAFE_ID.test(v) || DASHED_SSN.test(v)) throw new PayrollPhiError(`${name} must be a provider or EVVora identifier.`);
    return v;
  };
  if (typeof input.workDate !== "string" || !DATE.test(input.workDate)) throw new PayrollPhiError("workDate must be YYYY-MM-DD.");
  const out: PayrollTimesheetPayload = {
    externalEmployeeId: id(input.externalEmployeeId, "externalEmployeeId"),
    workDate: input.workDate,
    regularHours: hours(input.regularHours, "regularHours", opts.maxHours),
    overtimeHours: hours(input.overtimeHours, "overtimeHours", opts.maxHours),
    idempotencyKey: id(input.idempotencyKey, "idempotencyKey"),
  };
  if (input.externalJobId != null) out.externalJobId = id(input.externalJobId, "externalJobId");
  for (const k of ["shiftStartedAt", "shiftEndedAt"] as const) {
    const v = input[k];
    if (v == null) continue;
    if (typeof v !== "string" || !ISO.test(v)) throw new PayrollPhiError(`${k} must be an ISO timestamp.`);
    out[k] = v;
  }
  assertZeroPhiPayload(out);
  return out;
}

/**
 * Walks any outbound body and throws on a forbidden key or an SSN/PMI-shaped value. Identifier
 * fields are exempt from the eight-digit rule only (a provider id or UUID can contain a digit run),
 * never from the dashed SSN rule. Free text, such as a description, gets every check.
 */
export function assertZeroPhiPayload(payload: unknown, path = "payload"): void {
  if (payload == null || typeof payload === "boolean") return;
  if (typeof payload === "number") {
    if (Number.isInteger(payload) && (SSN.test(String(payload)) || PMI.test(String(payload)))) throw new PayrollPhiError(`${path} looks like an SSN or PMI.`);
    return;
  }
  if (typeof payload === "string") {
    const key = norm(path.split(".").pop() ?? "");
    if (DASHED_SSN.test(payload)) throw new PayrollPhiError(`${path} contains something shaped like an SSN.`);
    if (ID_FIELDS.has(key)) return;
    if (SSN.test(payload) || PMI.test(payload)) throw new PayrollPhiError(`${path} contains something shaped like an SSN or PMI.`);
    return;
  }
  if (Array.isArray(payload)) {
    payload.forEach((v, i) => assertZeroPhiPayload(v, `${path}[${i}]`));
    return;
  }
  if (typeof payload === "object") {
    for (const [k, v] of Object.entries(payload as Record<string, unknown>)) {
      if (FORBIDDEN.has(norm(k))) throw new PayrollPhiError(`"${k}" may not be sent to a payroll provider.`);
      assertZeroPhiPayload(v, `${path}.${k}`);
    }
  }
}

/**
 * Decimal hours to QuickBooks' whole Hours and Minutes. Rounds the total to the nearest minute first,
 * so 7.9999 h is 8 h 0 m rather than 7 h 60 m.
 */
export function hoursToHoursMinutes(h: number): { Hours: number; Minutes: number } {
  if (!Number.isFinite(h) || h < 0) throw new PayrollPhiError("Hours must be a positive number.");
  const total = Math.round(h * 60);
  return { Hours: Math.floor(total / 60), Minutes: total % 60 };
}

/** A pay period's batch label, `PB-2026-1129` for a period starting Nov 29, 2026: a date, never a person. */
export const BATCH_LABEL = /^PB-\d{4}-\d{4}$/;
export const batchLabel = (periodStart: string) => `PB-${periodStart.slice(0, 4)}-${periodStart.slice(5, 7)}${periodStart.slice(8, 10)}`;

/**
 * QuickBooks Online TimeActivity. Overtime is a separate TimeActivity from regular hours, so the caller
 * passes which part this body carries. `span: "period"` sums a whole pay period into one entry dated
 * the period's last day (the payroll push); `"day"` is one shift day and stays capped at 24 hours.
 * The description is built here from a fixed sentence and the batch label, never from free text.
 */
export function buildQuickBooksTimeActivityBody(input: { timesheet: PayrollTimesheetPayload; part: "regular" | "overtime"; payItemId?: string; span?: "day" | "period"; batch?: string }) {
  const t = sanitizePayrollTimesheetPayload(input.timesheet as unknown as Record<string, unknown>, { maxHours: input.span === "period" ? MAX_PERIOD_HOURS : 24 });
  if (input.batch != null && !BATCH_LABEL.test(input.batch)) throw new PayrollPhiError("The batch label must look like PB-2026-1129.");
  const total = input.part === "regular" ? t.regularHours : t.overtimeHours;
  const kind = input.part === "regular" ? "Regular" : "Overtime";
  const body: Record<string, unknown> = {
    NameOf: "Employee",
    EmployeeRef: { value: t.externalEmployeeId },
    TxnDate: t.workDate,
    ...hoursToHoursMinutes(total),
    BillableStatus: "NotBillable",
    Description: input.batch ? `EVVora ${kind} Hours ${input.batch}` : `${kind} hours`,
  };
  if (input.payItemId) body.PayrollItemRef = { value: input.payItemId };
  assertZeroPhiPayload(body);
  return body;
}

/**
 * Gusto time sheet entry. The field names follow Gusto's Time Tracking API as published; the exact
 * shape must be confirmed against Gusto's demo environment before Phase 2 sends anything.
 */
export function buildGustoTimeSheetBody(input: { timesheet: PayrollTimesheetPayload }) {
  const t = sanitizePayrollTimesheetPayload(input.timesheet as unknown as Record<string, unknown>);
  const body: Record<string, unknown> = {
    entity_uuid: t.externalEmployeeId,
    entity_type: "Employee",
    job_uuid: t.externalJobId ?? null,
    shift_started_at: t.shiftStartedAt ?? `${t.workDate}T00:00:00Z`,
    shift_ended_at: t.shiftEndedAt ?? null,
    entries: [
      { hours_worked: t.regularHours, pay_classification: "Regular" },
      ...(t.overtimeHours > 0 ? [{ hours_worked: t.overtimeHours, pay_classification: "Overtime" }] : []),
    ],
    metadata: { idempotency_key: t.idempotencyKey },
  };
  assertZeroPhiPayload(body);
  return body;
}
