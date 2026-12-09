"use client";

import Link from "next/link";
import { useState } from "react";
import { Icon } from "@/components/icons";
import { cx } from "@/components/kit";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

/**
 * Attention items (Dec 9, 2026): the four categories that used to stand as a column beside the
 * schedule now sit behind one compact badge in the header, so the grid gets the full width. The
 * categories are unchanged: cancellations, events whose caregiver is no longer active, events
 * outside their authorization, and authorizations at 75% or more of their units.
 */

export interface ActionItem {
  id: string;
  title: string;
  detail: string;
  href: string;
}

export interface ActionGroup {
  key: "cancellations" | "unassigned" | "authIssues" | "authUtilisation";
  label: string;
  empty: string;
  items: ActionItem[];
}

const TONE: Record<ActionGroup["key"], { icon: keyof typeof Icon; color: string }> = {
  cancellations: { icon: "flag", color: "text-danger" },
  unassigned: { icon: "staff", color: "text-warn" },
  authIssues: { icon: "money", color: "text-warn" },
  authUtilisation: { icon: "trend", color: "text-primary" },
};

export function AttentionMenu({ groups, label }: { groups: ActionGroup[]; label: string }) {
  const [open, setOpen] = useState(false);
  const total = groups.reduce((n, g) => n + g.items.length, 0);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            className={cx(
              "flex h-10 items-center gap-2 rounded-lg px-3.5 text-[14.5px] font-medium transition-colors",
              total ? "bg-warn-soft text-warn hover:bg-warn-soft/80" : "bg-[#f8fafc] text-muted-foreground hover:text-text-strong",
            )}
          />
        }
      >
        <span aria-hidden className={cx("size-2 rounded-full", total ? "bg-warn" : "bg-ok")} />
        {total ? `${total} attention item${total === 1 ? "" : "s"}` : "No attention items"}
        <Icon.chevronDown size={14} />
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-[70vh] w-[380px] overflow-y-auto p-0">
        <div className="flex items-baseline gap-2 border-b border-line-soft px-4 py-3">
          <span className="text-[15px] font-semibold text-text-strong">Attention items</span>
          <span className="text-[13px] text-muted-foreground">{label}</span>
        </div>
        {groups.map((g) => {
          const t = TONE[g.key];
          const I = Icon[t.icon];
          return (
            <section key={g.key} className="px-4 py-2.5">
              <div className="flex items-center gap-2">
                <I size={15} className={t.color} />
                <span className="text-[14px] font-medium text-text-strong">{g.label}</span>
                {g.items.length > 0 && <span className="ml-auto text-[13px] font-semibold text-text-strong">{g.items.length}</span>}
              </div>
              {g.items.length === 0 ? (
                <p className="mt-1 pl-6 text-[13px] text-muted-foreground">{g.empty}</p>
              ) : (
                <ul className="mt-1">
                  {g.items.slice(0, 6).map((it) => (
                    <li key={it.id}>
                      <Link href={it.href} scroll={false} onClick={() => setOpen(false)} className="-mx-2 block rounded-md px-2 py-1.5 pl-8 hover:bg-hover">
                        <span className="block text-[14px] text-text-strong">{it.title}</span>
                        <span className="block text-[13px] text-muted-foreground">{it.detail}</span>
                      </Link>
                    </li>
                  ))}
                  {g.items.length > 6 && <li className="pl-6 pt-1 text-[13px] text-muted-foreground">{g.items.length - 6} more</li>}
                </ul>
              )}
            </section>
          );
        })}
      </PopoverContent>
    </Popover>
  );
}
