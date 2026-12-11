import { Suspense, type ReactNode } from "react";
import { AppShell } from "@/components/app-shell";
import type { PaletteEntry } from "@/components/command-palette";
import { getOrganization, listPeople, listStaff } from "@/db/queries";
import { countUnread } from "@/db/message-queries";
import { needsOnboarding } from "@/db/onboarding-queries";
import { Onboarding } from "@/components/onboarding/onboarding";
import { attentionItems } from "@/lib/attention";
import { requireUser } from "@/lib/auth";
import { NO_COUNTS, type NavCounts } from "@/lib/nav";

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

  const palette: PaletteEntry[] = [
    ...people.map((p) => ({ id: p.id, label: `${p.firstName} ${p.lastName}`, hint: `PMI ${p.pmi}, ${p.waiverProgram}`, href: `/clients/${p.id}`, group: "Clients" as const })),
    ...staff.map((s) => ({ id: s.id, label: `${s.firstName} ${s.lastName}`, hint: s.title, href: `/staff/${s.id}`, group: "Staff" as const })),
  ];
  const caregiver = !!user.staffId && !user.abilities.includes("edit_visits");
  const firstName = user.staffName?.split(" ")[0] ?? null;
  return (
    <AppShell user={user} orgName={org.name} counts={counts} unread={unread} palette={palette}>
      {children}
      <Suspense fallback={null}>
        <Onboarding firstRun={firstRun} kind={caregiver ? "caregiver" : "office"} firstName={firstName} abilities={user.abilities} />
      </Suspense>
    </AppShell>
  );
}
