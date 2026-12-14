import "server-only";
import { cache } from "react";
import { countOpenVisits, listAgreementsWithUsage, listAllCredentials, listPeople, listShifts, listStaff, listVisits, listAssignmentsForStaff } from "@/db/queries";
import { complianceSummary, evaluateCompliance } from "./credentials";
import { currentPayPeriod } from "./pay-period";
import { getPayRules } from "@/db/pay-queries";
import { renewalStanding } from "./renewal-bridge";

export interface AttentionItem {
  kind: "unsigned" | "returned" | "manual" | "compliance" | "code" | "code_rotated" | "authorization" | "renewal" | "orientation" | "open" | "missed_shift";
  severity: "danger" | "warn" | "accent";
  title: string;
  detail: string;
  href: string;
  /** Record this row points at, when the row can be fixed in bulk. */
  id?: string;
}

/** Everything an office user should act on, across the whole business. */
export const attentionItems = cache(async function attentionItems(): Promise<AttentionItem[]> {
  const period = currentPayPeriod(await getPayRules());
  const today = new Date().toISOString().slice(0, 10);
  const in60 = new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10);
  const [visits, people, staffRows, creds, agreements, open, recentShifts] = await Promise.all([
    listVisits({ from: period.start, to: period.end, limit: 1000 }),
    listPeople(),
    listStaff(true),
    listAllCredentials(),
    listAgreementsWithUsage(),
    countOpenVisits(),
    listShifts(new Date(Date.now() - 14 * 86_400_000), new Date()),
  ]);
  const items: AttentionItem[] = [];

  for (const v of visits) {
    if (v.visit.status !== "completed") continue;
    if (v.visit.returnedAt) items.push({ kind: "returned", severity: "warn", title: `Returned for correction, ${v.personFirst} ${v.personLast}`, detail: `${v.visit.returnReason ?? "Supervisor sent this note back"}`, href: `/visits?visit=${v.visit.id}` });
    if (!v.visit.clientSignedAt && !v.visit.clientUnsignedReason) items.push({ id: v.visit.id, kind: "unsigned", severity: "danger", title: `Unsigned note, ${v.personFirst} ${v.personLast}`, detail: `${v.staffFirst} ${v.staffLast}, ${v.visit.units} units, ${v.visit.clientUnsignedReason ?? "no reason recorded"}`, href: `/visits/${v.visit.id}` });
    if (v.visit.manualEntry && v.visit.evvStatus === "pending" && !v.visit.manualEvidenceAt) items.push({ id: v.visit.id, kind: "manual", severity: "warn", title: `Manual note pending EVV evidence, ${v.personFirst} ${v.personLast}`, detail: v.visit.manualEntryReason ?? "", href: `/visits/${v.visit.id}` });
  }
  for (const s of staffRows) {
    const c = complianceSummary(evaluateCompliance(s.hireDate, creds.get(s.id) ?? []));
    if (c.overdue) items.push({ kind: "compliance", severity: "danger", title: `${s.firstName} ${s.lastName}, ${c.overdue} compliance item${c.overdue === 1 ? "" : "s"} overdue`, detail: "Licensing exposure until resolved", href: `/staff/${s.id}` });
    else if (c.dueSoon) items.push({ kind: "compliance", severity: "warn", title: `${s.firstName} ${s.lastName}, training due within 30 days`, detail: `${c.dueSoon} item${c.dueSoon === 1 ? "" : "s"}`, href: `/staff/${s.id}` });
    const unoriented = (await listAssignmentsForStaff(s.id)).filter((a) => a.assignment.active && !a.assignment.orientedOn);
    for (const a of unoriented) items.push({ kind: "orientation", severity: "warn", title: `${s.firstName} ${s.lastName} not oriented to ${a.person.firstName} ${a.person.lastName}`, detail: "Required before unsupervised contact. Blocks clock-in.", href: `/staff/${s.id}` });
  }
  for (const p of people) if (p.status === "active" && !p.signatureCodeHash) items.push({ kind: "code", severity: "danger", title: `${p.firstName} ${p.lastName} has no signing code`, detail: "Visits cannot be signed until one is generated", href: `/clients/${p.id}` });
  // A rotated code the client was not texted has to be read to them, so it surfaces here for a few
  // days rather than changing silently under everyone.
  const rotatedSince = new Date(Date.now() - 4 * 86_400_000);
  for (const p of people) {
    if (p.status !== "active" || !p.signatureCodeSetAt || p.signatureCodeSetAt < rotatedSince) continue;
    if (p.signatureCodeSentAt && p.signatureCodeSentAt >= p.signatureCodeSetAt) continue;
    items.push({
      kind: "code_rotated",
      severity: "warn",
      title: `New signing code for ${p.firstName} ${p.lastName}`,
      detail: "It was not texted, so read the new code to them before their next shift.",
      href: `/clients/${p.id}`,
    });
  }
  const fmtDay = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  for (const a of agreements) {
    // A renewal asked of the county: a follow-up after 30 days, urgent in the bridge's last two weeks.
    const renewal = renewalStanding(a.agreement, today);
    if (renewal.pending) {
      if (a.agreement.status !== "active" || a.agreement.archivedAt) continue;
      const where = `${a.agreement.agreementNumber}, ${a.agreement.serviceCode}, asked ${fmtDay(renewal.requestedOn!)}`;
      if (renewal.tone === "danger") items.push({ kind: "renewal", severity: "danger", title: `${a.personFirst} ${a.personLast}, renewal bridge ${renewal.bridgeDaysLeft! < 0 ? "ended" : "ends"} ${fmtDay(renewal.bridgeEnd!)}`, detail: `${where}. Care past that day cannot be scheduled or clocked until the renewal is entered.`, href: `/clients/${a.agreement.personId}?tab=overview#authorizations` });
      else if (renewal.followUpDue) items.push({ kind: "renewal", severity: "warn", title: `${a.personFirst} ${a.personLast}, follow up on the renewal`, detail: `${where}, ${renewal.daysWaiting} days waiting. Call the county case manager.`, href: `/clients/${a.agreement.personId}?tab=overview#authorizations` });
      continue;
    }
    if (a.agreement.status !== "active" || a.agreement.endDate < today) continue;
    const pct = Math.round((a.unitsUsed / a.agreement.authorizedUnits) * 100);
    if (pct >= 90) items.push({ kind: "authorization", severity: "danger", title: `${a.personFirst} ${a.personLast}, authorization ${pct}% used`, detail: `${a.agreement.agreementNumber}, ${a.agreement.serviceCode}, ends ${a.agreement.endDate}`, href: `/clients/${a.agreement.personId}` });
    else if (pct >= 75 || a.agreement.endDate <= in60) items.push({ kind: "authorization", severity: "warn", title: `${a.personFirst} ${a.personLast}, authorization ${a.agreement.endDate <= in60 ? "ends soon" : `${pct}% used`}`, detail: `${a.agreement.agreementNumber}, ${a.agreement.serviceCode}, ends ${a.agreement.endDate}`, href: `/clients/${a.agreement.personId}` });
  }
  for (const o of open) {
    const hours = (Date.now() - o.visit.clockInAt.getTime()) / 3_600_000;
    if (hours > 12) items.push({ kind: "open", severity: "danger", title: `Clocked in ${Math.round(hours)} hours, ${o.staffFirst} ${o.staffLast} with ${o.personFirst} ${o.personLast}`, detail: "Probably a missed clock-out. Have the caregiver close it or a supervisor correct it.", href: `/visits/${o.visit.id}` });
  }
  for (const sh of recentShifts) {
    if ((sh.shift.status === "scheduled" && sh.shift.endAt < new Date()) || sh.shift.status === "missed") items.push({ id: sh.shift.id, kind: "missed_shift", severity: "danger", title: `Missed shift, ${sh.staffFirst} ${sh.staffLast} with ${sh.personFirst} ${sh.personLast}`, detail: `Scheduled ${sh.shift.startAt.toLocaleString("en-US", { timeZone: "America/Chicago", dateStyle: "medium", timeStyle: "short" })}. No clock-in was recorded.`, href: `/scheduling?week=${sh.shift.startAt.toISOString().slice(0, 10)}&shift=${sh.shift.id}` });
  }
  const rank = { danger: 0, warn: 1, accent: 2 };
  return items.sort((a, b) => rank[a.severity] - rank[b.severity]);
});
