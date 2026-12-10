"use client";

import { useState } from "react";
import { cx } from "@/components/kit";
import type { Ability } from "@/lib/abilities";
import { Composer, type DirectoryEntry, type Workflow } from "./composer";
import { EditorialChat, SERIF } from "./editorial-chat";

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

export function HomeAssistant({ abilities, name, now, directory = [], pulse }: { abilities: readonly Ability[]; name: string; now: number; directory?: readonly DirectoryEntry[]; pulse: Pulse }) {
  const [first, setFirst] = useState<{ id: string; text: string; chips: DirectoryEntry[] } | null>(null);
  const workflows = workflowsFor(abilities);
  const canSave = abilities.includes("manage_people");
  const start = (text: string, chips: DirectoryEntry[] = []) => setFirst({ id: crypto.randomUUID(), text, chips });

  return (
    <div data-ai-canvas className="flex min-h-0 flex-1 flex-col">
      {first ? (
        <EditorialChat first={first} directory={directory} workflows={workflows} canSave={canSave} />
      ) : (
        <div className="flex flex-1 flex-col items-center px-1 pt-[14vh] md:pt-[20vh]">
          <p className="text-[11.5px] font-semibold uppercase tracking-[0.16em] text-[#6b7280]">{dateLabel(now)}</p>
          <p role="heading" aria-level={1} className={cx(SERIF, "mt-3 text-center text-[38px] font-normal leading-[1.1] tracking-[-0.02em] text-[#111827] md:text-[46px]")}>{greeting(now)}, {name}</p>

          <div className="mt-5 flex flex-wrap justify-center gap-2">
            {pulse.attention !== null && <PulsePill dot="bg-[#dc2626]" onClick={() => start(PROMPTS.briefing)}><b className="font-semibold">{pulse.attention}</b> need attention</PulsePill>}
            <PulsePill dot="bg-[#0284c7]" onClick={() => start(PROMPTS.schedule)}>{pulse.shift}</PulsePill>
            {pulse.readyToBill !== null && <PulsePill dot="bg-[#16a34a]" onClick={() => start(PROMPTS.billing)}><b className="font-[family-name:var(--font-plex-mono),ui-monospace,monospace] font-semibold [font-variant-numeric:tabular-nums]">{pulse.readyToBill}</b> ready to bill</PulsePill>}
          </div>

          <div className="mt-8 w-full max-w-[680px]">
            <Composer autoFocus placeholder="Ask EVVora, type @ for a client or staff, or / for workflows…" directory={directory} workflows={workflows} onSubmit={start} />
          </div>
        </div>
      )}
    </div>
  );
}

function PulsePill({ dot, onClick, children }: { dot: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="inline-flex h-8 items-center gap-2 rounded-full bg-white/80 px-3.5 text-[13px] text-[#374151] shadow-[0_1px_2px_rgba(17,24,39,0.05)] transition-colors hover:bg-white hover:text-[#111827]">
      <span className={cx("size-1.5 rounded-full", dot)} aria-hidden />
      <span>{children}</span>
    </button>
  );
}

function dateLabel(now: number) {
  return new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "America/Chicago" }).format(now).toUpperCase();
}

function greeting(now: number) {
  const h = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hour12: false, timeZone: "America/Chicago" }).format(now));
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}
