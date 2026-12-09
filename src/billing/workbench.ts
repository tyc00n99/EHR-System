/**
 * Everything the 3-step billing screen shows, loaded once on the server: the period's lines with
 * their 6-point scrub, the sent claims with any 835 decisions, the agency's EVV score against the
 * DHS threshold, and the payroll the same verified hours produce. Read-only.
 */
import "server-only";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db";
import { claimLines, claims as claimsTable, denialWorkups, remittanceClaims, remittances, staff, users, visitEdits, visits } from "@/db/schema";
import { complianceSummary } from "@/evv/reporting";
import { getPolicy, makeCtx } from "@/evv/context";
import { periodLines } from "@/db/queries";
import { authorizationSummaries, billableLines, sentClaims, type AuthorizationSummary, type BillableLine, type SentClaim } from "./claims";
import { centsToDollars, toCents } from "./money";
import { holdKind, scrub, type HoldKind, type PointResult } from "./scrub";

export interface WorkLine extends BillableLine {
  points: PointResult[];
  kind: HoldKind | null;
  /** Hours the note worked, from its clock times. */
  hours: number;
}

export interface ClaimView extends SentClaim {
  /** CLM01, the number the payer and Waystar know the claim by. */
  pcn: string;
  payerClaimNumber: string | null;
  visitIds: string[];
  remit: { id: string; statusCode: string; paidCents: number; chargedCents: number; adjustments: { group: string; reason: string; amountCents: number }[]; remarks: string[]; payerClaimNumber: string | null; receivedAt: Date } | null;
  workup: { at: Date; dhsReasonCode: string | null } | null;
}

export interface Evidence {
  visitId: string;
  clockInAt: Date;
  clockOutAt: Date | null;
  manualEntry: boolean;
  clientSignMethod: string | null;
  clientSignedAt: Date | null;
  lastEdit: { at: Date; by: string; reason: string } | null;
}

export interface Workbench {
  lines: WorkLine[];
  claims: ClaimView[];
  agreements: AuthorizationSummary[];
  evv: { percent: number | null; realTime: number; total: number; threshold: number; submitted: number; required: number; deadline: string; compliantVisitIds: string[] };
  payroll: { staffId: string; name: string; title: string; hours: number; grossCents: number }[];
  evidence: Record<string, Evidence>;
}

const centralDate = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

/** The 14th (or the policy's day) of the month after the period ends. */
function deadlineFor(endDate: string, day: number) {
  const [y, m] = endDate.split("-").map(Number);
  const next = new Date(Date.UTC(y, m, day));
  return next.toISOString().slice(0, 10);
}

export async function loadWorkbench(db: Db, orgId: string, userId: string, period: { start: Date; end: Date; startDate: string; endDate: string }): Promise<Workbench> {
  const ctx = makeCtx(db, orgId, userId);
  const [all, sent, summary, policy, pay] = await Promise.all([
    billableLines(db, orgId, period.start, period.end),
    sentClaims(db, orgId, period.startDate, period.endDate),
    complianceSummary(ctx, period.startDate, period.endDate),
    getPolicy(ctx, "MN"),
    periodLines(period.start, period.end),
  ]);
  const lines: WorkLine[] = all.map((l) => ({
    ...l,
    points: scrub(l),
    kind: l.state === "hold" ? holdKind(l) : null,
    hours: l.clockOutAt ? Math.round(((+l.clockOutAt - +l.clockInAt) / 3_600_000) * 10) / 10 : 0,
  }));
  const agreements = await authorizationSummaries(db, orgId, all, centralDate(new Date()));

  // Claims: their lines, their latest 835 decision and any workup.
  const claimIds = sent.map((c) => c.id);
  const none = ["00000000-0000-0000-0000-000000000000"];
  const [cl, rc, wu, ids] = await Promise.all([
    db.select({ claimId: claimLines.claimId, visitId: claimLines.visitId }).from(claimLines).where(inArray(claimLines.claimId, claimIds.length ? claimIds : none)),
    db.select({ rc: remittanceClaims, at: remittances.createdAt }).from(remittanceClaims).innerJoin(remittances, eq(remittanceClaims.remittanceId, remittances.id))
      .where(and(eq(remittanceClaims.organizationId, orgId), inArray(remittanceClaims.claimId, claimIds.length ? claimIds : none))).orderBy(desc(remittances.createdAt)),
    db.select().from(denialWorkups).where(and(eq(denialWorkups.organizationId, orgId), inArray(denialWorkups.claimId, claimIds.length ? claimIds : none))).orderBy(desc(denialWorkups.signedOffAt)),
    db.select({ id: claimsTable.id, pcn: claimsTable.patientControlNumber, payerClaimNumber: claimsTable.payerClaimNumber }).from(claimsTable).where(inArray(claimsTable.id, claimIds.length ? claimIds : none)),
  ]);
  const claims: ClaimView[] = sent.map((c) => {
    const r = rc.find((x) => x.rc.claimId === c.id);
    const w = wu.find((x) => x.claimId === c.id);
    const n = ids.find((x) => x.id === c.id);
    return {
      ...c,
      pcn: n?.pcn ?? "",
      payerClaimNumber: n?.payerClaimNumber ?? null,
      visitIds: cl.filter((x) => x.claimId === c.id).map((x) => x.visitId),
      remit: r ? { id: r.rc.id, statusCode: r.rc.statusCode, paidCents: toCents(r.rc.paid), chargedCents: toCents(r.rc.charged), adjustments: r.rc.adjustments, remarks: r.rc.remarks, payerClaimNumber: r.rc.payerClaimNumber, receivedAt: r.at } : null,
      workup: w ? { at: w.signedOffAt, dhsReasonCode: w.dhsReasonCode } : null,
    };
  });

  // The evidence behind denied claims: clock times, how the client signed, the last edit.
  const deniedVisits = claims.filter((c) => c.status === "denied").flatMap((c) => c.visitIds);
  const evidence: Record<string, Evidence> = {};
  if (deniedVisits.length) {
    const [vs, edits] = await Promise.all([
      db.select({ id: visits.id, clockInAt: visits.clockInAt, clockOutAt: visits.clockOutAt, manualEntry: visits.manualEntry, clientSignMethod: visits.clientSignMethod, clientSignedAt: visits.clientSignedAt }).from(visits).where(inArray(visits.id, deniedVisits)),
      db.select({ visitId: visitEdits.visitId, at: visitEdits.editedAt, reason: visitEdits.reason, email: users.email, first: staff.firstName, last: staff.lastName }).from(visitEdits)
        .innerJoin(users, eq(visitEdits.editedBy, users.id)).leftJoin(staff, eq(users.staffId, staff.id))
        .where(inArray(visitEdits.visitId, deniedVisits)).orderBy(desc(visitEdits.editedAt)),
    ]);
    for (const v of vs) {
      const e = edits.find((x) => x.visitId === v.id);
      evidence[v.id] = { visitId: v.id, clockInAt: v.clockInAt, clockOutAt: v.clockOutAt, manualEntry: v.manualEntry, clientSignMethod: v.clientSignMethod, clientSignedAt: v.clientSignedAt, lastEdit: e ? { at: e.at, by: e.first ? `${e.first} ${e.last}` : e.email, reason: e.reason } : null };
    }
  }

  // EVV: real-time capture against the DHS minimum, and how much has reached the aggregator.
  const t = summary.totals;
  const realTime = t.compliant + t.exemptLiveIn;
  const compliantVisitIds = lines.filter((l) => l.evv.required && l.evv.compliance === "COMPLIANT").map((l) => l.visitId);

  // Payroll from verified hours: every completed note, uncapped by any billing decision.
  const titles = await db.select({ id: staff.id, title: staff.title }).from(staff).where(inArray(staff.id, [...new Set(pay.map((p) => p.staffId))].concat(none)));
  const byStaff = new Map<string, { staffId: string; name: string; title: string; minutes: number; grossCents: number }>();
  for (const p of pay) {
    const r = byStaff.get(p.staffId) ?? byStaff.set(p.staffId, { staffId: p.staffId, name: p.staffName, title: titles.find((x) => x.id === p.staffId)?.title ?? "", minutes: 0, grossCents: 0 }).get(p.staffId)!;
    r.minutes += p.minutes;
    r.grossCents += Math.round((p.minutes / 60) * p.payRate * 100);
  }

  return {
    lines, claims, agreements, evidence,
    evv: { percent: summary.estimatedCompliancePercent, realTime, total: t.complete, threshold: policy.complianceThresholdPercent, submitted: t.accepted, required: t.complete, deadline: deadlineFor(period.endDate, policy.submissionDeadlineDay), compliantVisitIds },
    payroll: [...byStaff.values()].map((r) => ({ staffId: r.staffId, name: r.name, title: r.title, hours: Math.round((r.minutes / 60) * 10) / 10, grossCents: r.grossCents })).sort((a, b) => b.hours - a.hours),
  };
}

export const dollars = (cents: number) => centsToDollars(cents);
