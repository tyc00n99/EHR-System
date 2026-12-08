import { listActiveAssignmentsSummary, listAllCredentials, listAllStaffDocuments, listStaff } from "@/db/queries";
import { requireAbility } from "@/lib/auth";
import { fmtDate } from "@/lib/format";
import { buildPersonnelFile, personnelSummary } from "@/lib/personnel-file";
import { TeamTable, type TeamRow } from "./team-table";

export const metadata = { title: "Team" };

export default async function StaffPage() {
  const user = await requireAbility("view_team");
  const [all, creds, docs, assignments] = await Promise.all([
    listStaff(),
    listAllCredentials(),
    listAllStaffDocuments(),
    listActiveAssignmentsSummary(),
  ]);

  const todayIso = new Date().toISOString().slice(0, 10);

  const caseloadByStaff = new Map<
    string,
    { clients: { id: string; name: string; oriented: boolean }[]; unoriented: number }
  >();
  for (const a of assignments) {
    const cur = caseloadByStaff.get(a.staffId) ?? { clients: [], unoriented: 0 };
    cur.clients.push({
      id: a.personId,
      name: `${a.personPreferred || a.personFirst} ${a.personLast}`,
      oriented: Boolean(a.orientedOn),
    });
    if (!a.orientedOn) cur.unoriented += 1;
    caseloadByStaff.set(a.staffId, cur);
  }

  const rows: TeamRow[] = all.map((s) => {
    const personnel = buildPersonnelFile(s.hireDate, creds.get(s.id) ?? [], docs.get(s.id) ?? [], todayIso);
    const ps = personnelSummary(personnel);
    const openItems = personnel.filter((i) => i.required && i.status !== "ok" && i.status !== "due_soon");
    const dueSoonItems = personnel
      .filter((i) => i.status === "due_soon")
      .sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999"));
    const firstIssue = openItems[0] ?? dueSoonItems[0] ?? null;
    const caseload = caseloadByStaff.get(s.id) ?? { clients: [], unoriented: 0 };

    return {
      id: s.id,
      name: `${s.firstName} ${s.lastName}`,
      title: s.title,
      email: s.email ?? null,
      active: s.active,
      overdue: ps.open,
      dueSoon: dueSoonItems.length,
      compliantCount: ps.satisfied,
      totalRequired: ps.total,
      nextIssue: firstIssue
        ? {
            label: firstIssue.label,
            due: firstIssue.due ? fmtDate(firstIssue.due) : null,
            status: firstIssue.status,
          }
        : null,
      assignedClients: caseload.clients,
      unorientedCount: caseload.unoriented,
    };
  });

  return <TeamTable rows={rows} canAdd={user.abilities.includes("manage_staff")} />;
}
