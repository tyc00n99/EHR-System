import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight, CheckCircle2 } from "lucide-react";
import { BillingStopwatchRace } from "@/components/marketing/billing-stopwatch-race";
import { OpenDemoButton } from "@/components/marketing/open-demo-button";
import { Reveal } from "@/components/marketing/reveal";

export const metadata: Metadata = {
  title: "Billing, EVV & staff files for 245D agencies",
  description:
    "Every signed note already carries its MN-ITS 837P claim line, HHAeXchange syncs at clock-out, and staff files follow a Minnesota DHS licensor checklist.",
};

const CLAIM_CHECKS = [
  "Note signed by caregiver and client",
  "17 units, inside the authorization",
  "EVV verified at clock-in and clock-out",
  "Sent to Waystar for MN-ITS (or exported at $0)",
] as const;

export default function PracticePage() {
  return (
    <div className="space-y-20 sm:space-y-24 pb-20 sm:pb-28">
      {/* Hero */}
      <section className="mx-auto max-w-6xl px-4 pt-6 sm:px-6 sm:pt-8">
        <div className="evvora-framed-hero rounded-[28px] p-6 sm:p-12 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          <div className="lg:col-span-7 space-y-5">
            <span className="inline-flex items-center rounded-full bg-[#FDF2EE] px-3 py-1 text-xs font-medium text-[#8F3F29]">
              Claims through Waystar for $0.75 a clean claim line
            </span>
            <h1 className="evvora-display text-4xl sm:text-5xl font-medium tracking-[-0.025em] text-[#1A1816] leading-[1.08]">
              Billing, EVV and staff files for 245D agencies
            </h1>
            <p className="evvora-prose text-base sm:text-lg text-[#68625A] leading-relaxed">
              Every signed note already carries its claim line. EVVora checks it against the county authorization and EVV rules before anything leaves your office.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <OpenDemoButton note="Practice page demo">
                Book a demo
                <ArrowRight className="size-4" aria-hidden="true" />
              </OpenDemoButton>
              <a
                href="#claims"
                className="evvora-pressable inline-flex min-h-[2.75rem] items-center justify-center rounded-[11px] bg-white px-5 text-sm font-medium text-[#1A1816] shadow-[0_0_0_1px_rgba(24,22,21,0.09)] hover:bg-[#FAFAFA]"
              >
                See the claim path
              </a>
            </div>
          </div>

          <div className="lg:col-span-5">
            <div className="evvora-card p-6 space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-[0.06em] text-[#8C857D]">Authorization</span>
                <span className="font-mono text-xs font-medium text-[#8F3F29]">78% used</span>
              </div>
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#F6F6F7]">
                <div className="h-full w-[78%] rounded-full bg-[#B85A3F]" />
              </div>
              <div className="evvora-tnum font-mono text-sm font-semibold text-[#1A1816]">
                923 units left of 4,200 &middot; ending Feb 28
              </div>

              <div className="border-t border-[#F2F1F0] pt-4 space-y-2.5">
                <div className="flex items-center justify-between text-xs font-medium text-[#68625A]">
                  <span>Claim line for Hal, Sept 30</span>
                  <span className="font-mono text-[#2F6B4F]">4 of 4</span>
                </div>
                <ul className="space-y-2 text-xs text-[#46413C]">
                  {CLAIM_CHECKS.map((item) => (
                    <li key={item} className="flex items-start gap-2">
                      <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-[#2F6B4F]" aria-hidden="true" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Live Stopwatch Race */}
      <div id="claims" className="mx-auto max-w-6xl px-4 sm:px-6">
        <Reveal>
          <BillingStopwatchRace id="claims-race" />
        </Reveal>
      </div>

      {/* Claim Path & Record Screenshot */}
      <section className="mx-auto max-w-6xl px-4 sm:px-6">
        <Reveal>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-5 space-y-4">
              <span className="evvora-eyebrow">Authorizations &amp; claims</span>
              <h2 className="evvora-display text-3xl sm:text-4xl font-medium tracking-[-0.02em] text-[#1A1816] leading-[1.12]">
                The claim path from note to MN&#8209;ITS
              </h2>
              <p className="text-sm sm:text-base leading-relaxed text-[#68625A]">
                Send claims through Waystar into MN&#8209;ITS at $0.75 a clean line, or export them and bill by hand at no charge. Remittances come back onto each claim either way.
              </p>
              <ul className="space-y-2.5 pt-2 text-sm text-[#46413C]">
                <li>&bull; Service code, modifiers, and units checked before the claim is built</li>
                <li>&bull; Denials explained in plain words, pointing straight to the field to fix</li>
                <li>&bull; Visits transmit to the HHAeXchange aggregator once connected</li>
              </ul>
              <div className="pt-2">
                <Link href="/pricing" className="inline-flex items-center gap-1.5 text-sm font-medium text-[#8F3F29] hover:text-[#1A1816]">
                  See what claims cost
                  <ArrowRight className="size-3.5" aria-hidden="true" />
                </Link>
              </div>
            </div>

            <div className="lg:col-span-7 evvora-card overflow-hidden p-3 sm:p-4 bg-[#F6F6F7]">
              <div className="overflow-hidden rounded-xl shadow-[0_0_0_1px_rgba(24,22,21,0.08)] bg-white">
                <Image
                  src="/site/img/screen-record.jpg"
                  alt="A client record in EVVora: four authorizations with units left and the percent used"
                  width={2000}
                  height={1083}
                  className="h-auto w-full object-cover"
                />
              </div>
            </div>
          </div>
        </Reveal>
      </section>

      {/* Personnel Checklist (Licensor Order) */}
      <section id="staff-files" className="mx-auto max-w-6xl px-4 sm:px-6">
        <Reveal>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-7 order-2 lg:order-1 evvora-card overflow-hidden p-3 sm:p-4 bg-[#F6F6F7]">
              <div className="overflow-hidden rounded-xl shadow-[0_0_0_1px_rgba(24,22,21,0.08)] bg-white">
                <Image
                  src="/site/noir-p3.png"
                  alt="A page of a Minnesota DHS notice of reinspection listing the personnel records a licensor asks to see"
                  width={995}
                  height={790}
                  className="h-auto w-full object-cover"
                />
              </div>
            </div>

            <div className="lg:col-span-5 order-1 lg:order-2 space-y-4">
              <span className="evvora-eyebrow">245D compliance</span>
              <h2 className="evvora-display text-3xl sm:text-4xl font-medium tracking-[-0.02em] text-[#1A1816] leading-[1.12]">
                Personnel files in the licensor’s order
              </h2>
              <p className="text-sm sm:text-base leading-relaxed text-[#68625A]">
                The thirteen items on a Minnesota DHS licensor’s checklist, in the exact order they ask for them, each with its supporting document attached. Renewals show on a 12‑month calendar.
              </p>
              <ul className="space-y-2.5 pt-2 text-sm text-[#46413C]">
                <li>&bull; A caregiver must be assigned and oriented before clocking in</li>
                <li>&bull; Training records name the trainer and hours</li>
                <li>&bull; NETStudy 2.0 background study tracked from submission to clearance</li>
              </ul>
            </div>
          </div>
        </Reveal>
      </section>

      {/* Payroll Ready */}
      <section className="mx-auto max-w-6xl px-4 sm:px-6">
        <Reveal>
          <div className="evvora-framed-hero rounded-[28px] p-6 sm:p-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="space-y-2.5 max-w-2xl">
              <span className="evvora-eyebrow">Hours ready for payroll</span>
              <h2 className="evvora-display text-2xl sm:text-3xl font-medium text-[#1A1816]">
                See a pay period in EVVora
              </h2>
              <p className="text-sm sm:text-base text-[#68625A] leading-relaxed">
                Regular and overtime hours added up by your pay period and overtime rules — ready for Gusto, QuickBooks, or ADP. Bring an 835 remittance you are stuck on and we will show where it lands. Implementation is $0.
              </p>
            </div>
            <OpenDemoButton note="Practice payroll & remittance walkthrough" className="shrink-0">
              Book a demo
              <ArrowRight className="size-4" aria-hidden="true" />
            </OpenDemoButton>
          </div>
        </Reveal>
      </section>
    </div>
  );
}
