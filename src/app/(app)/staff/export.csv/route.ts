import { requireAbility } from "@/lib/auth";
import { buildTeamRows } from "../team-rows";

const esc = (s: string | number) => { const v = String(s); return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };

/**
 * The team roster as CSV (Dec 12, 2026): active staff by default, everyone with `?filter=all`.
 * Same rows as the Team list, so the counts match what is on screen. Never cached.
 */
export async function GET(req: Request) {
  await requireAbility("view_team");
  const everyone = new URL(req.url).searchParams.get("filter") === "all";
  const rows = (await buildTeamRows()).filter((r) => everyone || r.active);
  const header = [
    "Name", "Title", "Hire Date", "Active", "Compliant Count", "Total Required", "Overdue Count",
    "Due Soon Count", "Next Compliance Item", "Next Due Date", "Assigned Clients Count", "Unoriented Count",
  ].join(",");
  const lines = rows.map((r) => [
    r.name, r.title ?? "", r.hireDate ?? "", r.active ? "Yes" : "No", r.compliantCount, r.totalRequired, r.overdue,
    r.dueSoon, r.nextIssue?.label ?? "", r.nextIssue?.due ?? "", r.assignedClients.length, r.unorientedCount,
  ].map(esc).join(","));
  const today = new Date().toISOString().slice(0, 10);
  return new Response([header, ...lines].join("\r\n"), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="team-roster-${everyone ? "all" : "active"}-${today}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
}
