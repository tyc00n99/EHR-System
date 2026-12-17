import { notFound } from "next/navigation";
import { getDb } from "@/db";
import { requireAbility } from "@/lib/auth";
import { readApplicantId } from "@/lib/onboarding-files";
import { logPhiAccess } from "@/lib/phi-log";

/**
 * An applicant's ID file for the office reviewing the application (Dec 17, 2026). Staff-editing
 * ability only, inside the reviewer's agency; every open is logged; nothing may cache it.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ packetId: string; kind: string }> }) {
  const user = await requireAbility("manage_staff");
  const { packetId, kind } = await params;
  const file = await readApplicantId(await getDb(), user.organizationId, packetId, kind);
  if (!file) notFound();
  await logPhiAccess(user.id, "view", "staff_onboarding_packets", packetId, { idKind: file.kind });
  const inline = file.contentType === "application/pdf" || /^image\/(jpeg|png|webp)$/.test(file.contentType);
  const name = file.fileName.replace(/[^\w .()-]/g, "") || "id";
  return new Response(new Uint8Array(file.bytes) as unknown as BodyInit, {
    headers: {
      "Content-Type": file.contentType,
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${name}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
