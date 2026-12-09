import type { Metadata, Viewport } from "next";

/** Pages a client opens on their own phone from a link. No sign-in; the link's token is the key. */
export const metadata: Metadata = {
  title: "Sign your visit",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: "#ffffff" };

export default function SignLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-dvh bg-white text-[#111] antialiased">
      <div className="mx-auto w-full max-w-[460px] px-5 pb-[max(2rem,env(safe-area-inset-bottom))] pt-[max(2.5rem,env(safe-area-inset-top))]">{children}</div>
    </main>
  );
}
