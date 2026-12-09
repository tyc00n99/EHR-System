/**
 * Shared pieces of the billing screens. Status colours are fixed darker shades rather than the
 * theme's status tokens so every badge clears WCAG 4.5:1 on its tint, and every status carries an
 * icon and a word, never colour alone. Surfaces follow the billing spec: white and #f7f6f2 with
 * #e5e7eb hairlines.
 */
import type { ReactNode } from "react";
import { cx } from "@/components/kit";
import { labelForCode } from "@/lib/hcpcs";

export const MONO = "font-[family-name:var(--font-plex-mono)] [font-variant-numeric:tabular-nums]";
export const SURFACE = "bg-[#f7f6f2]";
export const LINE = "border-[#e5e7eb]";
export const CARD = `rounded-xl border ${LINE} bg-white`;
export const EYEBROW = "text-[12px] font-semibold uppercase tracking-[0.06em]";

export type Tone = "danger" | "warn" | "ok" | "neutral" | "accent";
const TONE: Record<Tone, string> = {
  danger: "border-[#fecaca] bg-[#fef2f2] text-[#991b1b]",
  warn: "border-[#fde68a] bg-[#fffbeb] text-[#92400e]",
  ok: "border-[#bbf7d0] bg-[#f0fdf4] text-[#166534]",
  neutral: "border-[#e5e7eb] bg-white text-[#374151]",
  accent: "border-[#bae6fd] bg-[#f0f9ff] text-[#075985]",
};
export const TONE_TEXT: Record<Tone, string> = { danger: "text-[#991b1b]", warn: "text-[#92400e]", ok: "text-[#166534]", neutral: "text-[#374151]", accent: "text-[#075985]" };
const MARK: Record<Tone, string> = { danger: "✕", warn: "!", ok: "✓", neutral: "", accent: "" };

/** A status: icon + word, on a tint. */
export function Status({ tone, children, className }: { tone: Tone; children: ReactNode; className?: string }) {
  return (
    <span className={cx("inline-flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-md border px-2 text-[13px] font-medium", TONE[tone], className)}>
      {MARK[tone] && <span aria-hidden className="font-bold">{MARK[tone]}</span>}{children}
    </span>
  );
}

export const money = (cents: number) => `${cents < 0 ? "-" : ""}$${(Math.abs(cents) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const hu = (hours: number, units: number) => `${hours.toFixed(1)} h / ${units} u`;

const tz = "America/Chicago";
const dayFmt = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric" });
const timeFmt = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" });
const dobFmt = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "2-digit", day: "2-digit", year: "numeric" });
export const day = (d: Date | string) => dayFmt.format(new Date(d));
export const time = (d: Date | string) => timeFmt.format(new Date(d));
export const span = (a: Date | string, b: Date | string | null) => `${time(a)} – ${b ? time(b) : "open"}`;
export const dob = (iso: string) => dobFmt.format(new Date(`${iso}T12:00:00Z`));
export const shortDate = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" }).format(new Date(`${iso}T12:00:00Z`));
export const longDate = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" }).format(new Date(`${iso}T12:00:00Z`));

/** "IHS w/ training" and the like: the house abbreviations. */
export function shortService(code: string, modifiers: string[]) {
  return labelForCode(code, modifiers)
    .replace(/,\s*1:\d$/, "")
    .replace(/individuali[sz]ed home supports?/gi, "IHS")
    .replace(/\bwithout\b/gi, "w/o")
    .replace(/\bwith\b/gi, "w/");
}
export const codeLine = (code: string, modifiers: string[]) => [code, ...modifiers].join(" ");

/** A small progress ring: share of an authorization used. */
export function Ring({ percent, size = 34, tone = "accent" }: { percent: number; size?: number; tone?: "accent" | "warn" | "danger" }) {
  const p = Math.max(0, Math.min(100, percent));
  const r = (size - 4) / 2;
  const c = 2 * Math.PI * r;
  const stroke = tone === "danger" ? "#b91c1c" : tone === "warn" ? "#b45309" : "var(--primary)";
  return (
    <span className="relative inline-flex shrink-0 items-center justify-center" style={{ width: size, height: size }} role="img" aria-label={`${Math.round(p)}% used`}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#e5e7eb" strokeWidth={3} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={stroke} strokeWidth={3} strokeDasharray={c} strokeDashoffset={c * (1 - p / 100)} strokeLinecap="round" />
      </svg>
      <span className={cx("absolute text-[10px] font-semibold text-[#111827]", MONO)}>{Math.round(p)}%</span>
    </span>
  );
}

/** Label/value row with a right-aligned monospace figure. */
export function Figure({ label, value, tone, strong }: { label: ReactNode; value: ReactNode; tone?: Tone; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1 text-[14px]">
      <span className={cx(strong ? "font-semibold text-text-strong" : "text-text")}>{label}</span>
      <span className={cx(MONO, "text-right", strong ? "text-[17px] font-semibold" : "font-medium", tone ? TONE_TEXT[tone] : "text-text-strong")}>{value}</span>
    </div>
  );
}
