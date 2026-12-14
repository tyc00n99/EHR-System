import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { PricingCalculator } from "@/components/marketing/pricing-calculator";
import { OpenDemoButton } from "@/components/marketing/open-demo-button";
import { Reveal } from "@/components/marketing/reveal";

export const metadata: Metadata = {
  title: "Pricing for 245D agency software",
  description:
    "$325 a month covers your first five users, $65 each additional user, and $0 implementation. Claims through Waystar are optional.",
};

const TIER_EXAMPLES = [
  { label: "Five users", price: "$325", sub: "Base monthly minimum" },
  { label: "Twelve users", price: "$780", sub: "$325 + (7 × $65)" },
  { label: "Twenty-five users", price: "$1,625", sub: "$325 + (20 × $65)" },
  { label: "Billing by hand", price: "$0", sub: "CSV & 837P export included" },
] as const;

export default function PricingPage() {
  return (
    <div className="space-y-20 sm:space-y-24 pb-20 sm:pb-28">
      {/* Hero */}
      <section className="mx-auto max-w-6xl px-4 pt-6 sm:px-6 sm:pt-8">
        <div className="evvora-framed-hero rounded-[28px] px-6 py-12 sm:px-12 sm:py-16 text-center space-y-5">
          <span className="inline-flex items-center rounded-full bg-[#FDF2EE] px-3.5 py-1 text-xs font-medium text-[#8F3F29]">
            $325 a month includes your first five users
          </span>
          <h1 className="evvora-display mx-auto max-w-3xl text-4xl sm:text-5xl font-medium tracking-[-0.025em] text-[#1A1816] leading-[1.08]">
            Pricing for 245D agency software
          </h1>
          <p className="evvora-prose mx-auto text-base sm:text-lg text-[#68625A] leading-relaxed">
            One subscription with everything in it. You choose whether a user means a staff member or a client, and claims through Waystar are optional.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <OpenDemoButton note="Pricing page demo">
              Book a demo
              <ArrowRight className="size-4" aria-hidden="true" />
            </OpenDemoButton>
            <a
              href="#examples"
              className="evvora-pressable inline-flex min-h-[2.75rem] items-center justify-center rounded-[11px] bg-white px-5 text-sm font-medium text-[#1A1816] shadow-[0_0_0_1px_rgba(24,22,21,0.09)] hover:bg-[#FAFAFA]"
            >
              Work out an example
            </a>
          </div>
        </div>
      </section>

      {/* Interactive Calculator */}
      <section className="mx-auto max-w-6xl px-4 sm:px-6">
        <Reveal>
          <PricingCalculator />
        </Reveal>
      </section>

      {/* Worked Agency Size Comparison & Sample $1,005 Invoice */}
      <section id="examples" className="mx-auto max-w-6xl px-4 sm:px-6 space-y-8">
        <Reveal>
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div className="space-y-2">
              <span className="evvora-eyebrow">Quick reference</span>
              <h2 className="evvora-display text-3xl sm:text-4xl font-medium tracking-[-0.02em] text-[#1A1816]">
                Common monthly totals
              </h2>
            </div>
            <Link href="/questions" className="inline-flex items-center gap-1.5 text-sm font-medium text-[#8F3F29] hover:text-[#1A1816]">
              Read common questions
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </Link>
          </div>
        </Reveal>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {TIER_EXAMPLES.map((tier, idx) => (
            <Reveal key={tier.label} delay={idx * 0.04}>
              <div className="evvora-card h-full p-5 space-y-2">
                <div className="text-xs font-medium text-[#68625A]">{tier.label}</div>
                <div className="evvora-display evvora-tnum text-3xl font-medium text-[#1A1816]">{tier.price}</div>
                <div className="font-mono text-xs text-[#8C857D]">{tier.sub}</div>
              </div>
            </Reveal>
          ))}
        </div>

        <Reveal>
          <div className="evvora-card p-6 sm:p-8 grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
            <div className="lg:col-span-6 space-y-3">
              <span className="evvora-eyebrow">Worked invoice &middot; 12 users</span>
              <h3 className="evvora-display text-2xl sm:text-3xl font-medium text-[#1A1816]">
                Example invoice: <span className="evvora-tnum font-mono">$1,005</span>
              </h3>
              <p className="text-sm text-[#68625A] leading-relaxed">
                Claim charges follow only the clean claim lines you actually transmit through Waystar. Billing MN&#8209;ITS yourself via export stays $0.
              </p>
            </div>
            <div className="lg:col-span-6 rounded-2xl bg-[#F6F6F7] p-5 evvora-tnum font-mono text-xs sm:text-sm space-y-2.5 text-[#46413C]">
              <div className="flex justify-between">
                <span>Base with five users</span>
                <span className="font-semibold text-[#1A1816]">$325</span>
              </div>
              <div className="flex justify-between">
                <span>Seven more users at $65</span>
                <span className="font-semibold text-[#1A1816]">$455</span>
              </div>
              <div className="flex justify-between">
                <span>300 clean claim lines at $0.75</span>
                <span className="font-semibold text-[#1A1816]">$225</span>
              </div>
              <div className="flex justify-between text-[#2F6B4F] border-t border-[#ECEBE9] pt-2.5">
                <span>Implementation</span>
                <span className="font-semibold">$0</span>
              </div>
            </div>
          </div>
        </Reveal>
      </section>

      {/* $0 Implementation CTA */}
      <section className="mx-auto max-w-6xl px-4 sm:px-6">
        <Reveal>
          <div className="evvora-framed-hero rounded-[28px] p-6 sm:p-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="space-y-2.5 max-w-2xl">
              <span className="evvora-eyebrow">Implementation is $0</span>
              <h2 className="evvora-display text-2xl sm:text-3xl font-medium text-[#1A1816]">
                Get a price for your agency
              </h2>
              <p className="text-sm sm:text-base text-[#68625A] leading-relaxed">
                EVVora reads the referral packet and the county’s service agreement letter, and you confirm what it filled in. Tell us how many staff and clients you serve and we will map the month on a call.
              </p>
            </div>
            <OpenDemoButton note="Pricing custom quote call" className="shrink-0">
              Book a demo
              <ArrowRight className="size-4" aria-hidden="true" />
            </OpenDemoButton>
          </div>
        </Reveal>
      </section>
    </div>
  );
}
