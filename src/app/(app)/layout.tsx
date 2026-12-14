import { Suspense, type ReactNode } from "react";
import { AppShell } from "@/components/app-shell";
import type { PaletteEntry } from "@/components/command-palette";
import { getOrganization, listPeople, listStaff } from "@/db/queries";
import { countUnread } from "@/db/message-queries";
import { needsOnboarding } from "@/db/onboarding-queries";
import { Onboarding } from "@/components/onboarding/onboarding";
import { PasskeyOffer } from "@/components/passkey-offer";
import { attentionItems } from "@/lib/attention";
import { getSessionUser, requireUser } from "@/lib/auth";
import { IdleGuard } from "@/components/idle-guard";
import { sessionPolicy, WARN_BEFORE_MS } from "@/lib/session-policy";
import { NO_COUNTS, type NavCounts } from "@/lib/nav";
import { pipelineCounts } from "@/db/pipeline-queries";
import { getPayRules } from "@/db/pay-queries";
import { payrollCatchUpNotice } from "@/db/payroll-queries";
import { billingSnapshot, evvSnapshot } from "@/lib/ai/assistant/briefing";
import { compactMoney } from "@/lib/billing-nav";
import { chicagoDate, currentPayPeriod } from "@/lib/pay-period";
import { fmtMoney, fromLocalInput } from "@/lib/format";
import type { PayPeriodCard, PipelineCounts } from "@/components/pipeline-sidebar";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const [user, org] = await Promise.all([requireUser(), getOrganization()]);
  const office = user.abilities.includes("review");
  const [items, people, staff, unread, firstRun] = await Promise.all([office ? attentionItems() : [], office ? listPeople() : [], office ? listStaff() : [], countUnread({ userId: user.id, role: user.role, abilities: user.abilities, staffId: user.staffId }), needsOnboarding(user.id)]);

  // Every number in the top bar and the section row comes from the list the bell already builds,
  // so the two can never disagree and nothing extra is queried to draw the nav.
  const of = (kind: string) => items.filter((i) => i.kind === kind).length;
  const counts: NavCounts = office
    ? {
        review: items.length,
        unsigned: of("unsigned"),
        returned: of("returned"),
        manual: of("manual"),
        missed: of("missed_shift"),
        compliance: of("compliance"),
        authorizations: of("authorization"),
      }
    : NO_COUNTS;

  // The office spine (Dec 12, 2026): every figure on it read here, so it draws complete.
  let pipeline: { counts: PipelineCounts; pay: PayPeriodCard } | null = null;
  if (user.abilities.includes("all_clients")) {
    const today = chicagoDate(new Date());
    const dayStart = fromLocalInput(`${today}T00:00`);
    const [base, rules, billing, evv] = await Promise.all([
      pipelineCounts(dayStart, new Date(dayStart.getTime() + 86_400_000)),
      getPayRules(),
      user.abilities.includes("billing") ? billingSnapshot().catch(() => null) : null,
      office ? evvSnapshot().catch(() => null) : null,
    ]);
    const period = currentPayPeriod(rules);
    // Someone cleared after the period was locked and not yet in payroll: an amber dot on the card.
    const catchUp = user.abilities.includes("view_pay") ? await payrollCatchUpNotice(rules).catch(() => null) : null;
    const DAY = 86_400_000;
    const days = Math.round((Date.parse(`${period.endDate}T12:00:00Z`) - Date.parse(`${period.startDate}T12:00:00Z`)) / DAY) + 1;
    const day = Math.min(days, Math.max(1, Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${period.startDate}T12:00:00Z`)) / DAY) + 1));
    pipeline = {
      counts: {
        clients: base.clients,
        team: user.abilities.includes("view_team") ? base.team : null,
        live: base.live,
        scheduledToday: base.scheduledToday,
        noteHolds: office ? counts.unsigned + counts.returned : null,
        evvPercent: evv?.summary.estimatedCompliancePercent ?? null,
        readyToBill: billing ? fmtMoney(billing.ws.pipeline.readyCents / 100) : null,
        denials: billing ? billing.ws.pipeline.deniedCount : null,
        sentBill: billing && billing.ws.pipeline.inflightCents > 0 ? compactMoney(billing.ws.pipeline.inflightCents) : null,
        paidBill: billing && billing.ws.pipeline.paid30Cents > 0 ? compactMoney(billing.ws.pipeline.paid30Cents) : null,
      },
      pay: { day, days, label: period.label, catchUp },
    };
  }

  const palette: PaletteEntry[] = [
    ...people.map((p) => ({ id: p.id, label: `${p.firstName} ${p.lastName}`, hint: `PMI ${p.pmi}, ${p.waiverProgram}`, href: `/clients/${p.id}`, group: "Clients" as const })),
    ...staff.map((s) => ({ id: s.id, label: `${s.firstName} ${s.lastName}`, hint: s.title, href: `/staff/${s.id}`, group: "Staff" as const })),
  ];
  const caregiver = !!user.staffId && !user.abilities.includes("edit_visits");
  // Automatic logoff runs only for a real signed-in session (not the local open-access fallback).
  const signedIn = (await getSessionUser()) !== null;
  const policy = sessionPolicy(user.role);
  const firstName = user.staffName?.split(" ")[0] ?? null;
  return (
    <AppShell user={user} orgName={org.name} counts={counts} unread={unread} palette={palette} pipeline={pipeline}>
      {children}
      <Suspense fallback={null}>
        <Onboarding firstRun={firstRun} kind={caregiver ? "caregiver" : "office"} firstName={firstName} abilities={user.abilities} />
      </Suspense>
      <PasskeyOffer suppress={firstRun} />
      {signedIn && <IdleGuard idleMs={policy.idleMs} warnBeforeMs={WARN_BEFORE_MS} onIdle={policy.onIdle} />}
    </AppShell>
  );
}
