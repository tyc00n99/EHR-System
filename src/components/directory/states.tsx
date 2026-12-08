"use client";

import "./directory.css";
import Link from "next/link";
import { CircleAlert, RotateCcw } from "@keyline-icons/react";

export function DirectorySkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div aria-busy="true" aria-label="Loading directory" className="ux-scope ux-canvas space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-2">
          <div className="h-7 w-32 rounded-[6px] bg-[#e2e8f0]/75 motion-safe:animate-pulse" />
          <div className="h-4 w-64 max-w-full rounded bg-[#e2e8f0]/55 motion-safe:animate-pulse" />
        </div>
        <div className="h-8 w-28 rounded-[8px] bg-[#e2e8f0]/75 motion-safe:animate-pulse" />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#eaecf0] pb-2">
        <div className="h-6 w-56 max-w-full rounded bg-[#e2e8f0]/50 motion-safe:animate-pulse" />
        <div className="h-4 w-40 rounded bg-[#e2e8f0]/45 motion-safe:animate-pulse" />
      </div>

      <div>
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="flex items-center gap-4 border-b border-[#f1f5f9] py-3.5">
            <div className="size-8 shrink-0 rounded-full bg-[#e2e8f0]/75 motion-safe:animate-pulse" />
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="h-4 w-44 rounded bg-[#e2e8f0]/75 motion-safe:animate-pulse" />
              <div className="h-3 w-28 rounded bg-[#e2e8f0]/50 motion-safe:animate-pulse" />
            </div>
            <div className="hidden h-4 w-28 rounded bg-[#e2e8f0]/55 sm:block motion-safe:animate-pulse" />
            <div className="h-5 w-20 rounded-full bg-[#e2e8f0]/65 motion-safe:animate-pulse" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function DetailSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading record" className="ux-scope ux-canvas space-y-6">
      <div className="-mx-4 -mt-5 border-b border-[#eaecf0] bg-white px-4 pt-4 md:-mx-8 md:-mt-6 md:px-8">
        <div className="mb-2 h-3 w-32 rounded bg-[#e2e8f0]/60 motion-safe:animate-pulse" />
        <div className="flex flex-wrap items-center gap-4 pb-3.5">
          <div className="size-10 rounded-full bg-[#e2e8f0]/80 motion-safe:animate-pulse" />
          <div className="flex-1 space-y-2">
            <div className="h-6 w-52 rounded-[6px] bg-[#e2e8f0]/80 motion-safe:animate-pulse" />
            <div className="h-3.5 w-72 max-w-full rounded bg-[#e2e8f0]/55 motion-safe:animate-pulse" />
          </div>
          <div className="h-8 w-24 rounded-[8px] bg-[#e2e8f0]/70 motion-safe:animate-pulse" />
        </div>
        <div className="flex gap-3 py-2.5">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-5 w-20 rounded bg-[#e2e8f0]/60 motion-safe:animate-pulse" />
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-6 lg:flex-row">
        <div className="min-w-0 flex-1 space-y-4">
          <div className="h-44 rounded-[12px] border border-[#eaecf0] bg-white p-5 motion-safe:animate-pulse" />
          <div className="h-56 rounded-[12px] border border-[#eaecf0] bg-white p-5 motion-safe:animate-pulse" />
        </div>
        <div className="w-full shrink-0 space-y-5 lg:w-[272px] lg:border-l lg:border-[#eaecf0] lg:pl-7">
          <div className="h-36 rounded bg-[#e2e8f0]/40 motion-safe:animate-pulse" />
          <div className="h-40 rounded bg-[#e2e8f0]/40 motion-safe:animate-pulse" />
        </div>
      </div>
    </div>
  );
}

export function SectionError({
  title = "Something went wrong",
  message,
  backHref,
  backLabel,
  onRetry,
}: {
  title?: string;
  message?: string;
  backHref: string;
  backLabel: string;
  onRetry: () => void;
}) {
  return (
    <div className="ux-scope ux-canvas">
      <div
        role="alert"
        className="mx-auto my-8 max-w-lg rounded-[12px] border border-[#fecaca] bg-white p-6"
      >
        <div className="flex items-start gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-[8px] bg-[#fee2e2] text-[#b42318]">
            <CircleAlert className="size-5" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-[16px] font-semibold text-[#0f172a]">{title}</div>
            <p className="ux-muted mt-1 text-[13.5px] leading-5">
              {message || "This view could not be loaded right now. Try again or return to the list."}
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onRetry}
                className="inline-flex h-8 items-center gap-1.5 rounded-[8px] bg-primary px-3 text-[13px] font-medium text-primary-foreground hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <RotateCcw className="size-3.5" aria-hidden="true" />
                Try again
              </button>
              <Link
                href={backHref}
                className="inline-flex h-8 items-center rounded-[8px] border border-[#e5e7eb] bg-white px-3 text-[13px] font-medium text-[#334155] hover:bg-[#f8fafc] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                {backLabel}
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
