import type { Metadata, Viewport } from "next";

/** Caregiver self-onboarding, opened on the caregiver's own phone. No sign-in; the link's token is the key. */
export const metadata: Metadata = {
  title: "Join the team",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: "#ffffff" };

export default function OnboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-dvh bg-white text-[#1A1816] antialiased">
      <div className="mx-auto w-full max-w-[480px] px-5 pb-[max(2rem,env(safe-area-inset-bottom))] pt-[max(2rem,env(safe-area-inset-top))]">{children}</div>
    </main>
  );
}
