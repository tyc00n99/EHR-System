"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ArrowRight, ChevronDown, Menu, UserCircle2, X } from "lucide-react";
import { EvvoraWordmark } from "./evvora-wordmark";
import { useDemoDialog } from "./demo-dialog";

const EASE_OUT = [0.23, 1, 0.32, 1] as const;

export function SiteHeader() {
  const pathname = usePathname() || "/";
  const reduced = useReducedMotion() ?? false;
  const { openDemo } = useDemoDialog();

  const [bannerOpen, setBannerOpen] = useState(true);
  const [scrolled, setScrolled] = useState(false);
  const [resourcesOpen, setResourcesOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 40);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (!resourcesOpen && !mobileOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setResourcesOpen(false);
        setMobileOpen(false);
      }
    };
    const onDown = (e: MouseEvent) => {
      if (resourcesOpen && dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setResourcesOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onDown);
    };
  }, [resourcesOpen, mobileOpen]);

  return (
    <>
      {/* Top Announcement Bar (scrolls naturally above sticky navbar, matching notion.com) */}
      {bannerOpen && (
        <div className="relative z-40 border-b border-[#F0EFED] bg-white px-4 py-2 text-xs text-[#111111]">
          <div className="mx-auto flex max-w-7xl items-center justify-center gap-2.5 pr-7 text-center">
            <span className="inline-flex items-center rounded-full bg-[#050505] px-2 py-0.5 text-[11px] font-semibold text-white">
              New
            </span>
            <span className="truncate font-medium text-[#111111]">
              Submit 20 MN&#8209;ITS 837P claim lines in 0:04.8
            </span>
            <Link
              href="/#billing-race"
              className="inline-flex shrink-0 items-center gap-1 font-medium text-[#111111] hover:opacity-70"
            >
              <span>Watch the race</span>
              <ArrowRight className="size-3" aria-hidden="true" />
            </Link>
          </div>
          <button
            type="button"
            onClick={() => setBannerOpen(false)}
            aria-label="Dismiss announcement"
            className="notion-press absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-1 text-[#6B6B6B] hover:bg-[#F3F3F2] hover:text-[#050505]"
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* 3-Zone Centered-Mark Sticky Navbar (sticks cleanly at top: 0, h-16) */}
      <header
        className={`notion-glass-nav sticky top-0 z-40 transition-[border-color] duration-200 border-b ${
          scrolled ? "border-[#E6E5E3]" : "border-transparent"
        }`}
      >
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          {/* Left Zone: Navigation Links & Resources Dropdown */}
          <nav aria-label="Primary navigation" className="hidden lg:flex items-center gap-1 text-sm font-medium text-[#111111]">
            <Link
              href="/clinical"
              className={`rounded-lg px-2.5 py-1.5 transition-colors hover:bg-[#F3F3F2] ${
                pathname === "/clinical" ? "bg-[#F3F3F2] font-semibold" : ""
              }`}
            >
              Clinical
            </Link>
            <Link
              href="/practice"
              className={`rounded-lg px-2.5 py-1.5 transition-colors hover:bg-[#F3F3F2] ${
                pathname === "/practice" ? "bg-[#F3F3F2] font-semibold" : ""
              }`}
            >
              Practice
            </Link>
            <Link
              href="/questions"
              className={`rounded-lg px-2.5 py-1.5 transition-colors hover:bg-[#F3F3F2] ${
                pathname === "/questions" ? "bg-[#F3F3F2] font-semibold" : ""
              }`}
            >
              Questions
            </Link>

            <div ref={dropdownRef} className="relative">
              <button
                type="button"
                aria-expanded={resourcesOpen}
                onClick={() => setResourcesOpen((prev) => !prev)}
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 transition-colors hover:bg-[#F3F3F2] ${
                  resourcesOpen ? "bg-[#F3F3F2]" : ""
                }`}
              >
                <span>Resources</span>
                <ChevronDown
                  className={`size-3.5 text-[#555555] transition-transform duration-150 ${
                    resourcesOpen ? "rotate-180" : ""
                  }`}
                  aria-hidden="true"
                />
              </button>

              <AnimatePresence>
                {resourcesOpen && (
                  <motion.div
                    initial={reduced ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={reduced ? { opacity: 0 } : { opacity: 0, y: 4, scale: 0.98 }}
                    transition={{ duration: 0.16, ease: EASE_OUT }}
                    style={{ transformOrigin: "top left" }}
                    className="absolute left-0 top-full mt-2 w-[620px] rounded-2xl border border-[#E6E5E3] bg-white shadow-[0_18px_48px_-12px_rgba(5,5,5,0.16)] overflow-hidden"
                  >
                    <div className="grid grid-cols-3 gap-6 p-6">
                      <div className="space-y-3 border-r border-[#F0EFED] pr-4">
                        <div className="text-xs font-medium text-[#6B6B6B]">EVVora for</div>
                        <ul className="space-y-2.5 text-base font-semibold tracking-[-0.02em] text-[#050505]">
                          <li>
                            <Link href="/clinical" onClick={() => setResourcesOpen(false)} className="hover:opacity-70">
                              245D Caregivers
                            </Link>
                          </li>
                          <li>
                            <Link href="/practice" onClick={() => setResourcesOpen(false)} className="hover:opacity-70">
                              Billing Teams
                            </Link>
                          </li>
                          <li>
                            <Link href="/pricing" onClick={() => setResourcesOpen(false)} className="hover:opacity-70">
                              Growing Agencies
                            </Link>
                          </li>
                        </ul>
                      </div>

                      <div className="space-y-2.5">
                        <div className="text-xs font-medium text-[#6B6B6B]">Explore</div>
                        <ul className="space-y-2 text-sm text-[#111111]">
                          <li>
                            <Link href="/#billing-race" onClick={() => setResourcesOpen(false)} className="hover:text-[#6B6B6B]">
                              MN&#8209;ITS vs. EVVora
                            </Link>
                          </li>
                          <li>
                            <Link href="/#workflow" onClick={() => setResourcesOpen(false)} className="hover:text-[#6B6B6B]">
                              245D Workflow Tour
                            </Link>
                          </li>
                          <li>
                            <Link href="/#screens" onClick={() => setResourcesOpen(false)} className="hover:text-[#6B6B6B]">
                              Real 245D Screens
                            </Link>
                          </li>
                        </ul>
                      </div>

                      <div className="space-y-2.5">
                        <div className="text-xs font-medium text-[#6B6B6B]">Learn</div>
                        <ul className="space-y-2 text-sm text-[#111111]">
                          <li>
                            <Link href="/clinical#mar" onClick={() => setResourcesOpen(false)} className="hover:text-[#6B6B6B]">
                              Weekly MAR
                            </Link>
                          </li>
                          <li>
                            <Link href="/practice#staff-files" onClick={() => setResourcesOpen(false)} className="hover:text-[#6B6B6B]">
                              Licensor Checklist
                            </Link>
                          </li>
                          <li>
                            <Link href="/questions" onClick={() => setResourcesOpen(false)} className="hover:text-[#6B6B6B]">
                              Agency FAQ
                            </Link>
                          </li>
                        </ul>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-4 border-t border-[#F0EFED] bg-[#FBFBFB] px-6 py-3 text-xs">
                      <span className="text-[#555555]">
                        <strong className="font-semibold text-[#050505]">$0 implementation:</strong> upload DHS service agreements and go live in days.
                      </span>
                      <Link
                        href="/login"
                        onClick={() => setResourcesOpen(false)}
                        className="inline-flex shrink-0 items-center gap-1 font-medium text-[#050505] hover:opacity-70"
                      >
                        <span>Staff sign in</span>
                        <ArrowRight className="size-3" aria-hidden="true" />
                      </Link>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </nav>

          {/* Center Zone: Standalone Monochrome EVVora Wordmark */}
          <div className="flex items-center lg:absolute lg:left-1/2 lg:-translate-x-1/2">
            <Link href="/" className="notion-press inline-flex items-center py-1" aria-label="EVVora home">
              <EvvoraWordmark className="h-[22px] w-[86px]" accentColor="#050505" inkColor="#050505" />
            </Link>
          </div>

          {/* Right Zone: Pricing + Request a demo + Account icon + Scroll-reactive Pill CTA */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 text-sm font-medium">
            <Link
              href="/pricing"
              className={`hidden md:inline-flex rounded-lg px-2.5 py-1.5 text-[#111111] transition-colors hover:bg-[#F3F3F2] ${
                pathname === "/pricing" ? "bg-[#F3F3F2] font-semibold" : ""
              }`}
            >
              Pricing
            </Link>
            <button
              type="button"
              onClick={() => openDemo("Header link")}
              className="hidden lg:inline-flex rounded-lg px-2.5 py-1.5 text-[#111111] transition-colors hover:bg-[#F3F3F2]"
            >
              Request a demo
            </button>
            <Link
              href="/login"
              aria-label="Log in"
              title="Staff sign in"
              className="hidden sm:inline-flex size-8 items-center justify-center rounded-full text-[#111111] transition-colors hover:bg-[#F3F3F2]"
            >
              <UserCircle2 className="size-[19px]" strokeWidth={1.9} aria-hidden="true" />
            </Link>

            <button
              type="button"
              onClick={() => openDemo("Header CTA")}
              className={`notion-press inline-flex h-9 items-center justify-center rounded-full px-4 text-[13px] font-medium transition-colors duration-200 ${
                scrolled
                  ? "bg-[#050505] text-white hover:bg-[#232323]"
                  : "bg-[#F3F3F2] text-[#111111] hover:bg-[#E7E6E4]"
              }`}
            >
              See it in action
            </button>

            <button
              type="button"
              onClick={() => setMobileOpen((prev) => !prev)}
              aria-expanded={mobileOpen}
              aria-label={mobileOpen ? "Close menu" : "Open menu"}
              className="notion-press inline-flex size-9 items-center justify-center rounded-full bg-[#F3F3F2] text-[#111111] lg:hidden"
            >
              {mobileOpen ? <X className="size-4" aria-hidden="true" /> : <Menu className="size-4" aria-hidden="true" />}
            </button>
          </div>
        </div>

        {/* Mobile Menu Drawer */}
        {mobileOpen && (
          <div className="border-t border-[#E6E5E3] bg-white px-4 pb-5 pt-3 lg:hidden">
            <nav aria-label="Mobile navigation" className="grid gap-1">
              {[
                { href: "/", label: "Overview" },
                { href: "/clinical", label: "Clinical" },
                { href: "/practice", label: "Practice" },
                { href: "/pricing", label: "Pricing" },
                { href: "/questions", label: "Questions" },
              ].map((item) => {
                const active = pathname === item.href || (item.href === "/" && pathname === "/home");
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileOpen(false)}
                    className={`flex items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium ${
                      active ? "bg-[#F6F5F4] text-[#050505] font-semibold" : "text-[#111111] hover:bg-[#F6F5F4]"
                    }`}
                  >
                    <span>{item.label}</span>
                  </Link>
                );
              })}
              <Link
                href="/login"
                onClick={() => setMobileOpen(false)}
                className="mt-1 flex items-center justify-between rounded-xl bg-[#F3F3F2] px-3 py-2.5 text-sm font-medium text-[#111111]"
              >
                Staff sign in
              </Link>
            </nav>
          </div>
        )}
      </header>
    </>
  );
}
