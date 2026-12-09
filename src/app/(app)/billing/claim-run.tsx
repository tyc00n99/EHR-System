"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { takeBackBatch } from "./actions";

/** Takes a whole 837P file back when Waystar never received it, or it was withdrawn there. */
export function TakeBack({ batchId }: { batchId: string }) {
  const [pending, start] = useTransition();
  const [gone, setGone] = useState(false);
  if (gone) return null;
  return (
    <button type="button" disabled={pending} className="text-[13px] font-medium text-muted-foreground hover:text-danger hover:underline disabled:opacity-50" onClick={() => {
      if (!confirm("Take this whole file back? Its claims are voided in EVVora and the notes return to Ready to send. Only do this if Waystar never received it, or it was withdrawn there.")) return;
      start(async () => {
        const r = await takeBackBatch(batchId);
        if (r.ok) { toast.success(r.message); setGone(true); } else toast.error(r.problems[0] ?? "Could not take this file back.");
      });
    }}>{pending ? "Taking back…" : "Take back"}</button>
  );
}
