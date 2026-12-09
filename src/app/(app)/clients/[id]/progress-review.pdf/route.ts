import { renderToBuffer } from "@react-pdf/renderer";
import { notFound } from "next/navigation";
import { canViewPerson, getOrganization, getPerson } from "@/db/queries";
import { compileProgressReview, getProgressReviewById, signerForUser, type ProgressReviewData, type Signer } from "@/db/progress-review-queries";
import { requireAbility } from "@/lib/auth";
import { registerPdfFonts } from "@/lib/pdf-fonts";
import { pdfDisposition, spanLabel } from "@/lib/pdf-names";
import { kindLabel, parseDraft } from "@/lib/progress-review";
import { ReviewPdf } from "./review-pdf";

/**
 * GET ?review=<id>. A finalized review prints from its frozen snapshot, so the PDF shows exactly
 * what was reviewed; a draft prints from today's numbers and says Draft in its header.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireAbility("manage_people");
  const { id } = await params;
  const person = await getPerson(id);
  if (!person || !(await canViewPerson(user, id))) notFound();
  const reviewId = new URL(req.url).searchParams.get("review") ?? "";
  const row = /^[0-9a-f-]{36}$/.test(reviewId) ? await getProgressReviewById(reviewId) : null;
  if (!row || row.personId !== id) return new Response("Review not found.", { status: 404 });

  const draft = parseDraft(row.draft);
  const kind = row.kind === "annual" ? "annual" : "semi_annual";
  const final = row.status === "final" && row.snapshot && typeof row.snapshot === "object" ? (row.snapshot as { data: ProgressReviewData; author: Signer | null; cosigner: Signer | null }) : null;
  const data = final?.data ?? (await compileProgressReview(id, person.preferredName || person.firstName, row.periodStart, row.periodEnd));
  const author = final ? final.author : row.authorUserId ? await signerForUser(row.authorUserId) : null;
  const cosigner = final ? final.cosigner : null;

  registerPdfFonts();
  const org = await getOrganization();
  const clientName = `${person.firstName} ${person.lastName}`;
  const name = `${kindLabel(kind)} progress review - ${clientName} - ${spanLabel(row.periodStart, row.periodEnd)}`;
  const buffer = await renderToBuffer(ReviewPdf({
    org: org.name,
    client: { name: clientName, pmi: person.pmi, dob: person.dob },
    kind, data, draft, author, cosigner,
    finalizedAt: row.status === "final" ? row.finalizedAt : null,
    title: name,
  }));
  return new Response(new Uint8Array(buffer), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": pdfDisposition("attachment", name), "Cache-Control": "private, no-store" },
  });
}
