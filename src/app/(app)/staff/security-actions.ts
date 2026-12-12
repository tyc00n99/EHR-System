"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb, schema } from "@/db";
import { forgetTrusted, requireUser } from "@/lib/auth";
import { regenerateRecoveryCodes, resetTwoStep, revokePasskey } from "@/lib/staff-auth/service";

type Result = { ok: true; message: string; codes?: string[] } | { ok: false; message: string };

/** Yourself always; anyone else needs manage_staff (the Login tab's own gate). */
async function actorFor(userId: string) {
  const me = await requireUser();
  if (me.id !== userId && !me.abilities.includes("manage_staff")) return null;
  return me;
}

export async function removePasskeyAction(userId: string, passkeyId: string, staffId: string): Promise<Result> {
  const me = await actorFor(userId);
  if (!me) return { ok: false, message: "You can't change this login." };
  const db = await getDb();
  const [key] = await db.select({ id: schema.userPasskeys.id }).from(schema.userPasskeys).where(and(eq(schema.userPasskeys.id, passkeyId), eq(schema.userPasskeys.userId, userId))).limit(1);
  if (!key) return { ok: false, message: "That device is already removed." };
  await revokePasskey(db, me.id, passkeyId, new Date());
  revalidatePath(`/staff/${staffId}`);
  return { ok: true, message: "Removed. That device signs in with the password now." };
}

export async function resetTwoStepAction(userId: string, staffId: string): Promise<Result> {
  const me = await actorFor(userId);
  if (!me || me.id === userId) return { ok: false, message: "Ask another administrator to reset your own two-step." };
  const db = await getDb();
  await resetTwoStep(db, me.id, userId, new Date());
  revalidatePath(`/staff/${staffId}`);
  return { ok: true, message: "Two-step is reset. They set it up again at their next sign-in." };
}

export async function forgetTrustedAction(userId: string, staffId: string): Promise<Result> {
  const me = await actorFor(userId);
  if (!me) return { ok: false, message: "You can't change this login." };
  await forgetTrusted(userId);
  revalidatePath(`/staff/${staffId}`);
  return { ok: true, message: "Every computer will ask for the code again." };
}

export async function newRecoveryCodesAction(userId: string, staffId: string): Promise<Result> {
  const me = await requireUser();
  if (me.id !== userId) return { ok: false, message: "Only the person can make their own recovery codes." };
  const db = await getDb();
  const [u] = await db.select({ on: schema.users.totpEnabledAt }).from(schema.users).where(eq(schema.users.id, userId)).limit(1);
  if (!u?.on) return { ok: false, message: "Two-step isn't on for this login yet." };
  const codes = await regenerateRecoveryCodes(db, userId);
  revalidatePath(`/staff/${staffId}`);
  return { ok: true, message: "New recovery codes. The old ones no longer work.", codes };
}
