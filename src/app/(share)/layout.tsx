import type { Metadata, Viewport } from "next";
import "@/components/share/share.css";

/** The public care-summary page, opened by a county case manager or a guardian. No sign-in; the link and a PIN are the key. */
export const metadata: Metadata = {
  title: "Secure care summary",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export const viewport: Viewport = { themeColor: "#f6f5f1" };

export default function ShareLayout({ children }: { children: React.ReactNode }) {
  return <main className="shr-page antialiased">{children}</main>;
}
