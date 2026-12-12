"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { PageTopBar } from "@/components/page-top-bar";
import { HistoryPill } from "./history-pill";
import type { Ability } from "@/lib/abilities";
import { Composer, type DirectoryEntry, type Workflow } from "./composer";
import { EditorialChat } from "./editorial-chat";

export type { DirectoryEntry } from "./composer";

/** One live status pill under the greeting (Agent 2.0): pressing it asks its question. */
export interface Pulse { key: string; tone: "warn" | "danger"; label: string; prompt: string }

/**
 * The office home is EVVora AI (Dec 10, 2026, Tycoon's approved "warm daylight" design): a quiet
 * date, a serif greeting and one composer (the status line under it was removed, Dec 12, 2026).
 * Asking anything turns the page into the editorial conversation. No model is named anywhere and
 * nothing sits under the composer at rest.
 */

const PROMPTS = {
  briefing: "Run my morning briefing",
};

function workflowsFor(abilities: readonly Ability[]): Workflow[] {
  const can = (a: Ability) => abilities.includes(a);
  const list: Workflow[] = [];
  if (can("schedule")) list.push({ key: "cover", label: "/cover", detail: "Find and offer eligible DSPs for an open shift", prompt: (chips) => {
    const c = chips.find((x) => x.kind === "client");
    return `Who can cover ${c ? `${c.name}'s` : "today's"} open or uncovered shift? Check the schedule, staff hours and orientation, and give me a cover card.`;
  } });
  if (can("billing")) list.push({ key: "appeal", label: "/appeal", detail: "Work an 835 denial: the fix, a corrected claim, the appeal", prompt: () => "Why were our 835 claims denied, and what fixes each one? Stage the corrected claims for my review." });
  if (can("review") || can("edit_visits")) list.push({ key: "gaps", label: "/gaps", detail: "Documentation gaps for a client or the agency", prompt: (chips) => {
    const c = chips.find((x) => x.kind === "client");
    return c ? `Check ${c.name}'s documentation gaps over the last 30 days.` : "Check the agency's documentation gaps over the last 30 days.";
  } });
  if (can("edit_visits")) list.push({ key: "notes", label: "/notes", detail: "Notes held for missing documentation, ready to return", prompt: () => "Which notes are held for missing documentation, and what does each caregiver need to fix? Return them with a message." });
  if (can("review") || can("billing")) list.push({ key: "briefing", label: "Morning briefing", detail: "What needs you today, what holds billing, EVV standing", prompt: () => PROMPTS.briefing });
  if (can("edit_visits")) list.push({
    key: "summary", label: "Draft 245D summary", detail: "Progress review for one client, from the notes on file",
    prompt: (chips) => { const c = chips.find((x) => x.kind === "client"); return c ? `Draft a 245D progress review for ${c.name} covering last month` : null; },
  });
  return list;
}

export function HomeAssistant({ abilities, name, now, directory = [], ask = null, pulse = [] }: { abilities: readonly Ability[]; name: string; now: number; directory?: readonly DirectoryEntry[]; /** A question handed over from another page (`/?q=`). */ ask?: string | null; pulse?: readonly Pulse[] }) {
  const [first, setFirst] = useState<{ id: string; text: string; chips: DirectoryEntry[] } | null>(() => (ask ? { id: "handoff", text: ask, chips: [] } : null));
  const workflows = workflowsFor(abilities);
  const canSave = abilities.includes("manage_people");
  const start = (text: string, chips: DirectoryEntry[] = []) => setFirst({ id: crypto.randomUUID(), text, chips });
  const fresh = () => {
    setFirst(null);
    // A question that came in on the URL should not come back on a reload.
    if (window.location.search.includes("q=")) window.history.replaceState(null, "", "/");
  };

  return (
    <div data-ai-canvas className="flex min-h-0 flex-1 flex-col">
      <PageTopBar right={<>
        <HistoryPill />
        <button type="button" onClick={fresh} aria-label="New conversation" title="New conversation" className="flex size-8 items-center justify-center rounded-full text-[#68625A] transition-colors hover:bg-[#F6F6F7] hover:text-[#1A1816]"><Plus className="size-[18px]" strokeWidth={1.75} /></button>
      </>}>
        <span className="text-[13.5px] text-[#68625A]">{dateLabel(now)}</span>
      </PageTopBar>

      {first ? (
        <EditorialChat key={first.id} first={first} directory={directory} workflows={workflows} canSave={canSave} />
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center px-1 pb-[9vh]">
          <p className="mb-3 text-center text-[11.5px] font-medium uppercase tracking-[0.12em] text-[#68625A] [font-variant-numeric:tabular-nums]">{clockLabel(now)}</p>
          <p role="heading" aria-level={1} className="text-center text-[30px] font-medium leading-[1.15] tracking-[-0.02em] text-[#1A1816] md:text-[34px]" style={{ fontFamily: "var(--font-display)", fontOpticalSizing: "auto" }}>{greeting(now)}, {name}.</p>

          {pulse.length > 0 && (
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              {pulse.map((p) => (
                <button key={p.key} type="button" onClick={() => start(p.prompt)}
                  className="inline-flex h-8 items-center gap-2 rounded-full border border-[#E7E5E1] bg-white px-3.5 text-[13.5px] text-[#1A1816] transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#F6F6F7] active:scale-[0.97]">
                  <span aria-hidden className={p.tone === "danger" ? "size-1.5 rounded-full bg-[#A62B2B]" : "size-1.5 rounded-full bg-[#B85A3F]"} />
                  <span className="[font-variant-numeric:tabular-nums]">{p.label}</span>
                </button>
              ))}
            </div>
          )}

          <div className="mt-7 w-full max-w-[600px]">
            <Composer variant="pill" autoFocus placeholder="Ask EVVora, @client, or /workflow" directory={directory} workflows={workflows} onSubmit={start} />
          </div>

        </div>
      )}

    </div>
  );
}

function dateLabel(now: number) {
  return new Intl.DateTimeFormat("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "America/Chicago" }).format(now);
}

/** "SATURDAY, DECEMBER 12, 3:17 PM CST": the live Central clock above the greeting. */
function clockLabel(now: number) {
  return new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short", timeZone: "America/Chicago" }).format(now);
}

function greeting(now: number) {
  const h = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hour12: false, timeZone: "America/Chicago" }).format(now));
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}
