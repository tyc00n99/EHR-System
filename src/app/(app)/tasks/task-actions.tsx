"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/kit";
import { resolveTask, returnFlaggedNote, saveTaskNote } from "./actions";

export function TaskActions({ taskId, resolved, note, staffName, messageHref, returnLabel, returned }: {
  taskId: string; resolved: boolean; note: string; staffName: string; messageHref: string | null; returnLabel: string | null; returned: boolean;
}) {
  const [text, setText] = useState(note);
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<{ ok?: boolean; message: string }>) => start(async () => {
    const r = await fn();
    if (r.ok) toast.success(r.message); else toast.error(r.message);
  });
  return (
    <>
      <label className="grid gap-1.5">
        <span className="text-[14px] font-semibold text-text-strong">Admin coaching / resolution note</span>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => { if (!resolved && text.trim() !== note.trim()) run(() => saveTaskNote(taskId, text)); }}
          readOnly={resolved}
          rows={3}
          placeholder={`What you told ${staffName.split(" ")[0]}, and what changes on the next shift`}
          className="min-h-20 resize-y rounded-xl border border-line-soft bg-white px-3 py-2.5 text-[14.5px] leading-6 outline-none placeholder:text-hint focus:border-primary"
        />
      </label>
      <div className="mt-auto flex flex-wrap items-center gap-2 pt-2">
        {messageHref && <Link href={messageHref} className="flex h-9 items-center rounded-lg border border-line bg-white px-3 text-[14px] text-text-strong hover:bg-hover">Message {staffName}</Link>}
        {returnLabel && !resolved && <Button type="button" variant="outline" className="h-9 bg-white" disabled={pending || returned} onClick={() => run(() => returnFlaggedNote(taskId, text))}>{returnLabel}</Button>}
        {!resolved && <Button type="button" className="ml-auto h-9 bg-text-strong px-4 text-white hover:bg-text-strong/90" disabled={pending} onClick={() => run(() => resolveTask(taskId, text))}>Mark coached &amp; resolve</Button>}
      </div>
    </>
  );
}
