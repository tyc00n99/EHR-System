"use client";

import { MessageCircle } from "lucide-react";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { cx } from "@/components/kit";

// The sheet carries the whole conversation UI; load it the first time someone opens it.
const ContinuitySheet = dynamic(() => import("@/app/(app)/messages/continuity-sheet").then((m) => m.ContinuitySheet), { ssr: false });

/**
 * The Messages door (Dec 10, 2026): a pill pinned bottom-left on every screen. "All caught up"
 * when nothing is waiting, a blue pill with the count when something is. Pressing it opens the
 * floating Continuity sheet above it, so a reply never means leaving the page you are on. On
 * Messages itself the pill steps aside. On phones it is the circle alone.
 */
export function MessagesPill({ unread }: { unread: number }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  if (path === "/messages" || path.startsWith("/messages/")) return null;
  const label = unread ? `Messages, ${unread} unread` : "Messages, all caught up";
  return (
    <>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-label={label} aria-expanded={open} title="Messages"
        className={cx(
          "fixed bottom-6 left-[26px] z-40 flex items-center gap-2.5 rounded-full shadow-[0_8px_24px_rgba(15,23,42,0.16)] transition-colors",
          "h-[46px] p-[6px] md:pr-5",
          unread ? "bg-[var(--imsg-blue)] text-white" : "bg-white text-[var(--imsg-ink)]",
          open && "max-md:hidden",
        )}>
        <span className={cx("relative grid size-[34px] shrink-0 place-items-center rounded-full", unread ? "bg-white/20" : "bg-[var(--imsg-sky)] text-[var(--imsg-blue)]")}>
          <MessageCircle className="size-[18px]" strokeWidth={2} />
          {unread > 0 && <span className="absolute -right-1 -top-1 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-white px-1 text-[11px] font-bold leading-none text-[var(--imsg-blue)] md:hidden">{unread > 99 ? "99+" : unread}</span>}
        </span>
        <span className="hidden text-left leading-[1.15] md:block">
          <span className="block text-[14px] font-semibold">Messages</span>
          <span className={cx("block text-[12px]", unread ? "text-white/85" : "text-[var(--imsg-muted)]")}>{unread ? `${unread} unread` : "All caught up"}</span>
        </span>
      </button>
      {open && <ContinuitySheet onClose={() => setOpen(false)} />}
    </>
  );
}
