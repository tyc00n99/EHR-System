"use client";

import { useState } from "react";
import { ArrowRight, CheckCircle2, FileCheck2, MapPin, ShieldCheck, Sparkles, UploadCloud } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/arc/tabs/tabs";
import { Button } from "@/components/arc/button/button";
import { useDemoDialog } from "./demo-dialog";

const KEVIN_CODE = ["4", "8", "2", "9", "1", "3"] as const;

export function WorkflowTour() {
  const { openDemo } = useDemoDialog();
  const [signed, setSigned] = useState(false);
  const [aiDrafted, setAiDrafted] = useState(true);
  const [showCloneCheck, setShowCloneCheck] = useState(false);
  const [evvResent, setEvvResent] = useState(false);

  return (
    <div id="tour" className="evvora-card p-5 sm:p-8 space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div className="space-y-2">
          <span className="evvora-eyebrow">The fix &middot; Product tour</span>
          <h2 className="evvora-display text-3xl sm:text-4xl font-medium tracking-[-0.02em] text-[#1A1816] leading-[1.12]">
            One record from clock&#8209;in to paid claim.
          </h2>
          <p className="evvora-prose text-sm sm:text-base text-[#68625A]">
            Five things EVVora does that a spreadsheet and three separate portals never will. Pick any step below and test the real rule.
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => openDemo("Product tour walkthrough")}
          className="!rounded-[10px] !border-[#ECEBE9] !bg-[#F6F6F7] !text-[#1A1816] shrink-0"
        >
          Walk through with us
          <ArrowRight className="size-3.5" aria-hidden="true" />
        </Button>
      </div>

      <Tabs defaultValue="verify" className="w-full">
        <TabsList aria-label="EVVora workflow steps" className="w-full justify-start">
          <TabsTrigger value="verify">01 Verify</TabsTrigger>
          <TabsTrigger value="ai">02 AI Assist</TabsTrigger>
          <TabsTrigger value="audit">03 Audit Tracker</TabsTrigger>
          <TabsTrigger value="hha">04 HHAeXchange</TabsTrigger>
          <TabsTrigger value="billing">05 MN&#8209;ITS Billing</TabsTrigger>
        </TabsList>

        <TabsContent value="verify" className="pt-2">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center rounded-2xl bg-[#F6F6F7] p-5 sm:p-6">
            <div className="lg:col-span-6 space-y-3">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-xs font-medium text-[#8F3F29] shadow-[0_0_0_1px_rgba(24,22,21,0.06)]">
                <ShieldCheck className="size-3.5" aria-hidden="true" />
                <span>GPS + Client Signing Code</span>
              </div>
              <h3 className="evvora-display text-2xl font-medium text-[#1A1816]">
                Face ID and the client’s own signing code
              </h3>
              <p className="text-sm leading-relaxed text-[#68625A]">
                GPS is matched at clock&#8209;out, then the client signs with Face ID on their enrolled passkey or enters a private signing code only they know. No signature, no payroll.
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-1 text-xs text-[#68625A]">
                <span className="inline-flex items-center gap-1 rounded-md bg-white px-2.5 py-1 shadow-[0_0_0_1px_rgba(24,22,21,0.06)]">
                  <MapPin className="size-3.5 text-[#2F6B4F]" aria-hidden="true" />
                  38 ft from Kevin’s home
                </span>
                <span className="rounded-md bg-white px-2.5 py-1 shadow-[0_0_0_1px_rgba(24,22,21,0.06)] font-mono">
                  IHS w/ training &middot; 17 units
                </span>
              </div>
            </div>

            <div className="lg:col-span-6">
              <div className="evvora-card p-5 space-y-4">
                <div className="flex items-center justify-between border-b border-[#F2F1F0] pb-3">
                  <div>
                    <div className="text-xs font-medium uppercase tracking-[0.06em] text-[#8C857D]">Clients, Kevin Nguyen</div>
                    <div className="text-sm font-semibold text-[#1A1816] mt-0.5">Tue Dec 9, 8:00 AM to 12:15 PM</div>
                  </div>
                  <span
                    className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                      signed ? "bg-[#EBF4EF] text-[#2F6B4F]" : "bg-[#FCF6EC] text-[#9A5B13]"
                    }`}
                  >
                    {signed ? "Ready to pay" : "Payroll hold"}
                  </span>
                </div>

                <div>
                  <div className="text-xs text-[#68625A] mb-2">
                    {signed
                      ? "Signed by Kevin Nguyen with his private code. Nobody in the office can type it for him."
                      : "Waiting for Kevin’s Face ID or private 6‑digit signing code:"}
                  </div>
                  <div className="grid grid-cols-6 gap-2 font-mono">
                    {KEVIN_CODE.map((digit, idx) => (
                      <div
                        key={idx}
                        className={`grid h-11 place-items-center rounded-[10px] border text-base font-semibold transition-colors ${
                          signed
                            ? "border-[#2F6B4F]/30 bg-[#EBF4EF] text-[#2F6B4F]"
                            : "border-[#ECEBE9] bg-[#F6F6F7] text-[#1A1816]"
                        }`}
                      >
                        {signed ? digit : "•"}
                      </div>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 pt-1">
                  <span className="text-xs text-[#8C857D] font-mono">Emma J. &middot; 4.25 h</span>
                  <Button
                    type="button"
                    variant={signed ? "secondary" : "primary"}
                    size="sm"
                    onClick={() => setSigned((prev) => !prev)}
                    className={
                      signed
                        ? "!rounded-[9px] !border-[#ECEBE9] !bg-[#F6F6F7] !text-[#1A1816]"
                        : "!rounded-[9px] !bg-[#231F1D] !border-[#231F1D] !text-white"
                    }
                  >
                    {signed ? "Reset hold state" : "Test client signature"}
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="ai" className="pt-2">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center rounded-2xl bg-[#F6F6F7] p-5 sm:p-6">
            <div className="lg:col-span-5 space-y-3">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-[#FDF2EE] px-3 py-1 text-xs font-medium text-[#8F3F29]">
                <Sparkles className="size-3.5" aria-hidden="true" />
                <span>245D Grounded Draft</span>
              </div>
              <h3 className="evvora-display text-2xl font-medium text-[#1A1816]">
                245D AI that never invents a fact
              </h3>
              <p className="text-sm leading-relaxed text-[#68625A]">
                Caregiver shift bullets become objective prose linked directly to the CSSP and the MAR. Missing details become blanks to fill, never guesses.
              </p>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setAiDrafted((prev) => !prev)}
                className="!rounded-[9px] !border-[#ECEBE9] !bg-white !text-[#1A1816]"
              >
                {aiDrafted ? "Show Emma’s raw shift bullets" : "Draft 245D narrative"}
              </Button>
            </div>

            <div className="lg:col-span-7">
              <div className="evvora-card p-5 space-y-3">
                <div className="flex items-center justify-between text-xs border-b border-[#F2F1F0] pb-2.5">
                  <span className="font-semibold text-[#1A1816]">Notes &middot; Kevin Nguyen, Dec 9</span>
                  <span className="rounded-md bg-[#FDF2EE] px-2 py-0.5 font-medium text-[#8F3F29]">
                    {aiDrafted ? "Draft, ready to sign" : "4 shift bullets"}
                  </span>
                </div>
                {aiDrafted ? (
                  <p className="text-sm leading-relaxed text-[#1A1816]">
                    Kevin completed his morning routine using his picture schedule with 1 verbal prompt. He took his 8:30 AM medications as recorded on the MAR with no refusals, walked to the mailbox with a reminder to stop at the curb, and prepared toast using hand‑over‑hand support at the stove.
                  </p>
                ) : (
                  <ul className="space-y-1.5 font-mono text-xs text-[#46413C]">
                    <li>&bull; morning routine w/ picture schedule, 1 verbal prompt</li>
                    <li>&bull; 8:30 meds given per MAR, no refusals</li>
                    <li>&bull; walked to mailbox, needed reminder to stop at curb</li>
                    <li>&bull; made toast w/ hand-over-hand at the stove</li>
                  </ul>
                )}
                <div className="flex flex-wrap gap-2 pt-1 font-mono text-xs text-[#68625A]">
                  <span className="rounded bg-[#F6F6F7] px-2 py-1">CSSP outcome 2</span>
                  <span className="rounded bg-[#F6F6F7] px-2 py-1">MAR 8:30 matched</span>
                  <span className="rounded bg-[#F6F6F7] px-2 py-1">17 units &middot; 4.25 h</span>
                </div>
              </div>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="audit" className="pt-2">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center rounded-2xl bg-[#F6F6F7] p-5 sm:p-6">
            <div className="lg:col-span-5 space-y-3">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-xs font-medium text-[#8F3F29] shadow-[0_0_0_1px_rgba(24,22,21,0.06)]">
                <FileCheck2 className="size-3.5" aria-hidden="true" />
                <span>14‑Day Similarity Check</span>
              </div>
              <h3 className="evvora-display text-2xl font-medium text-[#1A1816]">
                Copy&#8209;paste caught before it’s submitted
              </h3>
              <p className="text-sm leading-relaxed text-[#68625A]">
                Every draft is compared against the client’s last 14 days of notes. Cloned text is flagged and held until it describes the visit that actually happened.
              </p>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setShowCloneCheck((prev) => !prev)}
                className="!rounded-[9px] !border-[#ECEBE9] !bg-white !text-[#1A1816]"
              >
                {showCloneCheck ? "Compare verified unique note (97%)" : "Preview cloned note hold (22%)"}
              </Button>
            </div>

            <div className="lg:col-span-7">
              <div className="evvora-card p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="evvora-tnum font-mono text-2xl font-semibold text-[#1A1816]">
                      {showCloneCheck ? "22% unique" : "97% unique"}
                    </div>
                    <div className="text-xs text-[#68625A]">vs. the last 14 days of Kevin’s notes</div>
                  </div>
                  <span
                    className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                      showCloneCheck ? "bg-[#FBF1F1] text-[#A62B2B]" : "bg-[#EBF4EF] text-[#2F6B4F]"
                    }`}
                  >
                    {showCloneCheck ? "Held — cloned sentences" : "Licensor-ready"}
                  </span>
                </div>
                <p className="rounded-xl bg-[#F6F6F7] p-3.5 text-sm leading-relaxed text-[#1A1816]">
                  {showCloneCheck ? (
                    <>
                      <mark className="rounded bg-[#FBF1F1] px-1 text-[#A62B2B]">
                        Client had a good day and followed staff directions with no issues or behaviors noted.
                      </mark>{" "}
                      Matched 5 notes from Nov 28 to Dec 8. Describe today’s specific CSSP supports before submitting.
                    </>
                  ) : (
                    "Kevin completed his morning routine with 1 verbal prompt, took 8:30 AM medications per MAR, and practiced curb safety on the mailbox walk."
                  )}
                </p>
              </div>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="hha" className="pt-2">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center rounded-2xl bg-[#F6F6F7] p-5 sm:p-6">
            <div className="lg:col-span-5 space-y-3">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-xs font-medium text-[#8F3F29] shadow-[0_0_0_1px_rgba(24,22,21,0.06)]">
                <UploadCloud className="size-3.5" aria-hidden="true" />
                <span>HHAeXchange v2 API</span>
              </div>
              <h3 className="evvora-display text-2xl font-medium text-[#1A1816]">
                Automatic EVV compliance above 80%
              </h3>
              <p className="text-sm leading-relaxed text-[#68625A]">
                Visits transmit to the Minnesota aggregator at clock&#8209;out. Exceptions return with the reason code so you fix and resend without losing original clock times.
              </p>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setEvvResent((prev) => !prev)}
                className="!rounded-[9px] !border-[#ECEBE9] !bg-white !text-[#1A1816]"
              >
                {evvResent ? "Show exception queue" : "Simulate Reason 204 resend"}
              </Button>
            </div>

            <div className="lg:col-span-7">
              <div className="evvora-card p-5 space-y-3.5">
                <div className="flex items-baseline justify-between border-b border-[#F2F1F0] pb-3">
                  <div>
                    <div className="text-xs font-semibold uppercase tracking-[0.06em] text-[#68625A]">December compliance</div>
                    <div className="evvora-tnum font-mono text-2xl font-semibold text-[#1A1816] mt-0.5">
                      {evvResent ? "97.8%" : "96.4%"}
                    </div>
                  </div>
                  <span className="rounded-md bg-[#EBF4EF] px-2.5 py-1 text-xs font-medium text-[#2F6B4F]">Above 80% threshold</span>
                </div>
                <div className="space-y-2 text-xs">
                  <div className="flex items-center justify-between rounded-xl bg-[#F6F6F7] px-3.5 py-2.5">
                    <div>
                      <div className="font-medium text-[#1A1816]">Kevin N. &middot; Dec 9</div>
                      <div className="font-mono text-[#68625A]">EVVMSID ~EVV-2026-118402</div>
                    </div>
                    <span className="text-[#8C857D] font-medium">Accepted</span>
                  </div>
                  <div className="flex items-center justify-between rounded-xl bg-[#F6F6F7] px-3.5 py-2.5">
                    <div>
                      <div className="font-medium text-[#1A1816]">Marcus D. &middot; Dec 8</div>
                      <div className="font-mono text-[#68625A]">Reason 204 attached &middot; original times kept</div>
                    </div>
                    <span className={evvResent ? "text-[#2F6B4F] font-medium" : "rounded-md bg-[#FCF6EC] px-2 py-0.5 font-medium text-[#9A5B13]"}>
                      {evvResent ? "Accepted on resend" : "Needs reason 204"}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="billing" className="pt-2">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center rounded-2xl bg-[#F6F6F7] p-5 sm:p-6">
            <div className="lg:col-span-6 space-y-3">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-[#FDF2EE] px-3 py-1 text-xs font-medium text-[#8F3F29]">
                <CheckCircle2 className="size-3.5" aria-hidden="true" />
                <span>Waystar 837P or free CSV/EDI export</span>
              </div>
              <h3 className="evvora-display text-2xl font-medium text-[#1A1816]">
                An 837P batch in under five minutes
              </h3>
              <p className="text-sm leading-relaxed text-[#68625A]">
                Verified, signed shifts become scrubbed 15‑minute claim lines with HCPCS codes and modifiers already validated. Unsigned shifts stay held back automatically.
              </p>
              <a
                href="#billing-race"
                className="evvora-pressable inline-flex items-center gap-1.5 rounded-[10px] bg-[#231F1D] px-4 py-2 text-xs font-medium text-white"
              >
                Watch the MN&#8209;ITS vs. EVVora stopwatch above
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </a>
            </div>

            <div className="lg:col-span-6">
              <div className="evvora-card p-5 space-y-3">
                <div className="flex items-center justify-between border-b border-[#F2F1F0] pb-3">
                  <div>
                    <div className="text-xs text-[#68625A]">Billing &middot; Nov 29 to Dec 12</div>
                    <div className="font-mono text-2xl font-semibold text-[#1A1816]">48 claims &middot; $14,820</div>
                  </div>
                  <span className="rounded-md bg-[#FCF6EC] px-2.5 py-1 text-xs font-medium text-[#9A5B13]">1 held</span>
                </div>
                <p className="text-xs text-[#68625A] leading-relaxed">
                  1 unsigned shift is automatically held back in Queue so nothing bills without a client signature. The other 48 clean lines submit together in 2 clicks.
                </p>
              </div>
            </div>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
