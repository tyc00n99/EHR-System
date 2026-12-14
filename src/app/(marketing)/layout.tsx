import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./marketing.css";
import { DemoDialogProvider } from "@/components/marketing/demo-dialog";
import { SiteHeader } from "@/components/marketing/site-header";
import { SiteFooter } from "@/components/marketing/site-footer";

export const metadata: Metadata = {
  metadataBase: new URL("https://evvorahealth.com"),
  title: {
    default: "EVVora: EVV, service notes & billing for Minnesota 245D agencies",
    template: "%s | EVVora",
  },
  description:
    "EVVora is the record Minnesota 245D agencies run on. Visits are verified, service notes stay honest, and MN-ITS 837P claim batches leave in minutes instead of a weekend.",
  openGraph: {
    title: "EVVora: EVV, service notes & billing for Minnesota 245D agencies",
    description:
      "Verified visits, honest 245D service notes, weekly MAR, and MN-ITS 837P batches in under five minutes.",
    images: [{ url: "/site/share.jpg", width: 1200, height: 630, alt: "EVVora for Minnesota 245D agencies" }],
  },
};

export default function MarketingLayout({ children }: { children: ReactNode }) {
  return (
    <div className="evvora-marketing min-h-screen bg-white text-[#1A1816] antialiased selection:bg-[#FDF2EE] selection:text-[#8F3F29]">
      <DemoDialogProvider>
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-[#231F1D] focus:px-3.5 focus:py-2 focus:text-sm focus:font-medium focus:text-white"
        >
          Skip to content
        </a>
        <SiteHeader />
        <main id="main-content">{children}</main>
        <SiteFooter />
      </DemoDialogProvider>
    </div>
  );
}
