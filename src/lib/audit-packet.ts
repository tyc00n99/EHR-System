import "server-only";
import { createHash } from "node:crypto";
import { renderToBuffer } from "@react-pdf/renderer";
import { PDFDocument } from "pdf-lib";
import { and, asc, desc, eq, inArray, isNull, lte } from "drizzle-orm";
import { currentOrganizationId, getDb, schema } from "@/db";
import type { Person } from "@/db/schema";
import { auditShieldForRange, shieldChecks, type AuditShield } from "@/billing/claims";
import { RULES } from "@/billing/rules";
import { buildNotesPdf } from "@/app/(app)/clients/[id]/notes.pdf/build";
import { fromLocalInput } from "@/lib/format";
import { getFile } from "@/lib/storage";
import { registerPdfFonts } from "@/lib/pdf-fonts";
import { auditPacketDocName, spanLabel } from "@/lib/pdf-names";
import { medsInWindow } from "@/lib/shift-guardrail";
import { PLAN_DOC_KEYS } from "@/lib/plan-docs";
import { credentialSnapshot, distanceLabel, evvMethodLabel, submissionLabel } from "./audit-packet-facts";
import { assemblePacket, type PacketPart } from "./audit-packet-assemble";
import { CoverPdf, CredentialsPdf, VerificationPdf, type CaregiverCredentials, type CoverFacts, type VerificationRow } from "./audit-packet-pdf";

/**
 * The 1-click DHS / OIG audit defense packet for one client and date range (Dec 14, 2026). Five
 * sections in one Bates-stamped PDF: cover and contents, the claim, EVV and Audit Shield table, the
 * printed Daily Service Notes (the approved template, with its biweekly summary), the service
 * agreements and 245D plan documents as filed, and each caregiver's credentials on the dates served.
 *
 * Every verdict comes from `auditShieldForRange`, the function the billing screen reads, so the
 * packet and the claim queue cannot disagree. Reads only; the route records the export.
 */

const { evvVisits, evvEvents, evvSubmissions, serviceAgreements, clientDocuments, documentTypes, staff, staffCredentials, assignments, medications, clientFundingSources } = schema;

export const MAX_PACKET_DAYS = 366;

export interface PacketRequest { person: Person; from: string; to: string; code?: string | null; now?: Date }

const chicago = (d: Date, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", ...o }).format(d);
const hhmm = (d: Date | null) => (d ? chicago(d, { hour: "numeric", minute: "2-digit" }) : "Open");
const minOfDay = (d: Date) => { const [h, m] = chicago(d, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).split(":").map(Number); return h * 60 + m; };

function bounds(from: string, to: string) {
  return { start: fromLocalInput(`${from}T00:00`), end: new Date(fromLocalInput(`${to}T00:00`).getTime() + 86_399_999) };
}

/** What the packet will hold, without rendering it: the dialog's pre-flight line and the route's first step. */
export async function packetFacts(req: PacketRequest) {
  const db = await getDb();
  const orgId = await currentOrganizationId(db);
  const { start, end } = bounds(req.from, req.to);
  const shield = await auditShieldForRange(db, orgId, { from: start, to: end, personId: req.person.id, serviceCode: req.code || undefined });
  const lines = shield.lines.sort((a, b) => +a.clockInAt - +b.clockInAt);
  const visitIds = lines.map((l) => l.visitId);
  const none = ["00000000-0000-0000-0000-000000000000"];
  const ids = (xs: string[]) => (xs.length ? xs : none);
  const agreementIds = [...new Set(lines.map((l) => l.agreementId))];
  const staffIds = [...new Set(lines.map((l) => l.staffId))];

  const [evvRows, events, subs, agreements, planRows] = await Promise.all([
    db.select({ id: evvVisits.id, visitId: evvVisits.visitId, submission: evvVisits.submissionStatus, compliance: evvVisits.complianceStatus }).from(evvVisits)
      .where(and(inArray(evvVisits.visitId, ids(visitIds)), eq(evvVisits.organizationId, orgId))),
    db.select({ evvVisitId: evvEvents.evvVisitId, type: evvEvents.type, method: evvEvents.verificationMethod, distance: evvEvents.distanceFromHomeMeters, state: evvEvents.locationState })
      .from(evvEvents).innerJoin(evvVisits, eq(evvEvents.evvVisitId, evvVisits.id))
      .where(and(inArray(evvVisits.visitId, ids(visitIds)), eq(evvEvents.type, "clock_in"))).orderBy(asc(evvEvents.serverReceivedAt)),
    db.select({ evvVisitId: evvSubmissions.evvVisitId, ref: evvSubmissions.externalReferenceId, tx: evvSubmissions.transactionId, status: evvSubmissions.status })
      .from(evvSubmissions).innerJoin(evvVisits, eq(evvSubmissions.evvVisitId, evvVisits.id))
      .where(inArray(evvVisits.visitId, ids(visitIds))).orderBy(desc(evvSubmissions.requestedAt)),
    db.select({ id: serviceAgreements.id, number: serviceAgreements.agreementNumber, path: serviceAgreements.documentPath, name: serviceAgreements.documentName, start: serviceAgreements.startDate, end: serviceAgreements.endDate })
      .from(serviceAgreements).where(inArray(serviceAgreements.id, ids(agreementIds))),
    db.select({ id: clientDocuments.id, title: clientDocuments.title, path: clientDocuments.filePath, mime: clientDocuments.mimeType, effectiveOn: clientDocuments.effectiveOn, createdAt: clientDocuments.createdAt, key: documentTypes.key, label: documentTypes.label })
      .from(clientDocuments).innerJoin(documentTypes, eq(clientDocuments.documentTypeId, documentTypes.id))
      .where(and(eq(clientDocuments.personId, req.person.id), isNull(clientDocuments.archivedAt), inArray(documentTypes.key, [...PLAN_DOC_KEYS]))),
  ]);

  // The plan documents behind the range: the one in force on its first day, and every renewal inside it.
  const effective = (d: (typeof planRows)[number]) => d.effectiveOn ?? d.createdAt.toISOString().slice(0, 10);
  const planDocs = PLAN_DOC_KEYS.flatMap((k) => {
    const mine = planRows.filter((d) => d.key === k && effective(d) <= req.to).sort((a, b) => effective(a).localeCompare(effective(b)));
    const atStart = mine.filter((d) => effective(d) <= req.from).at(-1);
    return mine.filter((d) => d === atStart || effective(d) > req.from);
  });

  const evvByVisit = new Map(evvRows.filter((e) => e.visitId).map((e) => [e.visitId!, e]));
  const clockIn = new Map<string, (typeof events)[number]>();
  for (const e of events) clockIn.set(e.evvVisitId, e);
  const latestSub = new Map<string, (typeof subs)[number]>();
  for (const sub of subs) if (!latestSub.has(sub.evvVisitId)) latestSub.set(sub.evvVisitId, sub);

  const rows: VerificationRow[] = lines.map((l) => {
    const e = evvByVisit.get(l.visitId);
    const ev = e ? clockIn.get(e.id) : undefined;
    const sub = e ? latestSub.get(e.id) : undefined;
    const flags = shieldChecks(l.checks);
    return {
      date: l.date, timeIn: hhmm(l.clockInAt), timeOut: hhmm(l.clockOutAt), units: l.units, code: [l.serviceCode, ...l.modifiers].join(" "),
      caregiver: l.staffName, renderingId: `${l.renderingIdType.toUpperCase()} ${l.renderingId}`,
      evvMethod: ev ? evvMethodLabel(ev.method) : l.manualEntry ? "Manual" : "No EVV record", gps: distanceLabel(ev?.distance, ev?.state),
      hhax: e ? submissionLabel(e.submission) : "Not sent", evvmsid: e ? (sub?.ref ?? `~${e.id}`) : "None", transactionId: sub?.tx ?? "",
      similarity: l.similarityPct == null ? "None" : `${l.similarityPct}%`,
      shield: flags.length ? flags.map((c) => `${c.severity === "block" ? "Hold" : "Flag"}: ${RULES[c.id].label}`).join("; ") : "Pass",
      shieldOk: !flags.length,
    };
  });
  const evvVerified = lines.filter((l) => { const e = evvByVisit.get(l.visitId); return e && (e.compliance === "COMPLIANT" || e.compliance === "EXEMPT_LIVE_IN"); }).length;
  const hhaxAccepted = lines.filter((l) => ["accepted", "accepted_with_warning"].includes(evvByVisit.get(l.visitId)?.submission ?? "")).length;
  return { db, orgId, shield: { ...shield, lines }, rows, agreements, planDocs, staffIds, evvVerified, hhaxAccepted };
}

export type PacketFacts = Awaited<ReturnType<typeof packetFacts>>;

/** The dialog's one line: what is about to be printed and whether anything would hold a claim. */
export function preflight(f: PacketFacts) {
  return {
    notes: f.shield.lines.length,
    evvAccepted: f.hhaxAccepted,
    agreementPdfs: f.agreements.filter((a) => a.path).length,
    planDocs: f.planDocs.length,
    caregivers: f.staffIds.length,
    blocking: f.shield.summary.blocked,
    flagged: f.shield.summary.flagged,
  };
}

async function caregiverCredentials(f: PacketFacts, personId: string): Promise<CaregiverCredentials[]> {
  if (!f.staffIds.length) return [];
  const [staffRows, creds, orient, meds] = await Promise.all([
    f.db.select({ id: staff.id, first: staff.firstName, last: staff.lastName, hireDate: staff.hireDate }).from(staff).where(inArray(staff.id, f.staffIds)),
    f.db.select({ staffId: staffCredentials.staffId, type: staffCredentials.type, completedOn: staffCredentials.completedOn, expiresOn: staffCredentials.expiresOn }).from(staffCredentials).where(inArray(staffCredentials.staffId, f.staffIds)),
    f.db.select({ staffId: assignments.staffId, orientedOn: assignments.orientedOn }).from(assignments).where(and(eq(assignments.personId, personId), inArray(assignments.staffId, f.staffIds))),
    f.db.select({ name: medications.name, times: medications.times, startDate: medications.startDate, endDate: medications.endDate }).from(medications).where(eq(medications.personId, personId)),
  ]);
  return staffRows.sort((a, b) => a.last.localeCompare(b.last)).map((s) => {
    const mine = f.shield.lines.filter((l) => l.staffId === s.id);
    const medDates = mine.filter((l) => {
      const startMin = minOfDay(l.clockInAt);
      const span = l.clockOutAt ? Math.round((+l.clockOutAt - +l.clockInAt) / 60_000) : 0;
      return medsInWindow({ meds, shiftDate: l.date, startMin, endMin: startMin + span }).length > 0;
    }).map((l) => l.date);
    const first = mine[0];
    return {
      name: `${s.first} ${s.last}`, renderingId: first ? `${first.renderingIdType.toUpperCase()} ${first.renderingId}` : "", hireDate: s.hireDate,
      lines: credentialSnapshot({ dates: mine.map((l) => l.date), medDates, credentials: creds.filter((c) => c.staffId === s.id), hireDate: s.hireDate, clientOrientedOn: orient.find((o) => o.staffId === s.id)?.orientedOn ?? null }),
    };
  });
}

export interface BuiltPacket { bytes: Uint8Array; sha256: string; name: string; pageCount: number; manifestId: string; visitCount: number; firstBates: string; lastBates: string; shield: AuditShield["summary"] }

export async function buildAuditPacket(req: PacketRequest, org: { name: string; taxId: string | null; npi: string | null; umpi: string | null }): Promise<BuiltPacket> {
  registerPdfFonts();
  const now = req.now ?? new Date();
  const f = await packetFacts(req);
  const person = req.person;
  const clientName = `${person.firstName} ${person.lastName}`;
  const range = spanLabel(req.from, req.to);

  const [notes, creds, waiverRow] = await Promise.all([
    f.shield.lines.length ? buildNotesPdf(person, { from: req.from, to: req.to, code: req.code ?? "" }) : null,
    caregiverCredentials(f, person.id),
    f.db.select({ waiver: clientFundingSources.waiver }).from(clientFundingSources).where(and(eq(clientFundingSources.personId, person.id), lte(clientFundingSources.startDate, req.to))).orderBy(desc(clientFundingSources.startDate)).limit(1),
  ]);
  const [verification, credentials] = await Promise.all([
    renderToBuffer(VerificationPdf({ rows: f.rows, client: clientName })),
    renderToBuffer(CredentialsPdf({ caregivers: creds, range })),
  ]);

  // Section 4: every agreement behind the notes, then the plan documents, each as it was filed.
  const attachments: PacketPart[] = [];
  for (const a of f.agreements) {
    const label = `Service agreement ${a.number} (${a.start} to ${a.end})`;
    const file = a.path ? await getFile(a.path) : null;
    attachments.push(!file ? { kind: "missing", section: "4", label, reason: a.path ? "The stored file could not be found." : "No signed agreement document is on file for this authorization." } : fileToPart(file, "4", label));
  }
  for (const d of f.planDocs) {
    const label = `${d.label}: ${d.title} (effective ${d.effectiveOn ?? d.createdAt.toISOString().slice(0, 10)})`;
    const file = await getFile(d.path);
    attachments.push(file ? fileToPart(file, "4", label) : { kind: "missing", section: "4", label, reason: "The stored file could not be found." });
  }

  const body: PacketPart[] = [
    { kind: "pdf", section: "2", label: "Claim, EVV and Audit Shield verification", bytes: verification },
    ...(notes ? [{ kind: "pdf" as const, section: "3", label: "Daily Service Notes and biweekly service summary", bytes: new Uint8Array(notes.buffer) }] : []),
    ...attachments,
    { kind: "pdf", section: "5", label: "Caregiver credentials on the dates of service", bytes: credentials },
  ];

  const manifestId = createHash("sha256").update(JSON.stringify([person.id, req.from, req.to, req.code ?? "", f.shield.lines.map((l) => l.visitId), now.toISOString()])).digest("hex").slice(0, 16).toUpperCase();
  const s = f.shield.summary;
  const cover = (contents: CoverFacts["contents"]): CoverFacts => ({
    agency: org, client: { name: clientName, pmi: person.pmi, dob: person.dob, waiver: waiverRow[0]?.waiver ?? null }, range, serviceCode: req.code || null,
    generatedAt: `${chicago(now, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })} Central`, manifestId,
    summary: { shifts: s.total, units: f.shield.lines.reduce((n, l) => n + l.units, 0), evvVerified: f.evvVerified, hhaxAccepted: f.hhaxAccepted, shieldClean: s.clean, shieldFlagged: s.flagged, shieldBlocked: s.blocked },
    contents,
  });

  // Page numbers for the contents: lay the body out once, then print the cover knowing its own length.
  const dry = await assemblePacket(body, { title: "", author: org.name });
  const contentsFor = (offset: number): CoverFacts["contents"] => [
    { label: "1. Cover and contents", page: 1 },
    ...dry.sections.map((sec) => ({ label: `${sec.section}. ${sec.label}${sec.fallback ? " (could not be included)" : ""}`, page: offset + sec.firstPage })),
  ];
  const probe = await renderToBuffer(CoverPdf({ f: cover(contentsFor(1)) }));
  const coverPages = (await PDFDocument.load(probe)).getPageCount();
  const coverBytes = coverPages === 1 ? probe : await renderToBuffer(CoverPdf({ f: cover(contentsFor(coverPages)) }));

  const name = auditPacketDocName({ client: clientName, from: req.from, to: req.to });
  const packet = await assemblePacket([{ kind: "pdf", section: "1", label: "Cover", bytes: coverBytes }, ...body], { title: name, author: org.name, now });
  return { bytes: packet.bytes, sha256: packet.sha256, name, pageCount: packet.pageCount, manifestId, visitCount: f.shield.lines.length, firstBates: packet.firstBates, lastBates: packet.lastBates, shield: s };
}

function fileToPart(file: { bytes: Uint8Array; contentType: string }, section: string, label: string): PacketPart {
  if (/^image\/(png|jpe?g)$/i.test(file.contentType)) return { kind: "image", section, label, bytes: file.bytes, contentType: file.contentType };
  return { kind: "pdf", section, label, bytes: file.bytes };
}
