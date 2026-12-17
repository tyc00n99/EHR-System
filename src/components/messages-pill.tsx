"use client";

import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { cx } from "@/components/kit";
import { MessagesBubbleIcon } from "@/components/pipeline-icons";

// The sheet carries the whole conversation UI; load it the first time someone opens it.
const loadSheet = () => import("@/app/(app)/messages/continuity-sheet");
const ContinuitySheet = dynamic(() => loadSheet().then((m) => m.ContinuitySheet), { ssr: false });

// Hovering the pill fetches the sheet's code and the list, so the click opens a filled sheet.
let warmed = 0;
function warmSheet() {
  if (Date.now() - warmed < 15000) return;
  warmed = Date.now();
  void loadSheet();
  void import("@/app/(app)/messages/pane-cache").then((m) => m.loadInbox());
}

/**
 * The Messages door (Dec 12, 2026): a 48px white pill pinned bottom-right on every screen but
 * Messages itself. A clay count shows what is waiting. Pressing it opens the floating Continuity
 * sheet above it, so a reply never means leaving the page you are on; ⤢ in the sheet opens the
 * full Messages page.
 */
export function MessagesPill({ unread, side = "right" }: { unread: number; /** Left beside the corner hub, in the caregiver shell. */ side?: "left" | "right" }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  if (path.startsWith("/messages")) return null;
  const label = unread ? `Messages, ${unread} unread` : "Messages, all caught up";
  return (
    <>
      <button type="button" onClick={() => setOpen((o) => !o)} onPointerEnter={warmSheet} onFocus={warmSheet} aria-label={label} aria-expanded={open} title="Messages" data-messages-pill={side}
        className={cx(
          "fixed bottom-6 z-30 flex", side === "right" ? "right-6" : "left-[26px]", " h-12 items-center gap-2.5 rounded-full bg-white pl-[18px] pr-[14px]",
          "shadow-[0_0_0_1px_rgba(24,22,21,0.10),0_10px_28px_-8px_rgba(24,22,21,0.16)] transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#FAFAFA] active:scale-[0.97]",
          !unread && "pr-[18px]",
          open && "max-md:hidden",
        )}>
        <MessagesBubbleIcon size={20} />
        <span className="text-[14.5px] font-semibold text-[#1A1816]">Messages</span>
        {unread > 0 && <span className="flex h-[22px] min-w-[22px] items-center justify-center rounded-full bg-[#B85A3F] px-1.5 text-[12px] font-semibold text-white [font-variant-numeric:tabular-nums]">{unread > 99 ? "99+" : unread}</span>}
      </button>
      {open && <ContinuitySheet side={side} onClose={() => setOpen(false)} />}
    </>
  );
}
