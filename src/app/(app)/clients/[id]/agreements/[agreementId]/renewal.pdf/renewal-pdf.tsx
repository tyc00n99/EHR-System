import { Document, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import { renewalDay, type RenewalDraft } from "@/lib/renewal-draft";

/**
 * The printed renewal request (Dec 14, 2026). Same faces and ink as the Daily Service Note and the
 * progress review: Charter, black on white, neutral hairlines. No statute numbers, no middots.
 */

const INK = "#000000", LINE = "#d4d4d4", GHOST = "#737373";

const s = StyleSheet.create({
  page: { paddingTop: 42, paddingHorizontal: 48, paddingBottom: 54, fontSize: 10.5, fontFamily: "Charter", color: INK, lineHeight: 1.4 },
  titleRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end", borderBottom: `1.2 solid ${INK}`, paddingBottom: 7, marginBottom: 14 },
  title: { fontSize: 15, fontWeight: 700 },
  titleRight: { fontSize: 7.5, letterSpacing: 1.2, textTransform: "uppercase", fontWeight: 700 },
  lead: { fontSize: 10.5, marginBottom: 12 },
  row: { flexDirection: "row", gap: 12, paddingVertical: 4.5, borderBottom: `0.5 solid ${LINE}` },
  k: { width: 150, fontSize: 7, letterSpacing: 1, textTransform: "uppercase", fontWeight: 700, paddingTop: 2 },
  v: { flex: 1, fontSize: 10.5 },
  note: { fontSize: 10.5, marginTop: 14 },
  foot: { fontSize: 8.5, color: GHOST, marginTop: 18 },
});

export function RenewalPdf({ org, title, draft, today, county, caseManager }: { org: string; title: string; draft: RenewalDraft; today: string; county: string | null; caseManager: string | null }) {
  const to = [caseManager, county ? `${county} County` : null].filter(Boolean).join(", ");
  return (
    <Document title={title} author={org}>
      <Page size="LETTER" style={s.page}>
        <View style={s.titleRow}>
          <Text style={s.title}>Service authorization renewal request</Text>
          <Text style={s.titleRight}>{org}</Text>
        </View>
        <Text style={s.lead}>{renewalDay(today)}{to ? `\nTo: ${to}` : ""}</Text>
        {draft.rows.map((r) => (
          <View key={r.label} style={s.row} wrap={false}>
            <Text style={s.k}>{r.label}</Text>
            <Text style={s.v}>{r.value}</Text>
          </View>
        ))}
        <Text style={s.note}>
          {draft.runsOutOn
            ? `At the current rate of service the authorized units run out around ${renewalDay(draft.runsOutOn)}.`
            : "Please renew this authorization before the current period ends."}
        </Text>
        <Text style={s.foot}>Prepared from {org}&apos;s service records. Units are 15 minutes each.</Text>
      </Page>
    </Document>
  );
}
