"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb, schema } from "@/db";
import { audited } from "@/db/audited";
import { requireUser } from "@/lib/auth";
import { hashPassword, verifyPassword } from "@/lib/password";
import { isDictationLanguage } from "@/lib/languages";
import { isSignatureStyle } from "@/lib/signature-styles";
import { fieldErrors, formToObject, passwordChangeSchema, type ActionState } from "@/lib/validation";

export async function changePassword(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser();
  const parsed = passwordChangeSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };
  const db = await getDb();
  const [row] = await db.select().from(schema.users).where(eq(schema.users.id, user.id)).limit(1);
  if (!row || !(await verifyPassword(parsed.data.current, row.passwordHash))) return { errors: { current: "Current password is not correct" } };
  await audited(db, { userId: user.id }).update(schema.users, user.id, { passwordHash: await hashPassword(parsed.data.next) });
  return { message: "Password changed." };
}

/**
 * The caregiver's own handwritten signature style. Changes only future signatures: every signed note
 * keeps the style frozen onto it at signing (visits.staff_signature_style).
 */
export async function setMySignatureStyle(style: string): Promise<{ ok: boolean; message: string }> {
  const user = await requireUser();
  if (!user.staffId) return { ok: false, message: "This login has no staff record." };
  if (!isSignatureStyle(style)) return { ok: false, message: "Choose one of the three styles." };
  const db = await getDb();
  await audited(db, { userId: user.id }).update(schema.staff, user.staffId, { signatureStyle: style });
  revalidatePath("/me");
  return { ok: true, message: "Signature style saved. It applies to notes you sign from now on." };
}

/**
 * The language this caregiver dictates shift notes in (Dec 14, 2026). Remembered across shifts; the
 * note itself is always written in English.
 */
export async function setPreferredLanguageAction(language: string): Promise<{ ok: boolean; message: string }> {
  const user = await requireUser();
  if (!user.staffId) return { ok: false, message: "This login has no staff record." };
  if (!isDictationLanguage(language)) return { ok: false, message: "Choose one of the listed languages." };
  const db = await getDb();
  await audited(db, { userId: user.id }).update(schema.staff, user.staffId, { preferredLanguage: language });
  return { ok: true, message: "Dictation language saved." };
}
