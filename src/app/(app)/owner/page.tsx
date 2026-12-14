import Link from "next/link";
import { PeriodRangePill } from "@/components/period-range-pill";
import { Badge, Card, Empty, Kpi, Table, Td, Th, Thead, Tr, cx } from "@/components/kit";
import { TrendChart } from "@/components/trend-chart";
import { countOpenVisits, listAgreementsWithUsage, listAllCredentials, listPeople, listStaff, periodLines } from "@/db/queries";
import { requireAbility } from "@/lib/auth";
import { complianceSummary, evaluateCompliance } from "@/lib/credentials";
import { fmtDate, fmtDateTime, fmtMoney } from "@/lib/format";
import { labelForCode } from "@/lib/hcpcs";
import { currentPayPeriod, payPeriodFromParam, recentPayPeriods, shiftPayPeriod, type PayPeriod } from "@/lib/pay-period";
import { getOvertimeRules, getPayRules } from "@/db/pay-queries";
import { scheduledUnitsByAgreement } from "@/lib/auth-runway-server";
import { caregiverWeekHours } from "@/db/owner-queries";
import { currentRateTotals, lockedTotals } from "@/lib/rate-snapshot";
import { expiringUnusedUnits, preventableOvertime, radarTotals, rankRadar } from "@/lib/revenue-radar";
import { RevenueRadar } from "./radar";
import { RateInspector, type InspectVisit } from "./rate-inspector";

export const metadata = { title: "Agency performance" };

/** Every figure here prices visits at the rates locked on them at completion (`lockedTotals`). */
function summarize(lines: Awaited<ReturnType<typeof periodLines>>) {
  const { revenue, labor } = lockedTotals(lines);
  const hours = lines.reduce((n, l) => n + l.minutes, 0) / 60;
  const units = lines.reduce((n, l) => n + l.units, 0);
  const atRisk = lines.filter((l) => !l.signed || l.manual);
  return { revenue, labor, margin: revenue - labor, hours, units, visits: lines.length, atRisk, atRiskRevenue: atRisk.reduce((n, l) => n + l.units * l.unitRate, 0), locked: lines.filter((l) => l.locked).length };
}

function isoDaysFromNow(days: number) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

const pct = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 100) : 0);
const delta = (now: number, prev: number) => (prev === 0 ? null : Math.round(((now - prev) / prev) * 100));

function Delta({ now, prev, money }: { now: number; prev: number; money?: boolean }) {
  const d = delta(now, prev);
  if (d === null) return <span className="text-muted-foreground">vs last period: {money ? fmtMoney(prev) : prev}</span>;
  return <span className={d >= 0 ? "text-ok" : "text-danger"}>{d >= 0 ? "▲" : "▼"} {Math.abs(d)}% vs last period</span>;
}

export default async function OwnerPage({ searchParams }: PageProps<"/owner">) {
  await requireAbility("billing");
  const sp = await searchParams;
  const rules = await getPayRules();
  const period = payPeriodFromParam(typeof sp.period === "string" ? sp.period : undefined, rules);
  const prev = shiftPayPeriod(period, -1, rules);
  const current = currentPayPeriod(rules);
  const isCurrent = period.startDate === current.startDate;
  const notStarted = period.start > new Date();
  const trendPeriods: PayPeriod[] = recentPayPeriods(6, rules, period);

  const otRules = await getOvertimeRules();
  const [lines, prevLines, trend, agreements, people, staffRows, creds, open, week] = await Promise.all([
    periodLines(period.start, period.end),
    periodLines(prev.start, prev.end),
    Promise.all(trendPeriods.map((p) => periodLines(p.start, p.end).then((l) => ({ p, s: summarize(l) })))),
    listAgreementsWithUsage(),
    listPeople(),
    listStaff(true),
    listAllCredentials(),
    countOpenVisits(),
    caregiverWeekHours(otRules.workweekStartDay),
  ]);
  const now = summarize(lines), before = summarize(prevLines);
  const noWork = !notStarted && now.visits === 0;
  const sparkRev = trend.map((t) => t.s.revenue), sparkMargin = trend.map((t) => t.s.margin), sparkHours = trend.map((t) => t.s.hours);
  const today = isoDaysFromNow(0);
  const in60 = isoDaysFromNow(60);
  const daysElapsed = Math.min(14, Math.max(1, Math.round((new Date(today + "T12:00:00Z").getTime() - new Date(period.startDate + "T12:00:00Z").getTime()) / 86_400_000) + 1));

  const activeAgreements = agreements.filter((a) => a.agreement.status === "active" && a.agreement.endDate >= today);
  const authRisk = activeAgreements
    .map((a) => ({ ...a, pctUsed: pct(a.unitsUsed, a.agreement.authorizedUnits), remainingValue: (a.agreement.authorizedUnits - a.unitsUsed) * Number(a.agreement.unitRate), expiringSoon: a.agreement.endDate <= in60 }))
    .filter((a) => a.pctUsed >= 75 || a.expiringSoon)
    .sort((x, y) => (x.agreement.endDate < y.agreement.endDate ? -1 : 1));
  const booked = await scheduledUnitsByAgreement(activeAgreements.map((a) => a.agreement.id));
  const radarRows = rankRadar([
    ...expiringUnusedUnits(activeAgreements.map((a) => ({
      id: a.agreement.id, personId: a.agreement.personId, personName: `${a.personFirst} ${a.personLast}`,
      serviceCode: a.agreement.serviceCode, modifiers: a.agreement.modifiers, endDate: a.agreement.endDate,
      authorizedUnits: a.agreement.authorizedUnits, usedUnits: a.unitsUsed, bookedUnits: booked.get(a.agreement.id) ?? 0, unitRate: Number(a.agreement.unitRate),
    })), today),
    ...preventableOvertime(week.rows, otRules, week.weekStart),
  ]);
  const radar = radarTotals(radarRows);
  const atCurrent = currentRateTotals(lines);
  const dayFmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric" });
  const inspect: InspectVisit[] = [...lines].sort((a, b) => b.clockInAt.getTime() - a.clockInAt.getTime()).slice(0, 6).map((l) => ({
    ...l, id: l.visitId, day: dayFmt.format(l.clockInAt), client: l.personName, clientFirst: l.personName.split(" ")[0],
    caregiver: l.staffName, code: [l.serviceCode, ...l.serviceModifiers].join(" "),
  }));
  const bookValue = activeAgreements.reduce((n, a) => n + (a.agreement.authorizedUnits - a.unitsUsed) * Number(a.agreement.unitRate), 0);

  const staffCompliance = staffRows.map((s) => ({ s, ...complianceSummary(evaluateCompliance(s.hireDate, creds.get(s.id) ?? [])) }));
  const nonCompliant = staffCompliance.filter((x) => x.overdue > 0);

  const census = { active: people.filter((p) => p.status === "active").length, intake: people.filter((p) => p.status === "intake").length, discharged: people.filter((p) => p.status === "discharged").length };
  const byWaiver = Object.entries(people.filter((p) => p.status === "active").reduce<Record<string, number>>((m, p) => ((m[p.waiverProgram] = (m[p.waiverProgram] ?? 0) + 1), m), {})).sort((a, b) => b[1] - a[1]);
  const noCode = people.filter((p) => p.status === "active" && !p.signatureCodeHash);
  const q = (p: PayPeriod) => `/owner?period=${p.startDate}`;
  void fmtDateTime;
  
  return (
    <div>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1>Agency performance</h1>
          <p className="mt-1 text-[14.5px] text-muted-foreground">Margin summary, revenue you can still recover, and the rates each visit was locked at.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!notStarted && now.visits > 0 && (
            <span className="inline-flex h-7 items-center gap-1.5 rounded-full bg-ok-soft px-3 text-[13px] font-medium text-ok tabular-nums" title="Revenue, labor and margin use the rates frozen on each visit when it was completed.">
              <span aria-hidden className="size-1.5 rounded-full bg-ok" />Rates locked on {now.locked} {now.locked === 1 ? "visit" : "visits"}
            </span>
          )}
          <Link href={q(prev)} aria-label="Previous pay period" className="tap-press flex size-9 items-center justify-center rounded-[9px] bg-card shadow-card hover:bg-hover">‹</Link>
          <PeriodRangePill base="/owner" period={{ start: period.startDate, end: period.endDate, label: period.label }} presets={[{ label: "This pay period", short: "Pay period", hint: current.label, param: `period=${current.startDate}` }, { label: "Last pay period", short: "Last period", hint: shiftPayPeriod(current, -1, rules).label, param: `period=${shiftPayPeriod(current, -1, rules).startDate}` }]} />
          <Link href={q(shiftPayPeriod(period, 1, rules))} aria-label="Next pay period" className="tap-press flex size-9 items-center justify-center rounded-[9px] bg-card shadow-card hover:bg-hover">›</Link>
          {!isCurrent && <Link href="/owner" className="text-[13px] text-clay-text hover:underline">Jump to current</Link>}
        </div>
      </div>

      {notStarted ? (
        <Card className="mb-5" padded>
          <div className="text-[15px] font-medium text-text-strong">This pay period has not started</div>
          <p className="mt-1 text-[13px] text-muted-foreground">Nothing to measure until {period.label.split(" – ")[0]}. Use the arrows to look back at a period that has been worked, or jump to the current one.</p>
        </Card>
      ) : (
        <div className="mb-5 grid gap-3 md:grid-cols-3">
          <Kpi label="Billable revenue" value={fmtMoney(now.revenue)} note={noWork ? "No notes in this period yet" : isCurrent ? <>Day {daysElapsed} of 14, last period {fmtMoney(before.revenue)}</> : <Delta now={now.revenue} prev={before.revenue} />} spark={sparkRev} href="/billing" />
          <Kpi label="Gross caregiver labor" value={fmtMoney(now.labor)} note={noWork ? "No completed notes yet" : `${pct(now.labor, now.revenue)}% labor ratio, ${now.hours.toFixed(1)} hours`} spark={sparkHours} />
          <Kpi label="Operating margin" value={noWork ? "None yet" : fmtMoney(now.margin)} note={noWork ? "Nothing billed yet" : `${pct(now.margin, now.revenue)}% net margin, snapshot locked`} tone={!noWork && now.margin < 0 ? "danger" : undefined} spark={sparkMargin} />
        </div>
      )}

      <div className="mb-6 grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_400px]">
        <RevenueRadar rows={radarRows} totals={radar} weeklyHours={otRules.weeklyHours} />
        <RateInspector visits={inspect} drift={0} atCurrent={atCurrent.margin - now.margin} />
      </div>

      {open.length > 0 && <p className="mb-3 text-[13px] text-muted-foreground tabular-nums"><span className="font-medium text-text-strong">{open.length}</span> {open.length === 1 ? "visit" : "visits"} in progress right now</p>}

      <div className="mb-6 grid gap-4 lg:grid-cols-[1fr_1fr]">
        <Card title="What you bill against what you pay" description="Billable revenue and caregiver gross pay, last six pay periods. Hover for the numbers." padded>
          <TrendChart points={trend.filter(({ p }) => p.start <= new Date()).map(({ p, s }) => ({ label: p.label.split(" – ")[0], revenue: s.revenue, labor: s.labor, current: p.startDate === period.startDate }))} />
        </Card>

        <Card title="Census" description="Who you serve and how much authorized work is on the books">
          <div className="grid grid-cols-3 divide-x divide-line-soft border-b border-line-soft">
            {[["Active", census.active, "ok"], ["Intake", census.intake, "accent"], ["Discharged", census.discharged, "neutral"]].map(([l, n]) => (
              <div key={String(l)} className="px-5 py-3"><div className="text-[13px] text-muted-foreground">{l}</div><div className="figure text-[24px] text-text-strong">{n}</div></div>
            ))}
          </div>
          <div className="px-5 py-3 text-[13px]">
            <div className="mb-1.5 flex flex-wrap gap-1.5">{byWaiver.map(([w, n]) => <Badge key={w}>{w}, {n}</Badge>)}</div>
            <div className="text-muted-foreground">Unbilled authorized value across active agreements: <span className="font-medium tabular-nums text-text-strong">{fmtMoney(bookValue)}</span></div>
            {noCode.length > 0 && <div className="mt-1 text-danger">{noCode.length} active client{noCode.length === 1 ? " has" : "s have"} no signing code, so their visits cannot be signed.</div>}
          </div>
        </Card>
      </div>

      <div className="mb-6 grid gap-4 lg:grid-cols-[1fr_1fr]">
        <Card title="Authorizations to watch" description="Over 75% used or ending within 60 days. Request the next agreement before these run out.">
          {authRisk.length === 0 ? <Empty icon="doc" title="Nothing running out">All active authorizations have room and time.</Empty> : (
            <Table>
              <Thead><Th>Client</Th><Th>Service</Th><Th>Used</Th><Th>Ends</Th><Th align="right">Left</Th></Thead>
              <tbody>
                {authRisk.map((a) => (
                  <Tr key={a.agreement.id}>
                    <Td strong><Link href={`/clients/${a.agreement.personId}`} className="hover:underline">{a.personFirst} {a.personLast}</Link></Td>
                    <Td>{labelForCode(a.agreement.serviceCode, a.agreement.modifiers)}</Td>
                    <Td><span className="flex items-center gap-2"><span className="h-1.5 w-14 overflow-hidden rounded-full bg-panel"><span className={cx("block h-full", a.pctUsed >= 90 ? "bg-danger" : "bg-warn")} style={{ width: `${a.pctUsed}%` }} /></span><span className="tabular-nums">{a.pctUsed}%</span></span></Td>
                    <Td className={cx("tabular-nums", a.expiringSoon ? "text-danger" : "text-muted-foreground")}>{fmtDate(a.agreement.endDate)}</Td>
                    <Td align="right">{fmtMoney(a.remainingValue)}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>

        <Card title="Where the risk sits" description="Counts behind this period's numbers. The review queue has the detail." actions={<Link href="/attention" className="text-[13px] font-medium text-primary hover:underline">Review queue</Link>}>
          <div className="grid grid-cols-3 divide-x divide-line-soft text-center">
            <div className="px-3 py-2"><div className="figure text-[20px] text-text-strong">{nonCompliant.length}</div><div className="text-[13px] text-muted-foreground">staff out of compliance</div></div>
            <div className="px-3 py-2"><div className="figure text-[20px] text-text-strong">{now.atRisk.filter((l) => !l.signed).length}</div><div className="text-[13px] text-muted-foreground">unsigned visits</div></div>
            <div className="px-3 py-2"><div className="figure text-[20px] text-text-strong">{open.length}</div><div className="text-[13px] text-muted-foreground">clocked in now</div></div>
          </div>
        </Card>
      </div>

    </div>
  );
}
