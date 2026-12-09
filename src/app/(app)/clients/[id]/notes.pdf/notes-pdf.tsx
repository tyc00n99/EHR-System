import { Document, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import type { Organization, Person, VisitTask } from "@/db/schema";
import type { NoteMedRow, NoteOutcomeRow, NoteQuestionRow } from "@/db/queries";
import { labelForCode } from "@/lib/hcpcs";
import { INTERACTION_LEVELS } from "@/lib/templates";
import { MED_STATUS_LABEL, NO_INCIDENT, ampm, codeWithModifiers, deliveryFor, parseIncident, placeLabel, ratioFor, routeLabel, serviceShort } from "@/lib/note-fields";
import { timesheetPages, type TimesheetGroup } from "./timesheet-pdf";

/**
 * Daily Service Note (Dec 9, 2026, the user's Medicaid-ready template). Black ink on white, hairline
 * rules, no pills, no tinted banners and no sidebar: a reviewer reads it top to bottom. A running header
 * and footer on every page name the person, the date of service and the page; the masthead carries the
 * agency's legal name, NPI and licence; a two-column billing table holds every identifier a claim is
 * checked against; then five numbered sections and the signatures. No statute citations print.
 * "Page X of Y" is stamped per note after rendering (build.ts, `stampPages`): react-pdf's `render`
 * prop does not draw inside this app's bundle, which was checked again on Dec 9, 2026.
 */

export type NoteMed = NoteMedRow;
export type NoteOutcome = NoteQuestionRow;

export interface PdfNote {
  id: string;
  /** The client, when one document holds several clients' notes; otherwise the document's `person`. */
  person?: Person;
  clockInAt: Date;
  clockOutAt: Date | null;
  serviceCode: string;
  modifiers: string[];
  units: number;
  placeOfService: string;
  shiftNote: string | null;
  interactionLevel: string | null;
  skills: string[];
  activities: string[];
  tasks: VisitTask[];
  manualEntry: boolean;
  manualEntryReason: string | null;
  manualEvidenceAt?: Date | null;
  incidentNote?: string | null;
  clockInLat: number | null;
  clockInLng: number | null;
  clockInAccuracyM: number | null;
  clockOutLat: number | null;
  clockOutLng: number | null;
  clockOutAccuracyM: number | null;
  clockInAddress?: string | null;
  evvStatus: string;
  staff: string;
  staffTitle: string | null;
  renderingIdType: string;
  renderingId: string;
  staffSignedAt: Date | null;
  clientSignedAt: Date | null;
  /** "passkey_biometric" when the client signed with Face ID on their own phone; otherwise the code. */
  clientSignMethod?: string | null;
  clientUnsignedReason: string | null;
  noteSavedAt: Date | null;
  noteSavedLat: number | null;
  noteSavedLng: number | null;
  approvedAt: Date | null;
  approvedByName: string | null;
  countersignedBy?: string | null;
  agreementNumber: string;
  agreementStart: string;
  agreementEnd: string;
  authorizedUnits: number;
  plan?: NoteOutcomeRow[];
  outcomes: NoteOutcome[];
  meds: NoteMed[];
  edits: number;
  postSignEdits?: number;
}

const INK = "#000000", RULE = "#bdbdbd", SOFT = "#e2e2e2";
const SERIF = "Charter", SCRIPT = "Great Vibes";

const s = StyleSheet.create({
  page: { paddingTop: 58, paddingHorizontal: 46, paddingBottom: 60, fontSize: 9.5, fontFamily: SERIF, color: INK, lineHeight: 1.35 },
  running: { position: "absolute", top: 24, left: 46, right: 46, flexDirection: "row", justifyContent: "space-between", borderBottom: `0.5 solid ${RULE}`, paddingBottom: 4, fontSize: 7.5 },
  foot: { position: "absolute", bottom: 26, left: 46, right: 46, flexDirection: "row", justifyContent: "space-between", borderTop: `0.5 solid ${RULE}`, paddingTop: 4, fontSize: 7.5 },
  bold: { fontWeight: 700 },
  mast: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end", borderBottom: `1.4 solid ${INK}`, paddingBottom: 6 },
  title: { fontSize: 18, fontWeight: 700, lineHeight: 1.1 },
  subtitle: { fontSize: 8, letterSpacing: 0.6, textTransform: "uppercase", marginTop: 4, lineHeight: 1.1 },
  agency: { fontSize: 10, fontWeight: 700, textAlign: "right" },
  agencySub: { fontSize: 8, textAlign: "right", marginTop: 1 },
  table: { flexDirection: "row", borderBottom: `0.75 solid ${RULE}`, marginTop: 8, marginBottom: 4 },
  col: { flex: 1 },
  colRight: { flex: 1, borderLeft: `0.5 solid ${SOFT}`, paddingLeft: 12 },
  tr: { flexDirection: "row", paddingVertical: 3, borderBottom: `0.5 solid ${SOFT}` },
  trLast: { borderBottom: 0 },
  tk: { width: 92, fontSize: 7, letterSpacing: 0.6, textTransform: "uppercase", fontWeight: 700, paddingTop: 1 },
  tv: { flex: 1, fontSize: 9 },
  h: { fontSize: 8.5, fontWeight: 700, letterSpacing: 0.8, textTransform: "uppercase", marginTop: 12, marginBottom: 4, paddingBottom: 2, borderBottom: `0.75 solid ${INK}` },
  grid: { borderTop: `0.5 solid ${RULE}` },
  gh: { flexDirection: "row", borderBottom: `0.5 solid ${RULE}`, paddingVertical: 2.5 },
  gr: { flexDirection: "row", borderBottom: `0.5 solid ${SOFT}`, paddingVertical: 3 },
  ghc: { fontSize: 7, fontWeight: 700, letterSpacing: 0.5, textTransform: "uppercase", paddingRight: 6 },
  gc: { fontSize: 8.8, paddingRight: 6 },
  narrative: { fontSize: 10, lineHeight: 1.5 },
  line: { fontSize: 9, marginTop: 3 },
  sigs: { flexDirection: "row", gap: 20, marginTop: 4 },
  sig: { flex: 1 },
  sigName: { fontFamily: SCRIPT, fontSize: 21, lineHeight: 1.15, borderBottom: `0.75 solid ${INK}`, minHeight: 26 },
  sigEmpty: { borderBottom: `0.75 solid ${INK}`, minHeight: 26 },
  sigK: { fontSize: 7, fontWeight: 700, letterSpacing: 0.6, textTransform: "uppercase", marginTop: 3 },
  sigV: { fontSize: 8, marginTop: 1 },
  cert: { fontSize: 7.4, lineHeight: 1.35, marginTop: 4 },
});

const dNum = new Intl.DateTimeFormat("en-US", { month: "2-digit", day: "2-digit", year: "numeric", timeZone: "America/Chicago" });
const tm = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "America/Chicago" });
const dt = (d: Date) => `${dNum.format(d)} ${tm.format(d)} CT`;
const isoDay = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}` : iso);
/** The record number printed in the running header: the visit's id, short enough to read aloud. */
const recordId = (id: string) => `VST-${id.replace(/-/g, "").slice(0, 8).toUpperCase()}`;
const hours = (min: number) => (min / 60).toFixed(2);
const gps = (lat: number | null, lng: number | null, acc: number | null) => (lat == null || lng == null ? "Not captured" : `${lat.toFixed(5)}, ${lng.toFixed(5)}${acc != null ? `, accuracy ${Math.round(acc)} m` : ""}`);

function Row({ k, children, last }: { k: string; children: React.ReactNode; last?: boolean }) {
  return <View style={last ? [s.tr, s.trLast] : s.tr}><Text style={s.tk}>{k}</Text><Text style={s.tv}>{children}</Text></View>;
}

function Grid({ cols, rows }: { cols: [string, number][]; rows: string[][] }) {
  return (
    <View style={s.grid}>
      <View style={s.gh} wrap={false}>{cols.map(([c, w]) => <Text key={c} style={[s.ghc, { flex: w }]}>{c}</Text>)}</View>
      {rows.map((r, i) => <View key={i} style={s.gr} wrap={false}>{r.map((c, j) => <Text key={j} style={[s.gc, { flex: cols[j][1] }]}>{c}</Text>)}</View>)}
    </View>
  );
}

/** The biweekly service summary on its own, so the notes can be rendered and numbered one by one. */
export function SummaryPdf({ org, person, summary }: { org: Organization; person: Person; summary: { groups: TimesheetGroup[]; from: Date; to: Date } }) {
  return <Document>{timesheetPages(org, person, summary.groups, summary.from, summary.to)}</Document>;
}

export function NotesPdf({ org, person, rows, range, summary, title }: { org: Organization; person: Person; rows: PdfNote[]; range: { from: string | null; to: string | null; code: string }; summary?: { groups: TimesheetGroup[]; from: Date; to: Date }; title?: string }) {
  const personName = `${person.firstName} ${person.lastName}`;
  const subject = [`${rows.length} note${rows.length === 1 ? "" : "s"}`, range.code ? labelForCode(range.code, []) : "", range.from ? `from ${range.from}` : "", range.to ? `to ${range.to}` : ""].filter(Boolean).join(", ");

  return (
    <Document title={title ?? (new Set(rows.map((r) => (r.person ?? person).id)).size > 1 ? "Service notes" : `Service notes, ${personName}`)} author={org.name} subject={subject}>
      {rows.length === 0 && (
        <Page size="LETTER" style={s.page}><Text style={s.title}>Daily Service Note</Text><Text style={{ marginTop: 10 }}>No notes match this filter for {personName}.</Text></Page>
      )}
      {rows.map((v) => {
        const pp = v.person ?? person;
        const pName = `${pp.firstName} ${pp.lastName}`;
        const pFirst = pp.preferredName || pp.firstName;
        const minutes = v.clockOutAt ? Math.round((v.clockOutAt.getTime() - v.clockInAt.getTime()) / 60000) : 0;
        const level = INTERACTION_LEVELS.find((l) => l[0] === v.interactionLevel);
        const supports = [...v.tasks.filter((t) => t.completed).map((t) => t.label), ...v.skills, ...v.activities].filter((x, j, a) => a.indexOf(x) === j);
        const dos = dNum.format(v.clockInAt);
        const incident = parseIncident(v.incidentNote);
        const plan = v.plan ?? [];
        const evvItems = [Boolean(v.serviceCode), Boolean(pp.pmi), true, v.clockInLat != null && (v.clockOutAt == null || v.clockOutLat != null), Boolean(v.renderingId), Boolean(v.clockOutAt)];
        const verified = evvItems.filter(Boolean).length;
        const roleTitle = v.staffTitle?.trim() || "Direct Support Prof.";
        return (
          <Page key={v.id} size="LETTER" style={s.page} wrap>
            <View style={s.running} fixed>
              <Text><Text style={s.bold}>RECIPIENT:</Text> {pName} (PMI {pp.pmi})</Text>
              <Text><Text style={s.bold}>DOS:</Text> {dos}   <Text style={s.bold}>RECORD:</Text> {recordId(v.id)}</Text>
              {/* "Page X of Y" is stamped into this space after rendering (build.ts). */}
              <View style={{ width: 70 }} />
            </View>
            <View style={s.foot} fixed><Text>Retain minimum 5 years — Confidential health service record</Text></View>

            <View style={s.mast}>
              <View>
                <Text style={s.title}>Daily Service Note</Text>
                <Text style={s.subtitle}>Home and Community-Based Service Record</Text>
              </View>
              <View>
                <Text style={s.agency}>{org.name}</Text>
                <Text style={s.agencySub}>{[org.npi ? `Agency NPI ${org.npi}` : "", org.licenseNumber ? `245D License #${org.licenseNumber}` : ""].filter(Boolean).join("   ")}</Text>
              </View>
            </View>

            <View style={s.table}>
              <View style={s.col}>
                <Row k="Recipient"><Text style={s.bold}>{pName}</Text>, PMI {pp.pmi}{"\n"}DOB {pp.dob ? isoDay(pp.dob) : "Not recorded"}</Row>
                <Row k="Waiver & auth">{pp.waiverProgram} waiver{"\n"}SA #{v.agreementNumber}, {isoDay(v.agreementStart)} to {isoDay(v.agreementEnd)}</Row>
                <Row k="Service & code">{serviceShort(v.serviceCode, v.modifiers)}{"\n"}HCPCS {codeWithModifiers(v.serviceCode, v.modifiers)}, ratio {ratioFor(v.modifiers)}, {deliveryFor(v.modifiers)}</Row>
                <Row k="Location" last>{placeLabel(v.placeOfService)}, POS {v.placeOfService}{v.clockInAddress ? `\n${v.clockInAddress}` : ""}</Row>
              </View>
              <View style={s.colRight}>
                <Row k="Date of service"><Text style={s.bold}>{dos}</Text></Row>
                <Row k="Date of entry">{v.noteSavedAt ? dt(v.noteSavedAt) : v.staffSignedAt ? dt(v.staffSignedAt) : "Not yet documented"}</Row>
                <Row k="Service times">{tm.format(v.clockInAt)} – {v.clockOutAt ? tm.format(v.clockOutAt) : "open"}{"\n"}{hours(minutes)} hours, {v.units} units (15 min)</Row>
                <Row k="Rendering staff" last>{v.staff}, {roleTitle}{"\n"}{v.renderingIdType.toUpperCase()} {v.renderingId}</Row>
              </View>
            </View>

            <Text style={s.h} minPresenceAhead={60}>1. Support plan outcomes, methods and response</Text>
            {plan.length === 0 && v.outcomes.length === 0 ? <Text style={s.line}>No support plan outcome was addressed during this service for {pFirst}.</Text> : (
              <Grid
                cols={[["Outcome", 1.3], ["Authorized method", 1.6], ["Individualized shift response", 2], ["Status", 0.55]]}
                rows={[
                  ...plan.map((o) => [o.goal, o.method?.trim() || "Not stated in the addendum", o.text, o.status || "Addressed"]),
                  ...v.outcomes.map((q) => [q.goal, "Daily check", q.prompt, q.response === "yes" ? "Yes" : q.response === "no" ? "No" : "N/A"]),
                ]}
              />
            )}

            <Text style={s.h} minPresenceAhead={60}>2. Progress narrative and supports delivered</Text>
            <Text style={s.narrative}>{v.shiftNote?.trim() || "No narrative was documented for this service."}</Text>
            <Text style={s.line}><Text style={s.bold}>Level of assistance:</Text> {level ? `${level[1]}, ${level[2].toLowerCase()}` : "Not documented"}</Text>
            <Text style={s.line}><Text style={s.bold}>Supports delivered:</Text> {supports.length ? supports.join("; ") : "None recorded"}</Text>

            <Text style={s.h} minPresenceAhead={60}>3. Medication administration record</Text>
            {v.meds.length === 0 ? <Text style={s.line}>No doses were scheduled on this date.</Text> : (
              <Grid
                cols={[["Time", 0.7], ["Medication", 1.4], ["Dose", 0.8], ["Route", 0.8], ["Status", 0.9], ["Refusal, adverse or notification log", 2.2]]}
                rows={v.meds.map((m) => [ampm(m.time), m.name, m.dose, routeLabel(m.route), MED_STATUS_LABEL[m.status] ?? m.status, m.status === "given" ? "" : m.note?.trim() || "No log recorded"])}
              />
            )}

            <Text style={s.h} minPresenceAhead={60}>4. Incident and safety attestation</Text>
            {incident.kind === "none" ? <Text style={s.line}>{NO_INCIDENT}</Text>
              : incident.kind === "report" ? (
                <View>
                  <Text style={s.line}><Text style={s.bold}>Incident:</Text> {incident.report.what || "Not described"}</Text>
                  <Text style={s.line}><Text style={s.bold}>Immediate action:</Text> {incident.report.action || "Not recorded"}</Text>
                  <Text style={s.line}><Text style={s.bold}>Legal representative notified:</Text> {incident.report.legalRep || "Not recorded"}   <Text style={s.bold}>Case manager notified:</Text> {incident.report.caseManager || "Not recorded"}</Text>
                </View>
              ) : <Text style={s.line}>{incident.raw || "No incident attestation was recorded."}</Text>}

            <Text style={s.h} minPresenceAhead={60}>5. Electronic visit verification and audit integrity</Text>
            <View wrap={false}>
              <Text style={s.line}><Text style={s.bold}>Method:</Text> {v.manualEntry ? "Manual entry" : "Real-time EVV, mobile GPS"}   <Text style={s.bold}>Elements verified:</Text> {verified} of 6 (service, recipient, date, location, staff, start and end time)</Text>
              <Text style={s.line}><Text style={s.bold}>Clock-in GPS:</Text> {gps(v.clockInLat, v.clockInLng, v.clockInAccuracyM)}</Text>
              <Text style={s.line}><Text style={s.bold}>Clock-out GPS:</Text> {gps(v.clockOutLat, v.clockOutLng, v.clockOutAccuracyM)}</Text>
              <Text style={s.line}><Text style={s.bold}>Visit edit code:</Text> {v.manualEntry ? `Manual entry, ${v.manualEntryReason ?? "reason not recorded"}` : "None (real-time capture)"}   <Text style={s.bold}>Manual entry:</Text> {v.manualEntry ? "Yes" : "No"}   <Text style={s.bold}>Post-sign edits:</Text> {v.postSignEdits ?? 0}{v.edits ? ` (${v.edits} edit${v.edits === 1 ? "" : "s"} in the audit log)` : ""}</Text>
            </View>

            <View wrap={false} style={{ marginTop: 14 }}>
              <View style={s.sigs}>
                <View style={s.sig}>
                  {v.staffSignedAt ? <Text style={s.sigName}>{v.staff}</Text> : <View style={s.sigEmpty} />}
                  <Text style={s.sigK}>Caregiver signature</Text>
                  <Text style={s.sigV}>{v.staff}, {roleTitle}, {v.renderingIdType.toUpperCase()} {v.renderingId}</Text>
                  <Text style={s.sigV}>{v.staffSignedAt ? `Signed electronically ${dt(v.staffSignedAt)}` : "Awaiting signature"}</Text>
                  <Text style={s.cert}>I certify that I personally provided the services described here and that the date, times, hours and units are true and complete. I understand that falsifying a service record is fraud and may lead to criminal prosecution, civil penalties and loss of employment.</Text>
                </View>
                <View style={s.sig}>
                  {v.clientSignedAt ? <Text style={s.sigName}>{pName}</Text> : <View style={s.sigEmpty} />}
                  <Text style={s.sigK}>Person served signature</Text>
                  <Text style={s.sigV}>{v.clientSignedAt ? `Signed ${dt(v.clientSignedAt)}, ${v.clientSignMethod === "passkey_biometric" ? "verified w/ client passkey (Face ID)" : "verified w/ private client PIN"}` : v.clientUnsignedReason ? `Not signed: ${v.clientUnsignedReason}` : "Awaiting signature"}</Text>
                  <Text style={s.cert}>I certify that I received this service on the date and during the times shown, from the caregiver named here, as authorized in my support plan. I understand that knowingly giving false information for Medical Assistance payment is a crime.</Text>
                </View>
              </View>
              <View style={{ marginTop: 10 }}>
                <Text style={s.sigK}>Supervisor countersignature</Text>
                <Text style={s.sigV}>
                  {v.manualEntry
                    ? v.manualEvidenceAt ? `Countersigned by ${v.countersignedBy ?? "a supervisor"}, ${dt(v.manualEvidenceAt)}. Required for a manual entry.` : "Required for a manual entry. Not yet countersigned."
                    : "Not required. Real-time EVV captured this visit."}
                </Text>
              </View>
            </View>
          </Page>
        );
      })}
      {summary && summary.groups.length > 0 ? timesheetPages(org, person, summary.groups, summary.from, summary.to) : null}
    </Document>
  );
}
