import { Document, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import type { CredentialLine } from "./audit-packet-facts";

/**
 * The DHS audit packet's own pages (Dec 14, 2026): the cover with its table of contents, the claim,
 * EVV and Audit Shield verification table, and the caregiver credential snapshot. Same faces as the
 * other reports (Public Sans for text, Inconsolata for identifiers and figures), black ink on white,
 * hairline rules. Bates numbers are stamped afterwards by `assemblePacket`. No middots.
 */

const INK = "#1a1a1a";
const MUTED = "#555555";
const RULE = "#cfcfcf";

const s = StyleSheet.create({
  page: { fontFamily: "Public Sans", fontSize: 9, color: INK, paddingTop: 46, paddingBottom: 40, paddingHorizontal: 46 },
  kicker: { fontSize: 8, letterSpacing: 1, color: MUTED, textTransform: "uppercase" },
  title: { fontSize: 20, fontWeight: 600, marginTop: 4, marginBottom: 14 },
  h2: { fontSize: 12, fontWeight: 600, marginTop: 14, marginBottom: 6 },
  row: { flexDirection: "row", borderBottomWidth: 0.5, borderBottomColor: RULE, paddingVertical: 3.5 },
  label: { width: 150, color: MUTED },
  value: { flex: 1 },
  mono: { fontFamily: "Inconsolata" },
  th: { fontSize: 7.5, fontWeight: 600, color: MUTED, textTransform: "uppercase" },
  cell: { paddingRight: 4 },
  note: { fontSize: 8, color: MUTED, marginTop: 10, lineHeight: 1.4 },
});

export interface CoverFacts {
  agency: { name: string; taxId: string | null; npi: string | null; umpi: string | null };
  client: { name: string; pmi: string; dob: string; waiver: string | null };
  range: string;
  serviceCode: string | null;
  generatedAt: string;
  manifestId: string;
  summary: { shifts: number; units: number; evvVerified: number; hhaxAccepted: number; shieldClean: number; shieldFlagged: number; shieldBlocked: number };
  contents: { label: string; page: number | null }[];
}

function Fact({ label, children, mono }: { label: string; children: React.ReactNode; mono?: boolean }) {
  return (
    <View style={s.row} wrap={false}>
      <Text style={s.label}>{label}</Text>
      <Text style={mono ? [s.value, s.mono] : s.value}>{children}</Text>
    </View>
  );
}

export function CoverPdf({ f }: { f: CoverFacts }) {
  const ids = [f.agency.taxId && `TIN ${f.agency.taxId}`, f.agency.npi && `NPI ${f.agency.npi}`, f.agency.umpi && `UMPI ${f.agency.umpi}`].filter(Boolean).join(", ");
  return (
    <Document>
      <Page size="LETTER" style={s.page}>
        <Text style={s.kicker}>DHS / OIG audit defense packet</Text>
        <Text style={s.title}>{f.client.name}</Text>
        <Fact label="Agency">{f.agency.name}</Fact>
        <Fact label="Agency identifiers" mono>{ids || "None on file"}</Fact>
        <Fact label="Client">{f.client.name}</Fact>
        <Fact label="PMI #" mono>{f.client.pmi}</Fact>
        <Fact label="Date of birth" mono>{f.client.dob}</Fact>
        <Fact label="Waiver">{f.client.waiver ?? "None on file"}</Fact>
        <Fact label="Dates of service">{f.range}</Fact>
        {f.serviceCode ? <Fact label="Service code" mono>{f.serviceCode}</Fact> : null}
        <Fact label="Generated">{f.generatedAt}</Fact>
        <Fact label="Manifest" mono>{f.manifestId}</Fact>

        <Text style={s.h2}>Verification summary</Text>
        <Fact label="Completed shifts" mono>{String(f.summary.shifts)}</Fact>
        <Fact label="Units" mono>{String(f.summary.units)}</Fact>
        <Fact label="EVV verified" mono>{`${f.summary.evvVerified} of ${f.summary.shifts}`}</Fact>
        <Fact label="HHAeXchange accepted" mono>{`${f.summary.hhaxAccepted} of ${f.summary.shifts}`}</Fact>
        <Fact label="Audit Shield" mono>{`${f.summary.shieldClean} clean, ${f.summary.shieldFlagged} flagged, ${f.summary.shieldBlocked} blocking`}</Fact>

        <Text style={s.h2}>Contents</Text>
        {f.contents.map((c, i) => (
          <View key={i} style={s.row} wrap={false}>
            <Text style={s.value}>{c.label}</Text>
            <Text style={[s.mono, { width: 60, textAlign: "right" }]}>{c.page == null ? "" : `p. ${c.page}`}</Text>
          </View>
        ))}
        <Text style={s.note}>
          Every page carries a Bates number. The SHA-256 digest of this file is recorded in the agency&apos;s EVVora audit log at the moment it was generated, under the manifest above, so any later change to the file can be detected.
        </Text>
      </Page>
    </Document>
  );
}

export interface VerificationRow {
  date: string; timeIn: string; timeOut: string; units: number; code: string; caregiver: string; renderingId: string;
  evvMethod: string; gps: string; hhax: string; evvmsid: string; transactionId: string; similarity: string; shield: string; shieldOk: boolean;
}

const COLS: { key: keyof VerificationRow; label: string; width: number; mono?: boolean }[] = [
  { key: "date", label: "DOS", width: 52, mono: true },
  { key: "timeIn", label: "In", width: 40, mono: true },
  { key: "timeOut", label: "Out", width: 40, mono: true },
  { key: "units", label: "Units", width: 30, mono: true },
  { key: "code", label: "HCPCS", width: 58, mono: true },
  { key: "caregiver", label: "Caregiver", width: 80 },
  { key: "renderingId", label: "NPI / UMPI", width: 68, mono: true },
  { key: "evvMethod", label: "EVV method", width: 54 },
  { key: "gps", label: "GPS", width: 64 },
  { key: "hhax", label: "HHAX", width: 54 },
  { key: "evvmsid", label: "EVVMSID / Transaction", width: 96, mono: true },
  { key: "similarity", label: "Similar", width: 44, mono: true },
  { key: "shield", label: "Shield", width: 0 },
];

export function VerificationPdf({ rows, client }: { rows: VerificationRow[]; client: string }) {
  return (
    <Document>
      <Page size="LETTER" orientation="landscape" style={[s.page, { fontSize: 7.5 }]}>
        <Text style={s.kicker}>Section 2</Text>
        <Text style={[s.title, { fontSize: 15 }]}>Claim, EVV and Audit Shield verification, {client}</Text>
        <View style={[s.row, { borderBottomColor: INK }]} fixed>
          {COLS.map((c) => <Text key={c.key} style={[s.th, s.cell, c.width ? { width: c.width } : { flex: 1 }]}>{c.label}</Text>)}
        </View>
        {rows.length === 0 ? <Text style={s.note}>No completed notes in this range.</Text> : rows.map((r, i) => (
          <View key={i} style={s.row} wrap={false}>
            {COLS.map((c) => (
              <Text key={c.key} style={[s.cell, c.mono ? s.mono : {}, c.width ? { width: c.width } : { flex: 1 }, c.key === "shield" && !r.shieldOk ? { color: "#8a1f1f" } : {}]}>
                {c.key === "evvmsid" ? `${r.evvmsid}${r.transactionId ? `\n${r.transactionId}` : ""}` : String(r[c.key])}
              </Text>
            ))}
          </View>
        ))}
        <Text style={s.note}>Times are Central. GPS distance is the clock-in fix from the client&apos;s home. Similarity is the note&apos;s Audit Protection score against the caregiver&apos;s recent notes. Audit Shield runs the same rules billing runs before a claim is sent.</Text>
      </Page>
    </Document>
  );
}

export interface CaregiverCredentials { name: string; renderingId: string; hireDate: string; lines: CredentialLine[] }

export function CredentialsPdf({ caregivers, range }: { caregivers: CaregiverCredentials[]; range: string }) {
  return (
    <Document>
      <Page size="LETTER" style={s.page}>
        <Text style={s.kicker}>Section 5</Text>
        <Text style={[s.title, { fontSize: 15 }]}>Caregiver credentials on the dates of service</Text>
        <Text style={[s.note, { marginTop: 0, marginBottom: 8 }]}>Each credential is read on every date the caregiver served this client between {range}, not on the day this packet was printed.</Text>
        {caregivers.length === 0 ? <Text style={s.note}>No caregiver served in this range.</Text> : caregivers.map((c, i) => (
          <View key={i} wrap={false} style={{ marginBottom: 12 }}>
            <Text style={s.h2}>{c.name}</Text>
            <Text style={[s.mono, { color: MUTED, marginBottom: 4 }]}>{c.renderingId}, hired {c.hireDate}</Text>
            <View style={[s.row, { borderBottomColor: INK }]}>
              <Text style={[s.th, { width: 160 }]}>Credential</Text>
              <Text style={[s.th, { width: 80 }]}>On file</Text>
              <Text style={[s.th, { flex: 1 }]}>On the dates of service</Text>
            </View>
            {c.lines.map((l, j) => (
              <View key={j} style={s.row}>
                <Text style={{ width: 160 }}>{l.label}</Text>
                <Text style={[s.mono, { width: 80 }]}>{l.onFile ?? "None"}</Text>
                <Text style={[{ flex: 1 }, l.status === "gap" ? { color: "#8a1f1f" } : {}]}>{l.detail}</Text>
              </View>
            ))}
          </View>
        ))}
      </Page>
    </Document>
  );
}
