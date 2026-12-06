"use client";

import { useState, type ReactNode } from "react";
import { Icon } from "@/components/icons";
import { cx } from "@/components/kit";

/**
 * A margin-labelled section that folds: the whole label row is the toggle and the one-line summary
 * stays visible either way. Pairs with `MarginSection` on the client record tabs.
 */
export function MarginFold({ label, note, summary, children, defaultOpen = false }: { label: string; note?: ReactNode; summary: ReactNode; children: ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  // A card like MarginSection (Dec 6, 2026): title and one-line summary on the closed row, the
  // chevron on the right, the body under a hairline when open.
  return (
    <section className="mb-3 rounded-2xl border border-line bg-card shadow-[0_1px_2px_rgba(0,0,0,.03)] last:mb-0">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full items-center gap-4 rounded-2xl px-5 py-4 text-left transition-colors hover:bg-sidebar">
        <span className="min-w-0 flex-1">
          <span className="block text-[15.5px] font-semibold text-text-strong">{label}</span>
          <span className="mt-0.5 block truncate text-[13.5px] text-muted-foreground">{note ? <>{note}{" · "}</> : null}{summary}</span>
        </span>
        <Icon.chevron size={18} className={cx("shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>
      {open && <div className="min-w-0 border-t border-line-soft px-5 pb-4 pt-3">{children}</div>}
    </section>
  );
}
