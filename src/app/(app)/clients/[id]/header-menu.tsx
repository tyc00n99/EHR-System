"use client";

import Link from "next/link";
import { MoreHorizontal, SquarePen, FileStack, Send } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

/**
 * The client header's "⋯" menu (Dec 17, 2026, Overview 10-of-10 kit): Edit client and the quieter
 * record actions live here so "+ Schedule visit" is the one dark button in the header.
 */
export function ClientHeaderMenu({ personId, manage }: { personId: string; manage: boolean }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="More actions"
        className="client-press inline-flex size-8 items-center justify-center rounded-[8px] bg-white text-text-strong ring-1 ring-[#181615]/12 transition-[background-color,transform] duration-150 [@media(hover:hover)_and_(pointer:fine)]:hover:bg-panel data-[popup-open]:bg-panel"
      >
        <MoreHorizontal className="size-4" aria-hidden />
      </DropdownMenuTrigger>
      {/* align="end" makes Base UI set --transform-origin to the top right, so the menu grows from the button. */}
      <DropdownMenuContent align="end" sideOffset={6} className="w-auto min-w-48 !origin-top-right text-[13px]">
        {manage && (
          <DropdownMenuItem render={<Link href={`/clients/${personId}/edit`} />}>
            <SquarePen className="size-4" aria-hidden /> Edit client
          </DropdownMenuItem>
        )}
        {manage && (
          <DropdownMenuItem render={<Link href={`/clients/${personId}?tab=share`} />}>
            <Send className="size-4" aria-hidden /> Share summary
          </DropdownMenuItem>
        )}
        <DropdownMenuItem render={<Link href={`/clients/${personId}?tab=authorizations`} />}>
          <FileStack className="size-4" aria-hidden /> All agreements
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
