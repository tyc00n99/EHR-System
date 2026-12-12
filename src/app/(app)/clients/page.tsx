import { listActiveAssignmentsSummary, listAgreementsWithUsage, listAssignmentsForStaff, listPeople } from "@/db/queries";
import { clientNoteFacts } from "@/db/pipeline-queries";
import { billingSnapshot } from "@/lib/ai/assistant/briefing";
import { can, requireUser } from "@/lib/auth";
import { fullName } from "@/lib/format";
import { labelForCode } from "@/lib/hcpcs";
import { shortService } from "@/lib/short-service";
import { AskAiPill, Crumbs, PageTopBar } from "@/components/page-top-bar";
import { ClientsTable, type ClientRow } from "./clients-table";

export const metadata = { title: "Clients" };

/** Below this share of units left, an authorization reads as low. */
const LOW_AUTH = 0.2;

export default async function ClientsPage() {
  const user = await requireUser();
  const office = can(user, "all_clients");
  const [people, agreements, assignments, facts, billing] = await Promise.all([
    !office
      ? (user.staffId ? (await listAssignmentsForStaff(user.staffId)).filter((a) => a.assignment.active).map((a) => a.person) : [])
      : listPeople(),
    listAgreementsWithUsage(),
    listActiveAssignmentsSummary(),
    clientNoteFacts(),
    can(user, "billing") ? billingSnapshot().catch(() => null) : null,
  ]);

  // The authorization that matters most per person: the active one with the least left.
  const auth = new Map<string, { code: string; modifiers: string[]; left: number; authorized: number }>();
  for (const { agreement: a, unitsUsed } of agreements) {
    if (a.status !== "active") continue;
    const left = Math.max(0, a.authorizedUnits - unitsUsed);
    const cur = auth.get(a.personId);
    if (!cur || left / Math.max(1, a.authorizedUnits) < cur.left / Math.max(1, cur.authorized)) auth.set(a.personId, { code: a.serviceCode, modifiers: a.modifiers, left, authorized: a.authorizedUnits });
  }
  const team = new Map<string, string[]>();
  for (const a of assignments) team.set(a.personId, [...(team.get(a.personId) ?? []), `${a.staffFirst} ${a.staffLast}`]);
  const holds = new Map<string, { n: number; cents: number }>();
  for (const q of billing?.ws.queue ?? []) {
    if (!q.attention || q.claimId) continue;
    const h = holds.get(q.personId) ?? { n: 0, cents: 0 };
    holds.set(q.personId, { n: h.n + 1, cents: h.cents + q.amountCents });
  }

  const rows: ClientRow[] = people.map((p) => {
    const a = auth.get(p.id) ?? null;
    const low = a ? a.left / Math.max(1, a.authorized) <= LOW_AUTH : false;
    return {
      id: p.id,
      name: fullName(p),
      pmi: p.pmi,
      status: p.status,
      waiver: p.waiverProgram,
      service: a ? { label: shortService(labelForCode(a.code, a.modifiers)), code: [a.code, ...a.modifiers].join(" ") } : null,
      auth: a ? { left: a.left, authorized: a.authorized, low } : null,
      dsps: team.get(p.id) ?? [],
      holds: holds.get(p.id) ?? null,
      live: (facts.live.get(p.id) ?? 0) > 0,
      unsigned: facts.unsigned.get(p.id) ?? 0,
      noCode: p.status === "active" && !p.signatureCodeHash,
    };
  });

  const title = office ? "Clients" : "My clients";
  return (
    <>
      <PageTopBar right={office ? <AskAiPill label="Ask AI about clients" question="Which clients need attention today, and why?" /> : null}>
        <Crumbs items={[{ label: "Care Delivery" }, { label: title }]} />
      </PageTopBar>
      <ClientsTable title={title} rows={rows} canAdd={can(user, "manage_people")} />
    </>
  );
}
