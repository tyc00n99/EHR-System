import { Document, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import type { PayrollDirectoryRow } from "@/lib/payroll-directory";

/**
 * Pay stub estimates (Dec 14, 2026): one page per caregiver for one pay period, from the same rows
 * the Payroll page draws. Dates, hours and pay only: no client names, no clinical text. A stub is an
 * estimate of gross pay before taxes, not a pay statement from the payroll provider.
 */
const s = StyleSheet.create({
  page: { padding: 40, fontSize: 9.5, fontFamily: "Public Sans", color: "#1A1816" },
  org: { fontSize: 9, color: "#68625A" },
  h1: { fontSize: 18, fontFamily: "Fraunces", fontWeight: 600, marginTop: 4 },
  meta: { fontSize: 9.5, color: "#68625A", marginTop: 2, marginBottom: 16 },
  sums: { flexDirection: "row", gap: 28, marginBottom: 16 },
  sumLabel: { fontSize: 7.5, color: "#8C857D", textTransform: "uppercase", letterSpacing: 0.5 },
  sumValue: { fontSize: 14, fontWeight: 600, marginTop: 2 },
  week: { fontSize: 10, fontWeight: 600, marginTop: 10, marginBottom: 4 },
  head: { flexDirection: "row", borderBottom: "0.75 solid #1A1816", paddingBottom: 3 },
  hc: { fontSize: 7.5, color: "#8C857D", textTransform: "uppercase", letterSpacing: 0.5 },
  row: { flexDirection: "row", borderBottom: "0.5 solid #ECEBE9", paddingVertical: 4 },
  held: { color: "#9A5B13" },
  foot: { position: "absolute", bottom: 22, left: 40, right: 40, fontSize: 8, color: "#8C857D" },
});

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const h = (n: number) => `${n.toFixed(2)} h`;
const day = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const fmtDay = (iso: string) => day.format(new Date(`${iso}T00:00:00Z`)).replace(",", "");
const COLS = [{ w: 120, a: "left" }, { w: 90, a: "right" }, { w: 90, a: "right" }, { w: 80, a: "right" }, { w: 120, a: "left" }] as const;

export function StubPdf({ org, periodLabel, rows }: { org: string; periodLabel: string; rows: PayrollDirectoryRow[] }) {
  return (
    <Document title={`Pay stubs, ${periodLabel}`} author={org}>
      {rows.map((r) => (
        <Page key={r.staffId} size="LETTER" style={s.page}>
          <Text style={s.org}>{org}</Text>
          <Text style={s.h1}>{r.name}</Text>
          <Text style={s.meta}>Pay period {periodLabel}{r.title ? `, ${r.title}` : ""}, {r.exempt ? "exempt from overtime" : `${money(r.rate)}/hr`}</Text>
          <View style={s.sums}>
            <View><Text style={s.sumLabel}>Ready hours</Text><Text style={s.sumValue}>{h(r.readyHours)}</Text></View>
            <View><Text style={s.sumLabel}>Overtime</Text><Text style={s.sumValue}>{h(r.readyOvertimeHours)}</Text></View>
            <View><Text style={s.sumLabel}>Gross pay</Text><Text style={s.sumValue}>{money(r.readyPay)}</Text></View>
            {r.heldCount > 0 && <View><Text style={s.sumLabel}>On hold</Text><Text style={[s.sumValue, s.held]}>{money(r.heldPay)}</Text></View>}
          </View>
          {r.weeks.map((w) => (
            <View key={w.index} wrap={false}>
              <Text style={s.week}>Week {w.index}, {fmtDay(w.startDate)} – {fmtDay(w.endDate)}</Text>
              <View style={s.head}>
                {["Date", "Hours", "Overtime", "Pay", "Status"].map((t, i) => <Text key={t} style={[s.hc, { width: COLS[i].w, textAlign: COLS[i].a }]}>{t}</Text>)}
              </View>
              {w.shifts.length === 0 ? <Text style={{ paddingVertical: 4, color: "#8C857D" }}>No shifts this week.</Text> : w.shifts.map((x) => (
                <View key={x.visitId} style={s.row}>
                  <Text style={{ width: COLS[0].w }}>{fmtDay(x.date)}</Text>
                  <Text style={{ width: COLS[1].w, textAlign: "right" }}>{x.hours == null ? "Open" : h(x.hours)}</Text>
                  <Text style={{ width: COLS[2].w, textAlign: "right" }}>{x.overtimeHours > 0 ? h(x.overtimeHours) : "–"}</Text>
                  <Text style={{ width: COLS[3].w, textAlign: "right" }}>{x.pay == null ? "–" : money(x.pay)}</Text>
                  <Text style={[{ width: COLS[4].w, paddingLeft: 12 }, x.held.length ? s.held : {}]}>{x.held.length ? "On hold" : "Ready"}</Text>
                </View>
              ))}
            </View>
          ))}
          <Text style={s.foot} fixed>Estimate of gross pay before taxes and deductions. Held shifts are paid once they clear.</Text>
        </Page>
      ))}
    </Document>
  );
}
