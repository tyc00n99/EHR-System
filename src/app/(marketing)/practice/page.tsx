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
  "Sent via Waystar or exported at $0",
] as const;

export default function PracticePage() {
  return (
    <div className="bg-white pb-24 sm:pb-32 space-y-24">
      {/* Split Notion Practice Hero */}
      <section className="mx-auto max-w-6xl px-4 pt-12 sm:px-6 lg:px-8 sm:pt-16">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-7 space-y-5">
            <span className="inline-flex items-center rounded-full bg-[#F6F5F4] px-3.5 py-1 text-xs font-medium text-[#111111]">
              Claims via Waystar ($0.75/line) or free MN&#8209;ITS export ($0)
            </span>
            <h1 className="notion-h1 text-4xl sm:text-6xl">
              Billing, EVV and staff files for 245D agencies.
            </h1>
            <p className="notion-prose text-base sm:text-lg text-[#555555] leading-relaxed">
              Every signed note already carries its claim line. EVVora checks it against the county authorization and EVV rules before anything leaves your office.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <OpenDemoButton variant="primary" note="Practice page demo">
                See it in action
              </OpenDemoButton>
              <a href="#claims" className="notion-press notion-pill-secondary min-h-[2.75rem] px-5 text-sm">
                See the claim path
              </a>
            </div>
          </div>

          <div className="lg:col-span-5 rounded-[24px] bg-[#F6F5F4] p-6 space-y-4">
            <div className="flex items-center justify-between text-xs font-medium">
              <span className="text-[#6B6B6B]">Authorization usage</span>
              <span className="font-mono text-[#050505]">78% used</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-[#E6E5E3]">
              <div className="h-full w-[78%] rounded-full bg-[#050505]" />
            </div>
            <div className="notion-tnum font-mono text-sm font-semibold text-[#050505]">
              923 units left of 4,200 &middot; ends Feb 28
            </div>

            <div className="border-t border-[#E6E5E3] pt-4 space-y-2.5">
              <div className="flex items-center justify-between text-xs font-medium text-[#6B6B6B]">
                <span>Claim line &middot; Hal, Sept 30</span>
                <span className="font-mono text-[#2F6B4F]">4 of 4</span>
              </div>
              <ul className="space-y-2 text-xs text-[#111111]">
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
      </section>

      {/* Interactive MN-ITS vs. EVVora Stopwatch Race */}
      <div id="claims" className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 space-y-6">
        <Reveal>
          <div className="space-y-2">
            <h2 className="notion-h2 text-3xl sm:text-4xl">From note to MN&#8209;ITS in seconds.</h2>
            <p className="notion-prose text-base text-[#555555]">
              Compare hand-keying two lines in MN&#8209;ITS against submitting all twenty scrubbed claims inside EVVora.
            </p>
          </div>
          <div className="pt-4">
            <BillingStopwatchRace id="claims-race" />
          </div>
        </Reveal>
      </div>

      {/* Authorizations Screenshot */}
      <section className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <Reveal>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-5 space-y-4">
              <h2 className="notion-h2 text-3xl sm:text-4xl">
                Service codes checked before a claim is built.
              </h2>
              <p className="text-base leading-relaxed text-[#555555]">
                Transmit through Waystar into MN&#8209;ITS at $0.75 a clean line, or export and bill by hand for $0. Remittances come back onto each claim either way.
              </p>
              <ul className="space-y-2.5 pt-2 text-sm text-[#111111]">
                <li>&bull; Modifiers and 15‑minute unit caps validated per authorization</li>
                <li>&bull; Denials explained in plain words with the exact field to fix</li>
                <li>&bull; Visits sync to HHAeXchange automatically at clock-out</li>
              </ul>
              <div className="pt-2">
                <Link href="/pricing" className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#050505] hover:opacity-70">
                  <span>See what claims cost</span>
                  <ArrowRight className="size-3.5" aria-hidden="true" />
                </Link>
              </div>
            </div>

            <div className="lg:col-span-7 rounded-[24px] bg-[#F6F5F4] p-4 sm:p-6">
              <div className="overflow-hidden rounded-2xl border border-[#E6E5E3] bg-white">
                <Image
                  src="/site/img/screen-record.jpg"
                  alt="A client record in EVVora: four authorizations with units left and the percent used"
                  width={2000}
                  height={1083}
                  priority
                  className="h-auto w-full object-cover"
                />
              </div>
            </div>
          </div>
        </Reveal>
      </section>

      {/* DHS 13-item Personnel Checklist */}
      <section id="staff-files" className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <Reveal>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-7 order-2 lg:order-1 rounded-[24px] bg-[#F6F5F4] p-4 sm:p-6">
              <div className="overflow-hidden rounded-2xl border border-[#E6E5E3] bg-white">
                <Image
                  src="/site/noir-p3.png"
                  alt="A page of a Minnesota DHS notice of reinspection listing personnel records a licensor asks to see"
                  width={995}
                  height={790}
                  className="h-auto w-full object-cover"
                />
              </div>
            </div>

            <div className="lg:col-span-5 order-1 lg:order-2 space-y-4">
              <h2 className="notion-h2 text-3xl sm:text-4xl">Personnel files in the licensor’s order.</h2>
              <p className="text-base leading-relaxed text-[#555555]">
                The thirteen items on a Minnesota DHS licensor’s checklist, in the exact order they ask for them, with 12‑month renewal tracking.
              </p>
              <ul className="space-y-2.5 pt-2 text-sm text-[#111111]">
                <li>&bull; Caregiver orientation verified before first shift clock-in</li>
                <li>&bull; Training hours and trainer names logged per 245D rule</li>
                <li>&bull; NETStudy 2.0 background study tracked from submission to clearance</li>
              </ul>
            </div>
          </div>
        </Reveal>
      </section>

      {/* Payroll Ready */}
      <section id="payroll" className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <Reveal>
          <div className="rounded-[24px] bg-[#F6F5F4] p-8 sm:p-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="space-y-2 max-w-2xl">
              <h2 className="notion-h2 text-2xl sm:text-3xl">Hours ready for Gusto, QuickBooks, or ADP.</h2>
              <p className="text-base text-[#555555] leading-relaxed">
                Regular and overtime totals calculated cleanly by your pay period rules. Bring an 835 remittance you are stuck on and see where it lands. Implementation is $0.
              </p>
            </div>
            <OpenDemoButton variant="primary" note="Practice payroll & remittance walkthrough" className="shrink-0">
              Book a demo
            </OpenDemoButton>
          </div>
        </Reveal>
      </section>
    </div>
  );
}
