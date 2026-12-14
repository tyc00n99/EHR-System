import type { Metadata } from "next";
import Image from "next/image";
import { ArrowRight } from "lucide-react";
import Accordion from "@/components/arc/accordion/accordion";
import { OpenDemoButton } from "@/components/marketing/open-demo-button";
import { Reveal } from "@/components/marketing/reveal";

export const metadata: Metadata = {
  title: "Questions about EVVora for 245D agencies",
  description:
    "How EVV works, who signs service notes, how claims reach MN-ITS, how payroll hours prepare, and why your agency keeps ownership of every record.",
};

const EVV_QUESTIONS = [
  {
    title: "How does EVV work in EVVora?",
    content:
      "The caregiver clocks in and out on their phone. EVVora records GPS at both ends, checks it against the client’s address on file, and shapes the visit for the HHAeXchange aggregator once your connection is set up.",
  },
  {
    title: "Who signs the service note?",
    content:
      "The caregiver signs their own note and the client signs with Face ID or a private code only they know. The office cannot sign for either, and an unsigned note’s hours stay out of payroll and billing.",
  },
  {
    title: "What if a caregiver’s phone dies mid-visit?",
    content:
      "A supervisor — never the caregiver who worked the visit — enters the manual note with a written reason. It is flagged clearly in your review queue, and both the caregiver and client still sign it themselves.",
  },
  {
    title: "Is EVVora built specifically for Minnesota 245D?",
    content:
      "Yes. Clients are identified by PMI, units are 15 minutes, codes come directly from the DHS list, and the personnel file follows a Minnesota licensor’s 13-item checklist.",
  },
];

const CLAIMS_QUESTIONS = [
  {
    title: "How do claims reach MN‑ITS?",
    content:
      "Each signed note carries its claim line, checked against the county authorization. Send it through Waystar at $0.75 a clean claim line, or export and bill MN-ITS by hand at $0 extra charge.",
  },
  {
    title: "Does EVVora run payroll?",
    content:
      "It prepares payroll hours: regular and overtime totals by pay period, ready for Gusto, QuickBooks, or ADP. Notes that are not fully signed by both caregiver and client are held back.",
  },
  {
    title: "How long does EVVora setup take?",
    content:
      "Days, and implementation is $0. EVVora reads the referral packet and the county’s service agreement letter and fills in the forms for you to review and confirm.",
  },
  {
    title: "Who owns the agency’s data?",
    content:
      "You do. Sensitive identifiers are encrypted, access follows roles you set, every change is logged in the audit trail, and you can export every note as a PDF and every record as a spreadsheet anytime.",
  },
];

export default function QuestionsPage() {
  return (
    <div className="space-y-20 sm:space-y-24 pb-20 sm:pb-28">
      {/* Hero */}
      <section className="mx-auto max-w-6xl px-4 pt-6 sm:px-6 sm:pt-8">
        <div className="evvora-framed-hero rounded-[28px] p-6 sm:p-12 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          <div className="lg:col-span-7 space-y-5">
            <span className="inline-flex items-center rounded-full bg-[#FDF2EE] px-3 py-1 text-xs font-medium text-[#8F3F29]">
              Eight questions agencies ask before they switch
            </span>
            <h1 className="evvora-display text-4xl sm:text-5xl font-medium tracking-[-0.025em] text-[#1A1816] leading-[1.08]">
              Questions about EVVora for 245D agencies
            </h1>
            <p className="evvora-prose text-base sm:text-lg text-[#68625A] leading-relaxed">
              How EVV works, who can sign a note, how claims reach MN&#8209;ITS, and what happens to your agency data. Every answer is open right here.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <OpenDemoButton note="Questions page demo">
                Book a demo
                <ArrowRight className="size-4" aria-hidden="true" />
              </OpenDemoButton>
              <a
                href="#evvq"
                className="evvora-pressable inline-flex min-h-[2.75rem] items-center justify-center rounded-[11px] bg-white px-5 text-sm font-medium text-[#1A1816] shadow-[0_0_0_1px_rgba(24,22,21,0.09)] hover:bg-[#FAFAFA]"
              >
                Read the answers
              </a>
            </div>
          </div>

          <div className="lg:col-span-5 evvora-card overflow-hidden p-3 bg-[#F6F6F7]">
            <div className="overflow-hidden rounded-xl shadow-[0_0_0_1px_rgba(24,22,21,0.08)] bg-white">
              <Image
                src="/site/img/review.jpg"
                alt="EVVora's review queue listing the visits that need the office: unsigned, manual and returned notes"
                width={1600}
                height={800}
                className="h-auto w-full object-cover"
              />
            </div>
            <div className="flex items-center justify-between px-2 pt-3 pb-1 text-xs text-[#68625A]">
              <span className="font-medium text-[#1A1816]">Review queue</span>
              <span className="rounded bg-[#FCF6EC] px-2 py-0.5 font-medium text-[#9A5B13]">4 open &middot; Only visits that need you</span>
            </div>
          </div>
        </div>
      </section>

      {/* Group 1: EVV and signatures */}
      <section id="evvq" className="mx-auto max-w-6xl px-4 sm:px-6">
        <Reveal>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-4 space-y-3">
              <span className="evvora-eyebrow">Section 01</span>
              <h2 className="evvora-display text-3xl font-medium tracking-[-0.02em] text-[#1A1816]">
                EVV and signatures in EVVora
              </h2>
              <p className="text-sm text-[#68625A] leading-relaxed">
                Real verification rules built around DHS Chapter 245D expectations.
              </p>
            </div>
            <div className="lg:col-span-8">
              <Accordion items={EVV_QUESTIONS} defaultOpen={0} size="lg" />
            </div>
          </div>
        </Reveal>
      </section>

      {/* Group 2: Claims, payroll and setup */}
      <section className="mx-auto max-w-6xl px-4 sm:px-6">
        <Reveal>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-4 space-y-3">
              <span className="evvora-eyebrow">Section 02</span>
              <h2 className="evvora-display text-3xl font-medium tracking-[-0.02em] text-[#1A1816]">
                Claims, payroll and setup in EVVora
              </h2>
              <p className="text-sm text-[#68625A] leading-relaxed">
                Clean claims to MN&#8209;ITS and clean hours for payroll without re&#8209;keying.
              </p>
            </div>
            <div className="lg:col-span-8">
              <Accordion items={CLAIMS_QUESTIONS} defaultOpen={0} size="lg" />
            </div>
          </div>
        </Reveal>
      </section>

      {/* Real EVV & Notes Proof Pair */}
      <section className="mx-auto max-w-6xl px-4 sm:px-6">
        <Reveal>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="evvora-card overflow-hidden p-3 bg-[#F6F6F7] space-y-3">
              <div className="overflow-hidden rounded-xl shadow-[0_0_0_1px_rgba(24,22,21,0.08)] bg-white">
                <Image
                  src="/site/img/screen-evv.jpg"
                  alt="The EVV list in EVVora: each visit with its compliance status, submission status and due date"
                  width={1600}
                  height={1039}
                  className="h-auto w-full object-cover"
                />
              </div>
              <div className="px-2 pb-1 text-xs text-[#68625A]">
                <strong className="text-[#1A1816]">HHAeXchange queue:</strong> compliance status, aggregator ID, and due dates.
              </div>
            </div>
            <div className="evvora-card overflow-hidden p-3 bg-[#F6F6F7] space-y-3">
              <div className="overflow-hidden rounded-xl shadow-[0_0_0_1px_rgba(24,22,21,0.08)] bg-white">
                <Image
                  src="/site/img/notes.jpg"
                  alt="The notes list in EVVora with unsigned visits flagged"
                  width={1600}
                  height={800}
                  className="h-auto w-full object-cover"
                />
              </div>
              <div className="px-2 pb-1 text-xs text-[#68625A]">
                <strong className="text-[#1A1816]">Notes list:</strong> unsigned shifts stay visible and out of payroll until signed.
              </div>
            </div>
          </div>
        </Reveal>
      </section>

      {/* Data Ownership CTA */}
      <section className="mx-auto max-w-6xl px-4 sm:px-6">
        <Reveal>
          <div className="evvora-framed-hero rounded-[28px] p-6 sm:p-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="space-y-2.5 max-w-2xl">
              <span className="evvora-eyebrow">Your records stay yours</span>
              <h2 className="evvora-display text-2xl sm:text-3xl font-medium text-[#1A1816]">
                Ask us the eleventh question
              </h2>
              <p className="text-sm sm:text-base text-[#68625A] leading-relaxed">
                Export every note as a PDF and every record as a spreadsheet whenever you want them. Spend 30 minutes on a call with your own service codes — implementation is $0.
              </p>
            </div>
            <OpenDemoButton note="Questions page: ask us the eleventh question" className="shrink-0">
              Book a demo
              <ArrowRight className="size-4" aria-hidden="true" />
            </OpenDemoButton>
          </div>
        </Reveal>
      </section>
    </div>
  );
}
