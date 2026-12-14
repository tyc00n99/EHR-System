"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb, schema } from "@/db";
import { audited } from "@/db/audited";
import { requireAbility } from "@/lib/auth";
import { returnNote } from "../visits/record-actions";

const { adminTasks } = schema;

/** Saves the coaching note and moves the task to Resolved. */
export async function resolveTask(taskId: string, note: string): Promise<{ ok?: boolean; message: string }> {
  const user = await requireAbility("review");
  const text = note.trim();
  if (text.length < 3) return { message: "Write what you did about it before resolving." };
  const db = await getDb();
  const [t] = await db.select().from(adminTasks).where(eq(adminTasks.id, taskId)).limit(1);
  if (!t) return { message: "Task not found." };
  if (t.status === "resolved") return { message: "Already resolved." };
  await audited(db, { userId: user.id }).update(adminTasks, t.id, { status: "resolved", resolutionNote: text.slice(0, 4000), resolvedAt: new Date(), resolvedBy: user.id });
  revalidatePath("/compliance");
  return { ok: true, message: "Marked coached and resolved." };
}

/** Saves the coaching note without resolving. */
export async function saveTaskNote(taskId: string, note: string): Promise<{ ok?: boolean; message: string }> {
  const user = await requireAbility("review");
  const db = await getDb();
  const [t] = await db.select().from(adminTasks).where(eq(adminTasks.id, taskId)).limit(1);
  if (!t) return { message: "Task not found." };
  await audited(db, { userId: user.id }).update(adminTasks, t.id, { resolutionNote: note.trim().slice(0, 4000) || null });
  revalidatePath("/compliance");
  return { ok: true, message: "Saved." };
}

/** Returns the flagged note to the caregiver for revision. */
export async function returnFlaggedNote(taskId: string, reason: string): Promise<{ ok?: boolean; message: string }> {
  await requireAbility("review");
  const db = await getDb();
  const [t] = await db.select().from(adminTasks).where(eq(adminTasks.id, taskId)).limit(1);
  if (!t?.visitId) return { message: "This task has no note to return." };
  const r = await returnNote(t.visitId, reason.trim() || "Audit protection: this narrative closely matches an earlier note. Rewrite it with details specific to this visit.");
  revalidatePath("/compliance");
  return { ok: /Returned/.test(r.message ?? ""), message: r.message ?? "Could not return the note." };
}
