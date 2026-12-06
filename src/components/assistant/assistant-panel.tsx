"use client";

import { useState } from "react";
import { ArrowUp, ArrowUpRight, Building2, FileWarning, Gauge, ListChecks, ShieldCheck, TrendingUp } from "lucide-react";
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
  const suggestions = homeSuggestions(abilities);
  const start = (q: string) => { if (!q.trim()) return; setOpener(q.trim()); setStarted(true); };

  if (started) return (
    <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col text-left">
      <AssistantChat context={{ path: "/" }} canSave={false} suggestions={suggestions} autoAsk={opener} onAutoAsked={() => setOpener(null)} />
    </div>
  );

  return (
    <div className="flex flex-1 flex-col items-center justify-center px-6 pb-[8vh]">
      <div className="w-full max-w-[720px]">
        <p className="text-[14px] font-medium text-muted-foreground">{todayLabel(now)}</p>
        <p className="mt-1 text-[34px] font-medium leading-[40px] tracking-[-0.02em] text-text-strong">{greeting(now)}, {name}</p>

        {/* own-focus: the wrapper's border is the focus cue, not the global outline. */}
        <form
          className="own-focus mt-6 rounded-[22px] border border-line bg-card p-2 shadow-[0_1px_2px_rgba(0,0,0,.04),0_8px_28px_rgba(0,0,0,.06)] transition-colors focus-within:border-gray-400"
          onSubmit={(e) => { e.preventDefault(); start(draft); }}
        >
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); start(draft); } }}
            rows={3}
            autoFocus
            placeholder="Ask anything about your agency, or ask for a draft…"
            aria-label="Message the assistant"
            className="block w-full resize-none bg-transparent px-3 pt-2.5 text-[16px] leading-6 text-text-strong placeholder:text-hint focus:outline-none"
          />
          <div className="flex items-center gap-2 px-1.5 pb-0.5 pt-1">
            <span className="inline-flex h-8 items-center gap-1.5 rounded-full border border-line px-3 text-[13px] text-text">
              <Building2 className="size-3.5 text-muted-foreground" />Your agency&apos;s records
            </span>
            <span className="flex-1" />
            <span className="hidden items-center gap-1.5 text-[13px] text-muted-foreground sm:inline-flex" title="Answers come from Claude, under the agency's HIPAA agreement with Anthropic">
              <ShieldCheck className="size-3.5" />Claude
            </span>
            <button type="submit" disabled={!draft.trim()} aria-label="Send" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-gray-800 text-gray-100 hover:bg-gray-900 disabled:opacity-25">
              <ArrowUp className="size-4" />
            </button>
          </div>
        </form>

        <div className="mt-5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {suggestions.map((s, i) => {
            const Icon = ICONS[i % ICONS.length];
            return (
              <button key={s.label} type="button" onClick={() => start(s.prompt)} className="group flex items-start gap-3 rounded-2xl border border-line bg-card px-4 py-3.5 text-left transition-colors hover:border-gray-300 hover:bg-hover">
                <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-panel text-text-strong"><Icon className="size-4" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[14.5px] font-medium text-text-strong">{s.label}</span>
                  {s.detail && <span className="mt-0.5 block text-[13px] leading-5 text-muted-foreground">{s.detail}</span>}
                </span>
                <ArrowUpRight className="mt-1 size-4 shrink-0 text-hint opacity-0 transition-opacity group-hover:opacity-100" />
              </button>
            );
          })}
        </div>
        <p className="mt-5 text-center text-[13px] text-muted-foreground">Answers link to the records they come from. Nothing is saved until you review it.</p>
      </div>
    </div>
  );
}

const ICONS = [ListChecks, FileWarning, Gauge, TrendingUp];

function greeting(now: number) {
  const h = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hour12: false, timeZone: "America/Chicago" }).format(now));
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}
function todayLabel(now: number) {
  return new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "America/Chicago" }).format(now);
}
