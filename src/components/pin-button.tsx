"use client";

import { Pin, PinOff } from "lucide-react";
import { useEffect, useMemo } from "react";
import { cx } from "@/components/kit";
import { usePinnedWorkspace } from "@/components/pinned-workspace";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { PinRef, PinType } from "@/lib/pinned";

/* ---------- the button ---------- */

/**
 * Pin / unpin a record. Quiet tonal button with a tooltip; on a record page it also claims the P
 * shortcut. Renders nothing outside the office shell.
 */
export function PinButton({ type, id, compact = false, outline = false, className }: { type: PinType; id: string; compact?: boolean; /** White bordered icon button (the client header, Dec 17, 2026). */ outline?: boolean; className?: string }) {
  const p = usePinnedWorkspace();
  const ref = useMemo<PinRef>(() => ({ type, id }), [type, id]);
  const register = p?.registerPage;
  useEffect(() => (register ? register(ref) : undefined), [register, ref]);
  if (!p) return null;
  const on = p.isPinned(type, id);
  const label = on ? "Unpin (P)" : "Pin to side (P)";
  const Icon = on ? PinOff : Pin;
  return (
    <Tooltip>
      <TooltipTrigger render={
        <button type="button" aria-pressed={on} aria-label={label} onClick={() => p.togglePin(ref)}
          className={cx(
            "pin-press inline-flex h-8 items-center justify-center gap-1.5 rounded-[8px] text-[13px] font-medium transition-[background-color,color,transform] duration-150",
            compact ? "w-8" : "px-3",
            on ? "bg-primary-soft text-clay-text hover:bg-primary-soft" : outline ? "bg-white text-text-strong ring-1 ring-[#181615]/12 [@media(hover:hover)_and_(pointer:fine)]:hover:bg-panel" : "bg-panel text-text hover:bg-well",
            className,
          )} />
      }>
        <Icon className="size-3.5" aria-hidden />{!compact && <span>{on ? "Pinned" : "Pin"}</span>}
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}
