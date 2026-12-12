import { requireAbility } from "@/lib/auth";
import { buildTeamRows } from "./team-rows";
import { TeamTable } from "./team-table";

export const metadata = { title: "Team" };

export default async function StaffPage() {
  const user = await requireAbility("view_team");
  const rows = await buildTeamRows();
  return <TeamTable rows={rows} canAdd={user.abilities.includes("manage_staff")} />;
}
