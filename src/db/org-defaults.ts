/**
 * The defaults every agency starts with. Until multi-tenancy (migration 0062) these were seeded
 * once by migrations; now each organisation has its own rows, so a new agency gets its own copy.
 * Idempotent: a table the agency already has rows in is left alone.
 */
import { eq } from "drizzle-orm";
import type { Db } from "./index";
import { cancellationReasons, documentTypes, paySchedules } from "./schema";

export const DEFAULT_CANCELLATION_REASONS = ["Illness / Health issue", "Scheduling issue", "Transportation issue", "Other"];

export const DEFAULT_DOCUMENT_TYPES = [
  { key: "support_plan", label: "Support plan (CSSP / support plan addendum)", required: true, locked: true, renewMonths: 12, sortOrder: 1 },
  { key: "iapp", label: "Individual abuse prevention plan", required: true, locked: true, renewMonths: 12, sortOrder: 2 },
  { key: "treatment_goals", label: "Support plan goals and outcomes", required: true, locked: true, renewMonths: 3, sortOrder: 3 },
  { key: "rights", label: "Service recipient rights notice", required: true, locked: true, renewMonths: null, sortOrder: 4 },
  { key: "release", label: "Release of information / consent", required: true, locked: true, renewMonths: null, sortOrder: 5 },
  { key: "medical", label: "Medical (orders, medication plan, physician notes)", required: false, locked: false, renewMonths: null, sortOrder: 6 },
  { key: "other", label: "Other file", required: false, locked: false, renewMonths: null, sortOrder: 7 },
];

/** `db` should be a handle bound to the agency, or run inside runWithTenant(orgId). */
export async function ensureOrganizationDefaults(db: Db, orgId: string): Promise<void> {
  const [reason] = await db.select({ id: cancellationReasons.id }).from(cancellationReasons).where(eq(cancellationReasons.organizationId, orgId)).limit(1);
  if (!reason) await db.insert(cancellationReasons).values(DEFAULT_CANCELLATION_REASONS.map((label) => ({ organizationId: orgId, label })));
  const [type] = await db.select({ id: documentTypes.id }).from(documentTypes).where(eq(documentTypes.organizationId, orgId)).limit(1);
  if (!type) await db.insert(documentTypes).values(DEFAULT_DOCUMENT_TYPES.map((t) => ({ organizationId: orgId, ...t })));
  const [sched] = await db.select({ id: paySchedules.id }).from(paySchedules).where(eq(paySchedules.organizationId, orgId)).limit(1);
  if (!sched) await db.insert(paySchedules).values({ organizationId: orgId, effectiveFrom: "2000-01-01", frequency: "biweekly", anchorDate: "2026-08-23" });
}
