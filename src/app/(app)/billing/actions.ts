"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { audited } from "@/db/audited";
import { billingUnitCaps, claims, denialWorkups, remittanceClaims, serviceAgreements, users, visitEdits, visits } from "@/db/schema";
import { applyRemittance, billableLines, prepareCorrection, runClaims, voidBatch } from "@/billing/claims";
import { clearinghouseFromEnv } from "@/billing/clearinghouse";
import { billingEvent } from "@/billing/events";
import { holdKind } from "@/billing/scrub";
import { DHS_EDIT_REASON_CODES } from "@/evv/dhs-codes";
import { mirrorEdit } from "@/evv/bridge";
import { defaultOrganizationId } from "@/evv/context";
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
  const orgId = await defaultOrganizationId(db);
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
  const r = await voidBatch(db, await defaultOrganizationId(db), { userId: user.id }, batchId);
  if (!r.ok) return { ok: false, problems: [r.message ?? "Could not take this file back."] };
  revalidatePath("/billing");
  return { ok: true, message: "Taken back. Those notes are ready to send again." };
}

/** The line as billing sees it now, with units counted in date order. */
async function currentLine(visitId: string) {
  const db = await getDb();
  const orgId = await defaultOrganizationId(db);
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
  const { db, orgId, line } = await currentLine(visitId);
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
  const orgId = await defaultOrganizationId(db);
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
  const orgId = await defaultOrganizationId(db);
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
  await billingEvent(db, { userId: user.id }, { orgId: await defaultOrganizationId(db), action: "sign_link", visitId, after: { texted }, reason: "Client signature requested from billing" });
}

/** Reads an uploaded 835 ERA and posts it onto the claims it names. */
export async function uploadEra(fd: FormData): Promise<Result> {
  const user = await requireAbility("billing");
  const file = fd.get("file");
  if (!(file instanceof File) || !file.size) return { ok: false, message: "Choose an 835 file." };
  if (file.size > 5 * 1024 * 1024) return { ok: false, message: "That file is over 5 MB; an 835 is usually far smaller." };
  const db = await getDb();
  const orgId = await defaultOrganizationId(db);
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
  const orgId = await defaultOrganizationId(db);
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
