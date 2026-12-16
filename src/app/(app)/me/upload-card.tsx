"use client";

import { useActionState, useState } from "react";
import { Button, Field, FormError, Select } from "@/components/kit";
import { uploadMyDocument } from "./actions";

/** "Send a document to the office" (Dec 16, 2026): the answer to the office's upload request. */
export function UploadCard({ options, open }: { options: { type: string; label: string }[]; open: boolean }) {
  const [state, submit, pending] = useActionState(uploadMyDocument, {});
  const [type, setType] = useState(options[0]?.type ?? "other");
  const label = options.find((o) => o.type === type)?.label ?? "Other document";
  const e = state.errors ?? {};
  return (
    <details id="upload" open={open} className="group rounded-[18px] bg-white px-4 py-1 shadow-[0_0_0_1px_rgba(24,22,21,0.06),0_1px_2px_rgba(24,22,21,0.04)]">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between text-[15px] font-semibold text-[#1A1816] [&::-webkit-details-marker]:hidden">
        Send a document to the office
      </summary>
      <form action={submit} className="space-y-3 pb-4">
        {state.ok && state.message && <div className="rounded-md bg-ok-soft px-3 py-2 text-[13px] text-ok">{state.message}</div>}
        {state.message && !state.ok && <FormError message={state.message} />}
        <Field label="What is it?">
          <Select name="type" value={type} onChange={(ev) => setType(ev.target.value)} className="h-12 sm:h-10">
            {options.map((o) => <option key={o.type} value={o.type}>{o.label}</option>)}
            <option value="other">Other document</option>
          </Select>
        </Field>
        <input type="hidden" name="what" value={label} />
        <Field label="File" error={e.file} hint="A PDF or a clear photo of the certificate">
          <input name="file" type="file" accept="application/pdf,image/*" required className="block w-full text-base text-[#1A1816] [color-scheme:light] file:mr-3 file:rounded-lg file:border-0 file:bg-[#F6F6F7] file:px-3 file:py-2 file:text-[14px] file:font-medium sm:text-[14px]" />
        </Field>
        <Button type="submit" disabled={pending} className="h-12 w-full sm:h-10">{pending ? "Sending…" : "Send to the office"}</Button>
      </form>
    </details>
  );
}
