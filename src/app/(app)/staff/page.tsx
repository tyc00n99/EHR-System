import { AskAiPill, Crumbs, PageTopBar } from "@/components/page-top-bar";
import { requireAbility } from "@/lib/auth";
import { buildTeamRows } from "./team-rows";
import { TeamTable } from "./team-table";

export const metadata = { title: "Team" };

export default async function StaffPage() {
  const user = await requireAbility("view_team");
  const rows = await buildTeamRows();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date());
  return (
    <>
      <PageTopBar glass right={<AskAiPill label="Ask Vora about team" question="Which team members need attention for trainings, compliance or logins, and why?" />}>
        <Crumbs items={[{ label: "Care Delivery" }, { label: "Team" }]} />
      </PageTopBar>
      <TeamTable rows={rows} canAdd={user.abilities.includes("manage_staff")} today={today} />
    </>
  );
}
