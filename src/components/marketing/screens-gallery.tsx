"use client";

import Image from "next/image";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/arc/tabs/tabs";

const SCREENS = [
  {
    id: "record",
    tab: "Client record",
    url: "evvora / clients / overview",
    title: "Client record",
    caption: "Authorizations with 15‑minute units remaining, assigned care team, and private client signing code on one clean screen.",
    src: "/site/img/screen-record.jpg",
    alt: "EVVora client record showing authorizations with units left, the care team and the signing code",
    width: 2000,
    height: 1083,
  },
  {
    id: "mar",
    tab: "Weekly MAR",
    url: "evvora / clients / medication",
    title: "Weekly MAR",
    caption: "Each scheduled dose marked given, refused, held, or missed during the visit — with caregiver initials and never rewriting past days.",
    src: "/site/img/screen-mar.jpg",
    alt: "EVVora weekly medication administration record with given, refused and held marks and caregiver initials",
    width: 1600,
    height: 908,
  },
  {
    id: "note",
    tab: "Daily note",
    url: "evvora / notes / daily service note",
    title: "Daily service note",
    caption: "The printed single‑page service note a Minnesota DHS licensor reads, built directly from verified visit facts.",
    src: "/site/img/screen-note.jpg",
    alt: "EVVora printed daily service note with narrative, supports, outcomes and medication administration",
    width: 1600,
    height: 1224,
  },
  {
    id: "notes",
    tab: "Notes queue",
    url: "evvora / notes",
    title: "Notes",
    caption: "Every visit with its hours, unsigned flags, and HHAeXchange EVV status, filterable by pay period.",
    src: "/site/img/notes.jpg",
    alt: "EVVora notes list with hours, unsigned flags and EVV status for each visit",
    width: 1600,
    height: 800,
  },
] as const;

export function ScreensGallery() {
  return (
    <div id="screens" className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div className="space-y-2">
          <span className="evvora-eyebrow">Real software screens</span>
          <h2 className="evvora-display text-3xl sm:text-4xl font-medium tracking-[-0.02em] text-[#1A1816] leading-[1.12]">
            The real product, not a mockup.
          </h2>
          <p className="evvora-prose text-sm sm:text-base text-[#68625A]">
            Screens captured straight from EVVora with a sample agency — the exact Pure White &amp; Terracotta Clay workspace your office and caregivers use.
          </p>
        </div>
      </div>

      <Tabs defaultValue="record" className="w-full">
        <TabsList aria-label="EVVora product screens">
          {SCREENS.map((s) => (
            <TabsTrigger key={s.id} value={s.id}>
              {s.tab}
            </TabsTrigger>
          ))}
        </TabsList>

        {SCREENS.map((s) => (
          <TabsContent key={s.id} value={s.id} className="pt-3">
            <div className="evvora-card overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F2F1F0] bg-[#FAFAFA] px-4 py-3">
                <div className="flex items-center gap-2">
                  <span className="inline-flex gap-1.5" aria-hidden="true">
                    <span className="size-2.5 rounded-full bg-[#E9E8E6]" />
                    <span className="size-2.5 rounded-full bg-[#E9E8E6]" />
                    <span className="size-2.5 rounded-full bg-[#E9E8E6]" />
                  </span>
                  <span className="font-mono text-xs text-[#68625A]">{s.url}</span>
                </div>
                <span className="text-xs font-medium text-[#8F3F29]">Option 1W &middot; Live capture</span>
              </div>
              <div className="bg-[#F6F6F7] p-3 sm:p-6">
                <div className="overflow-hidden rounded-xl shadow-[0_0_0_1px_rgba(24,22,21,0.08),0_16px_40px_-20px_rgba(24,22,21,0.2)] bg-white">
                  <Image
                    src={s.src}
                    alt={s.alt}
                    width={s.width}
                    height={s.height}
                    priority={s.id === "record"}
                    className="h-auto w-full object-cover"
                    sizes="(max-width: 768px) 100vw, 1100px"
                  />
                </div>
              </div>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-t border-[#F2F1F0] px-5 py-4">
                <div className="text-sm font-semibold text-[#1A1816]">{s.title}</div>
                <p className="text-xs sm:text-sm text-[#68625A]">{s.caption}</p>
              </div>
            </div>
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
}
