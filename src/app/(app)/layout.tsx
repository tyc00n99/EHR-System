import { Suspense, type ReactNode } from "react";
import { AppShell } from "@/components/app-shell";
import type { PaletteEntry } from "@/components/command-palette";
import { getOrganization } from "@/db/queries";
import { withTenantRead } from "@/db";
import { countUnread } from "@/db/message-queries";
import { needsOnboarding } from "@/db/onboarding-queries";
import { Onboarding } from "@/components/onboarding/onboarding";
import { PasskeyOffer } from "@/components/passkey-offer";
import { attentionItems } from "@/lib/attention";
import { getSessionUser, requireUser } from "@/lib/auth";
import { IdleGuard } from "@/components/idle-guard";
import { sessionPolicy, WARN_BEFORE_MS } from "@/lib/session-policy";
import { NO_COUNTS, type NavCounts } from "@/lib/nav";
import { getPayRules } from "@/db/pay-queries";
import { payrollCatchUpNotice } from "@/db/payroll-queries";
import { cachedBilling, cachedEvvPercent, cachedPalette, cachedPipelineCounts } from "@/lib/shell-cache";
import { compactMoney } from "@/lib/billing-nav";
import { chicagoDate, currentPayPeriod } from "@/lib/pay-period";
import { fmtMoney, fromLocalInput } from "@/lib/format";
import type { PayPeriodCard, PipelineCounts } from "@/components/pipeline-sidebar";

type ShellUser = Awaited<ReturnType<typeof requireUser>>;

async function loadShell(user: ShellUser, office: boolean) {
  const orgId = user.organizationId;
  const [items, palette, unread, firstRun, spine] = await Promise.all([
    office ? attentionItems() : [],
    office ? cachedPalette(orgId, user.role) : ([] as PaletteEntry[]),
    countUnread({ userId: user.id, role: user.role, abilities: user.abilities, staffId: user.staffId }),
    needsOnboarding(user.id),
    user.abilities.includes("all_clients") ? loadSpine(user, office) : null,
  ]);
  return { items, palette: palette as PaletteEntry[], unread, firstRun, spine };
}

/** The office spine's figures (Dec 12, 2026): read here so the spine draws complete. */
async function loadSpine(user: ShellUser, office: boolean) {
  const orgId = user.organizationId;
  const today = chicagoDate(new Date());
  const dayStart = fromLocalInput(`${today}T00:00`);
  const [base, rules, billing, evvPercent] = await Promise.all([
    cachedPipelineCounts(orgId, dayStart.toISOString(), new Date(dayStart.getTime() + 86_400_000).toISOString()),
    getPayRules(),
    user.abilities.includes("billing") ? cachedBilling(orgId, user.role).catch(() => null) : null,
    office ? cachedEvvPercent(orgId, user.role).catch(() => null) : null,
  ]);
  // Someone cleared after the period was locked and not yet in payroll: an amber dot on the card.
  const catchUp = user.abilities.includes("view_pay") ? await payrollCatchUpNotice(rules).catch(() => null) : null;
  return { today, base, rules, billing, evvPercent, catchUp };
}

function buildPipeline(user: ShellUser, office: boolean, counts: NavCounts, s: NonNullable<Awaited<ReturnType<typeof loadSpine>>>): { counts: PipelineCounts; pay: PayPeriodCard } {
  const { today, base, rules, billing, evvPercent, catchUp } = s;
  const period = currentPayPeriod(rules);
  const DAY = 86_400_000;
  const days = Math.round((Date.parse(`${period.endDate}T12:00:00Z`) - Date.parse(`${period.startDate}T12:00:00Z`)) / DAY) + 1;
  const day = Math.min(days, Math.max(1, Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${period.startDate}T12:00:00Z`)) / DAY) + 1));
  return {
    counts: {
      clients: base.clients,
      team: user.abilities.includes("view_team") ? base.team : null,
      live: base.live,
      scheduledToday: base.scheduledToday,
      noteHolds: office ? counts.unsigned + counts.returned : null,
      complianceLate: office ? counts.complianceLate : null,
      complianceDue: office ? Math.max(0, counts.compliance - counts.complianceLate) : null,
      evvPercent: evvPercent ?? null,
      readyToBill: billing ? fmtMoney(billing.readyCents / 100) : null,
      denials: billing ? billing.deniedCount : null,
      sentBill: billing && billing.inflightCents > 0 ? compactMoney(billing.inflightCents) : null,
      paidBill: billing && billing.paid30Cents > 0 ? compactMoney(billing.paid30Cents) : null,
    },
    pay: { day, days, label: period.label, catchUp },
  };
}

export default async function AppLayout({ children }: { children: ReactNode }) {
  const [user, org] = await Promise.all([requireUser(), getOrganization()]);
  const office = user.abilities.includes("review");
  const orgId = user.organizationId;
  // Every read the shell makes runs in ONE scoped transaction for this agency (withTenantRead), and
  // the heavy aggregates come from a 30-second cache keyed by agency and role (src/lib/shell-cache.ts)
  // that audited writes drop at once.
  const shell = await withTenantRead(orgId, () => loadShell(user, office));
  const { items, unread, firstRun, palette } = shell;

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
        complianceLate: items.filter((i) => i.kind === "compliance" && i.severity === "danger").length,
        authorizations: of("authorization"),
      }
    : NO_COUNTS;

  const pipeline = shell.spine ? buildPipeline(user, office, counts, shell.spine) : null;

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
