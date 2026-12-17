import "server-only";
import { and, eq } from "drizzle-orm";
import { schema } from "@/db";
import type { Executor } from "@/db/audited";
import { isSealedBytes, openBytes } from "@/lib/crypto";
import { isIdKind, type IdKind } from "@/lib/onboarding-application";

/**
 * The applicant's ID files (Dec 17, 2026). Stored encrypted in `stored_files`; read back only for
 * an office user with the staff-editing ability, inside their own agency.
 */

/**
 * The file's real type from its first bytes, so a renamed file cannot pass as a photo or PDF. HEIC
 * is trusted on its declared type when the bytes carry an ISO media box, which is how phones send it.
 */
export function sniffIdType(b: Uint8Array, declared: string): string | null {
  const at = (i: number, s: string) => [...s].every((c, j) => b[i + j] === c.charCodeAt(0));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && at(1, "PNG")) return "image/png";
  if (at(0, "RIFF") && at(8, "WEBP")) return "image/webp";
  if (at(0, "%PDF-")) return "application/pdf";
  if (at(4, "ftyp") && (declared === "image/heic" || declared === "image/heif")) return declared;
  return null;
}

/**
 * One ID file for the office. Runs on the caller's handle, which carries their agency, so a packet
 * from another agency is simply not found (row-level security, and the org match below).
 */
export async function readApplicantId(db: Executor, organizationId: string, packetId: string, kind: string): Promise<{ bytes: Uint8Array; contentType: string; fileName: string; kind: IdKind } | null> {
  if (!isIdKind(kind) || !/^[0-9a-f-]{36}$/i.test(packetId)) return null;
  const P = schema.staffOnboardingPackets;
  const [p] = await db.select({ idDocuments: P.idDocuments }).from(P).where(and(eq(P.id, packetId), eq(P.organizationId, organizationId))).limit(1);
  const doc = p?.idDocuments[kind];
  if (!doc || !doc.path.startsWith(`onboarding/${packetId}/`)) return null;
  const [f] = await db.select({ bytes: schema.storedFiles.bytes }).from(schema.storedFiles)
    .where(and(eq(schema.storedFiles.path, doc.path), eq(schema.storedFiles.organizationId, organizationId))).limit(1);
  if (!f) return null;
  const raw = f.bytes instanceof Uint8Array ? f.bytes : new Uint8Array(f.bytes as ArrayBuffer);
  return { bytes: isSealedBytes(raw) ? openBytes(raw) : raw, contentType: doc.contentType, fileName: doc.fileName, kind };
}
