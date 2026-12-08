"use client";

import { useState, type ReactNode } from "react";
import { Icon } from "@/components/icons";
import { Rule } from "@/components/rule";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { AssignmentPanel } from "./panels";

type PanelProps = Parameters<typeof AssignmentPanel>[0];

/**
 * "Manage" on the Overview's Assigned clients card. Opens the assignment panel in a drawer over
 * the record instead of on a tab of its own, so assigning someone never takes you off the page
 * you were reading. Same drawer shape as the availability editor.
 */
export function ManageAssignments({
  triggerClassName,
  children,
  ...props
}: PanelProps & { triggerClassName?: string; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={triggerClassName ?? "text-[13px] font-medium text-primary hover:underline"}
      >
        {children ?? "Manage"}
      </button>
      {open && (
        <Sheet open onOpenChange={(o) => { if (!o) setOpen(false); }}>
          <SheetContent side="right" showCloseButton={false} className="w-full overflow-y-auto p-0 data-[side=right]:sm:max-w-[640px]">
            <SheetTitle className="sr-only">Manage assigned clients</SheetTitle>
            <div className="flex items-start gap-3 border-b border-line px-6 py-4">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-[19px] font-semibold text-text-strong">Assigned clients <Rule name="orientation" /></div>
                <p className="mt-1 text-[13px] text-muted-foreground">Assigned and oriented is what lets a caregiver clock in.</p>
              </div>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="ml-auto flex size-8 shrink-0 items-center justify-center rounded-lg border border-line text-muted-foreground hover:bg-hover hover:text-text-strong">
                <Icon.plus size={17} className="rotate-45" />
              </button>
            </div>
            <div className="px-6 py-5">
              <AssignmentPanel {...props} />
            </div>
          </SheetContent>
        </Sheet>
      )}
    </>
  );
}
