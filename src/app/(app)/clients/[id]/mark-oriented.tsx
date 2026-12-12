"use client";

import { useTransition } from "react";
import { toast } from "sonner";
import { markClientOriented } from "../actions";

/** One click from Needs attention: records today as the date this caregiver was oriented to the client. */
export function MarkOrientedButton({ assignmentId, personId, name, className }: { assignmentId: string; personId: string; name: string; className?: string }) {
  const [pending, start] = useTransition();
  return (
    <button type="button" disabled={pending} className={className}
      onClick={() => start(async () => {
        const r = await markClientOriented(assignmentId, personId);
        if (r.ok) toast.success(r.message ?? `${name} marked oriented.`);
        else toast.error(r.message ?? "Could not record the orientation.");
      })}>
      {pending ? "Saving…" : "Mark oriented"}
    </button>
  );
}
