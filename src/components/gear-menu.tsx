"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactElement, type ReactNode } from "react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Icon } from "@/components/icons";
import type { GearGroup } from "@/lib/nav";

/**
 * The gear popover (Dec 14, 2026, Tycoon's screenshot 1): a frosted sheet that grows from its corner on
 * a transition (`.gear-pop` in globals.css), so a second click mid-open reverses it. Opened from the
 * keyboard it appears at once. Settings carries its ⌘, hint.
 */
export function GearMenu({ gear, trigger, align = "end", side = "bottom", onNavigate }: { gear: GearGroup[]; trigger: ReactElement; align?: "start" | "end"; side?: "top" | "bottom" | "right"; onNavigate?: () => void }) {
  const [instant, setInstant] = useState(false);
  if (!gear.length) return null;
  return (
    <DropdownMenu onOpenChange={(_open, details) => setInstant(Boolean(details?.event && "key" in details.event))}>
      <DropdownMenuTrigger render={trigger} />
      <DropdownMenuContent align={align} side={side} sideOffset={6} data-instant={instant || undefined} className="gear-pop w-64">
        {gear.map((g, i) => (
          <DropdownMenuGroup key={g.label}>
            {i > 0 && <DropdownMenuSeparator className="bg-[#ECEBE9]" />}
            <DropdownMenuLabel className="text-[12px] font-medium uppercase tracking-[0.11em] text-[#8C857D]">{g.label}</DropdownMenuLabel>
            {g.items.map((it) => {
              const Ic = Icon[it.icon];
              return (
                <DropdownMenuItem key={it.href} render={<Link href={it.href} onClick={onNavigate} />} className="gap-2.5 text-[14px] text-[#1A1816]">
                  <Ic size={16} /> <span className="flex-1">{it.label}</span>
                  {it.shortcut && <kbd className="ml-auto rounded border border-[#E5E3DF] px-1.5 text-[12px] font-normal tabular-nums text-[#8C857D]">{it.shortcut}</kbd>}
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuGroup>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** ⌘, (Ctrl+, elsewhere) opens Settings from anywhere, for logins that may open it. Mounted once by the shells. */
export function SettingsHotkey(): ReactNode {
  const router = useRouter();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "," || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      e.preventDefault();
      router.push("/settings");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router]);
  return null;
}
