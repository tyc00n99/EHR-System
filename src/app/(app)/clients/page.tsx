import { listActiveAssignmentsSummary, listAgreementsWithUsage, listAssignmentsForStaff, listPeople } from "@/db/queries";
import { withTenantRead } from "@/db";
import { clientNoteFacts } from "@/db/pipeline-queries";
import { billingSnapshot } from "@/lib/ai/assistant/briefing";
import { can, requireUser } from "@/lib/auth";
import { fullName } from "@/lib/format";
import { labelForCode } from "@/lib/hcpcs";
import { shortService } from "@/lib/short-service";
import { smsConfigured } from "@/lib/sms";
import { AskAiPill, Crumbs, PageTopBar } from "@/components/page-top-bar";
import { ClientsTable, type ClientRow } from "./clients-table";

export const metadata = { title: "Clients" };

/** An authorization is low at 15% left or under 4 units (one hour); it is worth watching at 25%. */
const lowAuth = (left: number, authorized: number) => left < 4 || left / Math.max(1, authorized) <= 0.15;

export default async function ClientsPage() {
  const user = await requireUser();
  const office = can(user, "all_clients");
  // One scoped transaction for the whole read (Dec 16, 2026), not one per query.
  const [people, agreements, assignments, facts, billing] = await withTenantRead(user.organizationId, async () => Promise.all([
    !office
      ? (user.staffId ? (await listAssignmentsForStaff(user.staffId)).filter((a) => a.assignment.active).map((a) => a.person) : [])
      : listPeople(),
    listAgreementsWithUsage(),
    listActiveAssignmentsSummary(),
    clientNoteFacts(),
    can(user, "billing") ? billingSnapshot().catch(() => null) : null,
  ]));

  // The authorization that matters most per person: the active one with the least left.
  const auth = new Map<string, { code: string; modifiers: string[]; left: number; authorized: number; endDate: string }>();
  for (const { agreement: a, unitsUsed } of agreements) {
    if (a.status !== "active") continue;
    const left = Math.max(0, a.authorizedUnits - unitsUsed);
    const cur = auth.get(a.personId);
    if (!cur || left / Math.max(1, a.authorizedUnits) < cur.left / Math.max(1, cur.authorized)) auth.set(a.personId, { code: a.serviceCode, modifiers: a.modifiers, left, authorized: a.authorizedUnits, endDate: a.endDate });
  }
  const team = new Map<string, { id: string; name: string; oriented: boolean }[]>();
  for (const a of assignments) team.set(a.personId, [...(team.get(a.personId) ?? []), { id: a.staffId, name: `${a.staffFirst} ${a.staffLast}`, oriented: Boolean(a.orientedOn) }]);
  const texting = smsConfigured();
  const holds = new Map<string, { n: number; cents: number }>();
  for (const q of billing?.ws.queue ?? []) {
    if (!q.attention || q.claimId) continue;
    const h = holds.get(q.personId) ?? { n: 0, cents: 0 };
    holds.set(q.personId, { n: h.n + 1, cents: h.cents + q.amountCents });
  }

  const rows: ClientRow[] = people.map((p) => {
    const a = auth.get(p.id) ?? null;
    const low = a ? lowAuth(a.left, a.authorized) : false;
    const crew = team.get(p.id) ?? [];
    return {
      id: p.id,
      name: fullName(p),
      pmi: p.pmi,
      status: p.status,
      waiver: p.waiverProgram,
      county: p.county,
      service: a ? { label: shortService(labelForCode(a.code, a.modifiers)), code: [a.code, ...a.modifiers].join(" ") } : null,
      auth: a ? { left: a.left, authorized: a.authorized, low, endDate: a.endDate } : null,
      dsps: crew,
      unoriented: crew.filter((c) => !c.oriented).length,
      holds: holds.get(p.id) ?? null,
      live: (facts.live.get(p.id) ?? 0) > 0,
      unsigned: facts.unsigned.get(p.id) ?? 0,
      noCode: p.status !== "discharged" && !p.signatureCodeHash,
      canText: texting && Boolean(p.phone) && p.smsConsent,
    };
  });

  const title = office ? "Clients" : "My clients";
  return (
    <>
      <PageTopBar glass right={office ? <AskAiPill label="Ask Vora about clients" question="Which clients need attention today, and why?" /> : null}>
        <Crumbs items={[{ label: "Care Delivery" }, { label: title }]} />
      </PageTopBar>
      <ClientsTable title={title} rows={rows} canAdd={can(user, "manage_people")} canSchedule={can(user, "schedule")} />
    </>
  );
}
