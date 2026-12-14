"use client";

import { useState } from "react";
import { ArrowRight, CheckCircle2, MapPin } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/arc/tabs/tabs";
import { Button } from "@/components/arc/button/button";

const KEVIN_CODE = ["4", "8", "2", "9", "1", "3"] as const;

const FEATURE_TRIO = [
  {
    title: "Capture every shift in one flow",
    body: "With GPS, client signatures, MAR doses, and service notes tied together, the office never chases Friday gaps.",
  },
  {
    title: "245D AI grounded strictly in facts",
    body: "Drafts only what the caregiver marked against the CSSP and MAR. Missing items stay blank for staff to confirm.",
  },
  {
    title: "Catch copy‑paste before submission",
    body: "Every draft is checked against the last 14 days of notes. Nothing unsigned or cloned ever enters payroll or MN‑ITS.",
  },
] as const;

export function WorkflowTour() {
  const [signed, setSigned] = useState(false);
  const [aiDrafted, setAiDrafted] = useState(true);
  const [showCloneCheck, setShowCloneCheck] = useState(false);
  const [evvResent, setEvvResent] = useState(false);

  return (
    <div id="workflow" className="space-y-10">
      <div className="text-center max-w-2xl mx-auto space-y-3">
        <h2 className="notion-h2 text-3xl sm:text-5xl">EVVora catches what portals miss.</h2>
        <p className="notion-prose mx-auto text-base text-[#555555]">
          Pick a stage below to test how real 245D rules protect your license review, your EVV score, and your billing.
        </p>
      </div>

      {/* Interactive Storyboard Frame */}
      <div className="rounded-[24px] border border-[#E6E5E3] bg-white p-4 sm:p-8 space-y-6 shadow-[0_8px_32px_-16px_rgba(5,5,5,0.08)]">
        <Tabs defaultValue="verify" className="w-full">
          <TabsList aria-label="EVVora workflow steps" className="w-full justify-start">
            <TabsTrigger value="verify">01 Verify</TabsTrigger>
            <TabsTrigger value="ai">02 AI Assist</TabsTrigger>
            <TabsTrigger value="audit">03 Audit Tracker</TabsTrigger>
            <TabsTrigger value="hha">04 HHAeXchange</TabsTrigger>
            <TabsTrigger value="billing">05 MN&#8209;ITS Billing</TabsTrigger>
          </TabsList>

          <TabsContent value="verify" className="pt-3">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center rounded-2xl bg-[#F6F5F4] p-5 sm:p-7">
              <div className="lg:col-span-6 space-y-3">
                <h3 className="notion-h3 text-2xl">Face ID and the client’s own signing code</h3>
                <p className="text-sm leading-relaxed text-[#555555]">
                  GPS matches at clock&#8209;out, then the client signs with Face ID on a passkey they enrolled or a private 6&#8209;digit code only they know. No signature, no payroll.
                </p>
                <div className="flex flex-wrap items-center gap-2 pt-1 text-xs text-[#555555]">
                  <span className="inline-flex items-center gap-1 rounded-full border border-[#E6E5E3] bg-white px-3 py-1">
                    <MapPin className="size-3.5 text-[#2F6B4F]" aria-hidden="true" />
                    38 ft from Kevin’s home
                  </span>
                  <span className="rounded-full border border-[#E6E5E3] bg-white px-3 py-1 font-mono">
                    IHS w/ training &middot; 17 units
                  </span>
                </div>
              </div>

              <div className="lg:col-span-6">
                <div className="rounded-2xl border border-[#E6E5E3] bg-white p-5 space-y-4">
                  <div className="flex items-center justify-between border-b border-[#F0EFED] pb-3">
                    <div>
                      <div className="text-xs font-medium text-[#6B6B6B]">Clients &middot; Kevin Nguyen</div>
                      <div className="text-sm font-semibold text-[#050505] mt-0.5">Tue Dec 9, 8:00 AM to 12:15 PM</div>
                    </div>
                    <span
                      className={`rounded-full px-3 py-1 text-xs font-medium ${
                        signed ? "bg-[#EBF4EF] text-[#2F6B4F]" : "bg-[#FCF6EC] text-[#9A5B13]"
                      }`}
                    >
                      {signed ? "Ready to pay" : "Payroll hold"}
                    </span>
                  </div>

                  <div className="space-y-2">
                    <div className="text-xs text-[#555555]">
                      {signed
                        ? "Signed by Kevin with his own private code. Nobody in the office can type it for him."
                        : "Waiting for Kevin’s Face ID or private 6‑digit signing code:"}
                    </div>
                    <div className="grid grid-cols-6 gap-2 font-mono">
                      {KEVIN_CODE.map((digit, idx) => (
                        <div
                          key={idx}
                          className={`grid h-11 place-items-center rounded-xl border text-base font-semibold transition-colors ${
                            signed
                              ? "border-[#2F6B4F]/30 bg-[#EBF4EF] text-[#2F6B4F]"
                              : "border-[#E6E5E3] bg-[#F6F5F4] text-[#050505]"
                          }`}
                        >
                          {signed ? digit : "•"}
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-3 pt-1">
                    <span className="text-xs text-[#6B6B6B] font-mono">Emma J. &middot; 4.25 h</span>
                    <Button
                      type="button"
                      variant={signed ? "secondary" : "primary"}
                      size="sm"
                      onClick={() => setSigned((prev) => !prev)}
                      className={
                        signed
                          ? "!rounded-full !border-[#E6E5E3] !bg-[#F3F3F2] !text-[#111111]"
                          : "!rounded-full !bg-[#050505] !border-[#050505] !text-white"
                      }
                    >
                      {signed ? "Reset hold state" : "Test client signature"}
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="ai" className="pt-3">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center rounded-2xl bg-[#F6F5F4] p-5 sm:p-7">
              <div className="lg:col-span-5 space-y-3">
                <h3 className="notion-h3 text-2xl">245D AI that never invents a fact</h3>
                <p className="text-sm leading-relaxed text-[#555555]">
                  Caregiver shift bullets become objective narrative linked to the CSSP and MAR. Missing facts stay blanks to fill, never guesses.
                </p>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setAiDrafted((prev) => !prev)}
                  className="!rounded-full !border-[#E6E5E3] !bg-white !text-[#111111]"
                >
                  {aiDrafted ? "Show Emma’s raw shift bullets" : "Draft 245D narrative"}
                </Button>
              </div>

              <div className="lg:col-span-7">
                <div className="rounded-2xl border border-[#E6E5E3] bg-white p-5 space-y-3">
                  <div className="flex items-center justify-between text-xs border-b border-[#F0EFED] pb-2.5">
                    <span className="font-semibold text-[#050505]">Notes &middot; Kevin Nguyen, Dec 9</span>
                    <span className="rounded-full bg-[#F6F5F4] px-2.5 py-0.5 font-medium text-[#111111]">
                      {aiDrafted ? "Draft, ready to sign" : "4 shift bullets"}
                    </span>
                  </div>
                  {aiDrafted ? (
                    <p className="text-sm leading-relaxed text-[#111111]">
                      Kevin completed his morning routine using his picture schedule with 1 verbal prompt. He took his 8:30 AM medications as recorded on the MAR with no refusals, walked to the mailbox with a reminder to stop at the curb, and prepared toast using hand‑over‑hand support at the stove.
                    </p>
                  ) : (
                    <ul className="space-y-1.5 font-mono text-xs text-[#555555]">
                      <li>&bull; morning routine w/ picture schedule, 1 verbal prompt</li>
                      <li>&bull; 8:30 meds given per MAR, no refusals</li>
                      <li>&bull; walked to mailbox, needed reminder to stop at curb</li>
                      <li>&bull; made toast w/ hand-over-hand at the stove</li>
                    </ul>
                  )}
                  <div className="flex flex-wrap gap-2 pt-1 font-mono text-xs text-[#555555]">
                    <span className="rounded-full bg-[#F6F5F4] px-2.5 py-1">CSSP outcome 2</span>
                    <span className="rounded-full bg-[#F6F5F4] px-2.5 py-1">MAR 8:30 matched</span>
                    <span className="rounded-full bg-[#F6F5F4] px-2.5 py-1">17 units &middot; 4.25 h</span>
                  </div>
                </div>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="audit" className="pt-3">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center rounded-2xl bg-[#F6F5F4] p-5 sm:p-7">
              <div className="lg:col-span-5 space-y-3">
                <h3 className="notion-h3 text-2xl">Copy&#8209;paste caught before it’s submitted</h3>
                <p className="text-sm leading-relaxed text-[#555555]">
                  Every draft is compared with the client’s last 14 days of notes. Cloned text is flagged and held until it describes the visit that actually happened.
                </p>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setShowCloneCheck((prev) => !prev)}
                  className="!rounded-full !border-[#E6E5E3] !bg-white !text-[#111111]"
                >
                  {showCloneCheck ? "Compare verified note (97%)" : "Preview cloned note hold (22%)"}
                </Button>
              </div>

              <div className="lg:col-span-7">
                <div className="rounded-2xl border border-[#E6E5E3] bg-white p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="notion-tnum font-mono text-2xl font-semibold text-[#050505]">
                        {showCloneCheck ? "22% unique" : "97% unique"}
                      </div>
                      <div className="text-xs text-[#6B6B6B]">vs. the last 14 days of Kevin’s notes</div>
                    </div>
                    <span
                      className={`rounded-full px-3 py-1 text-xs font-medium ${
                        showCloneCheck ? "bg-[#FBF1F1] text-[#A62B2B]" : "bg-[#EBF4EF] text-[#2F6B4F]"
                      }`}
                    >
                      {showCloneCheck ? "Held — cloned sentences" : "Licensor-ready"}
                    </span>
                  </div>
                  <p className="rounded-xl bg-[#F6F5F4] p-3.5 text-sm leading-relaxed text-[#111111]">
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

          <TabsContent value="hha" className="pt-3">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center rounded-2xl bg-[#F6F5F4] p-5 sm:p-7">
              <div className="lg:col-span-5 space-y-3">
                <h3 className="notion-h3 text-2xl">Automatic HHAeXchange v2 compliance</h3>
                <p className="text-sm leading-relaxed text-[#555555]">
                  Visits transmit to the Minnesota aggregator at clock&#8209;out. Exceptions resend with the right reason code while keeping original clock times intact.
                </p>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setEvvResent((prev) => !prev)}
                  className="!rounded-full !border-[#E6E5E3] !bg-white !text-[#111111]"
                >
                  {evvResent ? "Show exception queue" : "Simulate Reason 204 resend"}
                </Button>
              </div>

              <div className="lg:col-span-7">
                <div className="rounded-2xl border border-[#E6E5E3] bg-white p-5 space-y-3.5">
                  <div className="flex items-baseline justify-between border-b border-[#F0EFED] pb-3">
                    <div>
                      <div className="text-xs font-medium text-[#6B6B6B]">December compliance</div>
                      <div className="notion-tnum font-mono text-2xl font-semibold text-[#050505] mt-0.5">
                        {evvResent ? "97.8%" : "96.4%"}
                      </div>
                    </div>
                    <span className="rounded-full bg-[#EBF4EF] px-3 py-1 text-xs font-medium text-[#2F6B4F]">
                      Above 80% threshold
                    </span>
                  </div>
                  <div className="space-y-2 text-xs">
                    <div className="flex items-center justify-between rounded-xl bg-[#F6F5F4] px-3.5 py-2.5">
                      <div>
                        <div className="font-semibold text-[#050505]">Kevin N. &middot; Dec 9</div>
                        <div className="font-mono text-[#6B6B6B]">EVVMSID ~EVV-2026-118402</div>
                      </div>
                      <span className="text-[#555555] font-medium">Accepted</span>
                    </div>
                    <div className="flex items-center justify-between rounded-xl bg-[#F6F5F4] px-3.5 py-2.5">
                      <div>
                        <div className="font-semibold text-[#050505]">Marcus D. &middot; Dec 8</div>
                        <div className="font-mono text-[#6B6B6B]">Reason 204 attached &middot; original times kept</div>
                      </div>
                      <span
                        className={
                          evvResent
                            ? "text-[#2F6B4F] font-medium"
                            : "rounded-full bg-[#FCF6EC] px-2.5 py-0.5 font-medium text-[#9A5B13]"
                        }
                      >
                        {evvResent ? "Accepted on resend" : "Needs reason 204"}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="billing" className="pt-3">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center rounded-2xl bg-[#F6F5F4] p-5 sm:p-7">
              <div className="lg:col-span-6 space-y-3">
                <h3 className="notion-h3 text-2xl">An 837P batch in under five minutes</h3>
                <p className="text-sm leading-relaxed text-[#555555]">
                  Verified, signed shifts become scrubbed 15‑minute claim lines with HCPCS codes and modifiers validated. Unsigned shifts hold automatically.
                </p>
                <a
                  href="#billing-race"
                  className="notion-press notion-pill-primary h-9 px-4 text-xs"
                >
                  <span>Jump to MN&#8209;ITS vs. EVVora race</span>
                  <ArrowRight className="size-3.5" aria-hidden="true" />
                </a>
              </div>

              <div className="lg:col-span-6">
                <div className="rounded-2xl border border-[#E6E5E3] bg-white p-5 space-y-3">
                  <div className="flex items-center justify-between border-b border-[#F0EFED] pb-3">
                    <div>
                      <div className="text-xs text-[#6B6B6B]">Billing &middot; Nov 29 to Dec 12</div>
                      <div className="notion-tnum font-mono text-2xl font-semibold text-[#050505]">48 claims &middot; $14,820</div>
                    </div>
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#FCF6EC] px-2.5 py-1 text-xs font-medium text-[#9A5B13]">
                      <CheckCircle2 className="size-3" aria-hidden="true" />
                      1 held
                    </span>
                  </div>
                  <p className="text-xs text-[#555555] leading-relaxed">
                    1 unsigned shift stays held back so nothing bills without a client signature. The other 48 clean lines submit together in 2 clicks.
                  </p>
                </div>
              </div>
            </div>
          </TabsContent>
        </Tabs>
      </div>

      {/* Notion Signature Borderless 3-Column Feature Row */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-8 pt-2">
        {FEATURE_TRIO.map((col) => (
          <div key={col.title} className="space-y-1.5">
            <h3 className="text-base font-semibold tracking-[-0.015em] text-[#050505]">{col.title}</h3>
            <p className="text-sm leading-[1.55] text-[#555555]">{col.body}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
