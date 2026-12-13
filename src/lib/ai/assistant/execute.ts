import "server-only";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { schema, type Db, currentOrganizationId } from "@/db";
import { audited } from "@/db/audited";
import { dmProblemFor } from "@/db/message-queries";
import { canViewPerson } from "@/db/queries";
import { prepareCorrection } from "@/billing/claims";
import { billingEvent } from "@/billing/events";
import { lockedMessage } from "@/billing/notes";
import type { Ability } from "@/lib/abilities";
import type { CurrentUser } from "@/lib/auth";
import { issueClientCode } from "@/lib/client-code";
import type { AssistantActionKind } from "./types";

/**
 * Agent 2.0's one door for writes (Dec 12, 2026). EVVora AI only ever proposes an action card; this
 * runs once a person presses its button. Every call needs `confirmed: true`, a valid input, the
 * same ability the screen for that work needs, and each client in it on the approver's caseload.
 * Every approved action writes its own audited rows plus one "approve" audit entry naming the
 * action and that it came from an EVVora AI card.
 *
 * What this never does, whatever the input: sign or accept a caregiver's note, submit a claim to
 * Waystar, or clock anyone out. A corrected claim is staged in the queue for a person to send.
 */

const confirmed = z.literal(true);
export const ApproveInput = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("cover_shift"), confirmed, shiftId: z.uuid(), staffId: z.uuid().optional() }),
  z.object({ kind: z.literal("stage_corrected_claim"), confirmed, claimId: z.uuid(), remittanceClaimId: z.uuid().nullable() }),
  z.object({ kind: z.literal("return_held_note"), confirmed, visitId: z.uuid(), message: z.string().trim().min(10).max(1200) }),
  z.object({ kind: z.literal("send_signing_codes"), confirmed, personIds: z.array(z.uuid()).min(1).max(40) }),
  z.object({ kind: z.literal("send_message"), confirmed, recipientUserId: z.uuid(), body: z.string().trim().min(1).max(4000) }),
]);
export type ApproveInput = z.input<typeof ApproveInput>;

export const APPROVE_ABILITY: Record<AssistantActionKind, Ability | null> = {
  cover_shift: "schedule",
  stage_corrected_claim: "billing",
  return_held_note: "edit_visits",
  send_signing_codes: "manage_people",
  send_message: null,
};

/** The scheduling writes reuse the Schedule screen's own server actions, which re-run every guardrail. */
export interface ApproveOps {
  assignCover(shiftId: string, staffId: string): Promise<{ ok?: boolean; message: string }>;
  offerShift(shiftId: string): Promise<{ ok?: boolean; message: string }>;
}

export interface ApproveResult { ok: boolean; message: string; /** What changed, for revalidation. */ paths?: string[] }

export async function executeApproved(db: Db, user: CurrentUser, raw: unknown, ops: ApproveOps): Promise<ApproveResult> {
  if (!raw || typeof raw !== "object" || (raw as { confirmed?: unknown }).confirmed !== true) return { ok: false, message: "Approve the card first. Nothing was changed." };
  const parsed = ApproveInput.safeParse(raw);
  if (!parsed.success) return { ok: false, message: "That action could not be read. Nothing was changed." };
  const a = parsed.data;
  const need = APPROVE_ABILITY[a.kind];
  if (need && !user.abilities.includes(need)) return { ok: false, message: "That action is outside what your role can do." };

  const w = audited(db, { userId: user.id });
  const approve = (recordId: string | null, table: string, after: Record<string, unknown>) =>
    w.event("approve", recordId, table, { action: a.kind, approvedVia: "EVVora AI action card", ...after });

  switch (a.kind) {
    case "cover_shift": {
      const [s] = await db.select({ personId: schema.shifts.personId }).from(schema.shifts).where(eq(schema.shifts.id, a.shiftId)).limit(1);
      if (!s) return { ok: false, message: "That shift is gone." };
      if (!(await canViewPerson(user, s.personId))) return { ok: false, message: "This client is not on your caseload." };
      const r = a.staffId ? await ops.assignCover(a.shiftId, a.staffId) : await ops.offerShift(a.shiftId);
      if (!r.ok) return { ok: false, message: r.message };
      await approve(a.shiftId, "shifts", { personId: s.personId, staffId: a.staffId ?? null, mode: a.staffId ? "assign" : "offer_all" });
      return { ok: true, message: r.message, paths: ["/scheduling"] };
    }

    case "stage_corrected_claim": {
      // One agency per database; the claim's own organisation scopes every write below.
      const [c] = await db.select({ id: schema.claims.id, orgId: schema.claims.organizationId, personId: schema.claims.personId, status: schema.claims.status }).from(schema.claims)
        .where(eq(schema.claims.id, a.claimId)).limit(1);
      if (!c) return { ok: false, message: "That claim was not found." };
      const orgId = c.orgId;
      if (!(await canViewPerson(user, c.personId))) return { ok: false, message: "This client is not on your caseload." };
      if (c.status !== "denied" && c.status !== "paid") return { ok: false, message: "Only a denied or short-paid claim can be corrected here. Fix a rejection from the Waystar queue." };
      if (a.remittanceClaimId) {
        const [rc] = await db.select({ claimId: schema.remittanceClaims.claimId }).from(schema.remittanceClaims).where(eq(schema.remittanceClaims.id, a.remittanceClaimId)).limit(1);
        if (rc?.claimId !== c.id) return { ok: false, message: "That remittance does not belong to this claim." };
      }
      // Staged only: a replacement version beside the original, signed off by the approver. The
      // claim's own status is untouched and nothing goes to Waystar from here.
      const v = await prepareCorrection(db, { orgId, actor: { userId: user.id }, claimId: c.id, kind: "replace" });
      if (!v.ok) return { ok: false, message: v.message };
      await db.transaction(async (tx) => {
        await audited(tx, { userId: user.id }).insert(schema.denialWorkups, { organizationId: orgId, claimId: c.id, remittanceClaimId: a.remittanceClaimId, dhsReasonCode: null, frequencyCode: "7", claimVersionId: v.versionId, note: "Staged from an EVVora AI action card", signedOffBy: user.id });
        await billingEvent(tx, { userId: user.id }, { orgId, action: "denial.rebill", claimId: c.id, after: { claimVersionId: v.versionId, frequencyCode: "7" }, reason: "Corrected claim staged from an EVVora AI action card" });
      });
      await approve(c.id, "claims", { personId: c.personId, claimVersionId: v.versionId, submitted: false });
      return { ok: true, message: "Corrected claim staged in the Waystar queue for review. Nothing was sent.", paths: ["/billing"] };
    }

    case "return_held_note": {
      const [v] = await db.select().from(schema.visits).where(eq(schema.visits.id, a.visitId)).limit(1);
      if (!v) return { ok: false, message: "Note not found." };
      if (!(await canViewPerson(user, v.personId))) return { ok: false, message: "This client is not on your caseload." };
      if (v.lockedAt) return { ok: false, message: lockedMessage(v) ?? "This note is locked." };
      const [login] = await db.select({ id: schema.users.id, active: schema.users.active }).from(schema.users).where(eq(schema.users.staffId, v.staffId)).limit(1);
      const message = a.message.replace(/\s*·\s*/g, ", ");
      await db.transaction(async (tx) => {
        const t = audited(tx, { userId: user.id });
        // The same fields the Notes screen's Return writes. Nothing here signs or accepts the note.
        await t.update(schema.visits, v.id, { approvedAt: null, approvedBy: null, returnedAt: new Date(), returnedBy: user.id, returnReason: message.slice(0, 400), updatedBy: user.id });
        if (login?.active && login.id !== user.id) await t.insert(schema.messages, { senderId: user.id, recipientId: login.id, body: message, kind: "text" });
      });
      await approve(v.id, "visits", { personId: v.personId, messaged: Boolean(login?.active) });
      return { ok: true, message: login?.active ? "Returned, and the caregiver has your message in EVVora Messages." : "Returned. The caregiver has no login, so tell them in person.", paths: [`/clients/${v.personId}`, "/visits", "/messages"] };
    }

    case "send_signing_codes": {
      const [org] = await db.select({ name: schema.organizations.name }).from(schema.organizations).where(eq(schema.organizations.id, await currentOrganizationId(db))).limit(1);
      let issued = 0, texted = 0;
      const skipped: string[] = [];
      for (const id of [...new Set(a.personIds)]) {
        const [p] = await db.select({ id: schema.people.id, firstName: schema.people.firstName, phone: schema.people.phone, smsConsent: schema.people.smsConsent, status: schema.people.status, hash: schema.people.signatureCodeHash })
          .from(schema.people).where(eq(schema.people.id, id)).limit(1);
        if (!p || p.status !== "active" || !(await canViewPerson(user, p.id))) { skipped.push(id); continue; }
        // The plain code never comes back to the browser: it is texted, or read back later from the
        // client's record by someone allowed to reveal it.
        const r = await issueClientCode(db, user.id, p, org?.name ?? "EVVora");
        issued++;
        if (r.texted) texted++;
        await approve(p.id, "people", { field: "signatureCode", texted: r.texted, replaced: Boolean(p.hash) });
      }
      if (!issued) return { ok: false, message: "None of those clients could be given a code." };
      const rest = issued - texted;
      return { ok: true, message: `Issued ${issued} signing code${issued === 1 ? "" : "s"}${texted ? `, ${texted} texted` : ""}.${rest ? ` Read the other ${rest} out from each client's record.` : ""}`, paths: ["/clients"] };
    }

    case "send_message": {
      const problem = await dmProblemFor({ userId: user.id, role: user.role }, a.recipientUserId);
      if (problem) return { ok: false, message: problem };
      const msg = await w.insert(schema.messages, { senderId: user.id, recipientId: a.recipientUserId, body: a.body.replace(/\s*·\s*/g, ", "), kind: "text" });
      await approve(msg.id, "messages", { recipientUserId: a.recipientUserId });
      return { ok: true, message: "Sent in EVVora Messages.", paths: ["/messages"] };
    }
  }
}
