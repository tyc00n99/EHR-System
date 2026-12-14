import type { Metadata } from "next";
import Image from "next/image";
import { NotionFaq } from "@/components/marketing/notion-faq";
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
      "The caregiver clocks in and out on their phone. EVVora records GPS at both ends, matches it against the client’s address on file, and formats the visit for the HHAeXchange aggregator automatically.",
  },
  {
    title: "Who signs the service note?",
    content:
      "The caregiver signs their own note and the client signs with Face ID or a private code only they know. Office staff cannot type it for either person, and unsigned visits stay out of payroll and billing.",
  },
  {
    title: "What if a caregiver’s phone dies mid-visit?",
    content:
      "A supervisor — never the caregiver who worked the shift — enters the manual correction with a written reason. It stays flagged in your review queue until both people sign.",
  },
  {
    title: "Is EVVora built specifically for Minnesota 245D?",
    content:
      "Yes. Clients carry PMI identifiers, units bill in 15-minute increments, codes track DHS Chapter 245D services, and staff files follow a Minnesota licensor’s 13-item checklist.",
  },
];

const CLAIMS_QUESTIONS = [
  {
    title: "How do claims reach MN‑ITS?",
    content:
      "Each signed note carries its claim line, checked against the county authorization. Send it through Waystar at $0.75 a clean claim line, or export and bill MN‑ITS by hand at $0 extra charge.",
  },
  {
    title: "Does EVVora run payroll?",
    content:
      "It prepares payroll hours — regular and overtime totals by pay period — ready for Gusto, QuickBooks, or ADP. Notes missing either signature are held back.",
  },
  {
    title: "How long does EVVora setup take?",
    content:
      "Days, and implementation is $0. Upload your referral packet and county service agreement letters and EVVora pre-fills the records for you to confirm.",
  },
  {
    title: "Who owns the agency’s data?",
    content:
      "You do. Identifiers are encrypted, access follows roles you configure, every change carries an audit log, and you can export every note as a PDF and every record as a spreadsheet anytime.",
  },
];

export default function QuestionsPage() {
  return (
    <div className="bg-white pb-24 sm:pb-32 space-y-24">
      {/* Notion Header + Review Queue Frame */}
      <section className="mx-auto max-w-6xl px-4 pt-12 sm:px-6 lg:px-8 sm:pt-16">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-7 space-y-5">
            <span className="inline-flex items-center rounded-full bg-[#F6F5F4] px-3.5 py-1 text-xs font-medium text-[#111111]">
              Eight questions agencies ask before they switch
            </span>
            <h1 className="notion-h1 text-4xl sm:text-6xl">
              Questions about EVVora for 245D agencies.
            </h1>
            <p className="notion-prose text-base sm:text-lg text-[#555555] leading-relaxed">
              How EVV works, who can sign a note, how claims reach MN&#8209;ITS, and what happens to your agency data. Every answer is open right here.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <OpenDemoButton variant="primary" note="Questions page demo">
                See it in action
              </OpenDemoButton>
              <a href="#evvq" className="notion-press notion-pill-secondary min-h-[2.75rem] px-5 text-sm">
                Read the answers
              </a>
            </div>
          </div>

          <div className="lg:col-span-5 rounded-[24px] bg-[#F6F5F4] p-4 space-y-3">
            <div className="overflow-hidden rounded-2xl border border-[#E6E5E3] bg-white">
              <Image
                src="/site/img/review.jpg"
                alt="EVVora's review queue listing visits needing the office: unsigned, manual and returned notes"
                width={1600}
                height={800}
                priority
                className="h-auto w-full object-cover"
              />
            </div>
            <div className="flex items-center justify-between px-2 text-xs text-[#555555]">
              <span className="font-semibold text-[#050505]">Review queue</span>
              <span className="rounded-full bg-white px-2.5 py-0.5 font-medium text-[#111111] border border-[#E6E5E3]">
                4 open &middot; Only what needs you
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Group 1: EVV & Signatures */}
      <section id="evvq" className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <Reveal>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-4 space-y-2">
              <h2 className="notion-h2 text-2xl sm:text-3xl">EVV and signatures</h2>
              <p className="text-sm text-[#555555] leading-relaxed">
                Verification rules designed around Minnesota DHS Chapter 245D expectations.
              </p>
            </div>
            <div className="lg:col-span-8">
              <NotionFaq items={EVV_QUESTIONS} defaultOpen={0} />
            </div>
          </div>
        </Reveal>
      </section>

      {/* Group 2: Claims, Payroll & Data */}
      <section className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <Reveal>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-4 space-y-2">
              <h2 className="notion-h2 text-2xl sm:text-3xl">Claims, payroll and setup</h2>
              <p className="text-sm text-[#555555] leading-relaxed">
                Scrubbed 837P batches and verified payroll totals without re&#8209;keying.
              </p>
            </div>
            <div className="lg:col-span-8">
              <NotionFaq items={CLAIMS_QUESTIONS} defaultOpen={0} />
            </div>
          </div>
        </Reveal>
      </section>

      {/* Real Proof Screens */}
      <section className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <Reveal>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="rounded-[24px] bg-[#F6F5F4] p-4 space-y-3">
              <div className="overflow-hidden rounded-2xl border border-[#E6E5E3] bg-white">
                <Image
                  src="/site/img/screen-evv.jpg"
                  alt="The EVV list in EVVora: each visit with its compliance status, submission status and due date"
                  width={1600}
                  height={1039}
                  className="h-auto w-full object-cover"
                />
              </div>
              <div className="px-2 text-xs text-[#555555]">
                <strong className="text-[#050505]">HHAeXchange queue:</strong> aggregator IDs, compliance status, and due dates.
              </div>
            </div>
            <div className="rounded-[24px] bg-[#F6F5F4] p-4 space-y-3">
              <div className="overflow-hidden rounded-2xl border border-[#E6E5E3] bg-white">
                <Image
                  src="/site/img/notes.jpg"
                  alt="The notes list in EVVora with unsigned visits flagged"
                  width={1600}
                  height={800}
                  className="h-auto w-full object-cover"
                />
              </div>
              <div className="px-2 text-xs text-[#555555]">
                <strong className="text-[#050505]">Notes list:</strong> unsigned shifts stay visible and out of payroll until signed.
              </div>
            </div>
          </div>
        </Reveal>
      </section>

      {/* Eleventh Question CTA */}
      <section className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <Reveal>
          <div className="rounded-[24px] bg-[#F6F5F4] p-8 sm:p-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="space-y-2 max-w-2xl">
              <h2 className="notion-h2 text-2xl sm:text-3xl">Your records stay yours.</h2>
              <p className="text-base text-[#555555] leading-relaxed">
                Export every note as a PDF and every record as a spreadsheet anytime. Spend 30 minutes on a call with your own service codes — implementation is $0.
              </p>
            </div>
            <OpenDemoButton variant="primary" note="Questions: eleventh question walkthrough" className="shrink-0">
              Ask the eleventh question
            </OpenDemoButton>
          </div>
        </Reveal>
      </section>
    </div>
  );
}
