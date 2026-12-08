"use client";

import { useState } from "react";
import { ArrowRight, ArrowUp } from "lucide-react";
import { DEFAULT_ASSISTANT_MODEL } from "@/lib/ai/assistant/models";
import { ModelPicker } from "./model-picker";
import type { Ability } from "@/lib/abilities";
import { AssistantChat, type Suggestion } from "./assistant-chat";

/**
 * The assistant lives on the office home page only (Oct 18, 2026, user: "The AI assistant should
 * only be on this screen, nowhere else") — the top-strip launcher, the ⌘J shortcut and the
 * slide-over panel are gone. The home screen is the assistant: greeting, one ask bar and the
 * suggestion list centred in the viewport; the conversation takes the page over once something is
 * asked. The note-writing helper inside the service record is separate and stays.
 */

function homeSuggestions(abilities: readonly Ability[]): Suggestion[] {
  if (abilities.includes("review")) return [
    { label: "What needs me today?", detail: "Unsigned notes, returned notes and missed shifts", prompt: "What needs my attention today? Group it by what is most urgent and tell me where to start." },
    { label: "Documentation gaps", detail: "Completed visits still missing a note", prompt: "Find documentation gaps across the agency in the last 14 days and summarize the patterns: which caregivers, which kinds of gaps." },
    { label: "Authorizations running out", detail: "Units at 75% or ending within 60 days", prompt: "Which authorizations are running low on units or ending soon?" },
    { label: "Trends this month", detail: "Hours, units and notes against last month", prompt: "Compare this month's notes with last month's: volume, unsigned notes, returns and manual entries. What stands out?" },
  ];
  return [
    { label: "My schedule this week", detail: "What is booked and with whom", prompt: "What is on my schedule this week?" },
    { label: "Help with a note", detail: "Where to get help writing a note", prompt: "How do I get help writing my note?" },
  ];
}

export function HomeAssistant({ abilities, name, now }: { abilities: readonly Ability[]; name: string; now: number }) {
  const [draft, setDraft] = useState("");
  const [opener, setOpener] = useState<string | null>(null);
  const [started, setStarted] = useState(false);
  const [model, setModel] = useState(DEFAULT_ASSISTANT_MODEL);
  const suggestions = homeSuggestions(abilities);
  const start = (q: string) => { if (!q.trim()) return; setOpener(q.trim()); setStarted(true); };

  if (started) return (
    <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col text-left">
      <AssistantChat context={{ path: "/" }} canSave={false} suggestions={suggestions} autoAsk={opener} onAutoAsked={() => setOpener(null)} model={model} onModelChange={setModel} />
    </div>
  );

  // Dec 7, 2026 (user: "the grey background, the formatting… I want it to seem like something a
  // senior software designer would create"): no shadows, no grey fills, no icon tiles. One white
  // plane, hairline rules, a left-aligned column, and type doing the work.
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-6 pb-[8vh]">
      <div className="w-full max-w-[760px]">
        <p className="text-[13px] font-medium uppercase tracking-[0.14em] text-muted-foreground tabular-nums">{todayLabel(now)}</p>
        <p className="mt-3 text-[40px] font-medium leading-[44px] tracking-[-0.035em] text-text-strong">{greeting(now)}, {name}.</p>

        {/* own-focus: the field's border is the focus cue, not the global outline. */}
        <form
          className="own-focus mt-8 rounded-[10px] border border-line bg-page transition-colors focus-within:border-text-strong"
          onSubmit={(e) => { e.preventDefault(); start(draft); }}
        >
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); start(draft); } }}
            rows={3}
            autoFocus
            placeholder="Ask about your agency, or ask for a draft"
            aria-label="Message the assistant"
            className="block w-full resize-none bg-transparent px-4 pt-3.5 text-[16px] leading-6 text-text-strong placeholder:text-hint focus:outline-none"
          />
          <div className="flex items-center gap-2 border-t border-line px-2 py-1.5">
            <span className="px-2 text-[13px] text-muted-foreground">Reads your agency&apos;s records</span>
            <span className="flex-1" />
            <ModelPicker value={model} onChange={setModel} />
            <button type="submit" disabled={!draft.trim()} aria-label="Send" className="flex size-8 shrink-0 items-center justify-center rounded-md bg-gray-900 text-gray-100 hover:opacity-85 disabled:opacity-20">
              <ArrowUp className="size-4" />
            </button>
          </div>
        </form>

        <ol className="mt-10 border-t border-line">
          {suggestions.map((s, i) => (
            <li key={s.label} className="border-b border-line">
              <button type="button" onClick={() => start(s.prompt)} className="group grid w-full grid-cols-[40px_minmax(0,1fr)_auto] items-baseline gap-x-3 py-3.5 text-left">
                <span className="text-[13px] font-medium text-muted-foreground tabular-nums">{String(i + 1).padStart(2, "0")}</span>
                <span className="min-w-0 sm:flex sm:items-baseline sm:gap-4">
                  <span className="block text-[15px] font-medium text-text-strong group-hover:underline group-hover:underline-offset-4">{s.label}</span>
                  {s.detail && <span className="block text-[13px] text-muted-foreground">{s.detail}</span>}
                </span>
                <ArrowRight className="size-4 self-center text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-text-strong" />
              </button>
            </li>
          ))}
        </ol>
        <p className="mt-5 text-[13px] text-muted-foreground">Answers link to the records they come from. Nothing is saved until you review it.</p>
      </div>
    </div>
  );
}

function greeting(now: number) {
  const h = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hour12: false, timeZone: "America/Chicago" }).format(now));
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}
function todayLabel(now: number) {
  return new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "America/Chicago" }).format(now);
}
