import { renderToBuffer } from "@react-pdf/renderer";
import { notFound } from "next/navigation";
import { getDb } from "@/db";
import { loadIncidentForVisit } from "@/db/incidents";
import { canViewPerson, getOrganization, getPerson, getStaff, getVisit } from "@/db/queries";
import { requireUser } from "@/lib/auth";
import { CATEGORY_LABEL, canLogNotices, openCount, type IncidentCategory } from "@/lib/incidents";
import { parseIncident, placeLabel, serviceShort } from "@/lib/note-fields";
import { logPhiAccess } from "@/lib/phi-log";
import { registerPdfFonts } from "@/lib/pdf-fonts";
import { pdfDisposition } from "@/lib/pdf-names";
import { IncidentPdf, type IncidentPacket } from "./incident-pdf";

const tz = "America/Chicago";
const stamp = new Intl.DateTimeFormat("en-US", { month: "2-digit", day: "2-digit", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: tz });
const dateOnly = new Intl.DateTimeFormat("en-US", { month: "2-digit", day: "2-digit", year: "numeric", timeZone: tz });
const clock = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz });
const at = (d: Date | null | undefined) => (d ? `${stamp.format(d)} CT` : "Open");
const isoDob = (iso: string) => { const [y, m, d] = iso.split("-"); return `${m}/${d}/${y}`; };

/** The Incident & Required Notices Packet for one note. Office only; every download is a logged PHI export. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  if (!canLogNotices(user.abilities)) notFound();
  const { id } = await params;
  const record = await getVisit(id);
  if (!record) notFound();
  const v = record.visit;
  const [person, allowed, inc] = await Promise.all([getPerson(v.personId), canViewPerson(user, v.personId), loadIncidentForVisit(await getDb(), id)]);
  if (!person || !allowed || !inc) notFound();
  const [org, caregiver] = await Promise.all([getOrganization(), getStaff(v.staffId)]);
  const parsed = parseIncident(v.incidentNote).report;
  const open = openCount(inc.notices);
  const clientName = `${person.firstName} ${person.lastName}`;
  const title = `Incident packet - ${inc.report.incidentCode} - ${clientName}`;

  const packet: IncidentPacket = {
    title,
    agency: {
      name: org.name,
      license: org.licenseNumber ?? null,
      address: [org.address1, org.address2, [org.city, org.state].filter(Boolean).join(", "), org.zip].filter(Boolean).join(", ") || null,
      phone: org.phone ?? null,
    },
    code: inc.report.incidentCode,
    category: CATEGORY_LABEL[inc.report.category as IncidentCategory] ?? "Incident",
    occurredAt: at(inc.report.occurredAt),
    status: open ? `${open} notice${open === 1 ? "" : "s"} pending` : "All required notices logged",
    client: { name: clientName, pmi: v.pmi, dob: isoDob(person.dob) },
    visit: {
      date: dateOnly.format(v.clockInAt),
      time: `${clock.format(v.clockInAt)} to ${v.clockOutAt ? clock.format(v.clockOutAt) : "in progress"}`,
      service: serviceShort(v.serviceCode, v.modifiers),
      caregiver: caregiver ? `${caregiver.firstName} ${caregiver.lastName}` : "Caregiver",
      setting: placeLabel(v.placeOfService),
    },
    what: parsed.what || inc.report.summary,
    action: parsed.action,
    notices: inc.notices.map((n) => ({
      title: n.title, channel: n.channelHint,
      due: n.dueAt ? at(n.dueAt) : "None set",
      logged: n.loggedAt ? at(n.loggedAt) : "Not yet logged",
      method: n.method ?? "",
      reference: n.referenceCode ?? "",
      by: n.loggedByName ?? "",
    })),
    followUps: inc.followUps.map((f) => ({ at: at(f.at), by: f.by, body: f.body })),
    printedAt: at(new Date()),
  };

  await logPhiAccess(user.id, "export", "incident_reports", inc.report.id, { visitId: id, personId: v.personId, format: "pdf", notices: inc.notices.length, open });
  registerPdfFonts();
  const buffer = await renderToBuffer(IncidentPdf({ p: packet }));
  return new Response(new Uint8Array(buffer), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": pdfDisposition("inline", title), "Cache-Control": "private, no-store" },
  });
}
