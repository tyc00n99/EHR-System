"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { ArrowRight, Check } from "lucide-react";
import { ElasticSlider } from "@/components/arc/elastic-slider/elastic-slider";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { useDemoDialog } from "./demo-dialog";

function NotionTooltipTerm({ label, tip }: { label: string; tip: string }) {
  const [open, setOpen] = useState(false);

  return (
    <span
      className="relative inline-block"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        className="notion-term text-inherit font-inherit"
      >
        {label}
      </button>
      {open && (
        <span
          role="tooltip"
          className="absolute bottom-full left-0 z-30 mb-2 w-64 rounded-lg bg-[#2F2F2F] px-3 py-2 text-left text-xs font-normal leading-relaxed text-white shadow-[0_8px_24px_rgba(0,0,0,0.22)]"
        >
          {tip}
        </span>
      )}
    </span>
  );
}

interface ComparisonRow {
  label: string;
  tip?: string;
  cells: [ReactNode, ReactNode, ReactNode, ReactNode];
}

interface ComparisonSection {
  title: string;
  rows: ComparisonRow[];
}

const CHECK = <Check className="size-4 text-[#050505]" strokeWidth={2.2} aria-label="Included" />;

const COMPARISON_SECTIONS: ComparisonSection[] = [
  {
    title: "EVV & Client Verification",
    rows: [
      {
        label: "GPS clock-in & clock-out",
        tip: "Verifies caregiver coordinates against the client's service address at both ends of the shift.",
        cells: [CHECK, CHECK, CHECK, CHECK],
      },
      {
        label: "Private client Face ID / PIN",
        tip: "Only the client can sign via passkey Face ID or rotating personal code. Office staff cannot type it.",
        cells: [CHECK, CHECK, CHECK, CHECK],
      },
      {
        label: "HHAeXchange v2 API sync",
        tip: "Transmits verified shifts automatically at clock-out and surfaces rejections with reason codes.",
        cells: [CHECK, CHECK, CHECK, CHECK],
      },
      {
        label: "Multi-site / shared care rules",
        cells: ["—", CHECK, CHECK, CHECK],
      },
    ],
  },
  {
    title: "Service Notes & Medication Record",
    rows: [
      {
        label: "245D-grounded AI drafts",
        tip: "Writes objective prose strictly from caregiver bullets, CSSP outcomes, and MAR entries.",
        cells: [CHECK, CHECK, CHECK, CHECK],
      },
      {
        label: "14-day note clone audit",
        tip: "Compares each draft against the client's previous 14 days of notes and holds repeated copy-paste lines.",
        cells: [CHECK, CHECK, CHECK, CHECK],
      },
      {
        label: "Weekly MAR with dose initials",
        cells: [CHECK, CHECK, CHECK, CHECK],
      },
      {
        label: "Single-page licensor PDF export",
        cells: [CHECK, CHECK, CHECK, CHECK],
      },
    ],
  },
  {
    title: "MN-ITS Billing & Payroll Prep",
    rows: [
      {
        label: "Hand-bill CSV & 837P export",
        cells: ["$0 included", "$0 included", "$0 included", "$0 included"],
      },
      {
        label: "Direct Waystar 837P clearinghouse",
        tip: "Optional direct submission to MN-ITS plus automatic 277CA and 835 remittance matching.",
        cells: ["$0.75 / line", "$0.75 / line", "$0.75 / line", "Volume rates"],
      },
      {
        label: "Authorization unit guardrails",
        cells: [CHECK, CHECK, CHECK, CHECK],
      },
      {
        label: "Payroll hours export (Gusto, QB, ADP)",
        cells: [CHECK, CHECK, CHECK, CHECK],
      },
    ],
  },
  {
    title: "245D Compliance & Onboarding",
    rows: [
      {
        label: "13-item DHS personnel checklist",
        cells: [CHECK, CHECK, CHECK, CHECK],
      },
      {
        label: "Service agreement & referral AI parser",
        cells: ["$0 setup", "$0 setup", "$0 setup", "$0 setup"],
      },
      {
        label: "Audit trail & encrypted PHI",
        cells: [CHECK, CHECK, CHECK, CHECK],
      },
      {
        label: "Dedicated implementation call",
        cells: ["20 min setup", "30 min setup", "30 min setup", "White-glove"],
      },
    ],
  },
];

export function NotionPricing() {
  const { openDemo } = useDemoDialog();
  const [users, setUsers] = useState(12);
  const [billingMode, setBillingMode] = useState<"hand" | "waystar">("hand");

  const extraUsers = Math.max(0, users - 5);
  const softwareMonthly = 325 + extraUsers * 65;
  const estimatedLines = users * 25;
  const waystarFee = billingMode === "waystar" ? Math.round(estimatedLines * 0.75 * 100) / 100 : 0;
  const yourTotal = softwareMonthly + waystarFee;

  return (
    <div className="space-y-16">
      {/* Top Toggle & Interactive Agency Size Bar (exact Notion billing toggle row + clean slider strip) */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <SegmentedControl
              label="Claims delivery method"
              value={billingMode}
              onValueChange={(v) => setBillingMode(v as "hand" | "waystar")}
              options={[
                { value: "hand", label: "Bill by hand · $0" },
                { value: "waystar", label: "Waystar 837P · $0.75/line" },
              ]}
            />
            <span className="text-sm text-[#555555]">Implementation is $0 &middot; Switch anytime</span>
          </div>
          <span className="text-xs font-medium text-[#6B6B6B]">Price in USD</span>
        </div>

        <div className="rounded-2xl bg-[#F6F5F4] px-5 py-4 sm:px-6">
          <ElasticSlider
            label="Count staff or clients as users — adjust your agency size:"
            min={5}
            max={60}
            step={1}
            value={users}
            onValueChange={setUsers}
            marks={[
              { value: 5, label: "5" },
              { value: 12, label: "12" },
              { value: 25, label: "25" },
              { value: 40, label: "40" },
              { value: 60, label: "60" },
            ]}
            format={(v) => `${v} users`}
          />
        </div>
      </div>

      {/* Notion Signature 2-Super-Card / 4-Tier Asymmetric Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* LEFT COLUMN: White Essentials Super-Card + Editorial Quote Underneath */}
        <div className="lg:col-span-6 flex flex-col gap-10">
          <div className="rounded-[24px] border border-[#E6E5E3] bg-white p-6 sm:p-8 space-y-8">
            <h2 className="notion-h2 text-2xl sm:text-[28px] leading-[1.15]">
              Essentials for small agencies.
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-8">
              {/* Tier 1: Starter */}
              <div className="space-y-4">
                <div>
                  <h3 className="text-lg font-semibold text-[#050505]">Starter (5 users)</h3>
                  <div className="notion-tnum mt-1 flex items-baseline gap-1.5">
                    <span className="text-3xl font-bold tracking-[-0.03em] text-[#050505]">$325</span>
                    <span className="text-xs text-[#6B6B6B]">/ month</span>
                  </div>
                  <p className="mt-2 text-[13px] leading-relaxed text-[#555555]">
                    Includes your first five users with every 245D clinical, EVV, and export module.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => openDemo("Starter 5-user plan ($325/mo)")}
                  className="notion-press notion-pill-secondary w-full h-10 text-sm"
                >
                  Book a demo
                </button>

                <div className="space-y-2 pt-2 text-[13px] text-[#111111]">
                  <div className="font-semibold text-[#050505]">Includes:</div>
                  <ul className="space-y-2">
                    {[
                      "GPS EVV & HHAeXchange v2",
                      "Private client signing codes",
                      "245D AI notes & clone audit",
                      "Weekly MAR & payroll hours",
                      "Hand-bill 837P / CSV export",
                    ].map((f) => (
                      <li key={f} className="flex items-start gap-2">
                        <Check className="mt-0.5 size-3.5 shrink-0 text-[#050505]" strokeWidth={2.2} aria-hidden="true" />
                        <span>{f}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              {/* Tier 2: Growing */}
              <div className="space-y-4">
                <div>
                  <h3 className="text-lg font-semibold text-[#050505]">Growing (12 users)</h3>
                  <div className="notion-tnum mt-1 flex items-baseline gap-1.5">
                    <span className="text-3xl font-bold tracking-[-0.03em] text-[#050505]">
                      ${billingMode === "waystar" ? "1,005" : "780"}
                    </span>
                    <span className="text-xs text-[#6B6B6B]">/ month</span>
                  </div>
                  <p className="mt-2 text-[13px] leading-relaxed text-[#555555]">
                    {billingMode === "waystar"
                      ? "$325 base + 7 × $65 + 300 clean Waystar lines ($225)."
                      : "$325 base + 7 additional users at $65. Zero setup fees."}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => openDemo("Growing 12-user plan")}
                  className="notion-press notion-pill-secondary w-full h-10 text-sm"
                >
                  Get started
                </button>

                <div className="space-y-2 pt-2 text-[13px] text-[#111111]">
                  <div className="font-semibold text-[#050505]">Everything in Starter, and:</div>
                  <ul className="space-y-2">
                    {[
                      "Count staff or clients (whichever is fewer)",
                      "13-item DHS personnel checklist",
                      "Referral & county agreement reader",
                      "Real-time review & denial queue",
                      "30-minute onboarding on your codes",
                    ].map((f) => (
                      <li key={f} className="flex items-start gap-2">
                        <Check className="mt-0.5 size-3.5 shrink-0 text-[#050505]" strokeWidth={2.2} aria-hidden="true" />
                        <span>{f}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          </div>

          {/* Notion-Style OpenAI Pull-Quote Slot Below Left Super-Card */}
          <div className="px-2 sm:px-4 space-y-4">
            <div className="text-sm font-bold tracking-[-0.02em] text-[#050505]">Minnesota Chapter 245D</div>
            <blockquote className="notion-quote text-2xl sm:text-[26px] leading-[1.34] tracking-[-0.015em] text-[#050505]">
              “Every signed note already carries its claim line. Nothing bills without a client signature, and nothing gets re‑keyed into MN‑ITS on Friday.”
            </blockquote>
            <div className="space-y-1 text-xs text-[#6B6B6B]">
              <div className="font-medium text-[#111111]">EVVora Billing Architecture</div>
              <div>EVV &rarr; Note &rarr; Client Sign &rarr; 837P Batch</div>
            </div>
            <Link
              href="/#billing-race"
              className="inline-flex items-center gap-1.5 text-sm font-medium text-[#111111] hover:opacity-70"
            >
              <span>Watch MN&#8209;ITS vs. EVVora</span>
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>

        {/* RIGHT COLUMN: Warm Off-White (#F6F5F4) Workspace Super-Card + Spot Illustration + Nested Waystar Card */}
        <div className="lg:col-span-6 rounded-[24px] bg-[#F6F5F4] p-6 sm:p-8 space-y-8">
          <div className="flex items-start justify-between gap-4">
            <h2 className="notion-h2 text-2xl sm:text-[28px] leading-[1.15]">
              The 245D workspace that pays for itself.
            </h2>

            {/* Notion-style clean line-art spot illustration with minimal flat accent */}
            <svg width="78" height="48" viewBox="0 0 78 48" fill="none" className="shrink-0" aria-hidden="true">
              <circle cx="20" cy="24" r="14" fill="#FDE68A" stroke="#050505" strokeWidth="1.75" />
              <path d="M20 17v8l5 3" stroke="#050505" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
              <rect x="42" y="10" width="28" height="28" rx="7" fill="#FFFFFF" stroke="#050505" strokeWidth="1.75" />
              <path d="M49 24l4.5 4.5L63 19" stroke="#050505" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-8">
            {/* Tier 3: Your Agency (Recommended, live calculated) */}
            <div className="space-y-4">
              <div>
                <div className="flex items-center gap-2 whitespace-nowrap">
                  <h3 className="text-[17px] font-semibold text-[#050505]">Your Agency</h3>
                  <span className="rounded-full bg-[#050505] px-2 py-0.5 text-[11px] font-medium text-white">
                    Recommended
                  </span>
                </div>
                <div className="notion-tnum mt-1 flex items-baseline gap-1.5">
                  <span className="text-3xl font-bold tracking-[-0.03em] text-[#050505]">
                    ${yourTotal.toLocaleString("en-US", { maximumFractionDigits: 2 })}
                  </span>
                  <span className="text-xs text-[#555555]">/ month</span>
                </div>
                <p className="mt-2 text-[13px] leading-relaxed text-[#555555]">
                  Calculated live for <strong>{users} users</strong>
                  {billingMode === "waystar" ? ` + ~${estimatedLines} Waystar lines.` : " with $0 hand billing."}
                </p>
              </div>

              <button
                type="button"
                onClick={() => openDemo(`Custom estimate: ${users} users (${billingMode})`)}
                className="notion-press notion-pill-primary w-full h-10 text-sm"
              >
                Get started
              </button>

              <div className="space-y-2 pt-2 text-[13px] text-[#111111]">
                <div className="font-semibold text-[#050505]">Live monthly breakdown:</div>
                <ul className="space-y-2">
                  <li className="flex items-start gap-2">
                    <Check className="mt-0.5 size-3.5 shrink-0 text-[#050505]" strokeWidth={2.2} aria-hidden="true" />
                    <span>First 5 users included: $325</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Check className="mt-0.5 size-3.5 shrink-0 text-[#050505]" strokeWidth={2.2} aria-hidden="true" />
                    <span>
                      {extraUsers} additional &times; $65 = ${(extraUsers * 65).toLocaleString("en-US")}
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Check className="mt-0.5 size-3.5 shrink-0 text-[#050505]" strokeWidth={2.2} aria-hidden="true" />
                    <span>
                      <NotionTooltipTerm
                        label={billingMode === "waystar" ? `Waystar (~${estimatedLines} lines)` : "MN-ITS 837P & CSV export"}
                        tip="Only clean lines sent through Waystar incur $0.75/line. Exporting files to key or upload in MN-ITS yourself is always $0."
                      />
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Check className="mt-0.5 size-3.5 shrink-0 text-[#050505]" strokeWidth={2.2} aria-hidden="true" />
                    <span>One invoice on the 1st of month</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Check className="mt-0.5 size-3.5 shrink-0 text-[#050505]" strokeWidth={2.2} aria-hidden="true" />
                    <span>Full PDF &amp; CSV record ownership</span>
                  </li>
                </ul>
              </div>
            </div>

            {/* Tier 4: Multi-Site 25+ */}
            <div className="space-y-4">
              <div>
                <h3 className="text-lg font-semibold text-[#050505]">Multi-Site (25+)</h3>
                <div className="notion-tnum mt-1 flex items-baseline gap-1.5">
                  <span className="text-3xl font-bold tracking-[-0.03em] text-[#050505]">$1,625+</span>
                  <span className="text-xs text-[#555555]">/ month</span>
                </div>
                <p className="mt-2 text-[13px] leading-relaxed text-[#555555]">
                  For larger 245D agencies managing multiple residential sites, supervisors, and billers.
                </p>
              </div>

              <button
                type="button"
                onClick={() => openDemo("Multi-Site 25+ user agency inquiry")}
                className="notion-press notion-pill-surface w-full h-10 text-sm"
              >
                Contact sales
              </button>

              <div className="space-y-2 pt-2 text-[13px] text-[#111111]">
                <div className="font-semibold text-[#050505]">Everything included, plus:</div>
                <ul className="space-y-2">
                  {[
                    "$65 per additional user past 25",
                    "Role-based supervisor permissions",
                    "Automated remittance 835 reconciliation",
                    "Multi-location EVV compliance view",
                    "$0 migration from existing records",
                  ].map((f) => (
                    <li key={f} className="flex items-start gap-2">
                      <Check className="mt-0.5 size-3.5 shrink-0 text-[#050505]" strokeWidth={2.2} aria-hidden="true" />
                      <span>{f}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>

          {/* Nested White Callout Card (exact Notion Credits add-on box) */}
          <div className="rounded-2xl bg-white p-5 sm:p-6 flex items-center justify-between gap-4 border border-[#E6E5E3]/70">
            <div className="space-y-1.5">
              <div className="text-sm font-semibold text-[#050505]">Waystar 837P Claims</div>
              <p className="text-xs sm:text-[13px] leading-relaxed text-[#555555]">
                Transmit scrubbed 837P claim batches directly to MN&#8209;ITS for{" "}
                <strong className="font-semibold text-[#050505]">$0.75 per clean line</strong>, or export and bill by hand for $0.{" "}
                <Link href="/practice" className="font-medium text-[#050505] underline underline-offset-4">
                  See claim flow &rarr;
                </Link>
              </p>
            </div>
            <div className="hidden sm:grid size-12 shrink-0 place-items-center rounded-full border border-[#050505] bg-[#F6F5F4] font-mono text-xs font-bold text-[#050505]">
              837P
            </div>
          </div>
        </div>
      </div>

      {/* Notion Sticky-Header Feature Comparison Table ("Plans and features") */}
      <div id="examples" className="pt-8 space-y-6">
        <h2 className="notion-h2 text-3xl sm:text-4xl">Plans and features</h2>

        <div className="overflow-x-auto">
          <div className="min-w-[760px]">
            {/* Sticky Columns Header */}
            <div className="sticky top-16 z-20 grid grid-cols-5 gap-4 border-b border-[#E6E5E3] bg-white/95 backdrop-blur-sm py-4">
              <div className="self-end text-xs font-medium text-[#6B6B6B]">All modules included</div>

              {[
                { name: "Starter", sub: "$325 / mo (5 users)", primary: false, note: "Table: Starter 5" },
                {
                  name: "Growing",
                  sub: `${billingMode === "waystar" ? "$1,005" : "$780"} / mo (12 users)`,
                  primary: false,
                  note: "Table: Growing 12",
                },
                {
                  name: "Your Agency",
                  sub: `$${yourTotal.toLocaleString("en-US")} / mo (${users} users)`,
                  primary: true,
                  note: `Table: ${users} users`,
                },
                { name: "Multi-Site", sub: "$1,625+ / mo (25+)", primary: false, note: "Table: Multi-site 25+" },
              ].map((col) => (
                <div key={col.name} className="space-y-2.5">
                  <div>
                    <div className="text-sm font-semibold text-[#050505]">{col.name}</div>
                    <div className="notion-tnum text-xs text-[#6B6B6B]">{col.sub}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => openDemo(col.note)}
                    className={`notion-press w-full h-8 text-xs ${
                      col.primary ? "notion-pill-primary" : "notion-pill-secondary"
                    }`}
                  >
                    {col.name === "Multi-Site" ? "Contact us" : "Book a demo"}
                  </button>
                </div>
              ))}
            </div>

            {/* Feature Categories */}
            <div className="divide-y divide-[#F0EFED]">
              {COMPARISON_SECTIONS.map((sec) => (
                <div key={sec.title} className="py-6">
                  <div className="pb-3 text-xs font-semibold uppercase tracking-[0.04em] text-[#6B6B6B]">
                    {sec.title}
                  </div>
                  <div className="divide-y divide-[#F0EFED]">
                    {sec.rows.map((row) => (
                      <div key={row.label} className="grid grid-cols-5 gap-4 py-3.5 text-sm items-center">
                        <div className="text-[#111111]">
                          {row.tip ? <NotionTooltipTerm label={row.label} tip={row.tip} /> : row.label}
                        </div>
                        {row.cells.map((cell, idx) => (
                          <div key={idx} className="text-[13px] text-[#555555]">
                            {cell}
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
