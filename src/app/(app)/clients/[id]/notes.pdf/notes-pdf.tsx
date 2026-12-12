import { Document, Page, Path, StyleSheet, Svg, Text, View } from "@react-pdf/renderer";
import type { Organization, Person, VisitTask } from "@/db/schema";
import type { NoteMedRow, NoteOutcomeRow, NoteQuestionRow } from "@/db/queries";
import { labelForCode } from "@/lib/hcpcs";
import { INTERACTION_LEVELS } from "@/lib/templates";
import { MED_STATUS_LABEL, ampm, codeWithModifiers, deliveryFor, parseIncident, placeLabel, ratioFor, routeLabel, serviceShort } from "@/lib/note-fields";
import { manualReasonCode } from "@/lib/manual-note";
import { SIGNATURE_STYLE_INFO, signatureStyleOf } from "@/lib/signature-styles";
import { timesheetPages, type TimesheetGroup } from "./timesheet-pdf";

/**
 * Daily Service Note. Dec 12, 2026 revision (the user's "final forest" reference): three faces, each with
 * one job. Charter for clinical prose and names, Public Sans for chrome, labels and headings, Inconsolata
 * for every identifier, date, time and coordinate. Monochrome except one Forest green (#2F6B4F), kept
 * for the date and time callout and the signature stamps. The EVV detail is a quiet two-line colophon
 * at the foot instead of numbered sections. No middots anywhere: separators are commas or a pale bar.
 *
 * Dec 9, 2026 (the user's Medicaid-ready template). Black ink on white, hairline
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
  /** Handwritten styles frozen at signing (classic | bold | natural); null on notes signed before styles existed. */
  staffSignatureStyle?: string | null;
  clientSignatureStyle?: string | null;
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

const INK = "#000000", GREY = "#444444", RULE = "#D4D4D4", SOFT = "#E6E6E6";
const FOREST = "#2F6B4F", AMBER = "#9A5B13";
const SERIF = "Charter", SANS = "Public Sans", MONO = "Inconsolata";

const s = StyleSheet.create({
  page: { paddingTop: 47, paddingHorizontal: 46, paddingBottom: 42, fontSize: 9.5, fontFamily: SERIF, color: INK, lineHeight: 1.35 },
  running: { position: "absolute", top: 24, left: 46, right: 46, flexDirection: "row", justifyContent: "space-between", borderBottom: `0.5 solid ${RULE}`, paddingBottom: 4, fontFamily: SANS, fontSize: 7.5, color: GREY },
  foot: { position: "absolute", bottom: 26, left: 46, right: 46, flexDirection: "row", justifyContent: "space-between", borderTop: `0.5 solid ${RULE}`, paddingTop: 4, fontFamily: SANS, fontSize: 7.5, color: GREY },
  runK: { fontWeight: 700, color: INK },
  mono: { fontFamily: MONO },
  bold: { fontWeight: 700 },
  mast: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end", borderBottom: `1.4 solid ${INK}`, paddingBottom: 6 },
  title: { fontSize: 18, fontWeight: 700, lineHeight: 1.1 },
  subtitle: { fontFamily: SANS, fontSize: 7.5, fontWeight: 600, letterSpacing: 1, textTransform: "uppercase", marginTop: 4, lineHeight: 1.1, color: GREY },
  agency: { fontFamily: SANS, fontSize: 10, fontWeight: 700, textAlign: "right" },
  agencySub: { fontFamily: SANS, fontSize: 7.5, textAlign: "right", marginTop: 1.5, color: GREY },
  table: { flexDirection: "row", borderBottom: `0.75 solid ${RULE}`, marginTop: 6, marginBottom: 2 },
  col: { flex: 1, paddingRight: 12 },
  colRight: { flex: 1, borderLeft: `0.5 solid ${SOFT}`, paddingLeft: 12, paddingTop: 4 },
  tr: { flexDirection: "row", paddingVertical: 3, borderBottom: `0.5 solid ${SOFT}` },
  trLast: { borderBottom: 0 },
  tk: { width: 86, fontFamily: SANS, fontSize: 7.5, letterSpacing: 0.6, textTransform: "uppercase", fontWeight: 600, paddingTop: 1.5, color: GREY, paddingRight: 6 },
  tv: { flex: 1, fontSize: 9 },
  callout: { backgroundColor: "#F3F8F5", borderLeftWidth: 2.5, borderLeftColor: FOREST, borderLeftStyle: "solid", borderRadius: 4, paddingVertical: 6, paddingHorizontal: 9, marginBottom: 3 },
  cRow: { flexDirection: "row", alignItems: "flex-start", paddingVertical: 2 },
  cK: { width: 84, fontFamily: SANS, fontSize: 7.5, letterSpacing: 0.6, textTransform: "uppercase", fontWeight: 600, color: FOREST, paddingTop: 2.5 },
  cV: { fontFamily: MONO, fontWeight: 600, fontSize: 11.5, color: INK, lineHeight: 1.2 },
  cSub: { fontFamily: SANS, fontSize: 7.5, fontWeight: 600, color: FOREST, marginTop: 1.5 },
  h: { fontFamily: SANS, fontSize: 8.5, fontWeight: 700, letterSpacing: 0.8, textTransform: "uppercase", marginTop: 9, marginBottom: 3, paddingBottom: 2.5, borderBottom: `0.75 solid ${INK}` },
  gh: { flexDirection: "row", borderBottom: `0.5 solid ${RULE}`, paddingVertical: 3 },
  gr: { borderBottom: `0.5 solid ${SOFT}`, paddingVertical: 3.5 },
  grRow: { flexDirection: "row" },
  ghc: { fontFamily: SANS, fontSize: 7.5, fontWeight: 600, letterSpacing: 0.6, textTransform: "uppercase", paddingRight: 6, color: GREY },
  gc: { fontSize: 9, paddingRight: 6 },
  gStatus: { fontFamily: SANS, fontSize: 8.5, fontWeight: 700, textAlign: "right", paddingRight: 0 },
  gLog: { fontSize: 8, color: GREY, marginTop: 2 },
  narrative: { fontSize: 10, lineHeight: 1.52, maxWidth: 425 },
  line: { fontSize: 9, marginTop: 3 },
  lk: { fontFamily: SANS, fontSize: 8, fontWeight: 600, color: GREY },
  sigs: { flexDirection: "row", gap: 24, marginTop: 10 },
  sig: { flex: 1 },
  stamp: { position: "relative", alignSelf: "flex-start", minWidth: 158, maxWidth: 205, borderLeftWidth: 1.5, borderTopWidth: 0.9, borderBottomWidth: 0.9, borderRightWidth: 0, borderColor: FOREST, borderStyle: "solid", borderTopLeftRadius: 6, borderBottomLeftRadius: 6, backgroundColor: "#F6FAF8", paddingTop: 7, paddingBottom: 6, paddingLeft: 9, paddingRight: 12, marginTop: 4 },
  pillTop: { position: "absolute", top: -4.5, left: 6, flexDirection: "row", alignItems: "center", backgroundColor: "#FFFFFF", paddingHorizontal: 2.5 },
  pillBottom: { position: "absolute", bottom: -4, left: 6, backgroundColor: "#FFFFFF", paddingHorizontal: 2.5 },
  pillText: { fontFamily: SANS, fontWeight: 600, fontSize: 6.5, color: FOREST, lineHeight: 1 },
  pillMono: { fontFamily: MONO, fontSize: 6.5, color: FOREST, lineHeight: 1 },
  sigName: { color: "#111827", lineHeight: 1.15 },
  sigEmpty: { alignSelf: "flex-start", width: 190, height: 36, borderWidth: 0.75, borderStyle: "dashed", borderColor: RULE, borderRadius: 4, justifyContent: "center", paddingHorizontal: 9, marginTop: 4 },
  sigEmptyText: { fontFamily: SANS, fontSize: 7.5, color: GREY },
  sigK: { fontFamily: SANS, fontSize: 7.5, fontWeight: 600, letterSpacing: 0.6, textTransform: "uppercase", marginTop: 7, color: GREY },
  sigV: { fontSize: 9, marginTop: 2 },
  cert: { fontSize: 8, lineHeight: 1.42, marginTop: 3, color: GREY },
  review: { marginTop: 9, paddingTop: 6, borderTop: `0.5 solid ${SOFT}` },
  colophon: { marginTop: 7, backgroundColor: "#F9F9F8", borderWidth: 0.75, borderStyle: "solid", borderColor: "#E2E0DC", borderRadius: 4, paddingVertical: 6, paddingHorizontal: 9 },
  coLine: { fontFamily: SANS, fontSize: 7.5, color: GREY, lineHeight: 1.45 },
  coK: { fontWeight: 700, color: INK, letterSpacing: 0.5 },
  bar: { color: "#B8B8B8" },
});

const dNum = new Intl.DateTimeFormat("en-US", { month: "2-digit", day: "2-digit", year: "numeric", timeZone: "America/Chicago" });
const wk = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "America/Chicago" });
const tm = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "America/Chicago" });
const dt = (d: Date) => `${dNum.format(d)} ${tm.format(d)} CT`;
const isoDay = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}` : iso);
/** The record number printed in the running header: the visit's id, short enough to read aloud. */
const recordId = (id: string) => `VST-${id.replace(/-/g, "").slice(0, 8).toUpperCase()}`;
const hours = (min: number) => (min / 60).toFixed(2);
const coords = (lat: number, lng: number) => `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
const acc = (a: number | null) => (a != null ? ` (±${Math.round(a)} m)` : "");

/** A date, time or identifier inside running prose: always the mono face. */
function M({ children }: { children: React.ReactNode }) {
  return <Text style={s.mono}>{children}</Text>;
}

/** Segments of a colophon line, separated by a pale bar (never a middot). */
function Segs({ parts }: { parts: React.ReactNode[] }) {
  return <>{parts.map((p, i) => <Text key={i}>{i > 0 ? <Text style={s.bar}>{"   |   "}</Text> : null}{p}</Text>)}</>;
}

function Row({ k, children, last }: { k: string; children: React.ReactNode; last?: boolean }) {
  return <View style={last ? [s.tr, s.trLast] : s.tr}><Text style={s.tk}>{k}</Text><Text style={s.tv}>{children}</Text></View>;
}

type Col = { label: string; flex: number; mono?: boolean; status?: boolean };
type GridRow = { cells: string[]; log?: string };

function Grid({ cols, rows }: { cols: Col[]; rows: GridRow[] }) {
  return (
    <View>
      <View style={s.gh} wrap={false}>{cols.map((c) => <Text key={c.label} style={[s.ghc, { flex: c.flex }, c.status ? { textAlign: "right", paddingRight: 0 } : {}]}>{c.label}</Text>)}</View>
      {rows.map((r, i) => (
        <View key={i} style={s.gr} wrap={false}>
          <View style={s.grRow}>{r.cells.map((c, j) => <Text key={j} style={[s.gc, { flex: cols[j].flex }, cols[j].mono ? s.mono : {}, cols[j].status ? s.gStatus : {}]}>{c}</Text>)}</View>
          {r.log ? <Text style={s.gLog}>{r.log}</Text> : null}
        </View>
      ))}
    </View>
  );
}

/** Small shield with a check, drawn in Forest for the stamp's top pill. */
function Shield() {
  return (
    <Svg viewBox="0 0 24 24" width={7} height={7} style={{ marginRight: 2.5 }}>
      <Path d="M12 2.5 4.5 5.5v5.6c0 4.6 3.2 8.6 7.5 10.4 4.3-1.8 7.5-5.8 7.5-10.4V5.5z" stroke={FOREST} strokeWidth={2.4} fill="none" />
      <Path d="m8.6 12.2 2.4 2.4 4.5-4.6" stroke={FOREST} strokeWidth={2.4} fill="none" />
    </Svg>
  );
}

/** The DocuSign-style stamp: an open-right bracket in Forest, the name in the signer's own hand. */
function Stamp({ name, style, record, method }: { name: string; style: string | null | undefined; record: string; method: string }) {
  const info = SIGNATURE_STYLE_INFO[signatureStyleOf(style)];
  return (
    <View style={s.stamp}>
      <View style={s.pillTop}><Shield /><Text style={s.pillText}>EVVora Signed by:</Text></View>
      <Text style={[s.sigName, { fontFamily: info.pdfFamily, fontSize: info.pdfSize }]}>{name}</Text>
      <View style={s.pillBottom}><Text style={s.pillMono}>{record}   |   {method}</Text></View>
    </View>
  );
}

function Unsigned({ text }: { text: string }) {
  return <View style={s.sigEmpty}><Text style={s.sigEmptyText}>{text}</Text></View>;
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
        const rec = recordId(v.id);
        const contact = [org.phone, [org.address1, org.address2, org.city, org.state].filter(Boolean).join(", ")].filter(Boolean).join(", ");
        const edits = v.postSignEdits ?? 0;
        const manualCode = v.manualEntry ? manualReasonCode(v.manualEntryReason) : null;
        return (
          <Page key={v.id} size="LETTER" style={s.page} wrap>
            <View style={s.running} fixed>
              <Text><Text style={s.runK}>RECIPIENT:</Text> {pName}, PMI <M>{pp.pmi}</M></Text>
              <Text><Text style={s.runK}>DOS:</Text> <M>{dos}</M>    <Text style={s.runK}>RECORD:</Text> <M>{rec}</M></Text>
              {/* "Page X of Y" is stamped into this space after rendering (build.ts). */}
              <View style={{ width: 70 }} />
            </View>
            {/* Hairline only: build.ts stamps "Page X of Y" under it on the right. */}
            <View style={s.foot} fixed />

            <View style={s.mast}>
              <View>
                <Text style={s.title}>Daily Service Note</Text>
                <Text style={s.subtitle}>Home and Community-Based Service Record</Text>
              </View>
              <View>
                <Text style={s.agency}>{org.name}</Text>
                {(org.npi || org.licenseNumber) && (
                  <Text style={s.agencySub}>
                    {org.npi ? <Text>Agency NPI <M>{org.npi}</M></Text> : null}
                    {org.npi && org.licenseNumber ? "    " : ""}
                    {org.licenseNumber ? <Text>245D License #<M>{org.licenseNumber}</M></Text> : null}
                  </Text>
                )}
                {contact ? <Text style={s.agencySub}>{contact}</Text> : null}
              </View>
            </View>

            <View style={s.table}>
              <View style={s.col}>
                <Row k="Recipient"><Text style={s.bold}>{pName}</Text>, PMI <M>{pp.pmi}</M>{"\n"}DOB <M>{pp.dob ? isoDay(pp.dob) : "Not recorded"}</M></Row>
                <Row k="Waiver & auth">{pp.waiverProgram} waiver{"\n"}SA #<M>{v.agreementNumber}</M></Row>
                <Row k="Service & code">{serviceShort(v.serviceCode, v.modifiers)}{"\n"}HCPCS <M>{codeWithModifiers(v.serviceCode, v.modifiers)}</M>, ratio {ratioFor(v.modifiers)}, {deliveryFor(v.modifiers)}</Row>
                <Row k="Location" last>{placeLabel(v.placeOfService)}, POS <M>{v.placeOfService}</M>{v.clockInAddress ? `\n${v.clockInAddress}` : ""}</Row>
              </View>
              <View style={s.colRight}>
                <View style={s.callout} wrap={false}>
                  <View style={s.cRow}><Text style={s.cK}>Date of service</Text><Text style={s.cV}>{wk.format(v.clockInAt)}, {dos}</Text></View>
                  <View style={s.cRow}>
                    <Text style={s.cK}>Service times</Text>
                    <View>
                      <Text style={s.cV}>{v.clockOutAt ? `${tm.format(v.clockInAt)}–${tm.format(v.clockOutAt)}` : `${tm.format(v.clockInAt)}, in progress`}</Text>
                      <Text style={s.cSub}>{v.clockOutAt ? `${hours(minutes)} hours, ${v.units} units (15 min)` : "In progress"}</Text>
                    </View>
                  </View>
                </View>
                <Row k="Rendering staff">{v.staff}, {roleTitle}{"\n"}{v.renderingIdType.toUpperCase()} <M>{v.renderingId}</M></Row>
                <Row k="Date of entry" last><M>{v.noteSavedAt ? dt(v.noteSavedAt) : v.staffSignedAt ? dt(v.staffSignedAt) : "Not yet documented"}</M></Row>
              </View>
            </View>

            <Text style={s.h} minPresenceAhead={60}>1. Support plan outcomes, methods and response</Text>
            {plan.length === 0 && v.outcomes.length === 0 ? <Text style={s.line}>No support plan outcome was addressed during this service for {pFirst}.</Text> : (
              <Grid
                cols={[{ label: "Outcome", flex: 1.3 }, { label: "Authorized method", flex: 1.6 }, { label: "Individualized shift response", flex: 2 }, { label: "Status", flex: 0.7, status: true }]}
                rows={[
                  ...plan.map((o) => ({ cells: [o.goal, o.method?.trim() || "Not stated in the addendum", o.text, o.status || "Addressed"] })),
                  ...v.outcomes.map((q) => ({ cells: [q.goal, "Daily check", q.prompt, q.response === "yes" ? "Yes" : q.response === "no" ? "No" : "N/A"] })),
                ]}
              />
            )}

            <Text style={s.h} minPresenceAhead={60}>2. Progress narrative and supports delivered</Text>
            <Text style={s.narrative}>{v.shiftNote?.trim() || "No narrative was documented for this service."}</Text>
            <Text style={s.line}><Text style={s.lk}>Supports delivered: </Text>{supports.length ? supports.join("; ") : "None recorded"}</Text>
            <Text style={s.line}>
              <Text style={s.lk}>Level of assistance: </Text>{level ? `${level[1]}, ${level[2].toLowerCase()}` : "Not documented"}
              {incident.kind === "none" ? <Text>{"      "}<Text style={s.lk}>Incidents: </Text>None reported</Text> : null}
            </Text>
            {incident.kind === "none" ? null
              : incident.kind === "report" ? (
                <View>
                  <Text style={s.line}><Text style={s.lk}>Incident: </Text>{incident.report.what || "Not described"}</Text>
                  <Text style={s.line}><Text style={s.lk}>Immediate action: </Text>{incident.report.action || "Not recorded"}</Text>
                  <Text style={s.line}><Text style={s.lk}>Legal representative notified: </Text>{incident.report.legalRep || "Not recorded"}    <Text style={s.lk}>Case manager notified: </Text>{incident.report.caseManager || "Not recorded"}</Text>
                </View>
              ) : <Text style={s.line}><Text style={s.lk}>Incidents: </Text>{incident.raw || "No incident attestation was recorded."}</Text>}

            <Text style={s.h} minPresenceAhead={60}>3. Medication administration record</Text>
            {v.meds.length === 0 ? <Text style={s.line}>No doses were scheduled on this date.</Text> : (
              <Grid
                cols={[{ label: "Time", flex: 0.8, mono: true }, { label: "Medication", flex: 1.5 }, { label: "Dose", flex: 0.8, mono: true }, { label: "Route", flex: 1.2 }, { label: "Status", flex: 1, status: true }]}
                rows={v.meds.map((m) => ({ cells: [ampm(m.time), m.name, m.dose, routeLabel(m.route), MED_STATUS_LABEL[m.status] ?? m.status], log: m.status === "given" ? undefined : `Refusal, adverse or notification log: ${m.note?.trim() || "No log recorded"}` }))}
              />
            )}

            <View wrap={false} style={s.sigs}>
              <View style={s.sig}>
                {v.staffSignedAt ? <Stamp name={v.staff} style={v.staffSignatureStyle} record={rec} method="Electronic" /> : <Unsigned text="Awaiting signature" />}
                <Text style={s.sigK}>Caregiver signature</Text>
                <Text style={s.sigV}>{v.staffSignedAt ? <Text>Signed electronically <M>{dt(v.staffSignedAt)}</M></Text> : "Awaiting signature"}</Text>
                <Text style={s.cert}>I certify that I personally provided the services described here and that the date, times, hours and units are true and complete. I understand that falsifying it is fraud.</Text>
              </View>
              <View style={s.sig}>
                {v.clientSignedAt
                  ? <Stamp name={pName} style={signatureStyleOf(v.clientSignatureStyle, pp.signatureStyle)} record={rec} method={v.clientSignMethod === "passkey_biometric" ? "Face ID" : "PIN"} />
                  : <Unsigned text={v.clientUnsignedReason ? `Not signed: ${v.clientUnsignedReason}` : "Awaiting signature"} />}
                <Text style={s.sigK}>Person served signature</Text>
                <Text style={s.sigV}>{v.clientSignedAt ? <Text>Signed <M>{dt(v.clientSignedAt)}</M>, {v.clientSignMethod === "passkey_biometric" ? "verified with client passkey (Face ID)" : "verified with private client PIN"}</Text> : v.clientUnsignedReason ? `Not signed: ${v.clientUnsignedReason}` : "Awaiting signature"}</Text>
                <Text style={s.cert}>I certify that I received this service on the date and during the times shown, from the caregiver named here. Knowingly giving false information for Medical Assistance payment is a crime.</Text>
              </View>
            </View>

            <View wrap={false}>
              <View style={s.review}>
                <Text style={[s.sigK, { marginTop: 0 }]}>Supervisor review & approval</Text>
                <Text style={s.sigV}>
                  {v.manualEntry
                    ? v.manualEvidenceAt
                      ? <Text>Countersigned by <Text style={s.bold}>{v.countersignedBy ?? "a supervisor"}</Text>, <M>{dt(v.manualEvidenceAt)}</M> (required for manual entry)</Text>
                      : "Required for manual entry — pending countersignature"
                    // A note is accepted automatically when the caregiver submits it (approvedBy stays empty);
                    // only a named reviewer is printed as an approval, so nobody reads a review that never happened.
                    : v.approvedAt && v.approvedByName
                      ? <Text>Reviewed and approved by <Text style={s.bold}>{v.approvedByName}</Text>, <M>{dt(v.approvedAt)}</M></Text>
                      : "Supervisor countersignature not required (real-time EVV)"}
                </Text>
              </View>
              <View style={s.colophon}>
                <Text style={s.coLine}>
                  <Segs parts={[
                    <Text key="k" style={s.coK}>EVV & AUDIT</Text>,
                    v.manualEntry ? "Manual entry" : "Real-time mobile GPS",
                    <Text key="v" style={s.bold}>{verified} of 6 elements verified</Text>,
                    `Manual entry: ${v.manualEntry ? "Yes" : "No"}`,
                    <Text key="e">Post-sign edits: <M>{edits}</M></Text>,
                  ]} />
                </Text>
                <Text style={s.coLine}>
                  <Segs parts={[
                    <Text key="k" style={s.coK}>GPS</Text>,
                    v.clockInLat != null && v.clockInLng != null ? <Text key="i">In <M>{coords(v.clockInLat, v.clockInLng)}{acc(v.clockInAccuracyM)}</M></Text> : "In: not captured",
                    v.clockOutAt == null ? "Out: in progress" : v.clockOutLat != null && v.clockOutLng != null ? <Text key="o">Out <M>{coords(v.clockOutLat, v.clockOutLng)}{acc(v.clockOutAccuracyM)}</M></Text> : "Out: not captured",
                    <Text key="r">Record <M>{rec}</M></Text>,
                  ]} />
                </Text>
                {(v.manualEntry || v.edits > 0) && (
                  <Text style={[s.coLine, { color: AMBER }]}>
                    <Segs parts={[
                      ...(v.manualEntry ? [<Text key="m">Manual entry reason{manualCode ? <Text>, edit code <M>{manualCode}</M></Text> : null}: {v.manualEntryReason ?? "not recorded"}</Text>] : []),
                      ...(v.edits > 0 ? [<Text key="a">Edits in the audit log: <M>{v.edits}</M></Text>] : []),
                    ]} />
                  </Text>
                )}
              </View>
            </View>
          </Page>
        );
      })}
      {summary && summary.groups.length > 0 ? timesheetPages(org, person, summary.groups, summary.from, summary.to) : null}
    </Document>
  );
}
