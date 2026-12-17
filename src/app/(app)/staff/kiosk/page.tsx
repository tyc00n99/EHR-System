import Link from "next/link";
import { onboardingPipeline } from "@/lib/onboarding-server";
import { requireAbility } from "@/lib/auth";
import { kioskLink } from "../kiosk-link";
import { KioskBody } from "../onboarding-strip";

export const metadata = { title: "Scan to begin onboarding" };

/**
 * The desk kiosk view on its own tab: one large QR code for walk-in applicants, nothing else on
 * screen a stranger at the counter could read. Each scan starts that person's own application.
 */
export default async function KioskPage() {
  const user = await requireAbility("manage_staff");
  const pipeline = await onboardingPipeline();
  const kiosk = pipeline.kiosk ? await kioskLink(pipeline.kiosk.linkId) : null;
  const exit = (
    <Link href="/staff" className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[#ECEBE9] bg-white px-3.5 text-[0.8125rem] font-medium text-[#1A1816]">Exit kiosk</Link>
  );
  return (
    <div className="onbx fixed inset-0 z-[60] flex flex-col bg-white">
      {kiosk ? (
        <KioskBody url={kiosk.url} orgName={user.organizationName} close={exit} />
      ) : (
        <div className="grid flex-1 place-items-center px-6">
          <p className="rounded-[14px] bg-[#F6F6F7] px-5 py-4 text-[15px] text-[#68625A]">Create the walk-in code from the Team page first.</p>
        </div>
      )}
    </div>
  );
}
