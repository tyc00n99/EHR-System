"use client";

import { Fragment, useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { PageTopBar } from "@/components/page-top-bar";
import { HistoryPill } from "./history-pill";
import type { Ability } from "@/lib/abilities";
import { Composer, type DirectoryEntry, type Workflow } from "./composer";
import { EditorialChat } from "./editorial-chat";

export type { DirectoryEntry } from "./composer";


/**
 * The office home is EVVora AI (Dec 10, 2026; refined Dec 14, 2026 to Tycoon's "10 of 10" PNGs):
 * the agency's name top-left, one centred date eyebrow, an upright serif greeting that unveils once,
 * and one pill composer (the status line under it was removed, Dec 12, 2026).
 * Asking anything turns the page into the editorial conversation. No model is named anywhere and
 * nothing sits under the composer at rest.
 */

const PROMPTS = {
  briefing: "Run my morning briefing",
};

function workflowsFor(abilities: readonly Ability[]): Workflow[] {
  const can = (a: Ability) => abilities.includes(a);
  const list: Workflow[] = [];
  // Order and wording follow Tycoon's "10 of 10" workflows PNG (Dec 14, 2026); typing the old
  // command ("/cover", "/gaps"…) still finds each one.
  if (can("review") || can("billing")) list.push({ key: "briefing", command: "briefing", label: "Morning briefing", tag: "Daily", detail: "What needs review today, billing holds, EVV standing", prompt: () => PROMPTS.briefing });
  if (can("edit_visits")) list.push({
    key: "summary", command: "summary", label: "Draft 245D summary", tag: "245D", detail: "Progress review from signed notes",
    prompt: (chips) => { const c = chips.find((x) => x.kind === "client"); return c ? `Draft a 245D progress review for ${c.name} covering last month` : null; },
  });
  if (can("review") || can("billing")) list.push({ key: "audit", command: "audit", label: "Audit EVV & billing", tag: "Audit", detail: "Held claim lines, open clock-ins, denials owed", prompt: () => "Audit EVV and billing: which claim lines are held and why, which clock-ins are still open, and which denials are owed a fix?" });
  if (can("schedule")) list.push({ key: "cover", command: "cover", label: "Find shift coverage", tag: "Schedule", detail: "Missed, late, or uncovered shifts and backup", prompt: (chips) => {
    const c = chips.find((x) => x.kind === "client");
    return `Who can cover ${c ? `${c.name}'s` : "today's"} open or uncovered shift? Check the schedule, staff hours and orientation, and give me a cover card.`;
  } });
  if (can("review") || can("edit_visits")) list.push({ key: "gaps", command: "gaps", label: "Documentation gaps", tag: "Notes", detail: "Missing paperwork for a client or the agency", prompt: (chips) => {
    const c = chips.find((x) => x.kind === "client");
    return c ? `Check ${c.name}'s documentation gaps over the last 30 days.` : "Check the agency's documentation gaps over the last 30 days.";
  } });
  if (can("edit_visits")) list.push({ key: "notes", command: "notes", label: "Return held notes", tag: "Notes", detail: "Notes held for missing documentation, with a message", prompt: () => "Which notes are held for missing documentation, and what does each caregiver need to fix? Return them with a message." });
  if (can("billing")) list.push({ key: "appeal", command: "appeal", label: "Work a denial", tag: "Billing", detail: "The fix, a corrected claim, the appeal", prompt: () => "Why were our 835 claims denied, and what fixes each one? Stage the corrected claims for my review." });
  return list;
}

/** The greeting unveils once per page load; coming back from a conversation shows it at rest. */
let greeted = false;

export function HomeAssistant({ abilities, name, now, agency, directory = [], ask = null }: { abilities: readonly Ability[]; name: string; now: number; /** The agency's name, quiet in the top-left. */ agency?: string | null; directory?: readonly DirectoryEntry[]; /** A question handed over from another page (`/?q=`). */ ask?: string | null }) {
  const [first, setFirst] = useState<{ id: string; text: string; chips: DirectoryEntry[] } | null>(() => (ask ? { id: "handoff", text: ask, chips: [] } : null));
  const [unveil] = useState(() => !greeted);
  useEffect(() => { greeted = true; }, []);
  const workflows = workflowsFor(abilities);
  const canSave = abilities.includes("manage_people");
  const start = (text: string, chips: DirectoryEntry[] = []) => setFirst({ id: crypto.randomUUID(), text, chips });
  const fresh = () => {
    setFirst(null);
    // A question that came in on the URL should not come back on a reload.
    if (window.location.search.includes("q=")) window.history.replaceState(null, "", "/");
  };
  const words = `${greeting(now)}, ${name}.`.split(" ");

  return (
    <div data-ai-canvas className="flex min-h-0 flex-1 flex-col">
      <PageTopBar right={<>
        <HistoryPill />
        <button type="button" onClick={fresh} aria-label="New conversation" title="New conversation" className="ai-press flex size-8 items-center justify-center rounded-full text-[#68625A] ring-1 ring-[#181615]/10 transition-colors hover:bg-[#F6F6F7] hover:text-[#1A1816]"><Plus className="size-[18px]" strokeWidth={1.75} /></button>
      </>}>
        {agency && <span className="truncate text-[13.5px] text-[#68625A]">{agency}</span>}
      </PageTopBar>

      {first ? (
        <EditorialChat key={first.id} first={first} directory={directory} workflows={workflows} canSave={canSave} />
      ) : (
        <div data-ai-home data-unveil={unveil ? "" : undefined} className="flex flex-1 flex-col items-center justify-center pb-[9vh] pl-6 pr-6">
          <p className="ai-eyebrow mb-3.5 text-center text-[12px] font-medium uppercase tracking-[0.08em] text-[#68625A] [font-variant-numeric:tabular-nums]">{dateLabel(now)}</p>
          <p role="heading" aria-level={1} aria-label={words.join(" ")} className="text-center text-[34px] font-medium not-italic leading-[1.15] tracking-[-0.02em] text-[#1A1816] md:text-[40px]" style={{ fontFamily: "var(--font-display)", fontOpticalSizing: "auto" }}>
            {words.map((w, i) => (
              <Fragment key={i}>
                <span aria-hidden className="ai-word"><span className="ai-word-in" style={{ animationDelay: `${UNVEIL_DELAYS[i] ?? 370 + (i - 2) * 150}ms` }}>{w}</span></span>
                {i < words.length - 1 && " "}
              </Fragment>
            ))}
          </p>

          <div className="mt-8 w-full max-w-[608px]">
            <Composer variant="pill" autoFocus placeholder="Ask EVVora, @client, or /workflow" directory={directory} workflows={workflows} onSubmit={start} />
          </div>
        </div>
      )}

    </div>
  );
}

/** Word stagger for the greeting's unveil. */
const UNVEIL_DELAYS = [80, 220, 370];

/** "SUNDAY, DECEMBER 13" (uppercased by CSS): the only date on Home, Central time. */
function dateLabel(now: number) {
  return new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "America/Chicago" }).format(now);
}

function greeting(now: number) {
  const h = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hour12: false, timeZone: "America/Chicago" }).format(now));
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}
