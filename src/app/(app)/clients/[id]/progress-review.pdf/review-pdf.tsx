import { Document, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import type { ProgressReviewData, Signer } from "@/db/progress-review-queries";
import {
  deltaText, kindLabel, longDay, recommendationLabel, spanText, tallyText,
  type ProgressReviewDraft, type ReviewKind,
} from "@/lib/progress-review";

/**
 * The printed progress review (Dec 9, 2026). Same faces and ink as the Daily Service Note: Charter,
 * black on white, neutral hairlines, Great Vibes only for the signature. Prints no statute numbers
 * or citations, and no middots.
 */

const INK = "#000000", LINE = "#d4d4d4", SOFT = "#F6F6F7", GHOST = "#737373", OK = "#1f6b4a";
const SANS = "Charter", SCRIPT = "Great Vibes";

const s = StyleSheet.create({
  page: { paddingTop: 42, paddingHorizontal: 48, paddingBottom: 54, fontSize: 10.5, fontFamily: SANS, color: INK, lineHeight: 1.4 },
  titleRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end", borderBottom: `1.2 solid ${INK}`, paddingBottom: 7 },
  title: { fontSize: 15, fontWeight: 700, letterSpacing: -0.1 },
  titleRight: { fontSize: 7.5, letterSpacing: 1.2, textTransform: "uppercase", fontWeight: 700 },
  form: { flexDirection: "row", gap: 28, borderBottom: `0.75 solid ${LINE}`, paddingVertical: 4, marginBottom: 14 },
  formCol: { flex: 1 },
  fr: { flexDirection: "row", alignItems: "baseline", gap: 10, paddingVertical: 3.5, borderBottom: `0.5 solid #e5e5e5` },
  frLast: { borderBottom: 0 },
  fk: { width: 74, fontSize: 6.2, letterSpacing: 1, textTransform: "uppercase", fontWeight: 700, paddingTop: 1.5 },
  fv: { flex: 1, fontSize: 10, lineHeight: 1.2 },
  kpis: { flexDirection: "row", backgroundColor: SOFT, borderRadius: 5, paddingVertical: 9, paddingHorizontal: 12, marginBottom: 16, gap: 12 },
  kpi: { flex: 1 },
  kpiK: { fontSize: 6.2, letterSpacing: 1, textTransform: "uppercase", fontWeight: 700, marginBottom: 3 },
  kpiV: { fontSize: 10.5, fontWeight: 700, lineHeight: 1.25 },
  kpiS: { fontSize: 8, color: GHOST, marginTop: 2 },
  section: { fontSize: 7, letterSpacing: 1.2, textTransform: "uppercase", fontWeight: 700, marginBottom: 6, marginTop: 4 },
  outcome: { borderTop: `0.75 solid ${LINE}`, paddingTop: 8, marginBottom: 12 },
  oHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 12 },
  oTitle: { fontSize: 11.5, fontWeight: 700, lineHeight: 1.3 },
  oPct: { fontSize: 10.5, fontWeight: 700, color: OK, textAlign: "right" },
  oMethod: { fontSize: 9, color: GHOST, marginTop: 1 },
  bar: { height: 3, backgroundColor: "#ecebe6", borderRadius: 2, marginTop: 4, width: 110, alignSelf: "flex-end" },
  barFill: { height: 3, backgroundColor: OK, borderRadius: 2 },
  tally: { flexDirection: "row", gap: 6, marginTop: 7, marginBottom: 6 },
  tallyCell: { backgroundColor: SOFT, borderRadius: 4, paddingVertical: 4, paddingHorizontal: 8 },
  tallyN: { fontSize: 11, fontWeight: 700 },
  tallyK: { fontSize: 6.2, letterSpacing: 0.8, textTransform: "uppercase", fontWeight: 700 },
  body: { fontSize: 10.5, lineHeight: 1.5 },
  rec: { fontSize: 9.5, marginTop: 6 },
  recLead: { fontWeight: 700 },
  ext: { backgroundColor: SOFT, borderRadius: 4, padding: 9, marginBottom: 8 },
  extHead: { fontSize: 8.5, fontWeight: 700, marginBottom: 3 },
  incident: { flexDirection: "row", gap: 10, marginBottom: 4 },
  incidentDate: { width: 70, fontSize: 9, fontWeight: 700 },
  sigs: { flexDirection: "row", gap: 28, marginTop: 8 },
  sig: { flex: 1, borderLeft: `2 solid ${INK}`, paddingLeft: 8, paddingVertical: 2 },
  sigEmpty: { flex: 1, borderLeft: `2 solid ${LINE}`, paddingLeft: 8, paddingVertical: 2 },
  sigBy: { fontSize: 6.5, letterSpacing: 0.6, fontWeight: 700 },
  sigName: { fontFamily: SCRIPT, fontSize: 22, lineHeight: 1.2, marginTop: 1 },
  sigLine: { borderBottom: `0.75 solid ${INK}`, height: 26, marginTop: 1 },
  sigV: { fontSize: 8.5, marginTop: 3, lineHeight: 1.35 },
  muted: { color: GHOST },
});

export interface ReviewPdfProps {
  org: string;
  client: { name: string; pmi: string; dob: string };
  kind: ReviewKind;
  data: ProgressReviewData;
  draft: ProgressReviewDraft;
  author: Signer | null;
  cosigner: Signer | null;
  finalizedAt: Date | null;
  title: string;
}

const dt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" });

function rolesText(r: { dc: boolean; dm: boolean } | undefined) {
  if (!r) return "";
  if (r.dc && r.dm) return "Designated Coordinator & Designated Manager";
  if (r.dc) return "Designated Coordinator";
  if (r.dm) return "Designated Manager";
  return "";
}

export function ReviewPdf({ org, client, kind, data, draft, author, cosigner, finalizedAt, title }: ReviewPdfProps) {
  const medPct = data.meds.scheduled ? Math.round((data.meds.given / data.meds.scheduled) * 100) : null;
  const both = Boolean(author?.roles.dc && author.roles.dm);
  const signedOn = finalizedAt ? dt.format(finalizedAt).replace(" at ", ", ") : null;
  const sigLabel = both ? "Designated Coordinator & Designated Manager" : rolesText(author?.roles) || "Prepared by";

  return (
    <Document title={title} author={org} creator="EVVora">
      <Page size="LETTER" style={s.page}>
        <View style={s.titleRow}>
          <Text style={s.title}>{kindLabel(kind)} 245D Progress Review</Text>
          <Text style={s.titleRight}>{finalizedAt ? org : `${org}  —  Draft`}</Text>
        </View>
        <View style={s.form}>
          <View style={s.formCol}>
            <View style={s.fr}><Text style={s.fk}>Client</Text><Text style={[s.fv, { fontWeight: 700 }]}>{client.name}</Text></View>
            <View style={s.fr}><Text style={s.fk}>PMI</Text><Text style={s.fv}>{client.pmi}</Text></View>
            <View style={[s.fr, s.frLast]}><Text style={s.fk}>Date of birth</Text><Text style={s.fv}>{longDay(client.dob)}</Text></View>
          </View>
          <View style={s.formCol}>
            <View style={s.fr}><Text style={s.fk}>Review period</Text><Text style={s.fv}>{spanText(data.start, data.end)}</Text></View>
            <View style={s.fr}><Text style={s.fk}>Prepared by</Text><Text style={s.fv}>{author?.name ?? ""}</Text></View>
            <View style={[s.fr, s.frLast]}><Text style={s.fk}>Finalized</Text><Text style={s.fv}>{signedOn ?? "Not yet finalized"}</Text></View>
          </View>
        </View>

        <View style={s.kpis} wrap={false}>
          <View style={s.kpi}><Text style={s.kpiK}>Visits aggregated</Text><Text style={s.kpiV}>{data.visits} completed</Text></View>
          <View style={s.kpi}>
            <Text style={s.kpiK}>Hours & SA pace</Text>
            <Text style={s.kpiV}>{data.hours.toFixed(1)} hrs</Text>
            <Text style={s.kpiS}>{data.pacePct != null ? `${data.pacePct}% of authorized units` : "No authorization in period"}</Text>
          </View>
          <View style={s.kpi}>
            <Text style={s.kpiK}>Medication adherence</Text>
            <Text style={s.kpiV}>{medPct != null ? `${data.meds.given} / ${data.meds.scheduled} given` : "None scheduled"}</Text>
            {medPct != null && <Text style={s.kpiS}>{medPct}% of scheduled doses{data.meds.since && data.meds.since > data.start ? `, since ${longDay(data.meds.since)}` : ""}</Text>}
          </View>
          <View style={s.kpi}><Text style={s.kpiK}>Incidents in period</Text><Text style={s.kpiV}>{data.incidents.count} reported</Text></View>
        </View>

        <Text style={s.section} minPresenceAhead={60}>Support plan outcomes</Text>
        {data.outcomes.length === 0 && <Text style={[s.body, s.muted]}>No outcomes were on the support plan for this period.</Text>}
        {data.outcomes.map((o, i) => {
          const d = draft.outcomes[o.goalId] ?? { summary: o.autoSummary, recommendation: "continue" as const };
          const delta = deltaText(o.pct, o.priorPct);
          return (
            <View key={o.goalId} style={s.outcome}>
              <View style={s.oHead} wrap={false}>
                <View style={{ flex: 1 }}>
                  <Text style={s.oTitle}>Outcome {i + 1}: {o.title}</Text>
                  {o.method ? <Text style={s.oMethod}>Method: {o.method}</Text> : null}
                </View>
                {o.pct != null && (
                  <View>
                    <Text style={s.oPct}>{o.pct}% Met{delta ? ` (${delta})` : ""}</Text>
                    <View style={s.bar}><View style={[s.barFill, { width: `${o.pct}%` }]} /></View>
                  </View>
                )}
              </View>
              {o.pct != null ? <View style={s.tally} wrap={false}>
                <View style={s.tallyCell}><Text style={s.tallyN}>{o.tally.met}</Text><Text style={s.tallyK}>Met</Text></View>
                <View style={s.tallyCell}><Text style={s.tallyN}>{o.tally.partial}</Text><Text style={s.tallyK}>Partial</Text></View>
                <View style={s.tallyCell}><Text style={s.tallyN}>{o.tally.refused}</Text><Text style={s.tallyK}>Refused</Text></View>
                {o.tally.notMet > 0 && <View style={s.tallyCell}><Text style={s.tallyN}>{o.tally.notMet}</Text><Text style={s.tallyK}>Not met</Text></View>}
              </View> : <View style={{ height: 6 }} />}
              <Text style={s.body}>{d.summary.trim() || tallyText(o.tally)}</Text>
              <Text style={s.rec}><Text style={s.recLead}>Recommendation: </Text>{recommendationLabel(d.recommendation)}</Text>
            </View>
          );
        })}

        {data.incidents.count > 0 && (
          <View style={{ marginTop: 4, marginBottom: 10 }}>
            <Text style={s.section} minPresenceAhead={40}>Incidents in period</Text>
            {data.incidents.items.map((it, i) => (
              <View key={i} style={s.incident} wrap={false}><Text style={s.incidentDate}>{longDay(it.date)}</Text><Text style={[s.body, { flex: 1, fontSize: 9.5 }]}>{it.text}</Text></View>
            ))}
          </View>
        )}

        {draft.includeClinicalInPdf && !draft.internalOnly && draft.clinicalNote.trim() && (
          <View style={{ marginTop: 6, marginBottom: 10 }}>
            <Text style={s.section} minPresenceAhead={60}>Clinical & Coordination Notes</Text>
            <Text style={s.body}>{draft.clinicalNote.trim()}</Text>
          </View>
        )}

        {draft.externalNotes.filter((n) => n.text.trim()).length > 0 && (
          <View style={{ marginTop: 4, marginBottom: 10 }}>
            <Text style={s.section} minPresenceAhead={60}>Case Manager & Guardian coordination</Text>
            {draft.externalNotes.filter((n) => n.text.trim()).map((n) => (
              <View key={n.id} style={s.ext} wrap={false}>
                <Text style={s.extHead}>{n.role === "guardian" ? "Guardian" : "Case Manager"}{n.name ? `: ${n.name}` : ""}{n.date ? `, ${longDay(n.date)}` : ""}</Text>
                <Text style={[s.body, { fontSize: 10 }]}>{n.text.trim()}</Text>
              </View>
            ))}
          </View>
        )}

        <View wrap={false} style={{ marginTop: 12, borderTop: `1.2 solid ${INK}`, paddingTop: 8 }}>
          <Text style={s.section}>Signature</Text>
          <View style={s.sigs}>
            <View style={finalizedAt ? s.sig : s.sigEmpty}>
              <Text style={s.sigBy}>{finalizedAt ? "SIGNED ELECTRONICALLY" : "AWAITING SIGNATURE"}</Text>
              {finalizedAt ? <Text style={s.sigName}>{author?.name ?? ""}</Text> : <View style={s.sigLine} />}
              <Text style={s.sigV}>{author?.name ?? ""}{"\n"}{sigLabel}{signedOn ? `\n${signedOn}` : ""}</Text>
            </View>
            {!both && cosigner ? (
              <View style={s.sigEmpty}>
                <Text style={s.sigBy}>CO-SIGN</Text>
                <View style={s.sigLine} />
                <Text style={s.sigV}>{cosigner.name}{"\n"}Designated Manager{"\n"}Date</Text>
              </View>
            ) : <View style={{ flex: 1 }} />}
          </View>
        </View>
      </Page>
    </Document>
  );
}
