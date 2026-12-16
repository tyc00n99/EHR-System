import { notFound } from "next/navigation";
import { getDb } from "@/db";
import { runWithTenant } from "@/db/tenant";
import { recordShareView, signedNoteIds } from "@/db/client-share";
import { listVisits } from "@/db/queries";
import { normalizeScopes, NOTE_WINDOW_DAYS } from "@/lib/client-share";
import { pdfDisposition } from "@/lib/pdf-names";
import { buildNotesPdfForVisits } from "@/app/(app)/clients/[id]/notes.pdf/build";
import { pinPassed, resolveShare, visitorIp } from "../access";

export const dynamic = "force-dynamic";

/**
 * The client-signed visit notes behind a shared summary, as the agency prints them. Only after the
 * PIN, only while the link is live, and only when the link includes signed visit notes. Every
 * download is recorded on the link's view log.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const found = await resolveShare(token);
  if (!found || found.state !== "active" || !normalizeScopes(found.link.scopes).notes || !(await pinPassed(found.link))) notFound();
  const { link } = found;
  const db = await getDb();
  const { hash } = await visitorIp();
  const built = await runWithTenant(link.organizationId, async () => {
    const now = new Date();
    const ids = new Set(await signedNoteIds(db, link.personId, now));
    if (ids.size === 0) return null;
    const rows = (await listVisits({ personId: link.personId, from: new Date(now.getTime() - NOTE_WINDOW_DAYS * 86_400_000), to: now, limit: 2000 })).filter((r) => ids.has(r.visit.id));
    const out = await buildNotesPdfForVisits(rows);
    await recordShareView(db, link, "pdf_downloaded", { ipHash: hash });
    return out;
  });
  if (!built) notFound();
  return new Response(new Uint8Array(built.buffer), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": pdfDisposition("attachment", built.name),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
