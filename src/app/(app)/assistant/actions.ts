"use server";

import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { audited } from "@/db/audited";
import { canViewPerson, getPerson } from "@/db/queries";
import { executeApproved, type ApproveInput } from "@/lib/ai/assistant/execute";
import { DRAFT_LABEL } from "@/lib/ai/assistant/types";
import { requireAbility, requireUser } from "@/lib/auth";
import { textLayerFrom } from "@/lib/document-text";
import { putFile } from "@/lib/storage";

/**
 * What EVVora AI writes, and only when the person asks (Dec 10, 2026). The assistant itself never
 * writes. Two doors: "Save summary" keeps the text in the person's own History, and, for a draft
 * about one client, "Save to chart" files the reviewed text in that client's Documents. Both keep
 * plain text: the assistant produces no PDF (Tycoon's spec).
 */

const SaveInput = z.object({
  title: z.string().trim().min(1).max(300),
  kind: z.enum(["briefing", "progress_review", "incident_report", "appeal", "answer"]),
  body: z.string().trim().min(1).max(40000),
  personId: z.uuid().optional(),
});

export async function saveSummaryToHistory(input: z.input<typeof SaveInput>): Promise<{ ok?: true; id?: string; message: string }> {
  const user = await requireUser();
  const parsed = SaveInput.safeParse(input);
  if (!parsed.success) return { message: "There is nothing to save yet." };
  const d = parsed.data;
  const personId = d.personId && (await canViewPerson(user, d.personId)) ? d.personId : null;
  const db = await getDb();
  const row = await audited(db, { userId: user.id }).insert(schema.assistantSummaries, { userId: user.id, personId, title: d.title.slice(0, 300), kind: d.kind, body: d.body });
  revalidatePath("/");
  return { ok: true, id: row.id, message: "Saved to History." };
}

export interface HistoryEntry { id: string; title: string; kind: string; createdAt: string }

/** The person's own saved summaries, newest first. Titles only; the text loads when one is opened. */
export async function listHistory(): Promise<HistoryEntry[]> {
  const user = await requireUser();
  const db = await getDb();
  const rows = await db.select({ id: schema.assistantSummaries.id, title: schema.assistantSummaries.title, kind: schema.assistantSummaries.kind, createdAt: schema.assistantSummaries.createdAt })
    .from(schema.assistantSummaries).where(eq(schema.assistantSummaries.userId, user.id)).orderBy(desc(schema.assistantSummaries.createdAt)).limit(100);
  return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
}

/** One saved summary. Opening it is logged the way a reveal is. */
export async function openHistory(id: string): Promise<{ title: string; body: string; createdAt: string } | null> {
  const user = await requireUser();
  if (!z.uuid().safeParse(id).success) return null;
  const db = await getDb();
  const [row] = await db.select().from(schema.assistantSummaries).where(and(eq(schema.assistantSummaries.id, id), eq(schema.assistantSummaries.userId, user.id))).limit(1);
  if (!row) return null;
  await audited(db, { userId: user.id }).event("reveal", row.id, "assistant_summaries", { personId: row.personId });
  return { title: row.title, body: row.body, createdAt: row.createdAt.toISOString() };
}

export async function deleteHistory(id: string): Promise<{ ok?: true; message: string }> {
  const user = await requireUser();
  if (!z.uuid().safeParse(id).success) return { message: "Not found." };
  const db = await getDb();
  const [row] = await db.select({ id: schema.assistantSummaries.id }).from(schema.assistantSummaries).where(and(eq(schema.assistantSummaries.id, id), eq(schema.assistantSummaries.userId, user.id))).limit(1);
  if (!row) return { message: "Not found." };
  await audited(db, { userId: user.id }).delete(schema.assistantSummaries, row.id);
  return { ok: true, message: "Removed from History." };
}

const ChartInput = z.object({
  personId: z.uuid(),
  kind: z.enum(["progress_summary", "incident_report", "message", "other"]),
  title: z.string().trim().min(3).max(160),
  body: z.string().trim().min(20).max(20000),
  reviewed: z.literal(true),
});

/**
 * Files a reviewed EVVora AI summary in the client's Documents as a text file, under "Other file"
 * so it never counts toward a required checklist item. Same rule as uploading a file:
 * `manage_people`, and the person must be on the reviewer's caseload. Audited like any upload.
 */
export async function saveDraftToDocuments(input: z.input<typeof ChartInput>): Promise<{ ok?: true; message: string }> {
  const user = await requireAbility("manage_people");
  const parsed = ChartInput.safeParse(input);
  if (!parsed.success) return { message: parsed.error.issues.some((i) => i.path[0] === "reviewed") ? "Tick that you reviewed the summary first." : "The summary needs a title and some text." };
  const d = parsed.data;
  if (!(await canViewPerson(user, d.personId))) return { message: "This person is not on your caseload." };
  const person = await getPerson(d.personId);
  if (!person) return { message: "Client not found." };
  const db = await getDb();
  const [type] = await db.select().from(schema.documentTypes).where(eq(schema.documentTypes.key, "other")).limit(1);
  if (!type) return { message: "The 'Other file' document type is missing. Check Settings, Client documents." };

  const approvedBy = user.staffName ?? user.email;
  const approvedAt = new Date().toLocaleDateString("en-US", { timeZone: "America/Chicago", month: "long", day: "numeric", year: "numeric" });
  const text = `${d.title}\n\n${d.body}\n\nReviewed and approved by ${approvedBy}, ${approvedAt}. Prepared with EVVora AI.\n`;
  const bytes = new TextEncoder().encode(text);
  const rel = `clients/${person.id}/${randomUUID()}.txt`;
  await putFile(rel, bytes, "text/plain");
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
  await audited(db, { userId: user.id }).insert(schema.clientDocuments, {
    ...(textLayerFrom(d.body, `${DRAFT_LABEL[d.kind]} prepared with EVVora AI, approved by ${approvedBy}`) ?? {}),
    personId: person.id,
    documentTypeId: type.id,
    category: "other",
    title: d.title,
    fileName: `${d.title.replace(/[^\w .-]+/g, "").slice(0, 80) || "EVVora AI summary"}.txt`,
    filePath: rel,
    mimeType: "text/plain",
    sizeBytes: bytes.byteLength,
    effectiveOn: today,
    note: `Prepared with EVVora AI; reviewed and approved by ${approvedBy}.`,
    uploadedBy: user.id,
  });
  revalidatePath(`/clients/${person.id}`);
  return { ok: true, message: `Saved to ${person.firstName}'s chart.` };
}

/**
 * Agent 2.0: a person pressed Approve on an EVVora AI action card (Dec 12, 2026). Everything is
 * checked again in `executeApproved`: the confirmation, the input, the approver's abilities and
 * caseload. Shift cover reuses the Schedule screen's own actions, so its guardrails apply as-is.
 */
export async function executeApprovedAction(input: ApproveInput): Promise<{ ok: boolean; message: string }> {
  const user = await requireUser();
  const db = await getDb();
  const { assignDspCover, broadcastOpenShift } = await import("@/app/(app)/scheduling/actions");
  const r = await executeApproved(db, user, input, { assignCover: assignDspCover, offerShift: broadcastOpenShift });
  for (const p of r.paths ?? []) revalidatePath(p);
  return { ok: r.ok, message: r.message };
}
