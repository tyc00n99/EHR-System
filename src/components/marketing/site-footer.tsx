"use client";

import Link from "next/link";
import { EvvoraWordmark } from "./evvora-wordmark";
import { useDemoDialog } from "./demo-dialog";

export function SiteFooter() {
  const { openDemo } = useDemoDialog();

  return (
    <footer className="border-t border-[#ECEBE9] bg-[#FAFAFA] text-[#1A1816]">
      <div className="mx-auto max-w-6xl px-4 pb-10 pt-14 sm:px-6 sm:pt-16">
        <div className="grid grid-cols-1 gap-10 md:grid-cols-12">
          <div className="md:col-span-4 space-y-4">
            <Link href="/" aria-label="EVVora home" className="inline-block">
              <EvvoraWordmark className="h-[24px] w-[92px]" />
            </Link>
            <p className="max-w-xs text-sm leading-relaxed text-[#68625A]">
              EVV, service notes, MAR, and MN&#8209;ITS billing in one calm record for Minnesota 245D agencies.
            </p>
            <p className="text-xs font-medium text-[#8F3F29]">Built for Minnesota Chapter 245D</p>
          </div>

          <div className="grid grid-cols-2 gap-8 sm:grid-cols-4 md:col-span-8">
            <div className="space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-[0.06em] text-[#8C857D]">Product</h3>
              <ul className="space-y-2 text-sm text-[#46413C]">
                <li><Link href="/#billing-race" className="hover:text-[#1A1816]">MN&#8209;ITS vs. EVVora</Link></li>
                <li><Link href="/#tour" className="hover:text-[#1A1816]">Product tour</Link></li>
                <li><Link href="/#screens" className="hover:text-[#1A1816]">245D screens</Link></li>
                <li><Link href="/pricing" className="hover:text-[#1A1816]">Pricing</Link></li>
              </ul>
            </div>

            <div className="space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-[0.06em] text-[#8C857D]">Clinical</h3>
              <ul className="space-y-2 text-sm text-[#46413C]">
                <li><Link href="/clinical" className="hover:text-[#1A1816]">Service notes</Link></li>
                <li><Link href="/clinical#mar" className="hover:text-[#1A1816]">Medication record</Link></li>
                <li><Link href="/clinical#signatures" className="hover:text-[#1A1816]">Client signature</Link></li>
              </ul>
            </div>

            <div className="space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-[0.06em] text-[#8C857D]">Operations</h3>
              <ul className="space-y-2 text-sm text-[#46413C]">
                <li><Link href="/practice" className="hover:text-[#1A1816]">Billing and claims</Link></li>
                <li><Link href="/practice#claims" className="hover:text-[#1A1816]">EVV compliance</Link></li>
                <li><Link href="/practice#staff-files" className="hover:text-[#1A1816]">Personnel checklist</Link></li>
                <li><Link href="/questions" className="hover:text-[#1A1816]">Questions</Link></li>
              </ul>
            </div>

            <div className="space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-[0.06em] text-[#8C857D]">Account</h3>
              <ul className="space-y-2 text-sm text-[#46413C]">
                <li>
                  <button
                    type="button"
                    onClick={() => openDemo("Footer walkthrough")}
                    className="text-left hover:text-[#1A1816]"
                  >
                    Book a walkthrough
                  </button>
                </li>
                <li><a href="mailto:demo@evvora.com?subject=EVVora%20walkthrough" className="hover:text-[#1A1816]">Email demo@evvora.com</a></li>
                <li><Link href="/login" className="font-medium text-[#1A1816] hover:text-[#8F3F29]">Staff sign in</Link></li>
              </ul>
            </div>
          </div>
        </div>

        <div className="mt-12 flex flex-wrap items-center justify-between gap-4 border-t border-[#ECEBE9] pt-6 text-xs text-[#68625A]">
          <span>&copy; 2026 EVVora. Made for Minnesota 245D providers.</span>
          <span>HHAeXchange v2 API &middot; MN&#8209;ITS 837P &middot; $0 Implementation</span>
        </div>

        {/* Low-contrast architectural watermark (Arc UI footer nod, light alabaster edition) */}
        <div className="mt-10 overflow-hidden select-none opacity-[0.055]" aria-hidden="true">
          <EvvoraWordmark className="h-auto w-full" accentColor="#1A1816" inkColor="#1A1816" />
        </div>
      </div>
    </footer>
  );
}
