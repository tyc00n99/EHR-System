import { listActiveAssignmentsSummary, listAgreementsWithUsage, listAssignmentsForStaff, listPeople } from "@/db/queries";
import { can, requireUser } from "@/lib/auth";
import { fmtDate, fullName } from "@/lib/format";
import { ClientsTable, type ClientRow } from "./clients-table";

export const metadata = { title: "Clients" };

export default async function ClientsPage() {
  const user = await requireUser();
  const [people, agreements, assignments] = await Promise.all([
    !user.abilities.includes("all_clients")
      ? (user.staffId ? (await listAssignmentsForStaff(user.staffId)).filter((a) => a.assignment.active).map((a) => a.person) : [])
      : listPeople(),
    listAgreementsWithUsage(),
    listActiveAssignmentsSummary(),
  ]);

  interface ActiveAuthSummary {
    id: string;
    code: string;
    serviceCode: string;
    remainingUnits: number;
    authorizedUnits: number;
    remainingPct: number;
    endDate: string;
  }

  const authByPerson = new Map<
    string,
    { earliestEnd: string | null; items: ActiveAuthSummary[] }
  >();
  for (const { agreement, unitsUsed } of agreements) {
    if (agreement.status !== "active") continue;
    const cur = authByPerson.get(agreement.personId) ?? {
      earliestEnd: null,
      items: [],
    };
    const remainingUnits = Math.max(0, agreement.authorizedUnits - unitsUsed);
    const remainingPct =
      agreement.authorizedUnits > 0
        ? Math.min(100, Math.max(0, Math.round((remainingUnits / agreement.authorizedUnits) * 100)))
        : 0;
    cur.items.push({
      id: agreement.id,
      code: [agreement.serviceCode, ...agreement.modifiers].filter(Boolean).join(" "),
      serviceCode: agreement.serviceCode,
      remainingUnits,
      authorizedUnits: agreement.authorizedUnits,
      remainingPct,
      endDate: agreement.endDate,
    });
    if (!cur.earliestEnd || agreement.endDate < cur.earliestEnd) {
      cur.earliestEnd = agreement.endDate;
    }
    authByPerson.set(agreement.personId, cur);
  }

  const teamByPerson = new Map<
    string,
    { caregivers: { id: string; name: string; oriented: boolean }[]; unoriented: number }
  >();
  for (const a of assignments) {
    const cur = teamByPerson.get(a.personId) ?? { caregivers: [], unoriented: 0 };
    cur.caregivers.push({
      id: a.staffId,
      name: `${a.staffFirst} ${a.staffLast}`,
      oriented: Boolean(a.orientedOn),
    });
    if (!a.orientedOn) cur.unoriented += 1;
    teamByPerson.set(a.personId, cur);
  }

  const rows: ClientRow[] = people.map((p) => {
    const auth = authByPerson.get(p.id) ?? { earliestEnd: null, items: [] };
    const sortedAuths = [...auth.items].sort(
      (a, b) => a.remainingPct - b.remainingPct || a.endDate.localeCompare(b.endDate),
    );
    const lowest = sortedAuths[0] ?? null;
    const team = teamByPerson.get(p.id) ?? { caregivers: [], unoriented: 0 };
    const hasSigningCode = Boolean(p.signatureCodeHash);

    return {
      id: p.id,
      name: fullName(p),
      pmi: p.pmi,
      status: p.status,
      photo: p.photoPath ? `/clients/${p.id}/photo?v=${p.photoUpdatedAt?.getTime() ?? 0}` : null,
      county: p.county,
      waiverProgram: p.waiverProgram,
      hasSigningCode,
      activeAuthCount: sortedAuths.length,
      earliestAuthEnd: auth.earliestEnd ? fmtDate(auth.earliestEnd) : null,
      lowestAuth: lowest
        ? {
            code: lowest.code,
            remainingUnits: lowest.remainingUnits,
            authorizedUnits: lowest.authorizedUnits,
            remainingPct: lowest.remainingPct,
          }
        : null,
      caregivers: team.caregivers,
      unorientedCount: team.unoriented,
    };
  });

  const title = user.abilities.includes("all_clients") ? "Clients" : "My clients";
  return (
    <ClientsTable
      title={title}
      rows={rows}
      canAdd={can(user, "manage_people")}
      canEditVisits={can(user, "edit_visits")}
    />
  );
}
