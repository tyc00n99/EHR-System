import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight, CheckCircle2, Lock } from "lucide-react";
import { OpenDemoButton } from "@/components/marketing/open-demo-button";
import { Reveal } from "@/components/marketing/reveal";

export const metadata: Metadata = {
  title: "Clinical records for 245D caregivers",
  description:
    "Service notes printed on one page, weekly MAR tracked one dose at a time, and private client signatures nobody else can type.",
};

const VISIT_STEPS = [
  "Clocked in with GPS at 8:02 AM",
  "Lisinopril 10 mg given at 8:00 AM",
  "Two outcomes answered from the CSSP",
  "Progress review drafted from visit facts",
  "Hal signs with his own code",
] as const;

export default function ClinicalPage() {
  return (
    <div className="space-y-20 sm:space-y-24 pb-20 sm:pb-28">
      {/* Hero */}
      <section className="mx-auto max-w-6xl px-4 pt-6 sm:px-6 sm:pt-8">
        <div className="evvora-framed-hero rounded-[28px] p-6 sm:p-12 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          <div className="lg:col-span-7 space-y-5">
            <span className="inline-flex items-center rounded-full bg-[#FDF2EE] px-3 py-1 text-xs font-medium text-[#8F3F29]">
              Every note prints on one page with both signatures
            </span>
            <h1 className="evvora-display text-4xl sm:text-5xl font-medium tracking-[-0.025em] text-[#1A1816] leading-[1.08]">
              Service notes and a MAR for 245D caregivers
            </h1>
            <p className="evvora-prose text-base sm:text-lg text-[#68625A] leading-relaxed">
              The caregiver writes the note during the visit, marks each dose on the MAR, and hands the phone to the client to sign with a code only they know.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <OpenDemoButton note="Clinical page demo">
                Book a demo
                <ArrowRight className="size-4" aria-hidden="true" />
              </OpenDemoButton>
              <a
                href="#mar"
                className="evvora-pressable inline-flex min-h-[2.75rem] items-center justify-center rounded-[11px] bg-white px-5 text-sm font-medium text-[#1A1816] shadow-[0_0_0_1px_rgba(24,22,21,0.09)] hover:bg-[#FAFAFA]"
              >
                See the MAR
              </a>
            </div>
          </div>

          {/* Visit with Hal Interactive-Style Status Card */}
          <div className="lg:col-span-5">
            <div className="evvora-card p-6 space-y-4">
              <div className="flex items-center justify-between border-b border-[#F2F1F0] pb-3">
                <div>
                  <div className="text-xs font-medium uppercase tracking-[0.06em] text-[#8C857D]">Visit with Hal, Sept 30</div>
                  <div className="font-mono text-sm font-semibold text-[#1A1816] mt-0.5">12:15 PM &middot; Client signed</div>
                </div>
                <span className="rounded-md bg-[#EBF4EF] px-2.5 py-1 font-mono text-xs font-semibold text-[#2F6B4F]">5 of 5</span>
              </div>

              <ul className="space-y-2.5 text-sm text-[#46413C]">
                {VISIT_STEPS.map((step) => (
                  <li key={step} className="flex items-start gap-2.5">
                    <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-[#2F6B4F]" aria-hidden="true" />
                    <span>{step}</span>
                  </li>
                ))}
              </ul>

              <div className="rounded-xl bg-[#FDF2EE] px-3.5 py-2.5 text-xs font-medium text-[#8F3F29]">
                Signed with his own code &mdash; never by office staff.
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Daily Note Before Caregiver Leaves */}
      <section className="mx-auto max-w-6xl px-4 sm:px-6">
        <Reveal>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-5 space-y-4">
              <span className="evvora-eyebrow">Service notes</span>
              <h2 className="evvora-display text-3xl sm:text-4xl font-medium tracking-[-0.02em] text-[#1A1816] leading-[1.12]">
                A note finished before the caregiver leaves
              </h2>
              <p className="text-sm sm:text-base leading-relaxed text-[#68625A]">
                Everything the licensor reads is gathered while the visit happens, so nobody rewrites it from memory at the end of the week.
              </p>
              <ul className="space-y-2.5 pt-2 text-sm text-[#46413C]">
                <li>&bull; Supports, outcomes, and daily activities picked directly from the client’s plan</li>
                <li>&bull; A draft progress review written only from what the caregiver marked</li>
                <li>&bull; Pay held automatically for any visit the caregiver or client has not signed</li>
              </ul>
              <div className="pt-2">
                <Link href="/practice" className="inline-flex items-center gap-1.5 text-sm font-medium text-[#8F3F29] hover:text-[#1A1816]">
                  See billing and EVV
                  <ArrowRight className="size-3.5" aria-hidden="true" />
                </Link>
              </div>
            </div>

            <div className="lg:col-span-7 evvora-card overflow-hidden p-3 sm:p-4 bg-[#F6F6F7]">
              <div className="overflow-hidden rounded-xl shadow-[0_0_0_1px_rgba(24,22,21,0.08)] bg-white">
                <Image
                  src="/site/img/screen-note.jpg"
                  alt="A daily service note open in EVVora's note viewer, with the narrative, outcomes and medications given"
                  width={1600}
                  height={1224}
                  className="h-auto w-full object-cover"
                />
              </div>
            </div>
          </div>
        </Reveal>
      </section>

      {/* Weekly MAR */}
      <section id="mar" className="mx-auto max-w-6xl px-4 sm:px-6">
        <Reveal>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-7 order-2 lg:order-1 evvora-card overflow-hidden p-3 sm:p-4 bg-[#F6F6F7]">
              <div className="overflow-hidden rounded-xl shadow-[0_0_0_1px_rgba(24,22,21,0.08)] bg-white">
                <Image
                  src="/site/img/screen-mar.jpg"
                  alt="The medication administration record: one row per medication and time, seven days of marks with initials"
                  width={1600}
                  height={908}
                  className="h-auto w-full object-cover"
                />
              </div>
            </div>

            <div className="lg:col-span-5 order-1 lg:order-2 space-y-4">
              <span className="evvora-eyebrow">Medication administration</span>
              <h2 className="evvora-display text-3xl sm:text-4xl font-medium tracking-[-0.02em] text-[#1A1816] leading-[1.12]">
                A MAR kept one week at a time
              </h2>
              <p className="text-sm sm:text-base leading-relaxed text-[#68625A]">
                Each scheduled dose is a cell. The caregiver marks it given, refused, held, or missed during the visit, and their initials go straight into the cell.
              </p>
              <ul className="space-y-2.5 pt-2 text-sm text-[#46413C]">
                <li>&bull; A dose not given requires a note of who was told and when</li>
                <li>&bull; Month&#8209;to&#8209;date shows doses given against doses due</li>
                <li>&bull; Changing a schedule never rewrites doses already recorded</li>
              </ul>
            </div>
          </div>
        </Reveal>
      </section>

      {/* Client Signing Rule */}
      <section id="signatures" className="mx-auto max-w-6xl px-4 sm:px-6">
        <Reveal>
          <div className="evvora-card p-6 sm:p-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="space-y-2.5 max-w-2xl">
              <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.06em] text-[#8F3F29]">
                <Lock className="size-3.5" aria-hidden="true" />
                <span>Private client verification</span>
              </div>
              <h2 className="evvora-display text-2xl sm:text-3xl font-medium text-[#1A1816]">
                Nobody signs for the client
              </h2>
              <p className="text-sm sm:text-base text-[#68625A] leading-relaxed">
                The client signs with a code only they know, or Face ID on their own phone. The office cannot type it in, so every signature on a note is the client’s own.
              </p>
            </div>
            <OpenDemoButton note="Clinical demo: watch a caregiver finish a note" className="shrink-0">
              Watch a caregiver finish a note
              <ArrowRight className="size-4" aria-hidden="true" />
            </OpenDemoButton>
          </div>
        </Reveal>
      </section>
    </div>
  );
}
