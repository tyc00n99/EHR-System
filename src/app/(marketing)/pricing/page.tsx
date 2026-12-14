import type { Metadata } from "next";
import { NotionPricing } from "@/components/marketing/notion-pricing";
import { NotionFaq } from "@/components/marketing/notion-faq";

export const metadata: Metadata = {
  title: "Pricing for 245D agency software",
  description:
    "$325 a month covers your first five users, $65 each additional user, and $0 implementation. Claims through Waystar are optional.",
};

const TRUST_MARKS = [
  "MN Chapter 245D",
  "HHAeXchange v2",
  "MN‑ITS 837P",
  "Waystar",
  "NETStudy 2.0",
] as const;

const PRICING_FAQS = [
  {
    title: "What counts as a user?",
    content:
      "You choose whether to count active staff or active clients — whichever suits your agency better. Every module (EVV, service notes, weekly MAR, 13-item personnel checklists, and payroll hours) is included for every user.",
  },
  {
    title: "Do I have to pay per claim line?",
    content:
      "No. Exporting verified claims as 837P or CSV files to submit into MN‑ITS by hand is always $0. You only pay $0.75 per clean claim line if you choose to transmit batches directly through Waystar.",
  },
  {
    title: "What is included in $0 implementation?",
    content:
      "Upload your DHS service agreements and referral packets and EVVora parses clients, PMI numbers, service codes, and authorization limits for you to review. We run a 30-minute onboarding call using your own codes.",
  },
  {
    title: "Can we switch billing modes or export our data anytime?",
    content:
      "Yes. You own your agency's records cleanly — export service notes as licensor-ready PDFs and client/staff logs as spreadsheets whenever you want.",
  },
];

export default function PricingPage() {
  return (
    <div className="bg-white pb-24 sm:pb-32">
      {/* Left-Aligned Giant Notion Pricing Hero + Monochrome Compliance Strip */}
      <section className="mx-auto max-w-6xl px-4 pt-12 sm:px-6 lg:px-8 sm:pt-16 space-y-6">
        <h1 className="notion-h1 text-5xl sm:text-6xl lg:text-[64px]">
          One tool to run your 245D agency.
        </h1>

        <div className="flex flex-wrap items-center gap-x-8 gap-y-3 text-xs sm:text-sm text-[#6B6B6B]">
          <span>Built for</span>
          {TRUST_MARKS.map((mark) => (
            <span key={mark} className="font-semibold tracking-[-0.015em] text-[#111111]">
              {mark}
            </span>
          ))}
        </div>
      </section>

      {/* Main Notion Pricing Interactive Experience */}
      <section className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 pt-10">
        <NotionPricing />
      </section>

      {/* Questions & Answers */}
      <section className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 pt-24">
        <div className="max-w-3xl space-y-6">
          <h2 className="notion-h2 text-3xl sm:text-4xl">Questions &amp; answers</h2>
          <NotionFaq items={PRICING_FAQS} defaultOpen={0} />
        </div>
      </section>
    </div>
  );
}
