"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { ConnectionRibbon } from "./connection-ribbon";
import { DirtyProvider } from "./dirty";
import { sectionOf, type Health, type SectionKey, type ServiceKey } from "./sections";
import type { ServiceStatus } from "./service-status";
import { SettingsSidebar } from "./settings-sidebar";
import "./settings.css";

/**
 * Settings, Option 3 (Dec 14, 2026): the Sequoia rail on the left, the connection ribbon and one
 * Linear split sheet on the right. The sheet's header carries the section's one-line description and
 * the single "Last updated" stamp; the active pane is rendered by the server and passed in.
 */
export function SettingsShell({ current, allowed, org, statuses, lastUpdated, children }: { current: SectionKey; allowed: SectionKey[]; org: { name: string; license: string | null; userName: string }; /** Null for a login without the Settings ability: no connection ribbon. */ statuses: Record<ServiceKey, ServiceStatus> | null; lastUpdated: string | null; children: ReactNode }) {
  const section = sectionOf(current);
  const health = statuses ? Object.fromEntries(Object.entries(statuses).map(([k, v]) => [k, v.tone])) as Record<ServiceKey, Health> : null;
  useFocusFromSearch();
  return (
    <DirtyProvider>
      <div className="-mx-4 -mb-24 -mt-5 min-h-[calc(100%+44px)] bg-[var(--st-canvas)] px-4 pb-32 pt-5 md:-mx-8 md:-mt-6 md:px-8 md:pt-6">
        <div className="grid min-w-0 gap-5 lg:grid-cols-[272px_minmax(0,1fr)] lg:gap-6">
          <aside className="min-w-0 self-start lg:sticky lg:top-6 lg:z-20">
            <SettingsSidebar current={current} org={org} health={health} allowed={allowed} />
          </aside>
          <div className="min-w-0">
            {statuses ? <ConnectionRibbon key={current} group={section.group} title={section.label} initial={statuses} /> : (
              <div className="mb-4 min-w-0">
                <div className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[var(--st-green)]">{section.group}</div>
                <h1 className="mt-1 truncate" style={{ fontFamily: "var(--font-sans)", fontSize: 26, lineHeight: "32px", fontWeight: 600, letterSpacing: "-0.02em", color: "var(--st-ink)" }}>{section.label}</h1>
              </div>
            )}
            <div className={`${statuses ? "mt-4 " : ""}rounded-2xl border border-[var(--st-line)] bg-[var(--st-sheet)] px-5 pb-5 md:px-7 md:pb-7`}>
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-[var(--st-line)] py-5">
                <p className="max-w-[65ch] text-[14.5px] text-[var(--st-ink2)]">{section.description}</p>
                {lastUpdated && <p className="text-[13px] text-[var(--st-ink2)]">{lastUpdated}</p>}
              </div>
              {children}
            </div>
          </div>
        </div>
      </div>
    </DirtyProvider>
  );
}

/** A search result lands on its row: scroll there and wash it green once. */
function useFocusFromSearch() {
  const params = useSearchParams();
  const focus = params.get("focus");
  useEffect(() => {
    if (!focus) return;
    const t = setTimeout(() => {
      const el = document.getElementById(focus);
      if (!el) return;
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      el.scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" });
      el.classList.remove("st-pulse");
      void el.offsetWidth;
      el.classList.add("st-pulse");
      const url = new URL(window.location.href);
      url.searchParams.delete("focus");
      window.history.replaceState(window.history.state, "", url.toString());
    }, 60);
    return () => clearTimeout(t);
  }, [focus]);
}
