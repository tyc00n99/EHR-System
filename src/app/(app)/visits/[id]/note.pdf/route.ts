import { logPhiAccess } from "@/lib/phi-log";
import { notFound } from "next/navigation";
import { canViewPerson, getPerson, getVisit } from "@/db/queries";
import { requireUser } from "@/lib/auth";
import { cachedPdfAnywhere, contentKey, rememberPdfEverywhere } from "@/lib/pdf-cache";
import { buildNotesPdf } from "../../../clients/[id]/notes.pdf/build";
import { notesDocName, pdfDisposition } from "@/lib/pdf-names";

/** One note, rendered inline so it can be previewed in a frame. Reachable from any note list. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const record = await getVisit(id);
  if (!record) notFound();
  const [person, allowed] = await Promise.all([getPerson(record.visit.personId), canViewPerson(user, record.visit.personId)]);
  if (!person || !allowed) notFound();
  // The key changes with the note itself, so a fresh edit or signature renders anew.
  // "named" versions the cache so notes rendered before PDFs carried their title are rendered again.
  const key = contentKey([id, record.visit, person.firstName, person.lastName, person.signatureStyle, "named", "forest-dec2026-2"]);
  let buffer = await cachedPdfAnywhere(key);
  if (!buffer) { buffer = (await buildNotesPdf(person, { visitId: id })).buffer; rememberPdfEverywhere(key, buffer); }
  // Opened in the note reader (inline) is a view of one note; the same bytes saved are still that view.
  await logPhiAccess(user.id, "view", "visits", id, { personId: record.visit.personId, format: "pdf" });
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(record.visit.clockInAt);
  const name = notesDocName({ clients: [`${person.firstName} ${person.lastName}`], from: day, to: day, count: 1 });
  return new Response(new Uint8Array(buffer), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": pdfDisposition("inline", name), "Cache-Control": "private, no-store" },
  });
}
