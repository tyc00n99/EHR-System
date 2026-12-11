import type { ReactNode } from "react";
import { cx } from "@/components/kit";

/**
 * The staff record's visual vocabulary (Dec 9, 2026, Tycoon's spec): an open white canvas, soft
 * #F6F6F7 rounded surfaces with an ambient shadow instead of borders, no row rules, and IBM Plex
 * Mono for identifiers, dates, times, hours and money. Every tab builds from these.
 */

export const MONO = "tabular-nums";
// Identifiers (PMI, Auth ID, HCPCS code, CARC/RARC) keep IBM Plex Mono; figures and dates read in Geist tabular.
export const IDENT = "font-[family-name:var(--font-plex-mono)] [font-variant-numeric:tabular-nums]";
export const SOFT_SHADOW = "shadow-[0_1px_3px_rgba(15,23,42,0.04),0_0_0_1px_rgba(15,23,42,0.05)]";
/** A soft grey rounded surface: rails, ledgers, group bars. */
export const SURFACE = cx("rounded-[12px] bg-[#F6F6F7]", SOFT_SHADOW);
/** A white row sitting on a surface. */
export const CHIP_ROW = "rounded-[9px] bg-white shadow-[0_0_0_1px_rgba(15,23,42,0.04)]";
export const LINK = "text-[13.5px] font-medium text-clay-text hover:underline";
export const BTN_PRIMARY = "inline-flex h-9 items-center gap-1.5 rounded-[8px] bg-primary px-3.5 text-[14px] font-medium text-white hover:bg-primary-hover disabled:opacity-50";
export const BTN_QUIET = "inline-flex h-9 items-center gap-1.5 rounded-[8px] bg-white px-3.5 text-[14px] font-medium text-[#1A1816] shadow-[0_0_0_1px_rgba(15,23,42,0.08)] hover:bg-[#F2F1F0] disabled:opacity-50";

/** A main-column section: title (with an optional count) and one action on the same line. */
export function Section({ title, count, action, children, className }: { title: string; count?: number; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={className}>
      <div className="mb-2.5 flex items-baseline justify-between gap-3">
        <h2 className="!text-[16px] !font-semibold !leading-6 !tracking-normal text-[#1A1816]">
          {title}{count != null && <span className={cx("ml-1.5 text-[13px] font-normal text-[#68625A]", MONO)}>{count}</span>}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** The 340px right rail used by Overview and Pay: one soft surface, sections stacked without rules. */
export function Rail({ children, label }: { children: ReactNode; label: string }) {
  return (
    <aside aria-label={label} className={cx(SURFACE, "space-y-6 p-5 lg:sticky lg:top-[150px]")}>
      {children}
    </aside>
  );
}

export function RailSection({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section>
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <div className="text-[12px] font-semibold uppercase tracking-[0.07em] text-[#68625A]">{title}</div>
        {action}
      </div>
      {children}
    </section>
  );
}

/** Label left, value right, on the rail. */
export function RailRow({ label, children, mono }: { label: string; children: ReactNode; mono?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1 text-[14px]">
      <dt className="shrink-0 text-[#68625A]">{label}</dt>
      <dd className={cx("min-w-0 text-right text-[#1A1816]", mono && MONO)}>{children}</dd>
    </div>
  );
}

export type DotTone = "ok" | "warn" | "danger" | "muted" | "accent";
const DOT: Record<DotTone, string> = { ok: "bg-[#2F6B4F]", warn: "bg-[#9A5B13]", danger: "bg-[#A62B2B]", muted: "bg-[#D9D6D2]", accent: "bg-primary" };
const INK: Record<DotTone, string> = { ok: "text-[#2F6B4F]", warn: "text-[#9A5B13]", danger: "text-[#A62B2B]", muted: "text-[#68625A]", accent: "text-[#46413C]" };

/** A quiet status: 6px dot and a word. */
export function Dot({ tone, children, className }: { tone: DotTone; children: ReactNode; className?: string }) {
  return (
    <span className={cx("inline-flex items-center gap-1.5 whitespace-nowrap text-[13.5px]", INK[tone], className)}>
      <span aria-hidden className={cx("size-1.5 shrink-0 rounded-full", DOT[tone])} />{children}
    </span>
  );
}

/** A small tinted pill (oriented, due date, pending). */
export function Tag({ tone, children, mono }: { tone: "ok" | "warn" | "danger" | "muted"; children: ReactNode; mono?: boolean }) {
  const t = tone === "ok" ? "bg-[#EBF4EF] text-[#2F6B4F]" : tone === "warn" ? "bg-[#fef3c7] text-[#9A5B13]" : tone === "danger" ? "bg-[#FBF1F1] text-[#A62B2B]" : "bg-[#F2F1F0] text-[#68625A]";
  return <span className={cx("inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-[13px] font-medium", t, mono && MONO)}>{children}</span>;
}

/** An empty state: one plain sentence, optionally an action. */
export function EmptyLine({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="rounded-[12px] bg-[#F6F6F7] px-4 py-5 text-[14px] text-[#68625A]">
      {children}{action && <div className="mt-2">{action}</div>}
    </div>
  );
}

/** "Mon Dec 8" from an ISO date, in UTC so a date-only value never shifts. */
export function dayIso(iso: string) {
  return new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));
}
/** "Jun 10, 2025" from an ISO date. */
export function dateIso(iso: string | null | undefined) {
  if (!iso) return "";
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso.slice(0, 10)}T12:00:00Z`));
}
/** "8:00a" / "3p" — a compact clock for HH:MM strings. */
export function compactTime(hhmm: string) {
  const [h, m] = hhmm.split(":").map(Number);
  if (h === 23 && m === 59) return "12a";
  const ap = h < 12 ? "a" : "p";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return m ? `${h12}:${String(m).padStart(2, "0")}${ap}` : `${h12}${ap}`;
}
