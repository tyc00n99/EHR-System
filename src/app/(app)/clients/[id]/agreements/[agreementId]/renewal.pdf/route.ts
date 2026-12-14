import { renderToBuffer } from "@react-pdf/renderer";
import { notFound } from "next/navigation";
import { getDb } from "@/db";
import { audited } from "@/db/audited";
import { canViewPerson, getAgreement, getOrganization, getPerson } from "@/db/queries";
import { requireAbility } from "@/lib/auth";
import { agreementRunway } from "@/lib/auth-runway-server";
import { labelForCode } from "@/lib/hcpcs";
import { chicagoDate } from "@/lib/pay-period";
import { registerPdfFonts } from "@/lib/pdf-fonts";
import { pdfDisposition } from "@/lib/pdf-names";
import { buildRenewalDraft } from "@/lib/renewal-draft";
import { RenewalPdf } from "./renewal-pdf";

/**
 * GET ?units=N. The county case manager renewal request for one authorization, printed from the
 * same record figures the draft window shows. Audited as a PHI export.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string; agreementId: string }> }) {
  const user = await requireAbility("manage_people");
  const { id, agreementId } = await params;
  const [person, agreement] = await Promise.all([getPerson(id), getAgreement(agreementId)]);
  if (!person || !agreement || agreement.personId !== id || !(await canViewPerson(user, id))) notFound();
  const runway = await agreementRunway(agreement.id);
  const requested = Number(new URL(req.url).searchParams.get("units"));
  const org = await getOrganization();
  const clientName = `${person.firstName} ${person.lastName}`;
  const today = chicagoDate(new Date());
  const draft = buildRenewalDraft({
    agency: org.name, today,
    client: { name: clientName, pmi: person.pmi, waiver: person.waiverProgram, county: person.county, caseManager: person.caseManagerName || null },
    agreement: {
      agreementNumber: agreement.agreementNumber, serviceCode: agreement.serviceCode, modifiers: agreement.modifiers, serviceLabel: labelForCode(agreement.serviceCode, agreement.modifiers),
      startDate: agreement.startDate, endDate: agreement.endDate, authorizedUnits: agreement.authorizedUnits,
      unitsUsed: runway?.usedUnits ?? agreement.priorUnitsUsed, scheduledUnits: runway?.scheduledUnits ?? 0, unitMinutes: agreement.unitMinutes,
    },
    requestedUnits: Number.isFinite(requested) && requested > 0 && requested < 1_000_000 ? requested : null,
  });

  await audited(await getDb(), { userId: user.id }).phiAccess({ action: "export", resource: "renewal_request", recordId: agreement.id, meta: { personId: id, units: draft.requestedUnits ?? 0 } });
  registerPdfFonts();
  const name = `Renewal request - ${clientName} - ${agreement.agreementNumber}`;
  const buffer = await renderToBuffer(RenewalPdf({ org: org.name, title: name, draft, today, county: person.county, caseManager: person.caseManagerName || null }));
  return new Response(new Uint8Array(buffer), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": pdfDisposition("attachment", name), "Cache-Control": "private, no-store" },
  });
}
