import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Check } from "lucide-react";
import { BillingStopwatchRace } from "@/components/marketing/billing-stopwatch-race";
import { WorkflowTour } from "@/components/marketing/workflow-tour";
import { HubDiagram } from "@/components/marketing/hub-diagram";
import { ScreensDeck } from "@/components/marketing/screens-deck";
import { NotionFaq } from "@/components/marketing/notion-faq";
import { OpenDemoButton } from "@/components/marketing/open-demo-button";
import { Reveal } from "@/components/marketing/reveal";

export const metadata: Metadata = {
  title: { absolute: "EVVora: EVV, service notes & billing for Minnesota 245D agencies" },
};

const ARCHITECTURE_PILLARS = [
  {
    title: "Know what happened on shift",
    body: "GPS clock-ins, Face ID client signatures, and MAR marks stay linked to every service note automatically.",
  },
  {
    title: "Do the documentation once",
    body: "Every signed daily note already carries its verified 15-minute units, HCPCS code, and modifiers.",
  },
  {
    title: "Reclaim your Fridays",
    body: "Stop re-keying lines one by one into MN‑ITS or scrambling before a Minnesota DHS licensor visit.",
  },
] as const;

const HOME_FAQS = [
  {
    title: "How does the client signature work?",
    content:
      "At clock-out the caregiver hands over the phone. The client signs with Face ID on a passkey they enrolled themselves, or enters a private code only they know. The code rotates and nobody in the office can type it for them. Until the client signs, the shift stays out of payroll and billing.",
  },
  {
    title: "Does EVVora AI write things that didn’t happen?",
    content:
      "No. It only works from what the caregiver marked during the visit: supports given, outcomes worked on, medications recorded, and units worked. Missing details stay blanks for the caregiver to fill — never guesses.",
  },
  {
    title: "What does the note audit tracker look for?",
    content:
      "Each draft is compared against the same client’s last 14 days of notes. Repeated sentences are highlighted, and a cloned note is held before submission so the caregiver describes the visit that actually happened.",
  },
  {
    title: "Do we still need to work in HHAeXchange?",
    content:
      "EVVora transmits verified visits to HHAeXchange via its v2 API at clock-out and tracks your score against the 80% mandate. Rejections land in your review queue with plain-language fixes and original clock times intact.",
  },
  {
    title: "How do claims reach MN‑ITS?",
    content:
      "Signed shifts become scrubbed 837P claim lines. Send them straight through Waystar at $0.75 a clean line, or export your batch and bill MN‑ITS by hand at $0 extra charge.",
  },
  {
    title: "How long does setup take and what does implementation cost?",
    content:
      "Days, and implementation is $0. Upload your DHS service agreements and referral packets and EVVora reads them to fill in clients and authorizations for you to confirm.",
  },
];

export default function HomePage() {
  return (
    <div className="bg-white pb-24 sm:pb-32">
      {/* 1. Centered Giant Hero (exact notion.com alignment & density) */}
      <section className="mx-auto max-w-6xl px-4 pt-12 sm:px-6 lg:px-8 sm:pt-16 text-center">
        <div className="mx-auto max-w-3xl space-y-5">
          <h1 className="notion-h1 text-5xl sm:text-6xl lg:text-[68px]">
            You care for your clients.
            <br />
            We handle EVV, notes &amp; billing.
          </h1>
          <p className="notion-prose mx-auto text-base sm:text-xl text-[#555555] leading-relaxed">
            EVVora is the shared workspace Minnesota 245D agencies run on — verified visits, honest notes, and MN&#8209;ITS batches in minutes.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <OpenDemoButton variant="primary" note="Hero CTA">
              See it in action
            </OpenDemoButton>
            <a
              href="#billing-race"
              className="notion-press notion-pill-secondary min-h-[2.75rem] px-5 text-sm"
            >
              Watch MN&#8209;ITS vs. EVVora
            </a>
          </div>
        </div>

        {/* 2. Hero Product Frame (Painterly Notion backdrop framing live MN-ITS vs. EVVora race) */}
        <div className="mt-12 sm:mt-14 text-left">
          <BillingStopwatchRace id="billing-race" framed />
        </div>
      </section>

      {/* 3. Interactive Storyboard + Borderless 3-Col Feature Trio */}
      <section className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 pt-24 sm:pt-32">
        <Reveal>
          <WorkflowTour />
        </Reveal>
      </section>

      {/* 4. Notion Architecture Section: "All your context, in one place." */}
      <section className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 pt-24 sm:pt-32 space-y-12">
        <Reveal>
          <div className="space-y-8">
            <h2 className="notion-h2 text-3xl sm:text-5xl">All your 245D records, in one place.</h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
              {ARCHITECTURE_PILLARS.map((item) => (
                <div key={item.title} className="space-y-1.5">
                  <h3 className="text-base font-semibold tracking-[-0.015em] text-[#050505]">{item.title}</h3>
                  <p className="text-sm leading-[1.55] text-[#555555]">{item.body}</p>
                </div>
              ))}
            </div>
          </div>
        </Reveal>

        <Reveal>
          <HubDiagram />
        </Reveal>
      </section>

      {/* 5. Horizontal Software Showcase Carousel: "The real product, not a mockup." */}
      <section className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 pt-24 sm:pt-32">
        <Reveal>
          <ScreensDeck />
        </Reveal>
      </section>

      {/* 6. Open Pricing Preview (Notion 2-card split leading to /pricing) */}
      <section className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 pt-24 sm:pt-32 space-y-8">
        <Reveal>
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div className="space-y-2">
              <h2 className="notion-h2 text-3xl sm:text-5xl">One price, out in the open.</h2>
              <p className="notion-prose text-base text-[#555555]">
                Every clinical, EVV, and personnel module included. Implementation is $0.
              </p>
            </div>
            <Link
              href="/pricing"
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#050505] hover:opacity-70"
            >
              <span>Open pricing calculator &amp; plan matrix</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </Link>
          </div>
        </Reveal>

        <Reveal>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="rounded-[24px] border border-[#E6E5E3] bg-white p-7 sm:p-8 flex flex-col justify-between gap-6">
              <div className="space-y-3">
                <div className="text-sm font-semibold text-[#050505]">Agency subscription</div>
                <div className="notion-tnum flex items-baseline gap-2">
                  <span className="text-4xl font-bold tracking-[-0.03em] text-[#050505]">$325</span>
                  <span className="text-sm text-[#6B6B6B]">/ month for your first 5 users</span>
                </div>
                <p className="text-sm text-[#555555] leading-relaxed">
                  Add users for $65/month each. Count staff or clients — whichever suits your agency best.
                </p>
                <ul className="space-y-2 pt-2 text-sm text-[#111111]">
                  <li className="flex items-center gap-2">
                    <Check className="size-4 shrink-0 text-[#050505]" strokeWidth={2.2} aria-hidden="true" />
                    <span>EVV, service notes, MAR, staff files, and payroll hours</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <Check className="size-4 shrink-0 text-[#050505]" strokeWidth={2.2} aria-hidden="true" />
                    <span>$0 implementation &amp; DHS agreement reader</span>
                  </li>
                </ul>
              </div>
              <Link
                href="/pricing"
                className="notion-press notion-pill-secondary h-10 w-full text-sm"
              >
                Estimate your agency total
              </Link>
            </div>

            <div className="rounded-[24px] bg-[#F6F5F4] p-7 sm:p-8 flex flex-col justify-between gap-6">
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-[#050505]">MN&#8209;ITS 837P clearinghouse</span>
                  <span className="rounded-full bg-[#050505] px-2.5 py-0.5 text-[11px] font-medium text-white">
                    Optional
                  </span>
                </div>
                <div className="notion-tnum flex items-baseline gap-2">
                  <span className="text-4xl font-bold tracking-[-0.03em] text-[#050505]">$0.75</span>
                  <span className="text-sm text-[#555555]">/ clean claim line via Waystar</span>
                </div>
                <p className="text-sm text-[#555555] leading-relaxed">
                  Send scrubbed batches straight to MN&#8209;ITS in two clicks with automatic remittances, or export files and bill by hand for $0.
                </p>
                <ul className="space-y-2 pt-2 text-sm text-[#111111]">
                  <li className="flex items-center gap-2">
                    <Check className="size-4 shrink-0 text-[#050505]" strokeWidth={2.2} aria-hidden="true" />
                    <span>No per-claim charge if you export &amp; bill manually</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <Check className="size-4 shrink-0 text-[#050505]" strokeWidth={2.2} aria-hidden="true" />
                    <span>Unsigned or unverified shifts automatically held back</span>
                  </li>
                </ul>
              </div>
              <OpenDemoButton variant="primary" note="Home pricing CTA" className="w-full !h-10 !min-h-10 !text-sm">
                See EVVora in action
              </OpenDemoButton>
            </div>
          </div>
        </Reveal>
      </section>

      {/* 7. Notion Hairline FAQ Section */}
      <section id="faq" className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 pt-24 sm:pt-32">
        <Reveal>
          <div className="max-w-3xl space-y-6">
            <h2 className="notion-h2 text-3xl sm:text-4xl">Questions &amp; answers</h2>
            <NotionFaq items={HOME_FAQS} defaultOpen={0} />
            <p className="text-sm text-[#555555]">
              Have more questions?{" "}
              <Link href="/questions" className="underline underline-offset-4 text-[#050505] hover:opacity-70">
                Read all eight agency answers here.
              </Link>
            </p>
          </div>
        </Reveal>
      </section>

      {/* 8. Bottom Centered Notion Conversion Band */}
      <section className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8 pt-24 sm:pt-32 text-center space-y-5">
        <Reveal>
          <h2 className="notion-h1 text-4xl sm:text-6xl">
            Run your 245D agency on one record.
          </h2>
          <p className="notion-prose mx-auto mt-3 text-base sm:text-lg text-[#555555]">
            Turn verified shifts into an MN&#8209;ITS batch in under five minutes. The rest of Friday is yours.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-6">
            <OpenDemoButton variant="primary" note="Bottom CTA">
              See it in action
            </OpenDemoButton>
            <OpenDemoButton variant="secondary" note="Bottom request demo">
              Request a demo
            </OpenDemoButton>
          </div>
        </Reveal>
      </section>
    </div>
  );
}
