import { onboardingPipeline } from "@/lib/onboarding-server";
import { requireAbility } from "@/lib/auth";
import { RoundedQr } from "@/components/rounded-qr";
import { kioskLink } from "../kiosk-link";

export const metadata = { title: "Join the team" };

/**
 * The desk kiosk view: one large QR code for walk-in applicants, nothing else on screen that a
 * stranger at the counter could read. Each scan starts that person's own packet on their phone.
 */
export default async function KioskPage() {
  const user = await requireAbility("manage_staff");
  const pipeline = await onboardingPipeline();
  const kiosk = pipeline.kiosk ? await kioskLink(pipeline.kiosk.linkId) : null;
  return (
    <div className="fixed inset-0 z-[60] grid place-items-center bg-white px-6">
      <div className="flex max-w-[560px] flex-col items-center text-center">
        <p className="text-[13px] font-medium uppercase tracking-[0.08em] text-[#8C857D]">{user.organizationName}</p>
        <h1 className="mt-3 font-display text-[44px] leading-[1.05] text-[#1A1816]">Join our care team</h1>
        <p className="mt-3 text-[18px] text-[#68625A]">Scan with your phone camera to start. English, Soomaali, Hmoob, Español.</p>
        {kiosk ? (
          <div className="mt-8 size-[min(70vw,360px)] rounded-[24px] bg-white p-5 shadow-card">
            <RoundedQr value={kiosk.url} label="Onboarding QR code" className="block size-full" />
          </div>
        ) : (
          <p className="mt-8 rounded-[14px] bg-[#F6F6F7] px-5 py-4 text-[15px] text-[#68625A]">Create the walk-in QR from the Team page first.</p>
        )}
        <p className="mt-8 text-[14px] text-[#8C857D]">Your answers go straight to the office. Nothing is saved on this screen.</p>
      </div>
    </div>
  );
}
