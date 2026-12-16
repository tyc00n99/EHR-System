import "server-only";
import { and, eq } from "drizzle-orm";
import { getDb, schema, type Db } from "@/db";
import { audited } from "@/db/audited";
import { deleteFile } from "./storage";
import { storeStaffFile } from "./staff-file-store";
import { textLayerFrom } from "./document-text";
import { categoryForCredential } from "./staff-documents";
import { credentialSchema, fieldErrors, formToObject } from "./validation";

export type RecordResult = { ok: true; credentialId: string; linkedDocId: string | null } | { ok: false; errors: Record<string, string> };

/**
 * Records one personnel-file credential with the paper behind it (Dec 16, 2026: pulled out of
 * `addCredential` so the staff record and the Compliance inspector write the same row the same
 * way). The paper is a new file under `file`, or `existingDocId`, a document already on this
 * person's file that is not yet attached to anything (one they uploaded from My Hub).
 * Callers check abilities first; this function does not.
 */
export async function recordCredential(userId: string, staffId: string, fd: FormData, handle?: Db): Promise<RecordResult> {
  const parsed = credentialSchema.safeParse({ ...formToObject(fd), staffId });
  if (!parsed.success) return { ok: false, errors: fieldErrors(parsed.error) };
  const file = fd.get("file");
  const attached = file instanceof File && file.size > 0 ? file : null;
  const db = handle ?? (await getDb());

  let existing: { id: string } | null = null;
  const existingId = String(fd.get("existingDocId") ?? "").trim();
  if (!attached && existingId) {
    const [doc] = await db.select({ id: schema.staffDocuments.id, staffId: schema.staffDocuments.staffId, credentialId: schema.staffDocuments.credentialId })
      .from(schema.staffDocuments).where(eq(schema.staffDocuments.id, existingId)).limit(1);
    if (!doc || doc.staffId !== staffId || doc.credentialId) return { ok: false, errors: { file: "That file is not available to attach." } };
    existing = { id: doc.id };
  }

  // Every personnel-file item except the date of hire has to be backed by a document. Position
  // requirements can rest on a written source; the two first-contact items are dates.
  const type = parsed.data.type;
  const paper = attached || existing;
  if (!paper && type !== "position_requirements" && !type.startsWith("first_")) return { ok: false, errors: { file: "Attach the document that shows this" } };
  if (!paper && type === "position_requirements" && !parsed.data.note?.trim()) return { ok: false, errors: { note: "Say how they meet the requirements, or attach the document" } };

  const { hours, ...rest } = parsed.data;
  const w = audited(db, { userId });
  const row = await w.insert(schema.staffCredentials, { ...rest, hours: hours != null ? hours.toFixed(1) : null });
  if (attached) {
    const read = textLayerFrom(String(fd.get("extractedText") ?? ""), String(fd.get("extractionSummary") ?? ""));
    const stored = await storeStaffFile(userId, staffId, attached, { category: categoryForCredential(rest.type), title: rest.title, credentialId: row.id, read });
    if (stored.error) {
      await w.delete(schema.staffCredentials, row.id);
      return { ok: false, errors: { file: stored.error } };
    }
  }
  if (existing) await w.update(schema.staffDocuments, existing.id, { credentialId: row.id, category: categoryForCredential(rest.type) });
  return { ok: true, credentialId: row.id, linkedDocId: existing?.id ?? null };
}

export interface CredentialUndo { credentialId: string; linkedDocId: string | null; staffId: string }

/**
 * Takes back a credential recorded a moment ago. A file uploaded with it goes too; a file that was
 * already on the record (the caregiver's own upload) stays, unattached, as it was.
 */
export async function undoCredential(userId: string, undo: CredentialUndo, handle?: Db): Promise<{ ok: true } | { ok: false; error: string }> {
  const db = handle ?? (await getDb());
  const [cred] = await db.select().from(schema.staffCredentials).where(eq(schema.staffCredentials.id, undo.credentialId)).limit(1);
  if (!cred || cred.staffId !== undo.staffId) return { ok: false, error: "That renewal is no longer on the record." };
  const docs = await db.select().from(schema.staffDocuments).where(and(eq(schema.staffDocuments.credentialId, cred.id), eq(schema.staffDocuments.staffId, cred.staffId)));
  const w = audited(db, { userId });
  for (const d of docs) {
    if (d.id === undo.linkedDocId) { await w.update(schema.staffDocuments, d.id, { credentialId: null }); continue; }
    await w.delete(schema.staffDocuments, d.id);
    await deleteFile(d.filePath);
  }
  await w.delete(schema.staffCredentials, cred.id);
  return { ok: true };
}
