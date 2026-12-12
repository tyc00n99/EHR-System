"use client";

/**
 * Three-card signature style picker (Dec 12, 2026, the user's "forest green" reference). Each card
 * previews the signer's own name inside the same open-right Forest stamp the PDF draws, so what is
 * picked here is what prints. Forest (#2F6B4F) is the stamp's colour, used nowhere else.
 */
import { ShieldCheck } from "lucide-react";
import { SIGNATURE_STYLES, SIGNATURE_STYLE_INFO, type SignatureStyle } from "@/lib/signature-styles";
import { caveat, dancingScript, greatVibes } from "./fonts";

const FOREST = "#2F6B4F";
const FACE: Record<SignatureStyle, { className: string; size: string }> = {
  classic: { className: greatVibes.className, size: "text-[30px]" },
  bold: { className: dancingScript.className, size: "text-[26px]" },
  natural: { className: caveat.className, size: "text-[28px]" },
};

export function SignatureStamp({ name, style, record, method = "Electronic" }: { name: string; style: SignatureStyle; record?: string; method?: string }) {
  const face = FACE[style];
  return (
    <div className="relative mt-2 inline-block min-w-[190px] max-w-full rounded-l-[8px] border-y border-l-[1.5px] border-r-0 bg-[#F6FAF8] py-2.5 pl-3 pr-6" style={{ borderColor: FOREST }}>
      <span className="absolute -top-[8px] left-2 flex items-center gap-1 bg-white px-1 text-[11px] font-semibold leading-none" style={{ color: FOREST }}>
        <ShieldCheck aria-hidden className="size-3" strokeWidth={2.2} /> EVVora Signed by:
      </span>
      <span className={`block truncate leading-[1.15] text-[#111827] ${face.className} ${face.size}`}>{name}</span>
      <span className="absolute -bottom-[7px] left-2 bg-white px-1 font-[family-name:var(--font-plex-mono)] text-[10.5px] leading-none" style={{ color: FOREST }}>
        {record ? `${record} | ${method}` : method}
      </span>
    </div>
  );
}

export function SignatureStylePicker({ name, value, onChange, disabled, method, record }: { name: string; value: SignatureStyle; onChange: (s: SignatureStyle) => void; disabled?: boolean; method?: string; record?: string }) {
  return (
    <div role="radiogroup" aria-label="Signature style" className="grid gap-3 sm:grid-cols-3">
      {SIGNATURE_STYLES.map((st, i) => {
        const info = SIGNATURE_STYLE_INFO[st];
        const on = st === value;
        return (
          <button
            key={st}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={disabled}
            onClick={() => onChange(st)}
            className={`min-w-0 rounded-[14px] border bg-white p-4 text-left transition-[border-color,box-shadow] duration-150 active:scale-[0.99] disabled:opacity-60 ${on ? "" : "border-[#E2E0DC] hover:border-[#B9C9BF]"}`}
            style={on ? { borderColor: FOREST, boxShadow: `0 0 0 1px ${FOREST}, 0 4px 14px rgba(47,107,79,0.12)` } : undefined}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[14.5px] font-semibold text-[#1A1816]">{i + 1}. {info.label}</span>
              <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-[12px] font-medium ${on ? "bg-[#E7F1EC]" : "bg-[#F2F2F0] text-[#68625A]"}`} style={on ? { color: FOREST } : undefined}>
                {on ? "Selected" : `Option ${i + 1}`}
              </span>
            </div>
            <div className="mt-3 overflow-hidden pb-2"><SignatureStamp name={name} style={st} method={method} record={record} /></div>
            <div className="mt-2 border-t border-[#EEEDEA] pt-2.5">
              <div className="text-[14px] font-medium text-[#1A1816]">{info.font}</div>
              <div className="text-[13px] text-[#68625A]">{info.detail}</div>
            </div>
          </button>
        );
      })}
    </div>
  );
}
