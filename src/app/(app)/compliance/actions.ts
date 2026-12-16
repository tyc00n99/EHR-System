"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { getDb, schema } from "@/db";
import { audited } from "@/db/audited";
import { requireAbility } from "@/lib/auth";
import { auditModeRefusal, canWriteCompliance, uploadRequestText } from "@/lib/compliance-matrix";
import { recordCredential, undoCredential, type CredentialUndo } from "@/lib/credential-record";
import { sendSms, smsConfigured } from "@/lib/sms";
import { assertZeroPhiEmail } from "@/lib/zero-phi-email";

/**
 * The Compliance inspector's writes (Dec 16, 2026). Each one asks for the ability the staff record
 * asks for (`view_team`) on top of the page's own (`review`), goes through `audited`, and hands back
 * what Undo needs. The surveyor's Audit mode is enforced here too: the form posts `auditMode`, and a
 * write that arrives with it on is refused, so a read-only view cannot be talked into a change.
 */

async function writer() {
  const user = await requireAbility("review");
  if (!canWriteCompliance(user.abilities)) throw new Error("You cannot change staff records.");
  return user;
}

function refresh(staffId: string) {
  revalidatePath("/compliance");
  revalidatePath(`/staff/${staffId}`);
  revalidatePath("/staff");
  revalidatePath("/me");
}

export type RenewalResult =
  | { ok: true; undo: { credentialId: string; linkedDocId: string | null; staffId: string } }
  | { ok: false; errors: Record<string, string> };

export async function logRenewal(staffId: string, fd: FormData): Promise<RenewalResult> {
  const refused = auditModeRefusal(fd);
  if (refused) return { ok: false, errors: { form: refused } };
  let user;
  try { user = await writer(); } catch (e) { return { ok: false, errors: { form: e instanceof Error ? e.message : "Not allowed." } }; }
  const res = await recordCredential(user.id, staffId, fd);
  if (!res.ok) return { ok: false, errors: res.errors };
  refresh(staffId);
  return { ok: true, undo: { credentialId: res.credentialId, linkedDocId: res.linkedDocId, staffId } };
}

/**
 * Takes back a renewal logged a moment ago. A file uploaded with it goes too; a file that was
 * already on the record (the caregiver's own upload) stays, unattached, as it was.
 */
export async function undoRenewal(undo: CredentialUndo): Promise<{ ok: boolean; error?: string }> {
  let user;
  try { user = await writer(); } catch (e) { return { ok: false, error: e instanceof Error ? e.message : "Not allowed." }; }
  const res = await undoCredential(user.id, undo);
  if (!res.ok) return res;
  refresh(undo.staffId);
  return { ok: true };
}

/**
 * Asks a caregiver for a document. A text when texting is on and they agreed to texts; otherwise
 * an in-app message to their login. Either way the words name only the agency and where to sign in.
 */
export async function requestPdfUpload(staffId: string, auditMode = false): Promise<{ ok: true; via: "sms" | "message" } | { ok: false; error: string }> {
  if (auditMode) return { ok: false, error: "Audit mode is read-only." };
  let user;
  try { user = await writer(); } catch (e) { return { ok: false, error: e instanceof Error ? e.message : "Not allowed." }; }
  const db = await getDb();
  const [s] = await db.select({ id: schema.staff.id, firstName: schema.staff.firstName, phone: schema.staff.phone, smsConsent: schema.staff.smsConsent }).from(schema.staff).where(eq(schema.staff.id, staffId)).limit(1);
  if (!s) return { ok: false, error: "That team member is not on file." };
  const [org] = await db.select({ name: schema.organizations.name }).from(schema.organizations).where(eq(schema.organizations.id, user.organizationId)).limit(1);
  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host") ?? "evvorahealth.com"}`;
  const body = uploadRequestText(org?.name ?? "", origin);
  // The same zero-PHI guard every email passes: no PMI, SSN, clinical words or client names.
  const clients = await db.select({ f: schema.people.firstName, l: schema.people.lastName }).from(schema.people);
  assertZeroPhiEmail("", body, null, { clientNames: clients.map((c) => `${c.f} ${c.l}`) });

  const w = audited(db, { userId: user.id });
  if (smsConfigured() && s.smsConsent && s.phone) {
    const sent = await sendSms(s.phone, body);
    if (sent.sent) return { ok: true, via: "sms" };
  }
  const [login] = await db.select({ id: schema.users.id }).from(schema.users).where(and(eq(schema.users.staffId, s.id), eq(schema.users.active, true))).limit(1);
  if (!login) return { ok: false, error: `${s.firstName} has no login and cannot be texted. Add a login or turn on texting first.` };
  await w.insert(schema.messages, { senderId: user.id, recipientId: login.id, body, kind: "text" });
  revalidatePath("/messages");
  return { ok: true, via: "message" };
}
