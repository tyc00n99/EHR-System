import { renderToBuffer } from "@react-pdf/renderer";
import { getOrganization, getPerson, listVisits, notesDetailForVisits } from "@/db/queries";
import type { Person } from "@/db/schema";
import { fromLocalInput } from "@/lib/format";
import { registerPdfFonts } from "@/lib/pdf-fonts";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import type { Organization } from "@/db/schema";
import { NotesPdf, SummaryPdf, type PdfNote } from "./notes-pdf";
import { notesDocName } from "@/lib/pdf-names";
import { signatureStyleOf } from "@/lib/signature-styles";
import type { TimesheetGroup } from "./timesheet-pdf";

const chicagoDate = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

export interface NotesPdfFilter { code?: string | null; visitId?: string | null; from?: string | null; to?: string | null; staffId?: string | null }

/** Renders the notes document for one person. Shared by the client export and the single-note preview. */
export async function buildNotesPdf(person: Person, filter: NotesPdfFilter) {
  const { code = "", visitId = null, from = null, to = null, staffId = null } = filter;
  const rows = (await listVisits({ id: visitId || undefined, personId: person.id, staffId: staffId || undefined, from: from ? fromLocalInput(`${from}T00:00`) : undefined, to: to ? new Date(fromLocalInput(`${to}T00:00`).getTime() + 86_399_000) : undefined, limit: 2000 }))
    .filter((r) => (visitId ? r.visit.id === visitId : r.visit.status === "completed" && (!code || r.visit.serviceCode === code)));
  const [org, notes] = await Promise.all([getOrganization(), toPdfNotes(person.id, rows)]);
  registerPdfFonts();
  // A week or more of notes gets a service summary in front: one page per caregiver and service.
  const span = notes.length ? { start: notes[notes.length - 1].clockInAt, end: notes[0].clockInAt } : null;
  const rangeStart = from ? fromLocalInput(`${from}T00:00`) : span?.start;
  const rangeEnd = to ? fromLocalInput(`${to}T00:00`) : span?.end;
  const days = rangeStart && rangeEnd ? Math.round((rangeEnd.getTime() - rangeStart.getTime()) / 86_400_000) + 1 : 0;
  let summary: { groups: TimesheetGroup[]; from: Date; to: Date } | undefined;
  if (!visitId && days >= 7 && notes.length > 0 && rangeStart && rangeEnd) {
    const byGroup = new Map<string, TimesheetGroup>();
    for (const n of [...notes].reverse()) {
      const k = `${n.staff}|${n.serviceCode}|${n.modifiers.join(" ")}`;
      const g = byGroup.get(k) ?? { staff: n.staff, renderingIdType: n.renderingIdType, renderingId: n.renderingId, serviceCode: n.serviceCode, modifiers: n.modifiers, agreementNumber: n.agreementNumber, agreementStart: n.agreementStart, agreementEnd: n.agreementEnd, authorizedUnits: n.authorizedUnits, notes: [] };
      g.notes.push(n);
      byGroup.set(k, g);
    }
    summary = { groups: [...byGroup.values()], from: rangeStart, to: rangeEnd };
  }
  const dates = notes.map((n) => chicagoDate(n.clockInAt)).sort();
  const name = notesDocName({ clients: [`${person.firstName} ${person.lastName}`], from: from ?? dates[0] ?? chicagoDate(new Date()), to: to ?? dates[dates.length - 1] ?? chicagoDate(new Date()), count: visitId ? 1 : notes.length });
  const buffer = await renderNumbered(org, person, notes, { from, to, code: code ?? "" }, name, summary);
  return { buffer, notes, name };
}

type VisitRow = Awaited<ReturnType<typeof listVisits>>[number];

/** A person's visits with everything the printed note shows: outcomes, the day's MAR, edits, approver. */
async function toPdfNotes(personId: string, rows: VisitRow[]): Promise<PdfNote[]> {
  const detail = await notesDetailForVisits(personId, rows.map((r) => r.visit.id), [...new Set(rows.map((r) => chicagoDate(r.visit.clockInAt)))]);
  return rows.map((r) => ({
    ...r.visit,
    staff: `${r.staffFirst} ${r.staffLast}`,
    staffTitle: r.staffTitle ?? null,
    // The style frozen at signing wins; notes signed before styles existed fall back to today's choice.
    staffSignatureStyle: signatureStyleOf(r.visit.staffSignatureStyle, r.staffSignatureStyle),
    agreementNumber: r.agreementNumber,
    agreementStart: r.agreementStart,
    agreementEnd: r.agreementEnd,
    authorizedUnits: r.authorizedUnits,
    plan: detail.plan.get(r.visit.id) ?? [],
    outcomes: detail.responses.get(r.visit.id) ?? [],
    meds: detail.admins.get(chicagoDate(r.visit.clockInAt)) ?? [],
    edits: detail.edits.get(r.visit.id) ?? 0,
    postSignEdits: detail.postSignEdits.get(r.visit.id) ?? 0,
    countersignedBy: detail.countersigners.get(r.visit.id) ?? null,
    approvedByName: detail.approvers.get(r.visit.id) ?? null,
  }));
}

/**
 * The printed Daily Service Notes for any set of notes, across clients, in date order (Sept 29, 2026:
 * the Notes list's Export PDF was a table; the user wants the notes themselves). One page per note,
 * each naming its own client. No service summary: that is a per-client document.
 */
export async function buildNotesPdfForVisits(rows: VisitRow[], span?: { from: string; to: string }) {
  const done = rows.filter((r) => r.visit.status === "completed");
  const byPerson = new Map<string, VisitRow[]>();
  for (const r of done) byPerson.set(r.visit.personId, [...(byPerson.get(r.visit.personId) ?? []), r]);
  const [org, people] = await Promise.all([getOrganization(), Promise.all([...byPerson.keys()].map((id) => getPerson(id)))]);
  const personById = new Map(people.filter((p): p is Person => Boolean(p)).map((p) => [p.id, p]));
  const notes = (await Promise.all([...byPerson.entries()].map(async ([id, list]) => (await toPdfNotes(id, list)).map((n) => ({ ...n, person: personById.get(id) })))))
    .flat()
    .filter((n) => n.person)
    .sort((a, b) => a.clockInAt.getTime() - b.clockInAt.getTime());
  registerPdfFonts();
  const first = notes[0]?.person ?? people.find(Boolean);
  if (!first) return null;
  const dates = notes.map((n) => chicagoDate(n.clockInAt));
  const clients = [...new Set(notes.map((n) => `${n.person!.firstName} ${n.person!.lastName}`))];
  const name = notesDocName({ clients, from: span?.from ?? dates[0], to: span?.to ?? dates[dates.length - 1], count: notes.length });
  return { buffer: await renderNumbered(org, first, notes, { from: null, to: null, code: "" }, name), name };
}

/**
 * Renders each note on its own and joins them, stamping "Page X of Y" counted within each note at the
 * foot of its pages. react-pdf's `render` prop would do this in one pass but does not draw in this
 * bundle, so the numbers are added afterwards with pdf-lib, in the footer's place and size.
 */
async function renderNumbered(org: Organization, person: Person, notes: PdfNote[], range: { from: string | null; to: string | null; code: string }, title: string, summary?: { groups: TimesheetGroup[]; from: Date; to: Date }) {
  if (notes.length === 0 && !summary) return renderToBuffer(NotesPdf({ org, person, rows: notes, range, title }));
  const out = await PDFDocument.create();
  // Helvetica in #444444 sits with the Public Sans running header and footer.
  const font = await out.embedFont(StandardFonts.Helvetica);
  const ink = rgb(0.267, 0.267, 0.267);
  for (const n of notes) {
    const part = await PDFDocument.load(await renderToBuffer(NotesPdf({ org, person, rows: [n], range, title })));
    const pages = await out.copyPages(part, part.getPageIndices());
    pages.forEach((pg, i) => {
      const label = `Page ${i + 1} of ${pages.length}`;
      const size = 7.5;
      // The footer is a bare hairline 26pt above the bottom edge (46pt margins); the number sits just under it, right-aligned.
      pg.drawText(label, { x: pg.getWidth() - 46 - font.widthOfTextAtSize(label, size), y: 26 - 4 - size, size, font, color: ink });
      // And in the running header's right-hand space, level with RECIPIENT and DOS (top 24pt, 7.5pt type).
      pg.drawText(label, { x: pg.getWidth() - 46 - font.widthOfTextAtSize(label, size), y: pg.getHeight() - 24 - 7, size, font, color: ink });
      out.addPage(pg);
    });
  }
  if (summary && summary.groups.length > 0) {
    const part = await PDFDocument.load(await renderToBuffer(SummaryPdf({ org, person, summary })));
    for (const pg of await out.copyPages(part, part.getPageIndices())) out.addPage(pg);
  }
  out.setTitle(title); out.setAuthor(org.name); out.setProducer("EVVora"); out.setCreator("EVVora");
  return Buffer.from(await out.save());
}
