import { and, desc, eq, gte, inArray, lte, ne } from "drizzle-orm";
import { redirect } from "next/navigation";
import { getDb, schema, withTenantRead } from "@/db";
import { getPayRules } from "@/db/pay-queries";
import { listPeople, listStaff } from "@/db/queries";
import { fmtDateRange } from "@/lib/date-range";
import { adapterFromEnv } from "@/evv/adapters";
import { getPolicy, makeCtx } from "@/evv/context";
import { closingMonthFor } from "@/evv/cutoff";
import { DHS_EDIT_REASONS } from "@/evv/dhs-codes";
import { simulateManualEditImpact } from "@/evv/impact";
import { SUBMISSION } from "@/evv/labels";
import { hasEvvPermission } from "@/evv/permissions";
import { complianceSummary } from "@/evv/reporting";
import { reviewQueue, visitDetail } from "@/evv/review";
import { localDate, submissionDeadlineFor } from "@/evv/time";
import { EvvError } from "@/evv/visits";
import { requireAbility } from "@/lib/auth";
import { fullName } from "@/lib/format";
import { currentPayPeriod } from "@/lib/pay-period";
import { ComplianceTab, type ComplianceExtras } from "./compliance";
import { EvvShell, type EvvTab } from "./evv-shell";
import { QueueView } from "./evv-table";
import { HhaxLog, type LogRow } from "./hhax-log";
import { RosterDrawer, type RosterRow } from "./roster-drawer";
import { isRowView, matchesView, type RowView } from "./ui";
import { latestSubmissions, toRows } from "./rows";
import { VisitDrawer } from "./visit-drawer";

export const metadata = { title: "EVV" };

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? undefined;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const DAY = 86_400_000;
const isoAdd = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const monthLong = new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" });
const shiftMonth = (ym: string, n: number) => { const [y, m] = ym.split("-").map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); };
const monthEnd = (ym: string) => isoAdd(`${shiftMonth(ym, 1)}-01`, -1);
const QUEUE_KEYS = ["needsAttention", "rejected", "manualOrCorrected", "staffId", "serviceCode", "personId", "submissionGroup", "approachingDeadline", "openExceptionsOnly", "complianceStatus", "submissionStatus"];
// These three are client-side tabs now: old links open the queue on the matching tab with every visit loaded.
const VIEW_FROM_KEY: Record<string, RowView> = { needsAttention: "needs", rejected: "rejected", manualOrCorrected: "manual" };
const SERVER_KEYS = QUEUE_KEYS.filter((k) => !(k in VIEW_FROM_KEY));
const SHORT_CODE: Record<string, string> = { "218": "Connectivity loss", "217": "Device unavailable", "219": "Data entry error", "211": "Early or late", "214": "Did not report", "221": "Timesheet received", "222": "Other" };
const monthName = new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" });
const logTime = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" });

/**
 * Electronic visit verification (Dec 10, 2026, the approved hairline-free spec). Three views share
 * one header and one date range: Compliance (the front page, with only the visits that need
 * someone), the Review Queue, and the HHAX Log. `?visit=<id>` opens the correction drawer beside
 * whichever table is on screen. Only ids and dates travel in the URL. Every number comes from the
 * EVV services in `src/evv/`; nothing here recomputes compliance.
 */
export default async function EvvPage({ searchParams }: { searchParams: Promise<SP> }) {
  const user = await requireAbility("review");
  const sp = await searchParams;
  const rawTab = one(sp.tab);
  if (rawTab === "settings") redirect("/settings?tab=evv");
  if (rawTab === "integration") redirect("/settings?tab=integrations");
  // Old queue links (?manualOrCorrected=true) still open the queue.
  const tab: EvvTab = rawTab === "queue" || rawTab === "log" ? rawTab : rawTab === "compliance" ? "compliance" : Object.keys(sp).some((k) => QUEUE_KEYS.includes(k)) ? "queue" : "compliance";
  // Every read below runs in one scoped transaction for this agency (Dec 16, 2026): the page makes
  // a dozen sequential reads, and each one used to open its own BEGIN / SET LOCAL / COMMIT.
  return withTenantRead(user.organizationId, () => evvBody(user, sp, tab));
}

async function evvBody(user: Awaited<ReturnType<typeof requireAbility>>, sp: SP, tab: EvvTab) {
  const db = await getDb();
  const ctx = makeCtx(db, user.organizationId, user.id);
  const rules = await getPayRules();
  const cur = currentPayPeriod(rules);
  const today = localDate(new Date());
  const qFrom = one(sp.from), qTo = one(sp.to);
  const from = qFrom && ISO.test(qFrom) ? qFrom : cur.startDate;
  const to = qTo && ISO.test(qTo) ? qTo : cur.endDate;
  const range = { from, to, param: `from=${from}&to=${to}` };
  const presets = [
    { label: "Current pay period", short: "Pay period", hint: cur.label, param: `from=${cur.startDate}&to=${cur.endDate}` },
    { label: "This month", short: "This month", param: `from=${today.slice(0, 7)}-01&to=${monthEnd(today.slice(0, 7))}` },
    { label: "Last 30 days", short: "30d", param: `from=${isoAdd(today, -29)}&to=${today}` },
    { label: "Last 90 days", short: "90d", param: `from=${isoAdd(today, -89)}&to=${today}` },
  ];

  // Names and the queue in one go; every view counts the same exceptions for "Review Queue (N)".
  const [people, staff, all] = await Promise.all([listPeople(), listStaff(), reviewQueue(ctx, { from, to, limit: "200" })]);
  const names = {
    person: Object.fromEntries(people.map((p) => [p.id, fullName(p)])),
    staff: Object.fromEntries(staff.map((s) => [s.id, `${s.firstName} ${s.lastName}`])),
  };

  const visible = all.items.filter((v) => v.status !== "voided");
  const allSubs = await latestSubmissions(ctx, visible.map((v) => v.id));
  const allRows = toRows(visible, names, allSubs);
  const exceptions = allRows.filter((r) => r.exception);

  const filter: Record<string, string> = { from, to };
  for (const k of SERVER_KEYS) { const v = one(sp[k]); if (v) filter[k] = v; }
  const rawView = one(sp.view);
  const legacy = Object.keys(VIEW_FROM_KEY).find((k) => one(sp[k]) === "true");
  const view: RowView = isRowView(rawView) ? rawView : legacy ? VIEW_FROM_KEY[legacy] : tab === "compliance" ? "needs" : "all";
  let queueRows = allRows;
  if (tab === "queue" && Object.keys(filter).length > 2) {
    const q = await reviewQueue(ctx, { ...filter, limit: "200" });
    queueRows = toRows(q.items, names, await latestSubmissions(ctx, q.items.map((v) => v.id)));
  }
  // Exceptions first, then newest.
  queueRows = [...queueRows].sort((a, b) => Number(b.exception) - Number(a.exception) || b.dateIso.localeCompare(a.dateIso));
  const onScreen = (tab === "compliance" ? exceptions : tab === "queue" ? queueRows : []).filter((r) => matchesView(r, view));


  // The drawer.
  const visitId = one(sp.visit);
  let drawer: React.ReactNode = null;
  if (visitId) {
    let detail: Awaited<ReturnType<typeof visitDetail>> | null = null;
    try { detail = await visitDetail(ctx, visitId); } catch (e) { if (!(e instanceof EvvError)) throw e; }
    if (detail) {
      const base = new URLSearchParams(Object.entries(sp).filter(([k, v]) => k !== "visit" && typeof v === "string") as [string, string][]);
      const hrefFor = (id: string | null) => { if (!id) return null; const q = new URLSearchParams(base); q.set("visit", id); return `/evv?${q}`; };
      const i = onScreen.findIndex((r) => r.id === visitId);
      const standingFor = async (c: typeof ctx, a: string, b: string) => { const x = await complianceSummary(c, a, b); return { verified: x.totals.compliant + x.totals.exemptLiveIn, complete: x.totals.complete }; };
      const person = people.find((p) => p.id === detail.visit.personId);
      const row = allRows.find((r) => r.id === visitId) ?? toRows([{ ...detail.visit, exceptions: detail.exceptions, overdue: false }], names, await latestSubmissions(ctx, [visitId]))[0];
      // DHS grades the 80% floor per calendar month, so the simulator reads the visit's own month.
      const ym = (detail.visit.serviceDate ?? today).slice(0, 7);
      const month = await complianceSummary(ctx, `${ym}-01`, monthEnd(ym));
      const monthBudget = { monthLabel: monthName.format(new Date(`${ym}-15T12:00:00Z`)), compliant: month.totals.compliant, exemptLiveIn: month.totals.exemptLiveIn, complete: month.totals.complete, floor: (await getPolicy(ctx, "MN")).complianceThresholdPercent };
      const reviewers = await db.select({ id: schema.users.id, email: schema.users.email, staffId: schema.users.staffId }).from(schema.users).where(and(eq(schema.users.active, true), inArray(schema.users.role, ["admin", "supervisor"])));
      drawer = (
        <VisitDrawer
          key={visitId}
          detail={detail}
          person={{ name: names.person[detail.visit.personId] ?? "Client", pmi: detail.visit.memberId, dob: person?.dob ?? null, waiver: person?.waiverProgram ?? null }}
          caregiver={names.staff[detail.visit.staffId] ?? "Caregiver"}
          kicker={row?.kicker ?? "Visit"}
          prevHref={i > 0 ? hrefFor(onScreen[i - 1].id) : null}
          nextHref={i >= 0 && i < onScreen.length - 1 ? hrefFor(onScreen[i + 1].id) : null}
          closeHref={`/evv${base.toString() ? `?${base}` : ""}`}
          canCorrect={hasEvvPermission(user, "evv.correct")}
          canResubmit={hasEvvPermission(user, "evv.resubmit")}
          reviewers={reviewers.map((u) => ({ id: u.id, label: (u.staffId && names.staff[u.staffId]) || u.email }))}
          standing={await standingFor(ctx, from, to)}
          monthBudget={monthBudget}
        />
      );
    }
  }

  const rangeLabel = fmtDateRange(from, to);
  const shell = (children: React.ReactNode) => (
    <EvvShell tab={tab} range={range} presets={presets} queueCount={exceptions.length} canPoll={hasEvvPermission(user, "evv.manage_integration")} drawer={drawer}>{children}</EvvShell>
  );

  if (tab === "log") {
    const s = schema.evvSubmissions;
    const subs = await db.select({ id: s.id, transactionId: s.transactionId, ref: s.externalReferenceId, status: s.status, operation: s.operation, at: s.updatedAt, code: s.vendorRejectionCode, attempts: s.attemptCount })
      .from(s).where(and(eq(s.organizationId, ctx.orgId), gte(s.requestedAt, new Date(`${from}T00:00:00-06:00`)), lte(s.requestedAt, new Date(`${to}T23:59:59-06:00`)))).orderBy(desc(s.updatedAt)).limit(1000);
    const groups = new Map<string, Omit<LogRow, "endpoint" | "detail"> & { last: Date; ops: Map<string, number>; statuses: Map<string, number>; codes: Set<string>; attempts: number }>();
    for (const x of subs) {
      const key = x.transactionId ?? x.ref ?? x.id.slice(0, 8);
      const g = groups.get(key) ?? { id: key, at: "", sent: 0, accepted: 0, rejected: 0, pending: 0, action: "", last: x.at, ops: new Map(), statuses: new Map(), codes: new Set<string>(), attempts: 0 };
      g.sent++;
      g.statuses.set(x.status, (g.statuses.get(x.status) ?? 0) + 1);
      if (x.code) g.codes.add(x.code);
      g.attempts += x.attempts;
      if (x.status === "accepted" || x.status === "accepted_with_warning") g.accepted++;
      else if (["rejected", "correction_required", "permanently_failed"].includes(x.status)) g.rejected++;
      else if (["submitted", "transmitting"].includes(x.status)) g.pending++;
      g.ops.set(x.operation, (g.ops.get(x.operation) ?? 0) + 1);
      if (x.at > g.last) g.last = x.at;
      groups.set(key, g);
    }
    const OP: Record<string, string> = { create: "Create visits", update: "Update visits", void: "Void visits" };
    const ENDPOINT: Record<string, string> = { create: "POST /api/v2/visits", update: "PUT /api/v2/visits/{evvmsid}", void: "DELETE /api/v2/visits/{evvmsid}" };
    const rows: LogRow[] = [...groups.values()].sort((a, b) => b.last.getTime() - a.last.getTime()).slice(0, 200).map(({ last, ops, statuses, codes, attempts, ...g }) => {
      const top = [...ops.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
      return { ...g, at: logTime.format(last), action: OP[top] ?? "Send visits", endpoint: ENDPOINT[top] ?? "POST /api/v2/visits", detail: { statuses: [...statuses.entries()].map(([label, count]) => ({ label: SUBMISSION[label]?.label ?? label, count })), codes: [...codes], attempts } };
    });
    const health = await adapterFromEnv().health();
    const awaiting = subs.filter((x) => ["submitted", "transmitting"].includes(x.status)).length;
    const blocked = new Set(subs.filter((x) => x.status === "blocked").map((x) => x.transactionId ?? x.ref ?? x.id)).size;
    const key = (process.env.EVV_AGGREGATOR_ADAPTER ?? "mock").toLowerCase();
    const pipeline = { adapter: key === "hhax_mn" ? "HHAeXchange adapter" : "Mock adapter (nothing leaves the server)", environment: key === "hhax_mn" ? health.environment : "", configured: health.configured, submissionEnabled: health.submissionEnabled, problems: health.problems.length, blocked, awaiting };
    return shell(<HhaxLog rows={rows} pipeline={pipeline} rangeLabel={rangeLabel} />);
  }

  if (tab === "queue") {
    const count = (f: (r: (typeof allRows)[number]) => boolean) => allRows.filter(f).length;
    const services = [...new Map(allRows.map((r) => [r.serviceCode, r.service])).entries()].map(([value, label]) => ({ value, label, count: count((r) => r.serviceCode === value) }));
    const staffOpts = [...new Map(allRows.map((r) => [r.staffId, r.caregiver])).entries()].map(([value, label]) => ({ value, label, count: count((r) => r.staffId === value) })).sort((a, b) => a.label.localeCompare(b.label));
    return shell(
      <QueueView rows={queueRows} filter={filter} openId={visitId ?? null} staff={staffOpts} services={services} initialView={view} rangeLabel={rangeLabel} />,
    );
  }

  // Compliance: the score, six months of trend, caregivers and edit codes.
  const endMonth = to.slice(0, 7);
  const months = Array.from({ length: 6 }, (_, i) => shiftMonth(endMonth, i - 5));
  const deadlineDay = (await getPolicy(ctx, "MN")).submissionDeadlineDay;
  const closing = closingMonthFor(today, deadlineDay);
  const [summary, trend, policy, edits, closingSummary] = await Promise.all([
    complianceSummary(ctx, from, to),
    Promise.all(months.map((m) => complianceSummary(ctx, `${m}-01`, monthEnd(m)).then((x) => ({ month: m, percent: x.estimatedCompliancePercent, totals: x.totals })))),
    getPolicy(ctx, "MN"),
    db.select({ staffId: schema.evvVisits.staffId, manual: schema.evvVisits.manualEntry, corrected: schema.evvVisits.corrected, code: schema.evvVisits.editReasonCode, status: schema.evvVisits.status, required: schema.evvVisits.evvRequired })
      .from(schema.evvVisits).where(and(eq(schema.evvVisits.organizationId, ctx.orgId), gte(schema.evvVisits.serviceDate, from), lte(schema.evvVisits.serviceDate, to), ne(schema.evvVisits.status, "voided"))),
    complianceSummary(ctx, closing.from, closing.to),
  ]);
  const manualByStaff: Record<string, number> = {};
  const openByStaff: Record<string, number> = {};
  for (const r of allRows) if (r.open) openByStaff[r.staffId] = (openByStaff[r.staffId] ?? 0) + 1;
  const codeCounts = new Map<string, number>([["218", 0], ["207 / 208 / 209", 0]]);
  for (const e of edits) {
    if (!e.required || e.status !== "completed" || !(e.manual || e.corrected)) continue;
    manualByStaff[e.staffId] = (manualByStaff[e.staffId] ?? 0) + 1;
    if (e.code) { const k = ["207", "208", "209"].includes(e.code) ? "207 / 208 / 209" : e.code; codeCounts.set(k, (codeCounts.get(k) ?? 0) + 1); }
  }
  const editCodes = [...codeCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([code, count]) => ({
    code, count,
    label: code === "207 / 208 / 209" ? "GPS or missed" : SHORT_CODE[code] ?? (DHS_EDIT_REASONS as Record<string, string>)[code] ?? "",
  }));
  // DHS grades each calendar month on its own: the buffer is the month the range ends in.
  const last = trend[trend.length - 1];
  const budget = simulateManualEditImpact({ currentCompliant: last.totals.compliant, currentExemptLiveIn: last.totals.exemptLiveIn, currentComplete: last.totals.complete, visitCurrentlyCountsAsCompliant: false, visitIsLiveInExempt: false, dhsMinPercent: policy.complianceThresholdPercent });
  const monthBuffer = last.totals.complete ? { monthLabel: monthName.format(new Date(`${last.month}-15T12:00:00Z`)), editsLeft: budget.manualEditsLeftNow, liveNeeded: budget.liveVisitsToReachFloor, floor: budget.floor } : null;
  const extras: ComplianceExtras = { trend: trend.map(({ month, percent }) => ({ month, percent })), monthBuffer, manualByStaff, openByStaff, editCodes, due: submissionDeadlineFor(to, policy.submissionDeadlineDay), today,
    cutoff: {
      monthLabel: monthLong.format(new Date(`${closing.month}-15T12:00:00Z`)), deadline: closing.deadline, deadlineDay, daysLeft: closing.daysLeft,
      unsubmitted: closingSummary.totals.unsubmitted, rejected: closingSummary.totals.rejected, awaitingPoll: closingSummary.totals.awaitingPoll,
      complete: closingSummary.totals.complete, accepted: closingSummary.totals.accepted,
      approaching: summary.approachingDeadline.count,
      canRun: hasEvvPermission(user, "evv.manage_integration"),
    } };
  const keep = new URLSearchParams(Object.entries(sp).filter(([k, v]) => !["visit", "roster"].includes(k) && typeof v === "string") as [string, string][]);
  const withParam = (k: string, v: string) => { const q = new URLSearchParams(keep); q.set(k, v); return `/evv?${q}`; };
  const hrefs = { queue: `/evv?tab=queue&from=${from}&to=${to}`, roster: withParam("roster", "1"), dates: `from=${from}&to=${to}`, keep: keep.toString() };
  const body = <ComplianceTab s={summary} x={extras} rows={allRows} total={allRows.length} hrefs={hrefs} openId={visitId ?? null} drawerOpen={Boolean(drawer) || one(sp.roster) === "1"} initialView={view} />;
  if (!drawer && one(sp.roster) === "1") {
    const titles = Object.fromEntries(staff.map((x) => [x.id, x.title ?? ""]));
    const roster: RosterRow[] = summary.byCaregiver.map((c) => ({ staffId: c.staffId, name: c.name, title: titles[c.staffId] ?? "", visits: c.required, manual: manualByStaff[c.staffId] ?? 0, open: openByStaff[c.staffId] ?? 0, percent: c.percent }));
    for (const [id, n] of Object.entries(openByStaff)) if (!roster.some((r) => r.staffId === id)) roster.push({ staffId: id, name: names.staff[id] ?? "Caregiver", title: titles[id] ?? "", visits: 0, manual: 0, open: n, percent: null });
    roster.sort((a, b) => (a.percent ?? 101) - (b.percent ?? 101) || a.name.localeCompare(b.name));
    return (
      <EvvShell tab={tab} range={range} presets={presets} queueCount={exceptions.length} canPoll={hasEvvPermission(user, "evv.manage_integration")}
        drawer={<RosterDrawer rows={roster} closeHref={`/evv${keep.toString() ? `?${keep}` : ""}`} dates={hrefs.dates} />}>{body}</EvvShell>
    );
  }
  return shell(body);
}
