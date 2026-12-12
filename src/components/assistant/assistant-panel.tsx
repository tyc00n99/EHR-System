"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { PageTopBar } from "@/components/page-top-bar";
import { HistoryPill } from "./history-pill";
import { cx } from "@/components/kit";
import type { Ability } from "@/lib/abilities";
import { Composer, type DirectoryEntry, type Workflow } from "./composer";
import { EditorialChat } from "./editorial-chat";

export type { DirectoryEntry } from "./composer";

/**
 * The office home is EVVora AI (Dec 10, 2026, Tycoon's approved "warm daylight" design): a quiet
 * date, a serif greeting, three whisper-quiet live pulses from real queries, and one composer.
 * Asking anything turns the page into the editorial conversation. No model is named anywhere and
 * nothing sits under the composer at rest.
 */

export interface Pulse {
  /** Items in the review queue; null when this login has no review. */
  attention: number | null;
  /** "Sam on shift w/ Hal", or "3 shifts today". */
  shift: string;
  /** Pre-formatted money ready to bill; null when this login has no billing. */
  readyToBill: string | null;
}

export const PROMPTS = {
  briefing: "Run my morning briefing",
  schedule: "What is on today's schedule? Who is on shift now, who is running late, and what is still to come?",
  billing: "Which claim lines are ready to bill, and what is holding the rest?",
};

function workflowsFor(abilities: readonly Ability[]): Workflow[] {
  const can = (a: Ability) => abilities.includes(a);
  const list: Workflow[] = [];
  if (can("review") || can("billing")) list.push({ key: "briefing", label: "Morning briefing", detail: "What needs you today, what holds billing, EVV standing", prompt: () => PROMPTS.briefing });
  if (can("edit_visits")) list.push({
    key: "summary", label: "Draft 245D summary", detail: "Progress review for one client, from the notes on file",
    prompt: (chips) => { const c = chips.find((x) => x.kind === "client"); return c ? `Draft a 245D progress review for ${c.name} covering last month` : null; },
  });
  if (can("review") || can("billing")) list.push({ key: "audit", label: "Audit EVV & billing", detail: "Held lines, rejected or manual EVV visits, denials owed", prompt: () => "Audit EVV and billing for this pay period: every line held from Waystar, rejected or manual EVV visits, and denials still owed from 835 remittances." });
  if (can("schedule") || can("all_clients")) list.push({ key: "coverage", label: "Find shift coverage", detail: "Missed, late or uncovered shifts and who could cover", prompt: () => "Find coverage gaps on today's and tomorrow's schedule: missed, late or uncovered shifts, and who on each client's care team could cover." });
  return list;
}

export function HomeAssistant({ abilities, name, now, directory = [], pulse, ask = null }: { abilities: readonly Ability[]; name: string; now: number; directory?: readonly DirectoryEntry[]; pulse: Pulse; /** A question handed over from another page (`/?q=`). */ ask?: string | null }) {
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
          <p role="heading" aria-level={1} className="text-center text-[30px] font-medium leading-[1.15] tracking-[-0.02em] text-[#1A1816] md:text-[34px]" style={{ fontFamily: "var(--font-display)", fontOpticalSizing: "auto" }}>{greeting(now)}, {name}.</p>

          <div className="mt-7 w-full max-w-[600px]">
            <Composer variant="pill" autoFocus placeholder="Ask EVVora, @client, or /workflow" directory={directory} workflows={workflows} onSubmit={start} />
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-center gap-x-5 gap-y-2">
            {pulse.attention !== null && <Trigger dot="bg-[#A62B2B]" onClick={() => start(PROMPTS.briefing)}><span className="[font-variant-numeric:tabular-nums]">{pulse.attention}</span> need attention</Trigger>}
            <Trigger dot="bg-[#B85A3F]" onClick={() => start(PROMPTS.schedule)}>{pulse.shift}</Trigger>
            {pulse.readyToBill !== null && <Trigger dot="bg-[#2F6B4F]" onClick={() => start(PROMPTS.billing)}><span className="[font-variant-numeric:tabular-nums]">{pulse.readyToBill}</span> ready to bill</Trigger>}
          </div>
        </div>
      )}

      {!first && <p className="pb-1 text-center text-[11.5px] text-[#8C857D]">EVVora AI cites live agency records. Verify before billing.</p>}
    </div>
  );
}

/** A status line under the composer: a dot, a live figure, and a click that runs its question. */
function Trigger({ dot, onClick, children }: { dot: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="inline-flex items-center gap-2 text-[13px] text-[#46413C] transition-colors hover:text-[#1A1816]">
      <span className={cx("size-1.5 rounded-full", dot)} aria-hidden />
      <span>{children}</span>
    </button>
  );
}

function dateLabel(now: number) {
  return new Intl.DateTimeFormat("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "America/Chicago" }).format(now);
}

function greeting(now: number) {
  const h = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hour12: false, timeZone: "America/Chicago" }).format(now));
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}
