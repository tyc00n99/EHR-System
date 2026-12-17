import { getDb, schema } from "@/db";
import { runAsSystem } from "@/db/tenant";
import { eq } from "drizzle-orm";
import { packetView, resolveOnboardingToken } from "@/lib/onboarding-server";
import { OnboardApplication } from "../application";

export const dynamic = "force-dynamic";

export default async function OnboardPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const found = await resolveOnboardingToken(token);
  if (!found || found.state !== "active") {
    return (
      <p className="mx-auto mt-24 max-w-[320px] px-5 text-center text-[16px] leading-relaxed text-[#68625A]">
        This link has expired or was already used. Ask the office for a new one.
      </p>
    );
  }
  const db = await getDb();
  const [org] = await runAsSystem(() => db.select({ name: schema.organizations.name }).from(schema.organizations).where(eq(schema.organizations.id, found.link.organizationId)).limit(1));
  return <OnboardApplication token={token} agency={org?.name ?? "Your agency"} initial={found.packet ? packetView(found.packet) : null} />;
}
