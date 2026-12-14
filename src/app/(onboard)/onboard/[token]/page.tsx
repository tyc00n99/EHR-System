import { getDb, schema } from "@/db";
import { runAsSystem } from "@/db/tenant";
import { eq } from "drizzle-orm";
import { onboardingText } from "@/lib/onboarding";
import { packetView, resolveOnboardingToken } from "@/lib/onboarding-server";
import { OnboardFlow } from "../onboard-flow";

export const dynamic = "force-dynamic";

export default async function OnboardPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const found = await resolveOnboardingToken(token);
  if (!found || found.state !== "active") {
    const t = onboardingText(found?.packet?.language ?? found?.link.language);
    return <p className="mt-24 text-center text-[16px] leading-relaxed text-[#68625A]">{t.expired}</p>;
  }
  const db = await getDb();
  const [org] = await runAsSystem(() => db.select({ name: schema.organizations.name }).from(schema.organizations).where(eq(schema.organizations.id, found.link.organizationId)).limit(1));
  return (
    <OnboardFlow token={token} agency={org?.name ?? "Your agency"} linkLanguage={found.link.language}
      initial={found.packet ? packetView(found.packet) : null} />
  );
}
