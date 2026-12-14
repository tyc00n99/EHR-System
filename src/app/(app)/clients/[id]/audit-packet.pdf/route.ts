import { notFound } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/db";
import { audited } from "@/db/audited";
import { canViewPerson, getOrganization, getPerson } from "@/db/queries";
import { requireAbility } from "@/lib/auth";
import { buildAuditPacket, MAX_PACKET_DAYS } from "@/lib/audit-packet";
import { pdfDisposition } from "@/lib/pdf-names";

/**
 * GET /clients/[id]/audit-packet.pdf?from=YYYY-MM-DD&to=YYYY-MM-DD&code=H2014 (Dec 14, 2026).
 * The DHS / OIG audit defense packet. Needs the review ability and sight of this client; the span is
 * capped at a year so one request stays inside a function's memory. Every download is an audited
 * export carrying the range, the visit count and the file's SHA-256, never the content.
 */
export const maxDuration = 120;

const iso = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const query = z.object({ from: iso, to: iso, code: z.string().regex(/^[A-Z0-9]{5}$/).optional() })
  .refine((q) => q.from <= q.to, "The start date is after the end date.")
  .refine((q) => (Date.parse(`${q.to}T12:00:00Z`) - Date.parse(`${q.from}T12:00:00Z`)) / 86_400_000 < MAX_PACKET_DAYS, `A packet covers at most ${MAX_PACKET_DAYS} days.`);

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireAbility("review");
  const { id } = await params;
  const person = await getPerson(id);
  if (!person || !(await canViewPerson(user, id))) notFound();
  const sp = new URL(req.url).searchParams;
  const parsed = query.safeParse({ from: sp.get("from") ?? "", to: sp.get("to") ?? "", code: sp.get("code") || undefined });
  if (!parsed.success) return new Response(parsed.error.issues[0]?.message ?? "Choose a valid date range.", { status: 400 });
  const { from, to, code } = parsed.data;
  const org = await getOrganization();
  const packet = await buildAuditPacket({ person, from, to, code }, { name: org.name, taxId: org.taxId, npi: org.npi, umpi: org.umpi });
  await audited(await getDb(), { userId: user.id }).phiAccess({
    action: "export", resource: "audit_packet", recordId: id,
    meta: { personId: id, format: "pdf", kind: "dhs_audit_packet", from, to, code: code ?? null, visits: packet.visitCount, pages: packet.pageCount, sha256: packet.sha256, manifest: packet.manifestId, flagged: packet.shield.flagged, blocking: packet.shield.blocked },
  });
  return new Response(new Uint8Array(packet.bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": pdfDisposition("attachment", packet.name),
      "Cache-Control": "no-store",
      "X-EVVora-Packet-SHA256": packet.sha256,
    },
  });
}
