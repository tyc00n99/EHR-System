"use client";

import { useState } from "react";
import { ArrowRight, Check } from "lucide-react";
import { ElasticSlider } from "@/components/arc/elastic-slider/elastic-slider";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { Button } from "@/components/arc/button/button";
import { useDemoDialog } from "./demo-dialog";

const INCLUDED = [
  "EVV GPS clock-in/out & HHAeXchange v2 API sync",
  "Private client signing codes & passkey Face ID",
  "245D-grounded AI service notes + 14-day clone audit",
  "Weekly MAR & 13-item DHS personnel file checklist",
  "Payroll hours export (Gusto, QuickBooks, ADP)",
] as const;

export function PricingCalculator() {
  const { openDemo } = useDemoDialog();
  const [users, setUsers] = useState(12);
  const [billingMode, setBillingMode] = useState<"hand" | "waystar">("hand");

  const extraUsers = Math.max(0, users - 5);
  const softwareMonthly = 325 + extraUsers * 65;
  // Illustrative monthly clean claim volume: ~25 clean lines per user
  const estimatedLines = users * 25;
  const waystarFee = billingMode === "waystar" ? Math.round(estimatedLines * 0.75 * 100) / 100 : 0;
  const totalMonthly = softwareMonthly + waystarFee;

  return (
    <div id="pricing" className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
      {/* Left Card: Arc UI ElasticSlider + SegmentedControl */}
      <div className="lg:col-span-7 evvora-card p-6 sm:p-8 flex flex-col justify-between gap-7">
        <div className="space-y-6">
          <div className="space-y-2">
            <span className="evvora-eyebrow">Open calculator</span>
            <h3 className="evvora-display text-2xl sm:text-3xl font-medium text-[#1A1816]">
              What an agency your size pays
            </h3>
            <p className="text-sm text-[#68625A]">
              $325 a month covers your first five users, then $65 for each additional user. Count staff or clients — whichever is smaller.
            </p>
          </div>

          <div className="rounded-2xl bg-[#F6F6F7] p-5 space-y-6">
            <ElasticSlider
              label="Users at your agency"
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

            <div className="space-y-2 pt-2 border-t border-[#ECEBE9]">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
                <span className="font-medium text-[#1A1816]">Claims delivery</span>
                <span className="text-xs text-[#68625A]">Switch anytime</span>
              </div>
              <SegmentedControl
                label="Claims delivery method"
                fullWidth
                value={billingMode}
                onValueChange={(v) => setBillingMode(v as "hand" | "waystar")}
                options={[
                  { value: "hand", label: "Bill by hand · $0" },
                  { value: "waystar", label: "Waystar 837P · $0.75/line" },
                ]}
              />
            </div>
          </div>
        </div>

        {/* Itemized Invoice Preview (zero skeleton flash) */}
        <div className="evvora-tnum space-y-2.5 border-t border-[#F2F1F0] pt-5 text-sm">
          <div className="flex items-center justify-between text-[#46413C]">
            <span>Base subscription (first 5 users)</span>
            <span className="font-mono font-medium text-[#1A1816]">$325.00</span>
          </div>
          <div className="flex items-center justify-between text-[#46413C]">
            <span>
              Additional users ({extraUsers} &times; $65)
            </span>
            <span className="font-mono font-medium text-[#1A1816]">${(extraUsers * 65).toLocaleString("en-US")}.00</span>
          </div>
          <div className="flex items-center justify-between text-[#46413C]">
            <span>
              {billingMode === "waystar"
                ? `Est. clean claim lines (${estimatedLines} × $0.75)`
                : "837P & CSV export to bill MN-ITS by hand"}
            </span>
            <span className="font-mono font-medium text-[#1A1816]">
              ${waystarFee.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </span>
          </div>
          <div className="flex items-center justify-between text-[#2F6B4F]">
            <span>Implementation &amp; referral packet setup</span>
            <span className="font-mono font-medium">$0.00</span>
          </div>
        </div>
      </div>

      {/* Right Spotlight Card */}
      <div
        className="lg:col-span-5 rounded-2xl p-6 sm:p-8 flex flex-col justify-between gap-6"
        style={{
          background:
            "radial-gradient(85% 65% at 100% 0%, rgba(253, 242, 238, 0.95) 0%, rgba(253, 242, 238, 0) 70%), #FFFFFF",
          boxShadow: "0 0 0 1px rgba(184, 90, 63, 0.22), 0 18px 40px -24px rgba(24, 22, 21, 0.16)",
        }}
      >
        <div className="space-y-5">
          <div className="flex items-center justify-between gap-2">
            <span className="rounded-full bg-[#FDF2EE] px-3 py-1 text-xs font-semibold text-[#8F3F29]">
              Every module included
            </span>
            <span className="font-mono text-xs text-[#68625A]">Billed 1st of month</span>
          </div>

          <div>
            <div className="text-xs font-medium text-[#68625A]">Estimated monthly total</div>
            <div className="evvora-tnum flex items-baseline gap-2 mt-1">
              <span className="evvora-display text-5xl font-medium tracking-[-0.03em] text-[#1A1816]">
                ${totalMonthly.toLocaleString("en-US", { maximumFractionDigits: 2 })}
              </span>
              <span className="text-sm text-[#68625A]">/ month</span>
            </div>
          </div>

          <ul className="space-y-2.5 border-t border-[#F2F1F0] pt-5 text-sm text-[#46413C]">
            {INCLUDED.map((item) => (
              <li key={item} className="flex items-start gap-2.5">
                <Check className="mt-0.5 size-4 shrink-0 text-[#B85A3F]" aria-hidden="true" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="space-y-2.5 pt-2">
          <Button
            type="button"
            variant="primary"
            size="lg"
            onClick={() => openDemo(`Pricing inquiry: ${users} users (${billingMode})`)}
            className="w-full !rounded-[11px] !bg-[#231F1D] !border-[#231F1D] !text-white"
          >
            See EVVora with {users} users
            <ArrowRight className="size-4" aria-hidden="true" />
          </Button>
          <p className="text-center text-xs text-[#68625A]">
            Implementation is $0. Upload DHS service agreements and go live in days.
          </p>
        </div>
      </div>
    </div>
  );
}
