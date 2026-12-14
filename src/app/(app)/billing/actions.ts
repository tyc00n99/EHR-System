"use server";

import { revalidatePath } from "next/cache";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { audited } from "@/db/audited";
import { billingExclusions, billingUnitCaps, claims, denialWorkups, remittanceClaims, serviceAgreements, users, visitEdits, visits } from "@/db/schema";
import { applyRemittance, billableLines, pollClaimStatus, prepareCorrection, rebillDenied, resubmitRejected, runClaims, submitCorrected, submitVoid, voidBatch, type CorrectionFixes } from "@/billing/claims";
import { clearinghouseFromEnv } from "@/billing/clearinghouse";
import { billingEvent } from "@/billing/events";
import { holdKind } from "@/billing/scrub";
import { DHS_EDIT_REASON_CODES } from "@/evv/dhs-codes";
import { mirrorEdit } from "@/evv/bridge";
import { requireAbility } from "@/lib/auth";
import { verifyPassword } from "@/lib/password";
import { computeUnits } from "@/lib/units";

export type ClaimActionResult = { ok: true; message: string; batchId?: string } | { ok: false; problems: string[] };
export type Result = { ok: true; message: string } | { ok: false; message: string };

const ATTESTATION = "I confirmed these clean claims match verified EVV and signed 245D notes.";

async function run(visitIds: string[], method: "clearinghouse" | "download", attested: boolean): Promise<ClaimActionResult> {
  const user = await requireAbility("billing");
  if (!attested) return { ok: false, problems: ["Tick the reviewer attestation first."] };
  const db = await getDb();
  const orgId = user.organizationId;
  const adapter = clearinghouseFromEnv();
  const r = await runClaims(db, { orgId, actor: { userId: user.id }, adapter, visitIds, method });
  if (!r.ok) return r;
  // runClaims re-ran every scrubber rule inside its transaction; a line that failed one was refused.
  await billingEvent(db, { userId: user.id }, {
    orgId, action: "export.837p", reason: ATTESTATION,
    after: { batchId: r.batchId, method, claims: r.claims, lines: r.lines, totalCents: r.totalCents, visitIds, scrub: "6 of 6 points passed on every line at approval" },
  });
  revalidatePath("/billing");
  const what = `${r.claims} claim${r.claims === 1 ? "" : "s"} (${r.lines} line${r.lines === 1 ? "" : "s"})`;
  return { ok: true, batchId: r.batchId, message: method === "download" ? `${what} saved as an MN-ITS 837P file. Upload it to Waystar.` : adapter.key === "mock" ? `${what} kept by the mock clearinghouse. Nothing was sent to Waystar.` : `${what} sent to ${adapter.label}.` };
}

/** Sends the chosen notes to the clearinghouse as one 837P. Needs the reviewer attestation. */
export async function sendClaims(visitIds: string[], attested = false): Promise<ClaimActionResult> {
  return run(visitIds, "clearinghouse", attested);
}

/** Builds the 837P for a manual upload to Waystar's portal and records the notes as billed. */
export async function downloadClaims(visitIds: string[], attested = false): Promise<ClaimActionResult> {
  return run(visitIds, "download", attested);
}

/** Takes a file back: its claims are voided and its notes return to Ready to send. */
export async function takeBackBatch(batchId: string): Promise<ClaimActionResult> {
  const user = await requireAbility("billing");
  const db = await getDb();
  const r = await voidBatch(db, user.organizationId, { userId: user.id }, batchId);
  if (!r.ok) return { ok: false, problems: [r.message ?? "Could not take this file back."] };
  revalidatePath("/billing");
  return { ok: true, message: "Taken back. Those notes are ready to send again." };
}

/** The line as billing sees it now, with units counted in date order. */
async function currentLine(visitId: string, orgId: string) {
  const db = await getDb();
  const [v] = await db.select({ clockInAt: visits.clockInAt }).from(visits).where(eq(visits.id, visitId)).limit(1);
  if (!v) return { db, orgId, line: null };
  const lines = await billableLines(db, orgId, new Date(+v.clockInAt - 60_000), new Date(+v.clockInAt + 60_000));
  return { db, orgId, line: lines.find((l) => l.visitId === visitId) ?? null };
}

/**
 * "Split & bill": caps the claim line at the units the service agreement has left, so the claim is
 * not denied for exceeding the authorization. The note and payroll keep every hour worked.
 */
export async function capToRemaining(visitId: string): Promise<Result> {
  const user = await requireAbility("billing");
  const { db, orgId, line } = await currentLine(visitId, user.organizationId);
  if (!line) return { ok: false, message: "That note was not found." };
  if (line.state !== "hold" || holdKind(line) !== "cap" || !line.authLeft) return { ok: false, message: "This note is not held by the service agreement cap alone." };
  const billedUnits = line.authLeft;
  await db.transaction(async (tx) => {
    await audited(tx, { userId: user.id }).insert(billingUnitCaps, { organizationId: orgId, visitId, billedUnits, workedUnits: line.workedUnits, reason: `Service agreement ${line.agreementNumber} had ${billedUnits} units left`, createdBy: user.id });
    await billingEvent(tx, { userId: user.id }, { orgId, action: "unit_cap", visitId, before: { billedUnits: line.workedUnits }, after: { billedUnits, workedUnits: line.workedUnits, agreementId: line.agreementId }, reason: "Capped at remaining authorized units to avoid a CO-151 denial; payroll keeps the full hours" });
  });
  revalidatePath("/billing");
  return { ok: true, message: `Billing ${billedUnits} u. Payroll keeps all ${line.workedUnits} u (${(line.workedUnits / 4).toFixed(2)} h).` };
}

/** Removes a unit cap; the line bills the full worked units again. */
export async function removeCap(visitId: string): Promise<Result> {
  const user = await requireAbility("billing");
  const db = await getDb();
  const orgId = user.organizationId;
  const [cap] = await db.select().from(billingUnitCaps).where(and(eq(billingUnitCaps.visitId, visitId), eq(billingUnitCaps.organizationId, orgId)));
  if (!cap) return { ok: false, message: "No cap on this note." };
  const [v] = await db.select({ lockedAt: visits.lockedAt }).from(visits).where(eq(visits.id, visitId));
  if (v?.lockedAt) return { ok: false, message: "This note is on a claim. Take the claim back first." };
  await db.transaction(async (tx) => {
    await audited(tx, { userId: user.id }).delete(billingUnitCaps, cap.id);
    await billingEvent(tx, { userId: user.id }, { orgId, action: "unit_cap.remove", visitId, before: { billedUnits: cap.billedUnits }, after: { billedUnits: cap.workedUnits }, reason: "Cap removed" });
  });
  revalidatePath("/billing");
  return { ok: true, message: "Cap removed." };
}

const TrimInput = z.object({
  visitId: z.string().uuid(),
  edge: z.enum(["start", "end"]),
  at: z.string().datetime(),
  dhsReasonCode: z.enum(DHS_EDIT_REASON_CODES),
  explanation: z.string().trim().min(10, "Say what happened in at least 10 characters.").max(500),
  password: z.string().min(1, "A supervisor countersigns by entering their password."),
});

/**
 * Trims an overlapping 1:1 visit so the caregiver is not billed in two places at once. Needs an
 * EVV edit reason code and a supervisor's countersignature (their own password). The note becomes
 * an edited visit: confirmed, but no longer real-time, which the preview on screen already showed.
 */
export async function trimOverlap(raw: z.input<typeof TrimInput>): Promise<Result> {
  const user = await requireAbility("edit_visits");
  if (user.role !== "admin" && user.role !== "supervisor") return { ok: false, message: "A supervisor or administrator countersigns time edits." };
  const parsed = TrimInput.safeParse(raw);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Check the fields." };
  const d = parsed.data;
  const db = await getDb();
  const orgId = user.organizationId;
  const [me] = await db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, user.id));
  if (!me || !(await verifyPassword(d.password, me.passwordHash))) return { ok: false, message: "That password did not match. The edit was not made." };
  const [v] = await db.select().from(visits).where(eq(visits.id, d.visitId)).limit(1);
  if (!v || v.status !== "completed" || !v.clockOutAt) return { ok: false, message: "Only a completed note can be trimmed." };
  if (v.lockedAt) return { ok: false, message: "This note is on a claim. Take the claim back first." };
  const at = new Date(d.at);
  const clockInAt = d.edge === "start" ? at : v.clockInAt;
  const clockOutAt = d.edge === "end" ? at : v.clockOutAt;
  if (+clockOutAt <= +clockInAt) return { ok: false, message: "Clock-out must stay after clock-in." };
  if (+clockInAt < +v.clockInAt || +clockOutAt > +v.clockOutAt) return { ok: false, message: "A trim can only shorten the visit." };
  const [ag] = await db.select({ unitMinutes: serviceAgreements.unitMinutes }).from(serviceAgreements).where(eq(serviceAgreements.id, v.serviceAgreementId));
  const units = computeUnits(clockInAt, clockOutAt, ag?.unitMinutes ?? 15);
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  if (d.edge === "start") changes.clockInAt = { from: v.clockInAt, to: clockInAt };
  else changes.clockOutAt = { from: v.clockOutAt, to: clockOutAt };
  if (units !== v.units) changes.units = { from: v.units, to: units };
  const reason = `EVV edit ${d.dhsReasonCode}: ${d.explanation} Countersigned by ${user.staffName ?? user.email}.`;
  await db.transaction(async (tx) => {
    const w = audited(tx, { userId: user.id });
    await w.update(visits, v.id, { clockInAt, clockOutAt, units, manualEntry: true, manualEntryReason: v.manualEntryReason ?? reason, evvStatus: "pending", updatedBy: user.id });
    await w.insert(visitEdits, { visitId: v.id, editedBy: user.id, reason, changes });
    await billingEvent(tx, { userId: user.id }, {
      orgId, action: "trim", visitId: v.id, reason,
      before: { clockInAt: v.clockInAt, clockOutAt: v.clockOutAt, units: v.units },
      after: { clockInAt, clockOutAt, units, dhsReasonCode: d.dhsReasonCode, countersignedBy: user.id },
    });
  });
  await mirrorEdit(v.id, user, reason, changes, d.dhsReasonCode);
  revalidatePath("/billing");
  return { ok: true, message: `Trimmed to ${units} u. The edit and countersignature are in the audit log.` };
}

/** Records that a signing link was sent from billing (the link itself is never logged). */
export async function logSignLink(visitId: string, texted: boolean): Promise<void> {
  const user = await requireAbility("billing");
  const db = await getDb();
  await billingEvent(db, { userId: user.id }, { orgId: user.organizationId, action: "sign_link", visitId, after: { texted }, reason: "Client signature requested from billing" });
}

/** Reads an uploaded 835 ERA and posts it onto the claims it names. */
export async function uploadEra(fd: FormData): Promise<Result> {
  const user = await requireAbility("billing");
  const file = fd.get("file");
  if (!(file instanceof File) || !file.size) return { ok: false, message: "Choose an 835 file." };
  if (file.size > 5 * 1024 * 1024) return { ok: false, message: "That file is over 5 MB; an 835 is usually far smaller." };
  const db = await getDb();
  const orgId = user.organizationId;
  const r = await applyRemittance(db, { orgId, actor: { userId: user.id }, fileName: file.name, text: await file.text() });
  if (!r.ok) return r;
  revalidatePath("/billing");
  const extra = r.unmatched ? ` ${r.unmatched} claim${r.unmatched === 1 ? "" : "s"} in the file did not match a claim EVVora sent.` : "";
  return { ok: true, message: `835 posted to ${r.matched} claim${r.matched === 1 ? "" : "s"}, ${r.denied} denied.${extra}` };
}

const RebillInput = z.object({
  claimId: z.string().uuid(),
  remittanceClaimId: z.string().uuid().nullable(),
  dhsReasonCode: z.enum(DHS_EDIT_REASON_CODES).nullable(),
  note: z.string().trim().max(1000).optional(),
  signedOff: z.literal(true, { message: "Sign off on the corrected claim first." }),
});

/**
 * Stages a replacement claim (frequency 7) for a denial a person has worked. Nothing is sent: the
 * corrected version waits beside the original, with who signed off and the EVV reason chosen.
 */
export async function stageRebill(raw: z.input<typeof RebillInput>): Promise<Result> {
  const user = await requireAbility("billing");
  const parsed = RebillInput.safeParse(raw);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Check the fields." };
  const d = parsed.data;
  const db = await getDb();
  const orgId = user.organizationId;
  const [c] = await db.select({ id: claims.id }).from(claims).where(and(eq(claims.id, d.claimId), eq(claims.organizationId, orgId)));
  if (!c) return { ok: false, message: "That claim was not found." };
  if (d.remittanceClaimId) {
    const [rc] = await db.select({ claimId: remittanceClaims.claimId }).from(remittanceClaims).where(eq(remittanceClaims.id, d.remittanceClaimId));
    if (rc?.claimId !== c.id) return { ok: false, message: "That remittance does not belong to this claim." };
  }
  const v = await prepareCorrection(db, { orgId, actor: { userId: user.id }, claimId: c.id, kind: "replace" });
  if (!v.ok) return v;
  await db.transaction(async (tx) => {
    await audited(tx, { userId: user.id }).insert(denialWorkups, { organizationId: orgId, claimId: c.id, remittanceClaimId: d.remittanceClaimId, dhsReasonCode: d.dhsReasonCode, frequencyCode: "7", claimVersionId: v.versionId, note: d.note || null, signedOffBy: user.id });
    await billingEvent(tx, { userId: user.id }, { orgId, action: "denial.rebill", claimId: c.id, after: { claimVersionId: v.versionId, frequencyCode: "7", dhsReasonCode: d.dhsReasonCode }, reason: d.note || "Replacement claim staged after denial workup" });
  });
  revalidatePath("/billing");
  return { ok: true, message: "Replacement claim (frequency 7) staged and signed off. EVVora does not send corrections yet; enter it in Waystar from the preview." };
}

/**
 * One button for every payer: the ready notes are grouped by the payer they bill (MN-ITS or an MCO)
 * and each group goes to Waystar as its own 837P. Needs the reviewer attestation.
 */
export async function submitReady(visitIds: string[], attested = false, method: "clearinghouse" | "download" = "clearinghouse"): Promise<ClaimActionResult> {
  const user = await requireAbility("billing");
  if (!attested) return { ok: false, problems: ["Tick the reviewer attestation first."] };
  const ids = z.array(z.string().uuid()).max(2000).safeParse(visitIds);
  if (!ids.success || !ids.data.length) return { ok: false, problems: ["Nothing is ready to submit."] };
  const db = await getDb();
  const orgId = user.organizationId;
  const times = await db.select({ id: visits.id, at: visits.clockInAt }).from(visits).where(inArray(visits.id, ids.data));
  if (!times.length) return { ok: false, problems: ["Those notes were not found."] };
  const lo = new Date(Math.min(...times.map((t) => +t.at)) - 60_000), hi = new Date(Math.max(...times.map((t) => +t.at)) + 60_000);
  const wanted = new Set(ids.data);
  const groups = new Map<string, string[]>();
  for (const l of await billableLines(db, orgId, lo, hi)) {
    if (!wanted.has(l.visitId) || l.state !== "ready" || !l.payerId) continue;
    (groups.get(l.payerId) ?? groups.set(l.payerId, []).get(l.payerId)!).push(l.visitId);
  }
  if (!groups.size) return { ok: false, problems: ["None of these notes are ready to bill any more. Refresh the queue."] };
  const adapter = clearinghouseFromEnv();
  const done: string[] = [], problems: string[] = [];
  let batchId: string | undefined;
  for (const group of groups.values()) {
    const r = await runClaims(db, { orgId, actor: { userId: user.id }, adapter, visitIds: group, method });
    if (!r.ok) { problems.push(...r.problems); continue; }
    batchId = r.batchId;
    done.push(`${r.claims} claim${r.claims === 1 ? "" : "s"}`);
    await billingEvent(db, { userId: user.id }, {
      orgId, action: "export.837p", reason: ATTESTATION,
      after: { batchId: r.batchId, method, claims: r.claims, lines: r.lines, totalCents: r.totalCents, visitIds: group, scrub: "6 of 6 points passed on every line at approval" },
    });
  }
  revalidatePath("/billing");
  if (!done.length) return { ok: false, problems: [...new Set(problems)] };
  const where = method === "download" ? "saved as 837P for upload" : adapter.key === "mock" ? "kept by the mock clearinghouse; nothing went to Waystar" : "sent via Waystar";
  return { ok: true, batchId, message: `${done.join(", ")} ${where}.${problems.length ? ` Not sent: ${[...new Set(problems)].join("; ")}` : ""}` };
}

/** Reads Waystar's latest 999, 277CA and 835 files now, instead of waiting for the schedule. */
export async function pollWaystar(): Promise<Result> {
  const user = await requireAbility("billing");
  const adapter = clearinghouseFromEnv();
  const h = adapter.health();
  if (!h.ok) return { ok: false, message: `Waystar is not set up: ${h.problems[0]}` };
  const db = await getDb();
  const r = await pollClaimStatus(db, user.organizationId, { userId: user.id }, adapter);
  revalidatePath("/billing");
  if (r.problems.length && !r.files) return { ok: false, message: r.problems[0] };
  return { ok: true, message: r.files || r.updated ? `${r.files} file${r.files === 1 ? "" : "s"} read, ${r.updated} claim${r.updated === 1 ? "" : "s"} updated.` : "Nothing new from Waystar." };
}

/** Takes a note out of the claim queue on purpose (billed elsewhere, not billable). Reversible. */
export async function excludeLine(visitId: string, reason = "Excluded from billing"): Promise<Result> {
  const user = await requireAbility("billing");
  if (!z.string().uuid().safeParse(visitId).success) return { ok: false, message: "That note was not found." };
  const db = await getDb();
  const orgId = user.organizationId;
  const [v] = await db.select({ lockedAt: visits.lockedAt }).from(visits).where(eq(visits.id, visitId));
  if (!v) return { ok: false, message: "That note was not found." };
  if (v.lockedAt) return { ok: false, message: "This note is on a claim already." };
  const [had] = await db.select({ id: billingExclusions.id }).from(billingExclusions).where(eq(billingExclusions.visitId, visitId));
  if (had) return { ok: true, message: "Already excluded." };
  await audited(db, { userId: user.id }).insert(billingExclusions, { organizationId: orgId, visitId, reason: reason.slice(0, 200), createdBy: user.id });
  revalidatePath("/billing");
  return { ok: true, message: "Excluded from billing." };
}

/** Puts an excluded note back in the queue. */
export async function includeLine(visitId: string): Promise<Result> {
  const user = await requireAbility("billing");
  const db = await getDb();
  const orgId = user.organizationId;
  const [row] = await db.select({ id: billingExclusions.id }).from(billingExclusions).where(and(eq(billingExclusions.visitId, visitId), eq(billingExclusions.organizationId, orgId)));
  if (!row) return { ok: false, message: "That note is not excluded." };
  await audited(db, { userId: user.id }).delete(billingExclusions, row.id);
  revalidatePath("/billing");
  return { ok: true, message: "Back in the queue." };
}

const ResendInput = z.object({
  claimId: z.string().uuid(),
  remittanceClaimId: z.string().uuid().nullable(),
  agreementNumber: z.string().trim().max(50).optional(),
  renderingId: z.string().trim().max(20).optional(),
  units: z.number().int().positive().max(10000).optional(),
  lineUnits: z.record(z.string().uuid(), z.number().int().positive().max(10000)).optional(),
  modifiers: z.array(z.string().trim().regex(/^[A-Z0-9]{2}$/i, "A modifier is two letters or digits.")).max(4).optional(),
  note: z.string().trim().max(1000).optional(),
});

const fixesOf = (d: z.output<typeof ResendInput>): CorrectionFixes => ({
  agreementNumber: d.agreementNumber || undefined, renderingId: d.renderingId || undefined, units: d.units,
  lineUnits: d.lineUnits && Object.keys(d.lineUnits).length ? d.lineUnits : undefined,
  modifiers: d.modifiers?.length ? d.modifiers.map((m) => m.toUpperCase()) : undefined,
});

/** The remittance must belong to the claim it is cited for. */
async function remitBelongs(db: Awaited<ReturnType<typeof getDb>>, orgId: string, remittanceClaimId: string | null, claimId: string) {
  if (!remittanceClaimId) return true;
  const [rc] = await db.select({ claimId: remittanceClaims.claimId }).from(remittanceClaims).where(and(eq(remittanceClaims.id, remittanceClaimId), eq(remittanceClaims.organizationId, orgId)));
  return rc?.claimId === claimId;
}

/** Resends a denied claim as an 837P corrected claim (frequency 7, REF*F8 = the payer's ICN) through Waystar. */
export async function resendCorrected(raw: z.input<typeof ResendInput>): Promise<Result> {
  const user = await requireAbility("billing");
  const parsed = ResendInput.safeParse(raw);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Check the fields." };
  const d = parsed.data;
  const db = await getDb();
  const orgId = user.organizationId;
  if (!(await remitBelongs(db, orgId, d.remittanceClaimId, d.claimId))) return { ok: false, message: "That remittance does not belong to this claim." };
  const r = await submitCorrected(db, { orgId, actor: { userId: user.id }, adapter: clearinghouseFromEnv(), claimId: d.claimId, remittanceClaimId: d.remittanceClaimId, note: d.note ?? null, fixes: fixesOf(d) });
  revalidatePath("/billing");
  if (!r.ok) return { ok: false, message: r.problems.join("; ") };
  return { ok: true, message: `Corrected claim (Freq 7) sent via Waystar for $${(r.totalCents / 100).toFixed(2)}.` };
}

const VoidInput = z.object({ claimId: z.string().uuid(), remittanceClaimId: z.string().uuid().nullable(), note: z.string().trim().max(1000).optional() });

/** Voids a claim with the payer: an 837P frequency 8 citing the original ICN in REF*F8, through Waystar. Releases its units. */
export async function resendVoid(raw: z.input<typeof VoidInput>): Promise<Result> {
  const user = await requireAbility("billing");
  const parsed = VoidInput.safeParse(raw);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Check the fields." };
  const d = parsed.data;
  const db = await getDb();
  const orgId = user.organizationId;
  if (!(await remitBelongs(db, orgId, d.remittanceClaimId, d.claimId))) return { ok: false, message: "That remittance does not belong to this claim." };
  const r = await submitVoid(db, { orgId, actor: { userId: user.id }, adapter: clearinghouseFromEnv(), claimId: d.claimId, remittanceClaimId: d.remittanceClaimId, note: d.note ?? null });
  revalidatePath("/billing");
  if (!r.ok) return { ok: false, message: r.problems.join("; ") };
  return { ok: true, message: "Void (Freq 8) sent via Waystar. The claim's units go back on the authorization once the payer's 835 confirms the reversal." };
}

/** Bills a claim the payer denied outright (CLP02 4) again as a new frequency 1 claim with a new CLM01. */
export async function resendNewClaim(raw: z.input<typeof ResendInput>): Promise<Result> {
  const user = await requireAbility("billing");
  const parsed = ResendInput.safeParse(raw);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Check the fields." };
  const d = parsed.data;
  const db = await getDb();
  const orgId = user.organizationId;
  if (!(await remitBelongs(db, orgId, d.remittanceClaimId, d.claimId))) return { ok: false, message: "That remittance does not belong to this claim." };
  const r = await rebillDenied(db, { orgId, actor: { userId: user.id }, adapter: clearinghouseFromEnv(), claimId: d.claimId, remittanceClaimId: d.remittanceClaimId, note: d.note ?? null, fixes: fixesOf(d) });
  revalidatePath("/billing");
  if (!r.ok) return { ok: false, message: r.problems.join("; ") };
  return { ok: true, message: `New claim (Freq 1) sent via Waystar for $${(r.totalCents / 100).toFixed(2)}.` };
}

/** Fixes a claim Waystar or the payer's front end rejected before adjudication and sends it again as frequency 1. */
export async function resendRejected(raw: z.input<typeof ResendInput>): Promise<Result> {
  const user = await requireAbility("billing");
  const parsed = ResendInput.safeParse(raw);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Check the fields." };
  const d = parsed.data;
  const db = await getDb();
  const r = await resubmitRejected(db, { orgId: user.organizationId, actor: { userId: user.id }, adapter: clearinghouseFromEnv(), claimId: d.claimId, note: d.note ?? null, fixes: fixesOf(d) });
  revalidatePath("/billing");
  if (!r.ok) return { ok: false, message: r.problems.join("; ") };
  return { ok: true, message: `Corrected claim (Freq 1) resubmitted via Waystar for $${(r.totalCents / 100).toFixed(2)}.` };
}
