import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Check } from "lucide-react";
import Accordion from "@/components/arc/accordion/accordion";
import { BillingStopwatchRace } from "@/components/marketing/billing-stopwatch-race";
import { WorkflowTour } from "@/components/marketing/workflow-tour";
import { ScreensGallery } from "@/components/marketing/screens-gallery";
import { PricingCalculator } from "@/components/marketing/pricing-calculator";
import { OpenDemoButton } from "@/components/marketing/open-demo-button";
import { Reveal } from "@/components/marketing/reveal";

const PROOF_ITEMS = [
  "Built for Minnesota Chapter 245D",
  "HHAeXchange v2 EVV",
  "MN‑ITS 837P claims",
  "$325/mo first 5 users",
  "$0 implementation",
] as const;

const PROBLEMS = [
  {
    num: "01",
    title: "Copy‑paste notes that fail a DHS audit",
    body: "When Tuesday’s note reads like Monday’s, a licensor sees cloned documentation, not care. One pattern can put months of billing at risk.",
  },
  {
    num: "02",
    title: "Weak sign‑ins and HHAeXchange gaps",
    body: "A shared phone, a missing client code, a visit that never reached the aggregator. Each one drags your EVV compliance toward the 80% wall.",
  },
  {
    num: "03",
    title: "Hand‑keying MN‑ITS eats every Friday",
    body: "Fifteen‑minute units, HCPCS codes, and modifiers typed one claim at a time — then typed again when a denial comes back.",
  },
] as const;

const HOME_FAQS = [
  {
    title: "How does the client signature work?",
    content:
      "At clock-out the caregiver hands over the phone. The client signs with Face ID on a passkey they enrolled themselves, or enters a private signing code only they know. The code rotates and nobody in the office can type it for them. Until the client signs, the shift stays out of payroll and out of billing.",
  },
  {
    title: "Does EVVora AI write things that didn’t happen?",
    content:
      "No. It only works from what the caregiver marked during the visit: supports given, outcomes worked on, medications recorded, and units worked. The caregiver reads the draft, edits it, and signs it. Missing details become blanks to fill, not guesses.",
  },
  {
    title: "What does the note audit tracker look for?",
    content:
      "Each draft is compared with the same client’s recent 14 days of notes. Lines that repeat earlier shifts are highlighted, and a note that is mostly copied is held before it can be submitted, so the caregiver describes the visit that actually happened.",
  },
  {
    title: "Do we still need to work in HHAeXchange?",
    content:
      "EVVora sends visits to the HHAeXchange aggregator through its v2 API at clock-out and shows your compliance against the 80% threshold. Rejections come back into your review queue with the reason, and you resend from there with the right reason code.",
  },
  {
    title: "How do claims reach MN‑ITS?",
    content:
      "Signed, verified shifts become 837P claim lines with the right HCPCS codes, modifiers, and 15-minute units. You review the batch and send it through our clearinghouse partner, Waystar, or export and bill MN-ITS by hand at $0 extra charge.",
  },
  {
    title: "How long does it take to get started?",
    content:
      "Days, and implementation is $0. Upload your DHS service agreements and referral packets and EVVora reads them to fill in clients and authorizations. Caregivers learn three things: clock in, write the note, hand the phone to the client.",
  },
];

export const metadata: Metadata = {
  title: { absolute: "EVVora: EVV, service notes & billing for Minnesota 245D agencies" },
};

export default function HomePage() {
  return (
    <div className="space-y-20 sm:space-y-28 pb-20 sm:pb-28">
      {/* Framed Editorial Hero (Arc UI framed surface + EVVora Option 1W) */}
      <section className="mx-auto max-w-6xl px-4 pt-6 sm:px-6 sm:pt-8">
        <div className="evvora-framed-hero rounded-[28px] px-5 py-12 sm:px-12 sm:py-16 lg:py-20 text-center">
          <div className="mx-auto max-w-3xl space-y-6">
            <div className="inline-flex flex-wrap items-center justify-center gap-2 rounded-full bg-white/95 px-3.5 py-1.5 text-xs font-medium text-[#46413C] shadow-[0_0_0_1px_rgba(24,22,21,0.08),0_2px_8px_rgba(24,22,21,0.04)]">
              <span className="size-2 shrink-0 rounded-full bg-[#2F6B4F]" aria-hidden="true" />
              <span className="font-mono text-[11px] font-semibold text-[#68625A] whitespace-nowrap">9:41 AM</span>
              <span>Clock&#8209;in verified, GPS matched at the client’s home</span>
            </div>

            <h1 className="evvora-display text-4xl sm:text-5xl lg:text-[56px] font-medium tracking-[-0.025em] text-[#1A1816] leading-[1.06]">
              You care for your clients.
              <br />
              <span className="text-[#8F3F29]">We handle EVV, notes &amp; billing.</span>
            </h1>

            <p className="evvora-prose mx-auto text-base sm:text-lg leading-[1.6] text-[#68625A]">
              EVVora is the record Minnesota 245D agencies run on. Visits are verified, service notes stay honest, and claims leave for MN&#8209;ITS in minutes instead of a weekend.
            </p>

            <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
              <OpenDemoButton note="Hero CTA" className="!px-5">
                See it in action
                <ArrowRight className="size-4" aria-hidden="true" />
              </OpenDemoButton>
              <a
                href="#billing-race"
                className="evvora-pressable inline-flex min-h-[2.75rem] items-center justify-center gap-2 rounded-[11px] bg-white px-5 text-sm font-medium text-[#1A1816] shadow-[0_0_0_1px_rgba(24,22,21,0.09),0_1px_3px_rgba(24,22,21,0.04)] hover:bg-[#FAFAFA]"
              >
                Watch MN&#8209;ITS vs. EVVora
              </a>
            </div>
          </div>

          <ul className="mx-auto mt-10 flex max-w-4xl flex-wrap items-center justify-center gap-x-6 gap-y-2.5 border-t border-[#ECEBE9]/80 pt-6 text-xs font-medium text-[#46413C]">
            {PROOF_ITEMS.map((item) => (
              <li key={item} className="inline-flex items-center gap-1.5">
                <Check className="size-3.5 text-[#B85A3F]" aria-hidden="true" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Centerpiece Sequential Proof: Full-Screen MN-ITS vs. EVVora Stopwatch Race */}
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <Reveal>
          <BillingStopwatchRace id="billing-race" />
        </Reveal>
      </div>

      {/* Problem Section */}
      <section id="problem" className="mx-auto max-w-6xl px-4 sm:px-6 space-y-8">
        <Reveal>
          <div className="space-y-2.5">
            <span className="evvora-eyebrow">The problem</span>
            <h2 className="evvora-display text-3xl sm:text-4xl font-medium tracking-[-0.02em] text-[#1A1816] leading-[1.12]">
              Good care, buried under paperwork that bites back.
            </h2>
            <p className="evvora-prose text-sm sm:text-base text-[#68625A]">
              Three things quietly cost 245D agencies their license reviews, their EVV compliance score, and their Fridays.
            </p>
          </div>
        </Reveal>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {PROBLEMS.map((p, idx) => (
            <Reveal key={p.num} delay={idx * 0.05}>
              <article className="evvora-card evvora-card-interactive h-full p-6 space-y-3">
                <span className="font-mono text-xs font-semibold text-[#8F3F29]">{p.num}</span>
                <h3 className="evvora-display text-xl font-medium text-[#1A1816] leading-[1.25]">{p.title}</h3>
                <p className="text-sm leading-relaxed text-[#68625A]">{p.body}</p>
              </article>
            </Reveal>
          ))}
        </div>
      </section>

      {/* 5-Step Interactive Arc UI Product Tour */}
      <section className="mx-auto max-w-6xl px-4 sm:px-6">
        <Reveal>
          <WorkflowTour />
        </Reveal>
      </section>

      {/* Real Software Screens */}
      <section className="mx-auto max-w-6xl px-4 sm:px-6">
        <Reveal>
          <ScreensGallery />
        </Reveal>
      </section>

      {/* Open Pricing Calculator */}
      <section className="mx-auto max-w-6xl px-4 sm:px-6 space-y-6">
        <Reveal>
          <div className="space-y-2">
            <span className="evvora-eyebrow">Pricing</span>
            <h2 className="evvora-display text-3xl sm:text-4xl font-medium tracking-[-0.02em] text-[#1A1816] leading-[1.12]">
              One price, out in the open.
            </h2>
          </div>
        </Reveal>
        <Reveal>
          <PricingCalculator />
        </Reveal>
      </section>

      {/* Core FAQ Accordion */}
      <section id="faq" className="mx-auto max-w-6xl px-4 sm:px-6">
        <Reveal>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
            <div className="lg:col-span-4 lg:sticky lg:top-24 space-y-3">
              <span className="evvora-eyebrow">FAQ</span>
              <h2 className="evvora-display text-3xl sm:text-4xl font-medium tracking-[-0.02em] text-[#1A1816] leading-[1.12]">
                The usual questions.
              </h2>
              <p className="text-sm leading-relaxed text-[#68625A]">
                Clear answers about client passkeys, 245D AI rules, HHAeXchange sync, and MN&#8209;ITS claims.
              </p>
              <Link
                href="/questions"
                className="inline-flex items-center gap-1.5 text-sm font-medium text-[#8F3F29] hover:text-[#1A1816]"
              >
                Read all questions
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </Link>
            </div>

            <div className="lg:col-span-8">
              <Accordion items={HOME_FAQS} defaultOpen={0} size="lg" />
            </div>
          </div>
        </Reveal>
      </section>

      {/* Final Framed CTA */}
      <section className="mx-auto max-w-6xl px-4 sm:px-6">
        <Reveal>
          <div className="evvora-framed-hero rounded-[28px] px-6 py-14 sm:px-12 sm:py-16 text-center space-y-6">
            <span className="evvora-eyebrow">From verified shifts to a submitted batch</span>
            <div className="evvora-display evvora-tnum text-5xl sm:text-6xl font-medium tracking-[-0.03em] text-[#1A1816]">
              &lt;&thinsp;5&nbsp;min
            </div>
            <p className="evvora-prose mx-auto text-base sm:text-lg text-[#68625A] leading-relaxed">
              That’s how long it takes to turn a pay period of verified 245D shifts into an MN&#8209;ITS claim batch. The rest of Friday is yours.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
              <OpenDemoButton note="Final CTA walkthrough">
                See it in action
                <ArrowRight className="size-4" aria-hidden="true" />
              </OpenDemoButton>
              <Link
                href="/login"
                className="evvora-pressable inline-flex min-h-[2.75rem] items-center justify-center rounded-[11px] bg-white px-5 text-sm font-medium text-[#1A1816] shadow-[0_0_0_1px_rgba(24,22,21,0.09)] hover:bg-[#FAFAFA]"
              >
                Staff sign in
              </Link>
            </div>
          </div>
        </Reveal>
      </section>
    </div>
  );
}
