import { Document, Page, Path, StyleSheet, Svg, Text, View } from "@react-pdf/renderer";
import type { ReactNode } from "react";
import { EXCEPTION_LABEL, shiftDay, type EarningsRow, type ExceptionKind, type ExceptionRow, type RegisterModel } from "./payroll-register";
import type { PayrollDirectoryRow } from "./payroll-directory";
import { SIGNATURE_STYLE_INFO, signatureStyleOf } from "./signature-styles";

/**
 * The payroll PDFs' shared design (Dec 14, 2026, Tycoon's three Payroll Register references): a 3pt
 * Forest Green rule across the top, the agency letterhead with the document title on the right, tables
 * in a 6pt rounded card with a warm header row and quiet zebra rows, a tinted Gross Pay column, an
 * Exceptions & Exclusions table, and the Forest Green authorization stamp once payroll was pushed or
 * the period closed. Used by the agency Payroll Register and every caregiver Pay Stub.
 *
 * Public Sans only (the signer's script appears inside the stamp alone). No middots, no pipes, no
 * monospace: numbers stay aligned by right-aligned columns. Zero prints as a muted en dash.
 */

const INK = "#1A1816", MUTED = "#68625A", SOFT = "#46413C", HINT = "#A39C93";
const LINE = "#E5E3DF", DIVIDER = "#ECEBE9", HEAD_BG = "#F7F6F4", ZEBRA = "#FCFBF9", TOTAL_RULE = "#C8C4BE";
const GREEN = "#2F6B4F", GREEN_DEEP = "#1F4B37";
const GROSS = { headBg: "#EBF4EF", cellBg: "#F2F7F4", totalBg: "#E4F0E9", border: "#D8E8DF", totalBorder: "#C9DFD2" };
const PILL: Record<ExceptionKind, { bg: string; fg: string }> = {
  unpushed: { bg: "#EEEDEB", fg: SOFT },
  unsigned: { bg: "#FCF6EC", fg: "#9A5B13" },
  open: { bg: "#FBF1F1", fg: "#A62B2B" },
};

const s = StyleSheet.create({
  page: { paddingTop: 46, paddingBottom: 44, paddingHorizontal: 44, fontFamily: "Public Sans", fontSize: 8.5, color: INK },
  topRule: { position: "absolute", top: 0, left: 0, right: 0, height: 3, backgroundColor: GREEN },
  header: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end", borderBottom: `1 solid ${INK}`, paddingBottom: 12, marginBottom: 20 },
  agency: { fontSize: 12, fontWeight: 600 },
  sub: { fontSize: 8, color: MUTED, marginTop: 4 },
  title: { fontSize: 15, fontWeight: 700, textAlign: "right", letterSpacing: -0.2 },
  card: { border: `1 solid ${LINE}`, borderRadius: 6 },
  row: { flexDirection: "row", alignItems: "center", borderTop: `1 solid ${DIVIDER}` },
  headRow: { flexDirection: "row", alignItems: "center", backgroundColor: HEAD_BG, borderTopLeftRadius: 6, borderTopRightRadius: 6 },
  headCell: { fontSize: 6.8, fontWeight: 600, color: SOFT, textTransform: "uppercase", letterSpacing: 0.7, paddingVertical: 7.5, paddingHorizontal: 5 },
  cell: { paddingVertical: 7.5, paddingHorizontal: 5 },
  totalRow: { flexDirection: "row", alignItems: "center", backgroundColor: HEAD_BG, borderTop: `1 solid ${TOTAL_RULE}`, borderBottomLeftRadius: 6, borderBottomRightRadius: 6 },
  section: { fontSize: 7.5, fontWeight: 600, color: MUTED, textTransform: "uppercase", letterSpacing: 1, marginTop: 22, marginBottom: 7 },
  dash: { color: HINT },
  pill: { alignSelf: "flex-start", borderRadius: 8, paddingHorizontal: 5.5, paddingVertical: 2 },
  empty: { paddingVertical: 10, paddingHorizontal: 10, color: MUTED },
});

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const hrs = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const AUTH = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/Chicago" });
const AUTH_TIME = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Chicago", timeZoneName: "short" });
/** "Dec 13, 2026 at 4:18 PM CST", always Central. */
export const authorizedAt = (d: Date) => `${AUTH.format(d)} at ${AUTH_TIME.format(d)}`;

type Align = "left" | "right";
interface Col<T> { key: string; label: string; flex: number; align: Align; gross?: boolean; render: (r: T) => ReactNode; total?: ReactNode }

/** A number, or the muted en dash when it is zero or unknown. */
function Num({ v, fmt, strong }: { v: number | null; fmt: (n: number) => string; strong?: boolean }) {
  if (v == null || Math.abs(v) < 0.005) return <Text style={s.dash}>–</Text>;
  return <Text style={strong ? { fontWeight: 600 } : undefined}>{fmt(v)}</Text>;
}

function Table<T>({ cols, rows, empty, total }: { cols: Col<T>[]; rows: T[]; empty: string; total?: { label: string } }) {
  const last = cols.length - 1;
  let span = 1;
  while (span < cols.length && cols[span].total === undefined) span++;
  const pad = (i: number) => ({ paddingLeft: i === 0 ? 10 : 5, paddingRight: i === last ? 10 : 5 });
  const grossCell = (c: Col<T>, kind: "head" | "cell" | "total") => c.gross ? {
    backgroundColor: kind === "head" ? GROSS.headBg : kind === "total" ? GROSS.totalBg : GROSS.cellBg,
    borderLeft: `1 solid ${kind === "total" ? GROSS.totalBorder : GROSS.border}`,
    alignSelf: "stretch" as const, justifyContent: "center" as const,
    ...(kind === "head" ? { borderTopRightRadius: 5 } : kind === "total" ? { borderBottomRightRadius: 5 } : {}),
  } : {};
  return (
    <View style={s.card}>
      <View style={s.headRow} fixed>
        {cols.map((c, i) => (
          <View key={c.key} style={[{ flex: c.flex }, grossCell(c, "head")]}>
            <Text style={[s.headCell, pad(i), { textAlign: c.align }, c.gross ? { color: GREEN } : {}]}>{c.label}</Text>
          </View>
        ))}
      </View>
      {rows.length === 0 && <View style={s.row}><Text style={s.empty}>{empty}</Text></View>}
      {rows.map((r, ri) => (
        <View key={ri} style={[s.row, ri % 2 === 1 ? { backgroundColor: ZEBRA } : {}]} wrap={false}>
          {cols.map((c, i) => (
            <View key={c.key} style={[s.cell, pad(i), { flex: c.flex, alignItems: c.align === "right" ? "flex-end" : "flex-start" }, grossCell(c, "cell")]}>
              {c.render(r)}
            </View>
          ))}
        </View>
      ))}
      {total && rows.length > 0 && (
        <View style={s.totalRow} wrap={false}>
          {/* The label spans the first column and every column after it that has no total, so it never wraps. */}
          <View style={[s.cell, pad(0), { flex: cols.slice(0, span).reduce((n, c) => n + c.flex, 0) }]}><Text style={{ fontWeight: 600 }}>{total.label}</Text></View>
          {cols.slice(span).map((c, j) => (
            <View key={c.key} style={[s.cell, pad(span + j), { flex: c.flex, alignItems: c.align === "right" ? "flex-end" : "flex-start" }, grossCell(c, "total")]}>
              {c.total ?? <Text> </Text>}
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

function earningsCols(m: RegisterModel, showPay: boolean, firstLabel: string): Col<EarningsRow>[] {
  const t = m.totals;
  const cols: Col<EarningsRow>[] = [
    {
      key: "name", label: firstLabel, flex: 2.3, align: "left",
      render: (r) => <Text style={{ fontWeight: 500 }}>{r.name}{r.exempt ? <Text style={{ color: HINT, fontWeight: 400, fontSize: 7.5 }}>{"  Exempt"}</Text> : null}</Text>,
    },
  ];
  if (showPay) cols.push({ key: "rate", label: "Rate", flex: 0.95, align: "right", render: (r) => <Text style={{ color: SOFT }}>{money(r.rate)}</Text> });
  for (let i = 0; i < m.weekCount; i++) {
    cols.push({ key: `w${i}`, label: `Week ${i + 1}`, flex: 0.9, align: "right", render: (r) => <View style={{ color: SOFT }}><Num v={r.weeks[i] ?? 0} fmt={hrs} /></View>, total: <Num v={t.weeks[i] ?? 0} fmt={hrs} strong /> });
  }
  cols.push(
    { key: "reg", label: "Reg Hrs", flex: 0.95, align: "right", render: (r) => <Num v={r.regHours} fmt={hrs} />, total: <Num v={t.regHours} fmt={hrs} strong /> },
    { key: "ot", label: "OT Hrs", flex: 0.85, align: "right", render: (r) => <Num v={r.otHours} fmt={hrs} strong />, total: <Num v={t.otHours} fmt={hrs} strong /> },
  );
  if (showPay) cols.push(
    { key: "regAmt", label: "Reg Amt", flex: 1.15, align: "right", render: (r) => <Num v={r.regAmt} fmt={money} />, total: <Num v={t.regAmt} fmt={money} strong /> },
    { key: "otAmt", label: "OT Amt", flex: 1.05, align: "right", render: (r) => <Num v={r.otAmt} fmt={money} />, total: <Num v={t.otAmt} fmt={money} strong /> },
    {
      key: "gross", label: "Gross Pay", flex: 1.3, align: "right", gross: true,
      render: (r) => <Text style={{ fontWeight: 700 }}>{money(r.gross)}</Text>,
      total: <Text style={{ fontWeight: 700, color: GREEN_DEEP }}>{money(t.gross)}</Text>,
    },
  );
  return cols;
}

function Exceptions({ m, showPay, title = "Exceptions & Exclusions" }: { m: RegisterModel; showPay: boolean; title?: string }) {
  if (!m.exceptions.length) return null;
  const cols: Col<ExceptionRow>[] = [
    { key: "name", label: "Employee", flex: 1.45, align: "left", render: (r) => <Text style={{ fontWeight: 500 }}>{r.name}</Text> },
    {
      key: "status", label: "Status", flex: 1.4, align: "left",
      render: (r) => <View style={[s.pill, { backgroundColor: PILL[r.kind].bg }]}><Text style={{ color: PILL[r.kind].fg, fontSize: 7.5, fontWeight: 500 }}>{EXCEPTION_LABEL[r.kind]}</Text></View>,
    },
    { key: "detail", label: "Shift Detail", flex: 3.2, align: "left", render: (r) => <Text style={{ color: SOFT }}>{r.detail}</Text> },
    { key: "hrs", label: "Deferred Hrs", flex: 1.25, align: "right", render: (r) => <View style={{ color: SOFT }}><Num v={r.hours} fmt={hrs} /></View>, total: <Num v={m.exceptionTotals.hours} fmt={hrs} strong /> },
  ];
  if (showPay) cols.push({ key: "amt", label: "Deferred Amt", flex: 1.3, align: "right", render: (r) => <Num v={r.amount} fmt={money} strong />, total: <Num v={m.exceptionTotals.amount} fmt={money} strong /> });
  return (
    <View>
      <Text style={s.section} minPresenceAhead={60}>{title}</Text>
      <Table cols={cols} rows={m.exceptions} empty="" total={{ label: "Total Excluded / Deferred" }} />
    </View>
  );
}

function ShieldCheck() {
  return (
    <Svg width={7.5} height={7.5} viewBox="0 0 24 24">
      <Path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" stroke={GREEN} strokeWidth={2.2} fill="none" />
      <Path d="M9 12l2 2 4-4" stroke={GREEN} strokeWidth={2.2} fill="none" />
    </Svg>
  );
}

export interface PdfSigner { name: string; role: string; style: string | null }

/** The Forest Green authorization bracket: label on the top rule, the signer's script, the run on the bottom rule. */
function Stamp({ m, signer }: { m: RegisterModel; signer: PdfSigner | null }) {
  if (!m.stamp) return null;
  const name = signer?.name ?? "EVVora";
  const style = SIGNATURE_STYLE_INFO[signatureStyleOf(signer?.style)];
  const label = { position: "absolute" as const, left: 10, backgroundColor: "#FFFFFF", paddingHorizontal: 3, flexDirection: "row" as const, alignItems: "center" as const };
  return (
    <View style={{ marginTop: 24, borderTop: `1 solid ${DIVIDER}`, paddingTop: 22 }} wrap={false}>
      <View style={{ width: 210, borderLeft: `1.5 solid ${GREEN}`, borderTop: `1 solid ${GREEN}`, borderBottom: `1 solid ${GREEN}`, borderTopLeftRadius: 7, borderBottomLeftRadius: 7, backgroundColor: "#F7FAF8", paddingTop: 9, paddingBottom: 8, paddingLeft: 12 }}>
        <View style={[label, { top: -4.5 }]}>
          <ShieldCheck />
          <Text style={{ fontSize: 6.8, fontWeight: 600, color: GREEN, marginLeft: 3 }}>EVVora Authorized by:</Text>
        </View>
        <Text style={{ fontFamily: style.pdfFamily, fontSize: style.pdfSize, color: INK }}>{name.replace(/ /g, "\u00A0\u00A0")}</Text>
        <View style={[label, { bottom: -4.5 }]}>
          <Text style={{ fontSize: 6.8, fontWeight: 500, color: GREEN }}>{m.stamp.runId}, {m.stamp.label}</Text>
        </View>
      </View>
      <Text style={{ fontSize: 9, fontWeight: 600, marginTop: 9 }}>{signer ? `${signer.name}, ${signer.role}` : name}</Text>
      <Text style={{ fontSize: 8, color: MUTED, marginTop: 3 }}>Authorized {authorizedAt(m.stamp.at)}</Text>
    </View>
  );
}

export interface Letterhead { agency: string; address: string; periodLabel: string }

function Sheet({ head, title, m, children }: { head: Letterhead; title: string; m: RegisterModel; children: ReactNode }) {
  return (
    <Page size="LETTER" style={s.page} wrap>
      <View style={s.topRule} fixed />
      <View style={s.header}>
        <View>
          <Text style={s.agency}>{head.agency}</Text>
          {head.address ? <Text style={s.sub}>{head.address}</Text> : null}
        </View>
        <View>
          <Text style={s.title}>{title}</Text>
          <Text style={[s.sub, { textAlign: "right" }]}>{head.periodLabel}, Run {m.runId}{m.open ? " (Open)" : ""}</Text>
        </View>
      </View>
      {children}
      {/* Only a document that runs past one page carries page numbers; a single page has no footer at all. */}
      <Text style={{ position: "absolute", bottom: 22, right: 44, fontSize: 7.5, color: MUTED }} fixed render={({ pageNumber, totalPages }) => (totalPages > 1 ? `Page ${pageNumber} of ${totalPages}` : "")} />
    </Page>
  );
}

/** The agency's Payroll Register for one period. */
export function PayrollRegisterPdf({ head, m, signer, showPay }: { head: Letterhead; m: RegisterModel; signer: PdfSigner | null; showPay: boolean }) {
  return (
    <Document title={`Payroll Register, ${head.periodLabel}`} author={head.agency} producer="EVVora" creator="EVVora">
      <Sheet head={head} title="Payroll Register" m={m}>
        <Table cols={earningsCols(m, showPay, "Employee")} rows={m.earnings} empty="No cleared hours in this period yet." total={{ label: m.totalsLabel }} />
        <Exceptions m={m} showPay={showPay} />
        <Stamp m={m} signer={signer} />
      </Sheet>
    </Document>
  );
}

/** One caregiver's Pay Stub: the same sheet, their own row, their cleared shifts, their own exceptions. */
export function PayStubPdf({ head, row, m, signer, showPay }: { head: Letterhead; row: PayrollDirectoryRow; m: RegisterModel; signer: PdfSigner | null; showPay: boolean }) {
  const shifts = row.weeks.flatMap((w) => w.shifts.filter((x) => !x.held.length).map((x) => ({ ...x, week: w.index })));
  const shiftCols: Col<(typeof shifts)[number]>[] = [
    { key: "date", label: "Date", flex: 1.2, align: "left", render: (x) => <Text style={{ fontWeight: 500 }}>{shiftDay(x.date)}</Text> },
    { key: "week", label: "Week", flex: 0.7, align: "left", render: (x) => <Text style={{ color: SOFT }}>Week {x.week}</Text> },
    { key: "service", label: "Service", flex: 3, align: "left", render: (x) => <Text style={{ color: SOFT }}>{x.service}</Text> },
    { key: "hours", label: "Hours", flex: 0.9, align: "right", render: (x) => <Num v={x.hours} fmt={hrs} /> },
    { key: "ot", label: "OT Hrs", flex: 0.9, align: "right", render: (x) => <Num v={x.overtimeHours} fmt={hrs} strong /> },
  ];
  if (showPay) shiftCols.push({ key: "pay", label: "Pay", flex: 1.1, align: "right", render: (x) => <Num v={x.pay} fmt={money} /> });
  return (
    <Document title={`Pay Stub, ${row.name}, ${head.periodLabel}`} author={head.agency} producer="EVVora" creator="EVVora">
      <Sheet head={head} title="Pay Stub" m={m}>
        <Table cols={earningsCols(m, showPay, "Caregiver")} rows={m.earnings} empty={`${row.name} has no cleared hours in this period yet.`} />
        {shifts.length > 0 && (
          <View>
            <Text style={s.section} minPresenceAhead={60}>Cleared Shifts</Text>
            <Table cols={shiftCols} rows={shifts} empty="" />
          </View>
        )}
        <Exceptions m={m} showPay={showPay} />
        <Stamp m={m} signer={signer} />
      </Sheet>
    </Document>
  );
}
