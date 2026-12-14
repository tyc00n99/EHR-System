import { getDb } from "@/db";
import { audited } from "@/db/audited";
import { listAllCredentials, listAllStaffDocuments, listDocumentTypes, listLiveClientDocumentsByPerson, listPeople, listStaff } from "@/db/queries";
import { requireAbility } from "@/lib/auth";
import { buildDocumentChecklist } from "@/lib/client-documents";
import { clientCell, cprCell, packetCsv, personnelCell, STATUS_WORD } from "@/lib/compliance-hub";
import { isoDay } from "@/lib/format";
import { buildPersonnelFile } from "@/lib/personnel-file";

/**
 * Export DHS Packet (Dec 14, 2026): the Compliance matrix as one CSV a licensor visit can be
 * prepared from. Every active staff member's 13 personnel-file items (plus the agency's CPR
 * policy) and every active client's required plan documents, with status, due date and the file
 * name on record. The files themselves stay on the records; the export is logged as a PHI export.
 */
export async function GET() {
  const user = await requireAbility("review");
  const today = isoDay(0);
  const [staffRows, creds, staffDocs, peopleRows, types, clientDocs] = await Promise.all([
    listStaff(true), listAllCredentials(), listAllStaffDocuments(), listPeople(), listDocumentTypes(), listLiveClientDocumentsByPerson(),
  ]);
  const rows: Parameters<typeof packetCsv>[0] = [];
  const due = (d: string | null) => d ?? "";
  for (const s of staffRows) {
    const c = creds.get(s.id) ?? [], d = staffDocs.get(s.id) ?? [];
    const cells = [...buildPersonnelFile(s.hireDate, c, d, today).filter((i) => i.required).map((i) => personnelCell(i, today)), cprCell(c, d, today)];
    for (const x of cells) rows.push({ section: "Staff personnel file", name: `${s.lastName}, ${s.firstName}`, id: s.title ?? "", item: x.label, status: STATUS_WORD[x.status], due: due(x.due), detail: x.detail, file: x.pdf ?? "" });
  }
  const active = peopleRows.filter((p) => p.status === "active");
  for (const p of active) {
    for (const i of buildDocumentChecklist(clientDocs.get(p.id) ?? [], types, today)) {
      const x = clientCell(i, today);
      rows.push({ section: "Client 245D documents", name: `${p.lastName}, ${p.firstName}`, id: `PMI ${p.pmi}`, item: x.label, status: STATUS_WORD[x.status], due: due(x.due), detail: x.detail, file: x.pdf ?? "" });
    }
  }
  await audited(await getDb(), { userId: user.id }).phiAccess({ action: "export", resource: "compliance", recordId: null, meta: { report: "dhs_packet", format: "csv", staff: staffRows.length, clients: active.length } });
  return new Response(packetCsv(rows), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="dhs-compliance-packet-${today}.csv"`, "Cache-Control": "private, no-store" },
  });
}
