"use client";

/**
 * Shared pieces of the four-tab Billing workspace (Dec 10, 2026, the user's hairline-free spec):
 * warm-stone canvas, borderless white cards, tonal inset wells, borderless tables whose rows are
 * rounded pills, and colour only on exceptions. Healthy states are quiet grey text.
 */
import { useEffect, useRef, type ReactNode } from "react";
import { ArrowDown, ArrowUp, X } from "lucide-react";
import { cx } from "@/components/kit";
import { PinButton } from "@/components/pin-button";
import type { Mark, Tone } from "@/billing/workspace";

export const CANVAS = "bg-background";
export const CARD = "rounded-[14px] bg-white shadow-card";
export const WELL = "rounded-[12px] bg-[#F6F6F7]";
export const MONO = "tabular-nums";
// Identifiers (PMI, Auth ID, HCPCS code, CARC/RARC) keep IBM Plex Mono; figures and dates read in Geist tabular.
export const IDENT = "font-[family-name:var(--font-plex-mono)] [font-variant-numeric:tabular-nums]";
export const KICKER = "text-[11px] font-semibold uppercase tracking-[0.08em]";
export const TONAL = "transition-[color,background-color,transform] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100 inline-flex h-9 shrink-0 whitespace-nowrap items-center justify-center gap-1.5 rounded-[9px] bg-[#F6F6F7] px-3 text-[13.5px] font-medium text-[#1A1816] hover:bg-[#EEEEEF] disabled:opacity-50";
export const PRIMARY = "transition-[color,background-color,transform] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100 inline-flex h-9 shrink-0 whitespace-nowrap items-center justify-center gap-1.5 rounded-[9px] bg-primary px-4 text-[13.5px] font-medium text-primary-foreground hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-40";

export const money = (cents: number) => `${cents < 0 ? "-" : ""}$${(Math.abs(cents) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const moneyShort = (cents: number) => `$${Math.round(cents / 100).toLocaleString("en-US")}`;
const dayFmt = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" });
const longFmt = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
const dobFmt = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "2-digit", day: "2-digit", year: "numeric" });
const stampFmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
export const day = (iso: string) => (iso ? dayFmt.format(new Date(`${iso.slice(0, 10)}T12:00:00Z`)) : "");
export const longDay = (iso: string) => (iso ? longFmt.format(new Date(`${iso.slice(0, 10)}T12:00:00Z`)) : "");
export const dob = (iso: string) => (iso ? dobFmt.format(new Date(`${iso}T12:00:00Z`)) : "");
export const stamp = (iso: string) => stampFmt.format(new Date(iso));

const PILL: Record<Exclude<Tone, "quiet">, string> = { warn: "bg-[#FCF6EC] text-[#9A5B13]", danger: "bg-[#FBF1F1] text-[#A62B2B]" };
const SIGN: Record<string, string> = { danger: "✕", warn: "!" };

/** Healthy is quiet grey text; an exception is a tinted pill with a mark. */
export function Pill({ mark, dot, className }: { mark: Mark; dot?: boolean; className?: string }) {
  if (mark.tone === "quiet") return <span className={cx("text-[13px] text-[#8C857D]", className)}>{mark.label}</span>;
  return (
    <span className={cx("inline-flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-[7px] px-2 text-[12.5px] font-medium", PILL[mark.tone], className)}>
      {dot ? <span aria-hidden className="size-1.5 rounded-full bg-current" /> : <span aria-hidden className="font-semibold">{SIGN[mark.tone]}</span>}{mark.label}
    </span>
  );
}

/** A tonal filter chip; the active one is a soft blue pill. */
export function Chip({ on, onClick, children, dot }: { on: boolean; onClick: () => void; children: ReactNode; dot?: boolean }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick}
      className={cx("inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[9px] px-3 text-[13px] font-medium transition-[color,background-color,transform] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100", on ? "bg-[#FDF2EE] text-[#8F3F29]" : "bg-[#F6F6F7] text-[#46413C] hover:bg-[#EEEEEF]")}>
      {dot && <span aria-hidden className="size-1.5 rounded-full bg-[#A62B2B]" />}{children}
    </button>
  );
}

/** Borderless table: separate rows, a tonal header, rounded pill rows, no dividers. */
export function Table({ head, children, label }: { head: { label: string; align?: "right"; className?: string }[]; children: ReactNode; label: string }) {
  return (
    <div className="-mx-1 overflow-x-auto px-1">
      <table aria-label={label} className="w-full border-separate border-spacing-y-1 text-[13.5px]" style={{ borderCollapse: "separate" }}>
        <thead>
          <tr>
            {head.map((h, i) => (
              <th key={h.label} scope="col" className={cx("bg-[#F6F6F7] px-3 py-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-[#68625A]", i === 0 && "rounded-l-[9px]", i === head.length - 1 && "rounded-r-[9px]", h.align === "right" ? "text-right" : "text-left", h.className)}>{h.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

/** A clickable pill row; the open one is tinted. Keyboard: Enter opens. */
export function Row({ on, onOpen, children, label }: { on: boolean; onOpen: () => void; children: ReactNode; label: string }) {
  return (
    <tr tabIndex={0} aria-selected={on} aria-label={label} onClick={onOpen} onKeyDown={(e) => { if (e.key === "Enter") onOpen(); }}
      className={cx("group cursor-pointer outline-none [&>td:first-child]:rounded-l-[10px] [&>td:last-child]:rounded-r-[10px] [&>td]:px-3 [&>td]:py-2.5 [&>td]:align-middle", on ? "[&>td]:bg-[#FDF2EE]" : "hover:[&>td]:bg-[#fbfaf8] focus-visible:[&>td]:bg-[#FDF2EE]")}>
      {children}
    </tr>
  );
}

/** Label/value line inside a tonal inset. */
export function Fact({ label, children, strong, tone }: { label: string; children: ReactNode; strong?: boolean; tone?: Tone }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-[5px] text-[13.5px]">
      <span className="shrink-0 text-[#46413C]">{label}</span>
      <span className={cx("min-w-0 text-right", strong && "font-semibold text-[#1A1816]", tone === "danger" ? "text-[#A62B2B]" : tone === "warn" ? "text-[#9A5B13]" : tone === "quiet" ? "text-[#8C857D]" : !strong && "text-[#1A1816]")}>{children}</span>
    </div>
  );
}

export function Inset({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={cx(WELL, "px-4 py-3")}>
      <div className={cx(KICKER, "mb-1.5 text-[#68625A]")}>{title}</div>
      {children}
    </section>
  );
}

/**
 * The 416px slide-over beside the table (full screen below xl): header with ↑ ↓ ✕, a scrolling
 * body and a fixed action row. ↑ ↓ step through the rows on screen, Esc closes.
 */
export function Drawer({ kicker, tone, title, identity, onPrev, onNext, onClose, children, actions, label, pinClaimId }: {
  kicker: string; tone: "danger" | "warn" | "quiet"; title: string; identity: string; label: string;
  /** A claim id: the header gets the Pin button, which docks this claim beside every page. */
  pinClaimId?: string;
  onPrev: (() => void) | null; onNext: (() => void) | null; onClose: () => void; children: ReactNode; actions?: ReactNode;
}) {
  const nav = useRef({ onPrev, onNext, onClose });
  useEffect(() => { nav.current = { onPrev, onNext, onClose }; });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) { if (e.key === "Escape") t.blur(); return; }
      if (e.key === "Escape") { e.preventDefault(); nav.current.onClose(); }
      else if (e.key === "ArrowUp" && nav.current.onPrev) { e.preventDefault(); nav.current.onPrev(); }
      else if (e.key === "ArrowDown" && nav.current.onNext) { e.preventDefault(); nav.current.onNext(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const icon = "inline-flex size-8 items-center justify-center rounded-[8px] bg-[#F6F6F7] text-[#46413C] transition-colors hover:bg-[#EEEEEF] disabled:opacity-40";
  return (
    <aside aria-label={label} className="billing-drawer fixed inset-0 z-40 flex bg-[#F6F6F7] p-3 xl:sticky xl:inset-auto xl:top-4 xl:z-auto xl:max-h-[calc(100vh-7.5rem)] xl:bg-transparent xl:p-0">
      <div className={cx(CARD, "flex min-h-0 w-full flex-1 flex-col overflow-hidden")}>
        <div className="flex items-start gap-3 px-5 pb-3 pt-5">
          <div className="min-w-0 flex-1">
            <div className={cx(KICKER, tone === "danger" ? "text-[#A62B2B]" : tone === "warn" ? "text-[#9A5B13]" : "text-[#68625A]")}>{kicker}</div>
            <div className="mt-1 truncate text-[19px] font-semibold tracking-[-0.01em] text-[#1A1816]">{title}</div>
            <div className={cx(IDENT, "mt-0.5 truncate text-[12.5px] text-[#68625A]")}>{identity}</div>
          </div>
          <div className="flex shrink-0 gap-1">
            {pinClaimId && <PinButton type="claim" id={pinClaimId} compact />}
            <button type="button" aria-label="Previous" disabled={!onPrev} onClick={() => onPrev?.()} className={icon}><ArrowUp size={14} /></button>
            <button type="button" aria-label="Next" disabled={!onNext} onClick={() => onNext?.()} className={icon}><ArrowDown size={14} /></button>
            <button type="button" aria-label="Close" onClick={onClose} className={icon}><X size={14} /></button>
          </div>
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 pb-4">{children}</div>
        {actions && <div className="flex shrink-0 gap-2 bg-white px-5 pb-5 pt-2">{actions}</div>}
      </div>
    </aside>
  );
}

export function Alert({ tone, children }: { tone: "danger" | "warn"; children: ReactNode }) {
  return <div role="note" className={cx("rounded-[11px] px-4 py-3 text-[13.5px] leading-[1.45]", tone === "danger" ? "bg-[#FBF1F1] text-[#A62B2B]" : "bg-[#FCF6EC] text-[#9A5B13]")}>{children}</div>;
}

/** ↑ ↓ neighbours of the open row within the rows on screen. */
export function neighbours<T extends { id: string }>(rows: T[], open: string | null, set: (id: string) => void) {
  const i = rows.findIndex((r) => r.id === open);
  return { onPrev: i > 0 ? () => set(rows[i - 1].id) : null, onNext: i >= 0 && i < rows.length - 1 ? () => set(rows[i + 1].id) : null };
}
