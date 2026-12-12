"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { SignatureStylePicker } from "@/components/signature/signature-style-picker";
import type { SignatureStyle } from "@/lib/signature-styles";
import { setMySignatureStyle } from "./actions";

/** "Signature style" on My Hub: the caregiver picks how their name is stamped on signed notes. */
export function SignatureStyleCard({ name, initial }: { name: string; initial: SignatureStyle }) {
  const [value, setValue] = useState<SignatureStyle>(initial);
  const [pending, start] = useTransition();
  function pick(next: SignatureStyle) {
    if (next === value) return;
    const prev = value;
    setValue(next);
    start(async () => {
      const r = await setMySignatureStyle(next);
      if (r.ok) toast.success(r.message);
      else { setValue(prev); toast.error(r.message); }
    });
  }
  return (
    <section className="rounded-[16px] bg-white px-4 py-4 shadow-[var(--shadow-card)] sm:px-6 sm:py-5" aria-label="Signature style">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="text-[16px] font-semibold text-[#1A1816]">Signature style</div>
          <p className="mt-0.5 text-[14px] text-[#68625A]">Choose how your name is stamped on signed Daily Service Notes.</p>
        </div>
      </div>
      <div className="mt-4 border-t border-[#EEEDEA] pt-4">
        <SignatureStylePicker name={name} value={value} onChange={pick} disabled={pending} />
      </div>
      <p className="mt-3 text-[13px] text-[#68625A]">Notes you have already signed keep the style they were signed in.</p>
    </section>
  );
}
