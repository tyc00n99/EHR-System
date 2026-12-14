"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { LayoutGroup, motion, useReducedMotion } from "motion/react";
import { Menu, X } from "lucide-react";
import { Button } from "@/components/arc/button/button";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import { EvvoraWordmark } from "./evvora-wordmark";
import { useDemoDialog } from "./demo-dialog";

const NAV_ITEMS = [
  { href: "/", match: ["/", "/home"], label: "Overview" },
  { href: "/clinical", match: ["/clinical"], label: "Clinical" },
  { href: "/practice", match: ["/practice"], label: "Practice" },
  { href: "/pricing", match: ["/pricing"], label: "Pricing" },
  { href: "/questions", match: ["/questions"], label: "Questions" },
] as const;

export function SiteHeader() {
  const pathname = usePathname() || "/";
  const reduced = useReducedMotion() ?? false;
  const { openDemo } = useDemoDialog();
  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileOpen]);

  return (
    <header
      className={`evvora-glass-header sticky top-0 z-40 transition-shadow duration-200 ${
        scrolled ? "border-b border-[#ECEBE9]/90 shadow-[0_1px_0_rgba(24,22,21,0.05)]" : "border-b border-transparent"
      }`}
    >
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
        <Link href="/" className="evvora-pressable inline-flex items-center rounded-md py-1" aria-label="EVVora home">
          <EvvoraWordmark className="h-[22px] w-[84px]" />
        </Link>

        {/* Centered Arc-inspired pill navigation track */}
        <LayoutGroup id="marketing-nav">
          <nav
            aria-label="Main navigation"
            className="hidden md:flex items-center gap-0.5 rounded-full bg-[#F6F6F7] p-1 shadow-[0_0_0_1px_rgba(24,22,21,0.05)]"
          >
            {NAV_ITEMS.map((item) => {
              const active = (item.match as readonly string[]).includes(pathname);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`relative rounded-full px-3.5 py-1.5 text-[13px] font-medium transition-colors duration-150 ${
                    active ? "text-[#1A1816]" : "text-[#68625A] hover:text-[#1A1816]"
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="nav-active-pill"
                      transition={reduced ? { duration: 0 } : motionTokens.spring.morph}
                      className="absolute inset-0 rounded-full bg-white shadow-[0_1px_3px_rgba(24,22,21,0.08),0_0_0_1px_rgba(24,22,21,0.05)]"
                      aria-hidden="true"
                    />
                  )}
                  <span className="relative z-10">{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </LayoutGroup>

        <div className="flex items-center gap-2 sm:gap-3">
          <Link
            href="/login"
            className="hidden sm:inline-flex items-center rounded-[9px] px-3 py-1.5 text-[13px] font-medium text-[#68625A] transition-colors hover:bg-[#F6F6F7] hover:text-[#1A1816]"
          >
            Log in
          </Link>
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={() => openDemo()}
            className="!rounded-full !bg-[#231F1D] !border-[#231F1D] !px-4 !text-[13px] !text-white"
          >
            See it in action
          </Button>
          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-expanded={mobileOpen}
            aria-label={mobileOpen ? "Close menu" : "Open menu"}
            className="evvora-pressable inline-flex size-9 items-center justify-center rounded-full bg-[#F6F6F7] text-[#1A1816] md:hidden"
          >
            {mobileOpen ? <X className="size-4" aria-hidden="true" /> : <Menu className="size-4" aria-hidden="true" />}
          </button>
        </div>
      </div>

      {/* Mobile Navigation Drawer */}
      {mobileOpen && (
        <div className="border-t border-[#ECEBE9] bg-white px-4 pb-5 pt-3 md:hidden">
          <nav aria-label="Mobile navigation" className="grid gap-1">
            {NAV_ITEMS.map((item) => {
              const active = (item.match as readonly string[]).includes(pathname);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileOpen(false)}
                  className={`flex items-center justify-between rounded-[10px] px-3 py-2.5 text-sm font-medium ${
                    active ? "bg-[#FDF2EE] text-[#8F3F29]" : "text-[#1A1816] hover:bg-[#F6F6F7]"
                  }`}
                >
                  <span>{item.label}</span>
                  {active && <span className="size-1.5 rounded-full bg-[#B85A3F]" aria-hidden="true" />}
                </Link>
              );
            })}
            <Link
              href="/login"
              onClick={() => setMobileOpen(false)}
              className="mt-1 flex items-center justify-between rounded-[10px] bg-[#F6F6F7] px-3 py-2.5 text-sm font-medium text-[#1A1816]"
            >
              Staff sign in
            </Link>
          </nav>
        </div>
      )}
    </header>
  );
}
