import "server-only";
import { listActiveAssignmentsSummary, listAllCredentials, listAllStaffDocuments, listStaff, listStaffLoginSummary } from "@/db/queries";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { buildPersonnelFile, personnelSummary } from "@/lib/personnel-file";
import { inviteState, type TeamRow } from "@/lib/team-directory";

/**
 * Every Team row, built once for the list and the roster export so the two can never
 * disagree. Five batched reads for the whole roster; nothing is queried per person. Compliance
 * comes from the same `buildPersonnelFile` / `personnelSummary` the staff record uses.
 */
export async function buildTeamRows(): Promise<TeamRow[]> {
  const [all, creds, docs, assignments, logins] = await Promise.all([
    listStaff(),
    listAllCredentials(),
    listAllStaffDocuments(),
    listActiveAssignmentsSummary(),
    listStaffLoginSummary(),
  ]);

  const todayIso = new Date().toISOString().slice(0, 10);

  const caseloadByStaff = new Map<
    string,
    { clients: TeamRow["assignedClients"]; unoriented: number }
  >();
  for (const a of assignments) {
    const cur = caseloadByStaff.get(a.staffId) ?? { clients: [], unoriented: 0 };
    cur.clients.push({
      id: a.personId,
      name: `${a.personPreferred || a.personFirst} ${a.personLast}`,
      detail: [a.personWaiver, a.personCounty].filter(Boolean).join(", "),
      oriented: Boolean(a.orientedOn),
    });
    if (!a.orientedOn) cur.unoriented += 1;
    caseloadByStaff.set(a.staffId, cur);
  }

  return all.map((s) => {
    const personnel = buildPersonnelFile(s.hireDate, creds.get(s.id) ?? [], docs.get(s.id) ?? [], todayIso);
    const ps = personnelSummary(personnel);
    const openItems = personnel.filter((i) => i.required && i.status !== "ok" && i.status !== "due_soon");
    const dueSoonItems = personnel
      .filter((i) => i.status === "due_soon")
      .sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999"));
    const firstIssue = openItems[0] ?? dueSoonItems[0] ?? null;
    const caseload = caseloadByStaff.get(s.id) ?? { clients: [], unoriented: 0 };
    const login = logins.get(s.id) ?? null;
    const nextRenewal = personnel
      .filter((i) => i.status === "ok" && i.due && i.due >= todayIso)
      .map((i) => i.due as string)
      .sort()[0] ?? null;

    return {
      id: s.id,
      name: `${s.firstName} ${s.lastName}`,
      title: s.title,
      email: s.email ?? null,
      hireDate: s.hireDate ?? null,
      active: s.active,
      overdue: ps.open,
      dueSoon: dueSoonItems.length,
      compliantCount: ps.satisfied,
      totalRequired: ps.total,
      nextIssue: firstIssue
        ? {
            label: firstIssue.label,
            due: firstIssue.due ? fmtDate(firstIssue.due) : null,
            dueIso: firstIssue.due,
            status: firstIssue.status,
          }
        : null,
      nextRenewal,
      issues: [...openItems, ...dueSoonItems].map((i) => ({
        label: i.label,
        due: i.due ? fmtDate(i.due) : null,
        status: i.status,
      })),
      assignedClients: caseload.clients,
      unorientedCount: caseload.unoriented,
      login: login
        ? {
            active: login.active,
            lastLogin: login.lastLoginAt ? fmtDateTime(login.lastLoginAt) : null,
          }
        : null,
      invite: inviteState(s.active, login),
    };
  });
}
