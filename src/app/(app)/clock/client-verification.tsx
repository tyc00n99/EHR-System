"use client";

import { ScanFace } from "lucide-react";
import { cx } from "@/components/kit";

/**
 * How the client confirms the visit at clock-out (Dec 11, 2026): Face ID with their enrolled
 * passkey (the signing flow from Dec 9, reused as is), their private 6-digit code, or "unable to
 * sign" with a reason that sends the note to a supervisor unsigned. Face ID is offered only when
 * the client has a passkey and the phone has signal; otherwise the code is the default.
 *
 * Every mode draws into the same fixed-height box, so switching never moves the button below it.
 */

export type Verification = { mode: "faceid" | "pin"; code: string; unable: boolean; reason: string };

export function ClientVerification({ value, onChange, firstName, faceIdReady, faceIdNote, error }: {
  value: Verification;
  onChange: (v: Verification) => void;
  firstName: string;
  faceIdReady: boolean;
  /** Why Face ID is off, when it is. */
  faceIdNote?: string;
  error?: string;
}) {
  const set = (p: Partial<Verification>) => onChange({ ...value, ...p });
  const seg = (on: boolean) => cx("press h-10 flex-1 rounded-[10px] text-[14px] font-medium", on ? "bg-white text-[#1A1816] shadow-[var(--shadow-card)]" : "text-[#68625A]");
  return (
    <div>
      {/* Hidden, not removed, while "unable" is on: the button below keeps its place. */}
      <div aria-hidden={value.unable || undefined} className={cx("dsp-fade", value.unable && "invisible opacity-0")}>
        <div role="tablist" aria-label="How the client confirms" className="flex gap-1 rounded-[12px] bg-[#F6F6F7] p-1">
          <button type="button" role="tab" aria-selected={value.mode === "faceid"} onClick={() => set({ mode: "faceid" })} disabled={!faceIdReady} className={cx(seg(value.mode === "faceid"), !faceIdReady && "opacity-50")}>Face ID</button>
          <button type="button" role="tab" aria-selected={value.mode === "pin"} onClick={() => set({ mode: "pin" })} className={seg(value.mode === "pin")}>6-Digit PIN</button>
        </div>
      </div>
      <div className="relative mt-3 h-[104px]">
        {value.unable ? (
          <label className="block h-full">
            <span className="sr-only">Why the client could not sign</span>
            <textarea
              value={value.reason}
              onChange={(e) => set({ reason: e.target.value })}
              placeholder={`Why ${firstName} could not sign (asleep at end of shift; guardian not present)`}
              className="h-full w-full resize-none rounded-[12px] bg-[#F6F6F7] px-3.5 py-3 text-base text-[#1A1816] placeholder:text-[#8C857D] focus:outline-none focus:ring-2 focus:ring-[#B85A3F]/40 sm:text-sm"
            />
          </label>
        ) : value.mode === "faceid" && faceIdReady ? (
          <div className="flex h-full items-center gap-3 px-1">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-[12px] bg-[#FDF2EE] text-[#8F3F29]"><ScanFace className="size-6" aria-hidden /></span>
            <div className="min-w-0">
              <div className="text-[15px] font-semibold text-[#1A1816]">Hand phone to {firstName}</div>
              <div className="text-[13px] text-[#68625A]">Verifies client presence at clock-out</div>
            </div>
          </div>
        ) : (
          <div className="flex h-full flex-col justify-start gap-1.5">
            <label className="block">
              <span className="sr-only">{firstName}&apos;s 6-digit code</span>
              <input
                value={value.code}
                onChange={(e) => set({ code: e.target.value.replace(/\D/g, "").slice(0, 6) })}
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                placeholder="••••••"
                aria-invalid={Boolean(error)}
                className={cx("h-14 w-full rounded-[12px] bg-[#F6F6F7] text-center text-[26px] font-semibold tracking-[0.4em] tabular-nums text-[#1A1816] placeholder:text-[#C9C4BE] focus:outline-none focus:ring-2", error ? "ring-2 ring-[#A62B2B]/50" : "focus:ring-[#B85A3F]/40")}
              />
            </label>
            <p className={cx("truncate text-[13px]", error ? "text-[#A62B2B]" : "text-[#68625A]")}>{error ?? (faceIdNote && !faceIdReady ? faceIdNote : `${firstName} enters their own code. Nobody enters it for them.`)}</p>
          </div>
        )}
      </div>
    </div>
  );
}
