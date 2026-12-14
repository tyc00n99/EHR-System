"use client";

import Image from "next/image";
import Link from "next/link";
import { useRef } from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";

const SCREEN_CARDS = [
  {
    id: "record",
    tag: "Clients & Authorizations",
    title: "Units left, care team & signing code",
    bg: "linear-gradient(135deg, #1E3A34 0%, #2D5A4C 100%)",
    src: "/site/img/screen-record.jpg",
    alt: "EVVora client record showing authorizations with units left, care team and signing code",
    width: 2000,
    height: 1083,
  },
  {
    id: "mar",
    tag: "Medication Record",
    title: "Weekly MAR with dose initials",
    bg: "linear-gradient(135deg, #273246 0%, #3E4D6B 100%)",
    src: "/site/img/screen-mar.jpg",
    alt: "EVVora weekly medication administration record with given, refused and held marks",
    width: 1600,
    height: 908,
  },
  {
    id: "note",
    tag: "Licensor Ready",
    title: "Single-page printed daily note",
    bg: "linear-gradient(135deg, #4B2E26 0%, #7C4435 100%)",
    src: "/site/img/screen-note.jpg",
    alt: "EVVora printed daily service note with narrative, supports and outcomes",
    width: 1600,
    height: 1224,
  },
  {
    id: "notes",
    tag: "Audit & Review",
    title: "Every visit filterable by period",
    bg: "linear-gradient(135deg, #262626 0%, #444444 100%)",
    src: "/site/img/notes.jpg",
    alt: "EVVora notes list with hours, unsigned flags and EVV status",
    width: 1600,
    height: 800,
  },
  {
    id: "evv",
    tag: "HHAeXchange v2",
    title: "Compliance & aggregator IDs",
    bg: "linear-gradient(135deg, #213B4D 0%, #2E5A75 100%)",
    src: "/site/img/screen-evv.jpg",
    alt: "EVVora HHAeXchange compliance queue with visit status and due dates",
    width: 1600,
    height: 1039,
  },
] as const;

export function ScreensDeck() {
  const scrollerRef = useRef<HTMLDivElement>(null);

  const scrollDeck = (dir: -1 | 1) => {
    const el = scrollerRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * 420, behavior: "smooth" });
  };

  return (
    <div id="screens" className="space-y-8">
      {/* Split Notion Section Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-5">
        <div className="space-y-2.5">
          <h2 className="notion-h2 text-3xl sm:text-5xl">The real product, not a mockup.</h2>
          <p className="notion-prose text-base text-[#555555]">
            Captured straight from EVVora — the exact workspace your caregivers and office team open every shift.
          </p>
        </div>
        <Link
          href="/clinical"
          className="notion-press notion-pill-primary h-10 px-5 text-sm shrink-0 self-start md:self-auto"
        >
          How agencies use it
        </Link>
      </div>

      {/* Horizontal Scrollable Showcase Deck (exact Notion carousel cards) */}
      <div
        ref={scrollerRef}
        className="flex gap-5 overflow-x-auto pb-2 snap-x snap-mandatory [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {SCREEN_CARDS.map((card) => (
          <article
            key={card.id}
            className="snap-start shrink-0 w-[86vw] sm:w-[390px] rounded-[20px] border border-[#E6E5E3] bg-white overflow-hidden flex flex-col shadow-[0_2px_10px_rgba(5,5,5,0.03)]"
          >
            <div className="px-6 pt-6 pb-5 text-white space-y-1.5" style={{ background: card.bg }}>
              <div className="text-xs font-medium text-white/75">{card.tag}</div>
              <h3 className="text-lg font-semibold tracking-[-0.02em] leading-snug text-white">{card.title}</h3>
            </div>
            <div className="bg-[#F6F5F4] p-4 flex-1 flex items-center">
              <div className="w-full overflow-hidden rounded-xl border border-[#E6E5E3] bg-white shadow-[0_8px_24px_-12px_rgba(5,5,5,0.12)]">
                <Image
                  src={card.src}
                  alt={card.alt}
                  width={card.width}
                  height={card.height}
                  priority
                  className="h-[220px] w-full object-cover object-top"
                  sizes="(max-width: 640px) 86vw, 390px"
                />
              </div>
            </div>
          </article>
        ))}
      </div>

      {/* Bottom-right Circular Arrow Controls */}
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={() => scrollDeck(-1)}
          aria-label="Scroll screens left"
          className="notion-press grid size-10 place-items-center rounded-full border border-[#E6E5E3] bg-white text-[#111111] hover:bg-[#F3F3F2]"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => scrollDeck(1)}
          aria-label="Scroll screens right"
          className="notion-press grid size-10 place-items-center rounded-full border border-[#E6E5E3] bg-white text-[#111111] hover:bg-[#F3F3F2]"
        >
          <ArrowRight className="size-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
