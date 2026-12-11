"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Clock3, MessageCircle, UserRound } from "lucide-react";
import { cx } from "@/components/kit";

/**
 * The caregiver's phone tab bar (Dec 11, 2026): Shift, My Hub, Messages. Phones only; desktop keeps
 * the corner hub. The bar sits on the home indicator's safe area, and the active tab is the clay
 * wash, the one place clay means "you are here".
 */
const TABS = [
  { href: "/clock", label: "Shift", icon: Clock3 },
  { href: "/me", label: "My Hub", icon: UserRound },
  { href: "/messages", label: "Messages", icon: MessageCircle },
] as const;

export function DspTabBar({ unread }: { unread: number }) {
  const path = usePathname();
  return (
    <nav aria-label="Caregiver" className="dsp-tabbar fixed inset-x-0 bottom-0 z-40 bg-white/95 shadow-[0_-1px_0_rgba(24,22,21,0.06)] backdrop-blur md:hidden">
      <ul className="mx-auto flex max-w-[460px] items-stretch gap-1 px-3 pt-1.5 pb-1.5">
        {TABS.map((t) => {
          const on = path === t.href || path.startsWith(`${t.href}/`);
          const Icon = t.icon;
          return (
            <li key={t.href} className="flex-1">
              <Link href={t.href} aria-current={on ? "page" : undefined}
                className={cx("press relative flex h-[56px] flex-col items-center justify-center gap-0.5 rounded-[14px] text-[13px] font-medium", on ? "bg-[#FDF2EE] text-[#8F3F29]" : "text-[#68625A]")}>
                <span className="relative">
                  <Icon aria-hidden className="size-[22px]" strokeWidth={1.8} />
                  {t.href === "/messages" && unread > 0 && (
                    <span className="absolute -right-2.5 -top-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#A62B2B] px-1 text-[11px] font-semibold leading-none text-white tabular-nums" aria-label={`${unread} unread`}>{unread > 99 ? "99+" : unread}</span>
                  )}
                </span>
                {t.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
