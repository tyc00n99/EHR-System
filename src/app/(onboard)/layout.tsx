import type { Metadata, Viewport } from "next";

/** Caregiver self-onboarding, opened on the caregiver's own phone. No sign-in; the link's token is the key. */
export const metadata: Metadata = {
  title: "Join the team",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: "#ffffff", viewportFit: "cover" };

export default function OnboardLayout({ children }: { children: React.ReactNode }) {
  return <div className="min-h-dvh bg-white text-[#1A1816] antialiased">{children}</div>;
}
