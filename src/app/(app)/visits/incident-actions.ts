"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { addFollowUp, logNotice, reopenNotice } from "@/db/incidents";
import { requireUser } from "@/lib/auth";
import { canLogNotices, NOTICE_METHODS, type IncidentStatus } from "@/lib/incidents";

export type IncidentActionResult = { ok: true; status?: IncidentStatus; undoSnapshot?: { noticeId: string } } | { ok: false; error: string };

const id = z.string().uuid();
const logSchema = z.object({
  noticeId: id,
  referenceCode: z.string().trim().max(80).optional().default(""),
  method: z.enum(NOTICE_METHODS),
});

async function visitOfNotice(noticeId: string) {
  const db = await getDb();
  const [row] = await db.select({ visitId: schema.incidentReports.visitId }).from(schema.incidentNotices)
    .innerJoin(schema.incidentReports, eq(schema.incidentReports.id, schema.incidentNotices.incidentId))
    .where(eq(schema.incidentNotices.id, noticeId)).limit(1);
  return row?.visitId ?? null;
}

function revalidateIncident(visitId: string | null) {
  if (visitId) revalidatePath(`/visits/${visitId}`);
  revalidatePath("/visits");
  revalidatePath("/attention");
}

async function officeUser() {
  const user = await requireUser();
  return canLogNotices(user.abilities) ? user : null;
}

/** Marks a required notice reported. Returns what Undo needs. */
export async function logIncidentNoticeAction(input: { noticeId: string; referenceCode?: string; method: string }): Promise<IncidentActionResult> {
  const user = await officeUser();
  if (!user) return { ok: false, error: "Only office staff who review notes can log notices." };
  const parsed = logSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Choose how the notice was made." };
  const res = await logNotice(await getDb(), { userId: user.id }, parsed.data);
  if (!res.ok) return res;
  revalidateIncident(await visitOfNotice(parsed.data.noticeId));
  return { ok: true, status: res.status, undoSnapshot: { noticeId: parsed.data.noticeId } };
}

/** Undo from the toast: the notice is open again, exactly as it was. */
export async function reopenIncidentNoticeAction(input: { noticeId: string }): Promise<IncidentActionResult> {
  const user = await officeUser();
  if (!user) return { ok: false, error: "Only office staff who review notes can change notices." };
  const parsed = z.object({ noticeId: id }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "That notice was not found." };
  const res = await reopenNotice(await getDb(), { userId: user.id }, parsed.data.noticeId);
  if (!res.ok) return res;
  revalidateIncident(await visitOfNotice(parsed.data.noticeId));
  return { ok: true, status: res.status };
}

export async function addIncidentFollowUpNoteAction(input: { incidentId: string; body: string }): Promise<IncidentActionResult> {
  const user = await officeUser();
  if (!user) return { ok: false, error: "Only office staff who review notes can add follow-ups." };
  const parsed = z.object({ incidentId: id, body: z.string().trim().min(3, "Write the update first.").max(4000) }).safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Write the update first." };
  const db = await getDb();
  const res = await addFollowUp(db, { userId: user.id }, parsed.data.incidentId, parsed.data.body);
  if (!res.ok) return res;
  const [r] = await db.select({ visitId: schema.incidentReports.visitId }).from(schema.incidentReports).where(eq(schema.incidentReports.id, parsed.data.incidentId)).limit(1);
  revalidateIncident(r?.visitId ?? null);
  return { ok: true };
}
