import { AskAiPill, Crumbs, PageTopBar } from "@/components/page-top-bar";
import { withTenantRead } from "@/db";
import { requireAbility } from "@/lib/auth";
import { medianCompletionHours } from "@/lib/onboarding";
import { onboardingPipeline } from "@/lib/onboarding-server";
import { kioskLink } from "./kiosk-link";
import { OnboardingStrip } from "./onboarding-strip";
import { buildTeamRows } from "./team-rows";
import { TeamTable } from "./team-table";

export const metadata = { title: "Team" };

export default async function StaffPage() {
  const user = await requireAbility("view_team");
  const canManage = user.abilities.includes("manage_staff");
  const [rows, pipeline] = await withTenantRead(user.organizationId, () => Promise.all([buildTeamRows(), canManage ? onboardingPipeline() : null]));
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date());
  const kiosk = pipeline?.kiosk ? await kioskLink(pipeline.kiosk.linkId) : null;
  return (
    <>
      <PageTopBar glass right={<AskAiPill label="Ask Vora about team" question="Which team members need attention for trainings, compliance or logins, and why?" />}>
        <Crumbs items={[{ label: "Care Delivery" }, { label: "Team" }]} />
      </PageTopBar>
      {pipeline && (
        <OnboardingStrip rows={pipeline.rows} medianHours={medianCompletionHours(pipeline.finished)} kioskUrl={kiosk?.url ?? null} orgName={user.organizationName}
          canManage={canManage} today={today} />
      )}
      <TeamTable rows={rows} canAdd={canManage} today={today} />
    </>
  );
}
