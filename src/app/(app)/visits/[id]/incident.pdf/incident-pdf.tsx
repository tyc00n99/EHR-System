import { Document, Page, StyleSheet, Text, View } from "@react-pdf/renderer";

/** Everything the Incident & Required Notices Packet prints. Plain strings, formatted by the route. */
export interface IncidentPacket {
  title: string;
  agency: { name: string; license: string | null; address: string | null; phone: string | null };
  code: string;
  category: string;
  occurredAt: string;
  status: string;
  client: { name: string; pmi: string; dob: string };
  visit: { date: string; time: string; service: string; caregiver: string; setting: string };
  what: string;
  action: string;
  notices: { title: string; channel: string; due: string; logged: string; method: string; reference: string; by: string }[];
  followUps: { at: string; by: string; body: string }[];
  printedAt: string;
}

const INK = "#000000";
const RULE = "#bdbdbd";
const s = StyleSheet.create({
  page: { paddingTop: 44, paddingBottom: 54, paddingHorizontal: 48, fontFamily: "Charter", fontSize: 10.5, color: INK, lineHeight: 1.45 },
  label: { fontFamily: "Public Sans", fontSize: 7.5, fontWeight: 600, letterSpacing: 0.8, textTransform: "uppercase", color: "#444444" },
  mono: { fontFamily: "Inconsolata", fontSize: 10 },
  h1: { fontFamily: "Public Sans", fontSize: 17, fontWeight: 600, marginTop: 4, lineHeight: 1.3, marginBottom: 4 },
  h2: { fontFamily: "Public Sans", fontSize: 10, fontWeight: 600, marginTop: 18, marginBottom: 6 },
  rule: { borderBottomWidth: 0.75, borderBottomColor: RULE },
  row: { flexDirection: "row" },
  cell: { flex: 1, paddingVertical: 5, paddingRight: 8 },
  th: { fontFamily: "Public Sans", fontSize: 7.5, fontWeight: 600, color: "#444444", textTransform: "uppercase", letterSpacing: 0.6 },
  td: { fontSize: 9.5 },
  foot: { position: "absolute", bottom: 26, left: 48, right: 48, fontFamily: "Public Sans", fontSize: 7.5, color: "#444444", flexDirection: "row", justifyContent: "space-between" },
});

function Fact({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <View style={[s.row, s.rule, { paddingVertical: 4 }]} wrap={false}>
      <Text style={[s.label, { width: 96, paddingTop: 2 }]}>{label}</Text>
      <Text style={[{ flex: 1 }, mono ? s.mono : {}]}>{value}</Text>
    </View>
  );
}

export function IncidentPdf({ p }: { p: IncidentPacket }) {
  const cols = [1.7, 1.1, 1.1, 0.9, 0.9, 1];
  return (
    <Document title={p.title} author={p.agency.name}>
      <Page size="LETTER" style={s.page}>
        <View style={[s.row, { justifyContent: "space-between" }]}>
          <View>
            <Text style={{ fontFamily: "Public Sans", fontSize: 11, fontWeight: 600 }}>{p.agency.name}</Text>
            {p.agency.license && <Text style={{ fontFamily: "Public Sans", fontSize: 8.5 }}>License <Text style={s.mono}>{p.agency.license}</Text></Text>}
            {p.agency.address && <Text style={{ fontFamily: "Public Sans", fontSize: 8.5 }}>{p.agency.address}</Text>}
            {p.agency.phone && <Text style={{ fontFamily: "Public Sans", fontSize: 8.5 }}>{p.agency.phone}</Text>}
          </View>
          <View style={{ alignItems: "flex-end" }}>
            <Text style={s.label}>Packet reference</Text>
            <Text style={[s.mono, { fontSize: 13 }]}>{p.code}</Text>
            <Text style={{ fontFamily: "Public Sans", fontSize: 8.5 }}>{p.status}</Text>
          </View>
        </View>

        <Text style={[s.h1, { marginTop: 18 }]}>Incident & Required Notices Packet</Text>
        <Text style={{ fontFamily: "Public Sans", fontSize: 9, marginBottom: 10 }}>{p.category}, occurred {p.occurredAt}</Text>

        <View style={[s.row, { gap: 24 }]}>
          <View style={{ flex: 1 }}>
            <Fact label="Client" value={p.client.name} />
            <Fact label="PMI" value={p.client.pmi} mono />
            <Fact label="Date of birth" value={p.client.dob} mono />
            <Fact label="Setting" value={p.visit.setting} />
          </View>
          <View style={{ flex: 1 }}>
            <Fact label="Date of service" value={p.visit.date} mono />
            <Fact label="Service times" value={p.visit.time} mono />
            <Fact label="Service" value={p.visit.service} />
            <Fact label="Caregiver" value={p.visit.caregiver} />
          </View>
        </View>

        <Text style={s.h2} minPresenceAhead={40}>What happened</Text>
        <Text>{p.what || "Not recorded."}</Text>
        <Text style={s.h2} minPresenceAhead={40}>Immediate action taken</Text>
        <Text>{p.action || "Not recorded."}</Text>

        <Text style={s.h2} minPresenceAhead={60}>Required notices</Text>
        <View style={[s.row, s.rule]} wrap={false}>
          {["Notice", "Due", "Logged", "How", "Reference #", "Logged by"].map((h, i) => <Text key={h} style={[s.cell, s.th, { flex: cols[i] }]}>{h}</Text>)}
        </View>
        {p.notices.map((n, idx) => (
          <View key={idx} style={[s.row, s.rule]} wrap={false}>
            <View style={[s.cell, { flex: cols[0] }]}><Text style={s.td}>{n.title}</Text><Text style={{ fontFamily: "Public Sans", fontSize: 7.5, color: "#444444" }}>{n.channel}</Text></View>
            <Text style={[s.cell, s.mono, { flex: cols[1], fontSize: 9 }]}>{n.due}</Text>
            <Text style={[s.cell, s.mono, { flex: cols[2], fontSize: 9 }]}>{n.logged}</Text>
            <Text style={[s.cell, s.td, { flex: cols[3] }]}>{n.method}</Text>
            <Text style={[s.cell, s.mono, { flex: cols[4], fontSize: 9 }]}>{n.reference}</Text>
            <Text style={[s.cell, s.td, { flex: cols[5] }]}>{n.by}</Text>
          </View>
        ))}

        {p.followUps.length > 0 && <Text style={s.h2} minPresenceAhead={40}>Follow-up</Text>}
        {p.followUps.map((f, i) => (
          <View key={i} style={{ marginBottom: 8 }} wrap={false}>
            <Text style={{ fontFamily: "Public Sans", fontSize: 8.5 }}><Text style={s.mono}>{f.at}</Text>, {f.by}</Text>
            <Text>{f.body}</Text>
          </View>
        ))}

        <View style={s.foot} fixed>
          <Text>{p.code}, printed {p.printedAt}</Text>
          <Text>Confidential</Text>
        </View>
      </Page>
    </Document>
  );
}
