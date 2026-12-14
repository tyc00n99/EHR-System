"use client";

import Link from "next/link";
import { EvvoraWordmark } from "./evvora-wordmark";
import { useDemoDialog } from "./demo-dialog";

export function SiteFooter() {
  const { openDemo } = useDemoDialog();

  return (
    <footer className="border-t border-[#E6E5E3] bg-white text-[#111111]">
      <div className="mx-auto max-w-6xl px-4 pb-12 pt-16 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 gap-12 lg:grid-cols-12">
          {/* Left Editorial Pull-Quote Column (exact Notion footer cadence) */}
          <div className="lg:col-span-4 space-y-6">
            <Link href="/" aria-label="EVVora home" className="inline-block">
              <EvvoraWordmark className="h-[24px] w-[92px]" accentColor="#050505" inkColor="#050505" />
            </Link>

            <blockquote className="space-y-2.5 max-w-xs">
              <p className="notion-quote text-lg leading-[1.45] text-[#111111]">
                “Records should follow care as it happens, never keep staff typing late on Friday.”
              </p>
              <footer className="text-xs text-[#6B6B6B]">Built for Minnesota Chapter 245D</footer>
            </blockquote>
          </div>

          {/* Right 4 Clean Link Columns */}
          <div className="grid grid-cols-2 gap-8 sm:grid-cols-4 lg:col-span-8">
            <div className="space-y-3">
              <h3 className="text-xs font-medium text-[#6B6B6B]">Product</h3>
              <ul className="space-y-2.5 text-sm text-[#111111]">
                <li><Link href="/#billing-race" className="hover:underline underline-offset-4">MN&#8209;ITS vs. EVVora</Link></li>
                <li><Link href="/#workflow" className="hover:underline underline-offset-4">Workflow tour</Link></li>
                <li><Link href="/#screens" className="hover:underline underline-offset-4">245D screens</Link></li>
                <li><Link href="/pricing" className="hover:underline underline-offset-4">Pricing</Link></li>
              </ul>
            </div>

            <div className="space-y-3">
              <h3 className="text-xs font-medium text-[#6B6B6B]">Clinical</h3>
              <ul className="space-y-2.5 text-sm text-[#111111]">
                <li><Link href="/clinical" className="hover:underline underline-offset-4">Service notes</Link></li>
                <li><Link href="/clinical#mar" className="hover:underline underline-offset-4">Weekly MAR</Link></li>
                <li><Link href="/clinical#signatures" className="hover:underline underline-offset-4">Client signing codes</Link></li>
                <li><Link href="/questions" className="hover:underline underline-offset-4">Audit tracker</Link></li>
              </ul>
            </div>

            <div className="space-y-3">
              <h3 className="text-xs font-medium text-[#6B6B6B]">Operations</h3>
              <ul className="space-y-2.5 text-sm text-[#111111]">
                <li><Link href="/practice" className="hover:underline underline-offset-4">Billing and claims</Link></li>
                <li><Link href="/practice#claims" className="hover:underline underline-offset-4">HHAeXchange v2</Link></li>
                <li><Link href="/practice#staff-files" className="hover:underline underline-offset-4">Licensor checklist</Link></li>
                <li><Link href="/practice#payroll" className="hover:underline underline-offset-4">Payroll hours</Link></li>
              </ul>
            </div>

            <div className="space-y-3">
              <h3 className="text-xs font-medium text-[#6B6B6B]">Account</h3>
              <ul className="space-y-2.5 text-sm text-[#111111]">
                <li>
                  <button
                    type="button"
                    onClick={() => openDemo("Footer walkthrough")}
                    className="text-left hover:underline underline-offset-4"
                  >
                    Request a demo
                  </button>
                </li>
                <li><a href="mailto:demo@evvora.com?subject=EVVora%20walkthrough" className="hover:underline underline-offset-4">demo@evvora.com</a></li>
                <li><Link href="/login" className="hover:underline underline-offset-4">Staff sign in</Link></li>
              </ul>
            </div>
          </div>
        </div>

        {/* Bottom Legal Row & Notion-Style Pill Selector */}
        <div className="mt-14 flex flex-wrap items-center justify-between gap-4 border-t border-[#F0EFED] pt-6 text-xs text-[#6B6B6B]">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <span>&copy; 2026 EVVora</span>
            <span>Minnesota 245D</span>
            <span>HHAeXchange v2 &middot; MN&#8209;ITS 837P</span>
          </div>

          <span className="inline-flex items-center gap-2 rounded-full border border-[#E6E5E3] bg-white px-3.5 py-1.5 text-xs font-medium text-[#111111]">
            <span className="size-1.5 rounded-full bg-[#050505]" aria-hidden="true" />
            Minnesota (USD)
          </span>
        </div>
      </div>
    </footer>
  );
}
