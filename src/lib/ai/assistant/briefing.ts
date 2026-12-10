import "server-only";
import { cache } from "react";
import { getDb } from "@/db";
import { getPayRules } from "@/db/pay-queries";
import { loadBillingWorkspace } from "@/billing/workspace";
import { defaultOrganizationId, getPolicy, makeCtx } from "@/evv/context";
import { complianceSummary } from "@/evv/reporting";
import { chicagoDate } from "@/lib/pay-period";
import { resolveVisitRange } from "@/lib/visit-range";

/**
 * The agency-level numbers EVVora AI and the home screen's pulse read (Dec 10, 2026). Plain
 * deterministic arithmetic over the same loaders the Billing and EVV screens use, so a figure the
 * assistant quotes is the figure those screens show. Cached per request.
 */

/** Billing for the current pay period: the same workspace the Billing screen opens on. */
export const billingSnapshot = cache(async function billingSnapshot() {
  const db = await getDb();
  const orgId = await defaultOrganizationId(db);
  const today = chicagoDate(new Date());
  const range = resolveVisitRange({}, await getPayRules(), today);
  const ws = await loadBillingWorkspace(db, orgId, range, today);
  return { range: { from: range.from, to: range.to, label: range.label }, ws };
});

/** EVV compliance for the current pay period against the agency's own threshold. */
export const evvSnapshot = cache(async function evvSnapshot() {
  const db = await getDb();
  const orgId = await defaultOrganizationId(db);
  const ctx = makeCtx(db, orgId, null);
  const today = chicagoDate(new Date());
  const range = resolveVisitRange({}, await getPayRules(), today);
  const [summary, policy] = await Promise.all([complianceSummary(ctx, range.from, range.to), getPolicy(ctx)]);
  return { range: { from: range.from, to: range.to, label: range.label }, summary, threshold: policy.complianceThresholdPercent };
});
