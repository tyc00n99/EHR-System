import "server-only";
import { randomUUID } from "node:crypto";
import { getDb, schema } from "@/db";
import { audited } from "@/db/audited";
import { textLayerFor, type TextLayer } from "./document-text";
import { putFile } from "./storage";
import type { StaffDocumentCategory as Category } from "./staff-documents";

/**
 * Stores one uploaded file on a staff member's record (Dec 16, 2026: moved out of
 * `staff/document-actions.ts`, where being exported from a "use server" file made it a callable
 * endpoint with no permission check). Callers check who may write first.
 */
const ALLOWED: Record<string, string> = {
  "application/pdf": ".pdf",
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/heic": ".heic",
  "application/msword": ".doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
};
export const MAX_BYTES = 25 * 1024 * 1024;

/** Validates and stores one uploaded file for a staff member. Shared by the two forms that take one. */
export async function storeStaffFile(
  userId: string,
  staffId: string,
  file: File,
  meta: { category: Category; title: string; note?: string | null; credentialId?: string | null; /** A text layer already read from this file; otherwise the file is read here. */ read?: TextLayer | null },
): Promise<{ id?: string; error?: string }> {
  const ext = ALLOWED[file.type] ?? (file.name.toLowerCase().endsWith(".pdf") ? ".pdf" : null);
  if (!ext) return { error: "Use a PDF, image, or Word document" };
  if (file.size > MAX_BYTES) return { error: "Files must be under 25 MB" };
  const path = `staff/${staffId}/${randomUUID()}${ext}`;
  await putFile(path, new Uint8Array(await file.arrayBuffer()), file.type || "application/pdf");
  // The searchable text, read once. A read that was already done on this file rides in on `meta.read`.
  const layer = meta.read ?? (await textLayerFor(file));
  const db = await getDb();
  const row = await audited(db, { userId }).insert(schema.staffDocuments, {
    ...(layer ?? {}),
    staffId,
    category: meta.category,
    title: meta.title,
    fileName: file.name,
    filePath: path,
    mimeType: file.type || "application/pdf",
    sizeBytes: file.size,
    credentialId: meta.credentialId ?? null,
    note: meta.note ?? null,
    uploadedBy: userId,
  });
  return { id: row.id };
}

