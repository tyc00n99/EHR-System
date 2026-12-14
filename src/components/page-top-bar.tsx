import Link from "next/link";
import type { ReactNode } from "react";
import { VoraMark } from "@/components/assistant/vora-mark";

/**
 * The 52px bar each office page draws at its top (Dec 12, 2026), now the spine carries the
 * navigation: where you are on the left, one quiet action on the right. It reaches the edges of
 * the workspace by undoing `main`'s padding.
 */
export function PageTopBar({ children, right, glass }: { children: ReactNode; right?: ReactNode; /** Sticky and translucent over the scrolling list (Clients, Team). */ glass?: boolean }) {
  return (
    <div data-page-top-bar className={`-mx-4 -mt-5 flex h-[52px] shrink-0 items-center gap-3 px-4 md:-mx-8 md:-mt-6 md:px-8 ${glass ? "sticky -top-5 md:-top-6 z-20 mb-6 border-b border-[#EAE6E1] bg-white/85 backdrop-blur-md backdrop-saturate-150" : "mb-2"}`}>
      <div className="flex min-w-0 flex-1 items-center gap-2 text-[13.5px]">{children}</div>
      {right && <div className="flex shrink-0 items-center gap-2">{right}</div>}
    </div>
  );
}

/** "Care Delivery / Clients": quiet crumbs, the last one in ink. */
export function Crumbs({ items }: { items: { label: ReactNode; href?: string }[] }) {
  return (
    <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-2">
      {items.map((it, i) => {
        const last = i === items.length - 1;
        return (
          <span key={i} className="flex min-w-0 items-center gap-2">
            {i > 0 && <span aria-hidden className="text-[#C9C4BD]">/</span>}
            {it.href && !last
              ? <Link href={it.href} className="truncate text-[#8C857D] hover:text-[#1A1816]">{it.label}</Link>
              : <span className={last ? "truncate font-medium text-[#1A1816]" : "truncate text-[#8C857D]"} aria-current={last ? "page" : undefined}>{it.label}</span>}
          </span>
        );
      })}
    </nav>
  );
}

/** A quiet pill that hands a question to Vora on the home workspace. */
export function AskAiPill({ label, question }: { label: string; question: string }) {
  return (
    <Link href={`/?q=${encodeURIComponent(question)}`} aria-label={label} className="vora-trigger inline-flex h-8 items-center gap-1.5 rounded-full px-3 max-sm:px-2 text-[13px] font-medium text-[#46413C] ring-1 ring-[#181615]/8 transition-colors hover:bg-[#FAFAFA] hover:text-[#1A1816]">
      <VoraMark size={18} state="idle" /><span className="max-sm:sr-only">{label}</span>
    </Link>
  );
}
