/**
 * Writes one row of the billing trail (`billing_events`) through `audited`, so the action also lands
 * in the audit log. Record ids only: names, PMIs and note text never go in `before`/`after`.
 */
import type { Executor, Actor } from "@/db/audited";
import { audited } from "@/db/audited";
import { billingEvents } from "@/db/schema";

export type BillingAction =
  | "scrub.export" | "trim" | "unit_cap" | "unit_cap.remove" | "export.837p" | "export.payroll"
  | "remittance.upload" | "denial.rebill" | "denial.void" | "denial.resubmit" | "denial.appeal" | "sign_link";

export function billingEvent(db: Executor, actor: Actor, e: { orgId: string; action: BillingAction; visitId?: string | null; claimId?: string | null; before?: unknown; after?: unknown; reason?: string | null }) {
  return audited(db, actor).insert(billingEvents, {
    organizationId: e.orgId, actorUserId: actor.userId, action: e.action, visitId: e.visitId ?? null, claimId: e.claimId ?? null,
    before: (e.before ?? null) as never, after: (e.after ?? null) as never, reason: e.reason ?? null,
  });
}
