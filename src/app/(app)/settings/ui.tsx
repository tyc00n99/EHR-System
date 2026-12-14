"use client";

import { Check, Copy } from "lucide-react";
import { useState, type ComponentProps, type ReactNode } from "react";
import { SelectMenu } from "@/components/select-menu";
import type { Health } from "./sections";

/** The building blocks of the Settings sheet (Dec 14, 2026). Colours come from settings.css. */

export const cx = (...p: (string | false | null | undefined)[]) => p.filter(Boolean).join(" ");

export const FIELD = "h-10 w-full min-w-0 rounded-lg border border-[var(--st-line2)] bg-[var(--st-sheet)] px-3 text-[16px] text-[var(--st-ink)] placeholder:text-[var(--st-hint)] transition-[border-color,box-shadow] duration-150 hover:border-[var(--st-line-hover)] focus:border-[var(--st-green)] focus:outline-none focus:ring-2 focus:ring-[var(--st-green-soft)] disabled:bg-[var(--st-canvas)] disabled:text-[var(--st-ink2)] sm:text-[14px] own-focus";

/** One split row: a title and why it matters on the left, the fields on the right. */
export function SplitRow({ id, title, description, children, last, wide, action }: { id: string; title: string; description?: ReactNode; children: ReactNode; last?: boolean; /** Always stack the label above, for tables that need the full width. */ wide?: boolean; /** A button beside the title (wide rows only). */ action?: ReactNode }) {
  return (
    <section id={id} className={cx("grid scroll-mt-24 gap-5 pt-7", wide ? "" : "md:grid-cols-[210px_minmax(0,1fr)] md:gap-10", last ? "" : "border-b border-[var(--st-line)] pb-7")}>
      <div className={cx("min-w-0", Boolean(action) && "flex flex-wrap items-start justify-between gap-3")}>
        <div className="min-w-0">
          <div role="heading" aria-level={2} className="text-[15px] font-semibold text-[var(--st-ink)]">{title}</div>
          {description && <p className="mt-1 max-w-[65ch] text-[13.5px] leading-[1.45] text-[var(--st-ink2)]">{description}</p>}
        </div>
        {action}
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

export function F({ label, hint, error, action, children, className }: { label: string; hint?: ReactNode; error?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cx("min-w-0", className)}>
      <div className="mb-1.5 flex min-h-6 items-center justify-between gap-2">
        <label className="text-[13.5px] font-medium text-[var(--st-ink)]">{label}</label>
        {action}
      </div>
      {children}
      {error ? <p className="mt-1.5 max-w-[65ch] text-[13px] text-[var(--st-danger)]">{error}</p> : hint ? <p className="mt-1.5 max-w-[65ch] text-[13px] text-[var(--st-ink2)]">{hint}</p> : null}
    </div>
  );
}

export function TextInput({ className, ...p }: ComponentProps<"input">) {
  return <input className={cx(FIELD, className)} {...p} />;
}

export function SelectInput({ className, ...p }: ComponentProps<"select">) {
  return <SelectMenu className={cx(FIELD, "pr-8", className)} {...p} />;
}

export function Dot({ tone, className }: { tone: Health | "dirty"; className?: string }) {
  return <span aria-hidden className={cx("inline-block size-[7px] shrink-0 rounded-full", tone === "ok" ? "bg-[var(--st-green)]" : tone === "warn" || tone === "dirty" ? "bg-[var(--st-warn)]" : "bg-[var(--st-hint)]", className)} />;
}

export function Pill({ tone = "neutral", children, dot }: { tone?: "ok" | "warn" | "danger" | "neutral"; children: ReactNode; dot?: boolean }) {
  return (
    <span className={cx("inline-flex h-[22px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2 text-[12.5px] font-medium",
      tone === "ok" ? "bg-[var(--st-green-soft)] text-[var(--st-green)]" : tone === "warn" ? "bg-[var(--st-warn-soft)] text-[var(--st-warn)]" : tone === "danger" ? "bg-[var(--st-danger-soft)] text-[var(--st-danger)]" : "bg-[var(--st-canvas)] text-[var(--st-ink2)] ring-1 ring-inset ring-[var(--st-line)]")}>
      {dot && <span aria-hidden className="size-1.5 rounded-full bg-current" />}{children}
    </span>
  );
}

export function CopyButton({ value, label }: { value: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" disabled={!value} aria-label={`Copy ${label}`}
      onClick={async () => { try { await navigator.clipboard.writeText(value); setDone(true); setTimeout(() => setDone(false), 1400); } catch { /* clipboard refused; nothing to do */ } }}
      className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[12.5px] text-[var(--st-ink2)] ring-1 ring-[var(--st-line2)] transition-[background-color,color,transform] duration-150 hover:bg-[var(--st-canvas)] hover:text-[var(--st-ink)] active:scale-[0.97] disabled:opacity-40">
      {done ? <Check size={12} className="text-[var(--st-green)]" /> : <Copy size={12} />}{done ? "Copied" : "Copy"}
    </button>
  );
}

/** A switch backed by a real checkbox, so FormData and the dirty count see it. Submits "true". */
export function Toggle({ name, defaultChecked, title, description, compact, disabled }: { name: string; defaultChecked?: boolean; title: string; description?: ReactNode; compact?: boolean; disabled?: boolean }) {
  return (
    <label className={cx("flex items-center", disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer", "justify-between gap-4 rounded-xl bg-[var(--st-canvas)] ring-1 ring-inset ring-[var(--st-line)]", compact ? "px-3.5 py-2.5" : "px-4 py-3.5")}>
      <span className="min-w-0">
        <span className="block text-[14px] font-medium text-[var(--st-ink)]">{title}</span>
        {description && <span className="mt-0.5 block max-w-[65ch] text-[13px] leading-[1.45] text-[var(--st-ink2)]">{description}</span>}
      </span>
      <span className="relative inline-flex shrink-0">
        <input type="checkbox" role="switch" name={name} value="true" defaultChecked={defaultChecked} disabled={disabled} className="peer sr-only" />
        <span aria-hidden className="h-6 w-[42px] rounded-full bg-[var(--st-switch-off)] transition-colors duration-200 peer-checked:bg-[var(--st-green)] peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--st-green)] peer-focus-visible:ring-offset-2" />
        <span aria-hidden className="absolute left-[3px] top-[3px] size-[18px] rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.2)] transition-transform duration-200 [transition-timing-function:var(--st-ease)] peer-checked:translate-x-[18px]" />
      </span>
    </label>
  );
}

/** A read-only fact the agency cannot change here, with where it comes from. */
export function Fact({ title, children, right }: { title: string; children?: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-[var(--st-line)] py-3 first:pt-0 last:border-0 last:pb-0">
      <div className="min-w-0">
        <div className="text-[14px] font-medium text-[var(--st-ink)]">{title}</div>
        {children && <div className="mt-0.5 max-w-[65ch] text-[13px] leading-[1.45] text-[var(--st-ink2)]">{children}</div>}
      </div>
      {right && <div className="shrink-0 pt-0.5">{right}</div>}
    </div>
  );
}

export function GreenButton({ className, ...p }: ComponentProps<"button">) {
  return <button className={cx("inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--st-green)] px-3.5 text-[13.5px] font-medium text-white transition-[background-color,transform] duration-150 hover:bg-[var(--st-green-hover)] active:scale-[0.97] disabled:opacity-50", className)} {...p} />;
}

export function QuietButton({ className, ...p }: ComponentProps<"button">) {
  return <button className={cx("inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--st-sheet)] px-3.5 text-[13.5px] font-medium text-[var(--st-ink)] ring-1 ring-inset ring-[var(--st-line2)] transition-[background-color,transform] duration-150 hover:bg-[var(--st-canvas)] active:scale-[0.97] disabled:opacity-50", className)} {...p} />;
}

export function FormNote({ state }: { state: { ok?: boolean; message?: string; error?: string; errors?: Record<string, string> } }) {
  if (state.errors) return <p className="text-[13px] text-[var(--st-danger)]">{state.message && !state.ok ? state.message : "Check the highlighted fields."}</p>;
  if (state.error) return <p className="text-[13px] text-[var(--st-danger)]">{state.error}</p>;
  return null;
}
