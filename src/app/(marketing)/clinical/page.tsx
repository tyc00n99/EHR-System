import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight, CheckCircle2 } from "lucide-react";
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
    <div className="bg-white pb-24 sm:pb-32 space-y-24">
      {/* Notion Split Editorial Hero */}
      <section className="mx-auto max-w-6xl px-4 pt-12 sm:px-6 lg:px-8 sm:pt-16">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-7 space-y-5">
            <span className="inline-flex items-center rounded-full bg-[#F6F5F4] px-3.5 py-1 text-xs font-medium text-[#111111]">
              Every note prints on one page with both signatures
            </span>
            <h1 className="notion-h1 text-4xl sm:text-6xl">
              Service notes and a MAR for 245D caregivers.
            </h1>
            <p className="notion-prose text-base sm:text-lg text-[#555555] leading-relaxed">
              The caregiver writes the note during the visit, marks each scheduled dose, and hands the phone to the client to sign with Face ID or a code only they know.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <OpenDemoButton variant="primary" note="Clinical page demo">
                See it in action
              </OpenDemoButton>
              <a href="#mar" className="notion-press notion-pill-secondary min-h-[2.75rem] px-5 text-sm">
                See the MAR
              </a>
            </div>
          </div>

          <div className="lg:col-span-5 rounded-[24px] bg-[#F6F5F4] p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-[#E6E5E3] pb-3.5">
              <div>
                <div className="text-xs font-medium text-[#6B6B6B]">Visit with Hal &middot; Sept 30</div>
                <div className="font-mono text-sm font-semibold text-[#050505] mt-0.5">12:15 PM &middot; Signed</div>
              </div>
              <span className="rounded-full bg-[#050505] px-3 py-1 font-mono text-xs font-medium text-white">5 of 5</span>
            </div>

            <ul className="space-y-2.5 text-sm text-[#111111]">
              {VISIT_STEPS.map((step) => (
                <li key={step} className="flex items-start gap-2.5">
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-[#2F6B4F]" aria-hidden="true" />
                  <span>{step}</span>
                </li>
              ))}
            </ul>

            <div className="rounded-xl border border-[#E6E5E3] bg-white px-4 py-3 text-xs text-[#555555]">
              Signed with his own private code &mdash; never typed by office staff.
            </div>
          </div>
        </div>
      </section>

      {/* Daily Service Note */}
      <section className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <Reveal>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-5 space-y-4">
              <h2 className="notion-h2 text-3xl sm:text-4xl">
                A note finished before the caregiver leaves.
              </h2>
              <p className="text-base leading-relaxed text-[#555555]">
                Everything the licensor reads is gathered while the visit happens, so nobody rewrites documentation from memory at the end of the week.
              </p>
              <ul className="space-y-2.5 pt-2 text-sm text-[#111111]">
                <li>&bull; Supports, outcomes, and activities picked from the client’s plan</li>
                <li>&bull; Objective draft built strictly from marked shift facts</li>
                <li>&bull; Pay held automatically until both caregiver and client sign</li>
              </ul>
              <div className="pt-2">
                <Link href="/practice" className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#050505] hover:opacity-70">
                  <span>See billing and EVV</span>
                  <ArrowRight className="size-3.5" aria-hidden="true" />
                </Link>
              </div>
            </div>

            <div className="lg:col-span-7 rounded-[24px] bg-[#F6F5F4] p-4 sm:p-6">
              <div className="overflow-hidden rounded-2xl border border-[#E6E5E3] bg-white">
                <Image
                  src="/site/img/screen-note.jpg"
                  alt="A daily service note open in EVVora's note viewer, with narrative, outcomes and medications given"
                  width={1600}
                  height={1224}
                  priority
                  className="h-auto w-full object-cover"
                />
              </div>
            </div>
          </div>
        </Reveal>
      </section>

      {/* Weekly MAR */}
      <section id="mar" className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <Reveal>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-7 order-2 lg:order-1 rounded-[24px] bg-[#F6F5F4] p-4 sm:p-6">
              <div className="overflow-hidden rounded-2xl border border-[#E6E5E3] bg-white">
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
              <h2 className="notion-h2 text-3xl sm:text-4xl">A MAR kept one week at a time.</h2>
              <p className="text-base leading-relaxed text-[#555555]">
                Each scheduled dose is a cell. Caregivers mark given, refused, held, or missed during the visit with initials stamped in.
              </p>
              <ul className="space-y-2.5 pt-2 text-sm text-[#111111]">
                <li>&bull; Missed or refused doses capture who was notified and when</li>
                <li>&bull; Month&#8209;to&#8209;date shows doses given against scheduled doses due</li>
                <li>&bull; Changing a schedule never rewrites past administered history</li>
              </ul>
            </div>
          </div>
        </Reveal>
      </section>

      {/* Client Signing Rule CTA */}
      <section id="signatures" className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <Reveal>
          <div className="rounded-[24px] bg-[#F6F5F4] p-8 sm:p-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="space-y-2 max-w-2xl">
              <h2 className="notion-h2 text-2xl sm:text-3xl">Nobody signs for the client.</h2>
              <p className="text-base text-[#555555] leading-relaxed">
                Clients verify visits with Face ID on an enrolled passkey or a private code only they know — never an office bypass.
              </p>
            </div>
            <OpenDemoButton variant="primary" note="Clinical: watch a caregiver finish a note" className="shrink-0">
              Watch a caregiver finish a note
            </OpenDemoButton>
          </div>
        </Reveal>
      </section>
    </div>
  );
}
