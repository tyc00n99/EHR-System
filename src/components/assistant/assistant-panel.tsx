"use client";

import { useState } from "react";
import { ArrowUp, CornerDownLeft, Sparkles } from "lucide-react";
import { useRouter } from "next/navigation";
import { cx } from "@/components/kit";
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

/** A person the home box can find: a client this login may open, or an active team member. */
export interface DirectoryEntry { kind: "client" | "staff"; id: string; name: string; first: string; href: string; title?: string | null; /** Every name they go by, for matching. */ search?: string }

type Option =
  | { type: "ask"; key: string; text: string }
  | { type: "open"; key: string; entry: DirectoryEntry }
  | { type: "question"; key: string; text: string; prompt: string };

/** What people ask about a client or a caregiver: the name goes in full so the lookup finds them. */
function questionsFor(e: DirectoryEntry): { text: string; prompt: string }[] {
  if (e.kind === "client") return [
    { text: `How many units does ${e.first} have left?`, prompt: `How many units does ${e.name} have left on each authorization, and when will they run out at the current pace?` },
    { text: `Draft ${e.first}'s progress review for last month`, prompt: `Draft a progress review for ${e.name} covering last month, from the notes on file.` },
    { text: `Who has worked with ${e.first} this month?`, prompt: `Which caregivers have worked with ${e.name} this month, and how many hours each?` },
    { text: `Is anything missing from ${e.first}'s record?`, prompt: `Is anything missing or overdue in ${e.name}'s record: notes, signatures, documents, authorizations?` },
  ];
  return [
    { text: `What is on ${e.first}'s schedule this week?`, prompt: `What is on ${e.name}'s schedule this week?` },
    { text: `Which of ${e.first}'s notes still need attention?`, prompt: `Which of ${e.name}'s notes are unsigned, returned or missing?` },
    { text: `Is ${e.first}'s personnel file complete?`, prompt: `Is ${e.name}'s personnel file complete? What is missing or due soon?` },
  ];
}

const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

function matches(directory: readonly DirectoryEntry[], q: string) {
  const words = fold(q).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return directory
    .filter((e) => { const n = fold(`${e.name} ${e.search ?? ""}`).split(/\s+/); return words.every((w) => n.some((part) => part.startsWith(w))); })
    .slice(0, 4);
}

export function HomeAssistant({ abilities, name, now, directory = [] }: { abilities: readonly Ability[]; name: string; now: number; directory?: readonly DirectoryEntry[] }) {
  const router = useRouter();
  const [draft, setDraft] = useState("");
  const [opener, setOpener] = useState<string | null>(null);
  const [started, setStarted] = useState(false);
  const [model, setModel] = useState(DEFAULT_ASSISTANT_MODEL);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const suggestions = homeSuggestions(abilities);
  const start = (q: string) => { if (!q.trim()) return; setOpener(q.trim()); setStarted(true); };

  if (started) return (
    <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col text-left">
      <AssistantChat context={{ path: "/" }} canSave={false} suggestions={suggestions} autoAsk={opener} onAutoAsked={() => setOpener(null)} model={model} onModelChange={setModel} />
    </div>
  );

  // Dec 9, 2026 (user's pick "3" of four mockups): the box is the whole page. Type a client or a
  // caregiver and it offers their record and the questions people ask about them; anything else
  // is a question. Empty, it offers the usual starting points.
  const found = matches(directory, draft);
  const people: Option[] = found.map((e) => ({ type: "open", key: `o-${e.id}`, entry: e }));
  const asks: Option[] = found[0] ? questionsFor(found[0]).map((q, i) => ({ type: "question", key: `q-${i}`, ...q })) : [];
  const starters: Option[] = draft.trim() ? [] : suggestions.map((s) => ({ type: "question", key: `s-${s.label}`, text: s.label, prompt: s.prompt }));
  const typed: Option[] = draft.trim() && !found.length ? [{ type: "ask", key: "ask", text: draft.trim() }] : [];
  const options = [...typed, ...people, ...asks, ...starters];
  const shown = open && options.length > 0;
  const cur = Math.min(active, options.length - 1);

  const choose = (o: Option | undefined) => {
    if (!o) return start(draft);
    if (o.type === "open") return router.push(o.entry.href);
    start(o.type === "ask" ? o.text : o.prompt);
  };

  const row = (o: Option, i: number) => {
    const on = shown && i === cur;
    const base = cx("flex w-full items-center gap-3 px-4 py-2.5 text-left text-[15px]", on && "bg-primary-soft");
    const props = { id: `home-opt-${i}`, role: "option" as const, "aria-selected": on, onMouseEnter: () => setActive(i), onMouseDown: (e: React.MouseEvent) => e.preventDefault(), onClick: () => choose(o) };
    if (o.type === "open") return (
      <button key={o.key} type="button" {...props} className={base}>
        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-[13px] font-medium text-primary-foreground">{initials(o.entry.name)}</span>
        <span className="min-w-0 flex-1 truncate"><span className="font-medium text-text-strong">{o.entry.name}</span><span className="text-[13px] text-muted-foreground"> · {o.entry.kind === "client" ? "client" : (o.entry.title || "team")} · open record</span></span>
        {on && <CornerDownLeft className="size-4 text-muted-foreground" />}
      </button>
    );
    return (
      <button key={o.key} type="button" {...props} className={base}>
        <Sparkles className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate text-text-strong">{o.type === "ask" ? <>Ask: <span className="font-medium">{o.text}</span></> : o.text}</span>
        {on && <CornerDownLeft className="size-4 text-muted-foreground" />}
      </button>
    );
  };

  let n = 0;
  const section = (label: string | null, list: Option[]) => list.length ? (
    <div key={label ?? "typed"}>
      {label && <div className="px-4 pb-1 pt-3 text-[13px] text-muted-foreground">{label}</div>}
      {list.map((o) => row(o, n++))}
    </div>
  ) : null;

  return (
    <div className="flex flex-1 flex-col items-center px-6 pt-[18vh]">
      <div className="w-full max-w-[720px]">
        <p className="text-center text-[30px] font-semibold leading-9 tracking-[-0.025em] text-text-strong">{greeting(now)}, {name}</p>

        <div className="relative mt-7">
          {/* own-focus: the field's border and halo are the focus cue, not the global outline. */}
          <form
            className={cx("own-focus flex items-center gap-2 border bg-page py-2 pl-5 pr-2 transition-[border-color,box-shadow]",
              shown ? "rounded-t-[14px] border-primary shadow-[0_0_0_4px_var(--color-primary-soft)]" : "rounded-[14px] border-line focus-within:border-primary focus-within:shadow-[0_0_0_4px_var(--color-primary-soft)]")}
            onSubmit={(e) => { e.preventDefault(); choose(shown ? options[cur] : undefined); }}
          >
            <input
              value={draft}
              onChange={(e) => { setDraft(e.target.value); setActive(0); setOpen(true); }}
              onFocus={() => setOpen(true)}
              onClick={() => setOpen(true)}
              onBlur={() => setOpen(false)}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown" && options.length) { e.preventDefault(); setOpen(true); setActive((cur + 1) % options.length); }
                else if (e.key === "ArrowUp" && options.length) { e.preventDefault(); setOpen(true); setActive((cur - 1 + options.length) % options.length); }
                else if (e.key === "Escape") setOpen(false);
              }}
              autoFocus
              role="combobox"
              aria-expanded={shown}
              aria-controls="home-options"
              aria-activedescendant={shown ? `home-opt-${cur}` : undefined}
              aria-label="Find a client or caregiver, or ask a question"
              placeholder="Find a client or caregiver, or ask anything"
              className="h-10 min-w-0 flex-1 bg-transparent text-[17px] text-text-strong placeholder:text-hint focus:outline-none"
            />
            <ModelPicker value={model} onChange={setModel} />
            <button type="submit" disabled={!draft.trim() && !shown} aria-label="Send" className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-primary text-primary-foreground hover:bg-primary-hover disabled:opacity-30">
              <ArrowUp className="size-4" />
            </button>
          </form>
          {shown && (
            <div id="home-options" role="listbox" className="absolute inset-x-0 top-full z-20 max-h-[55vh] overflow-y-auto rounded-b-[14px] border border-t-0 border-primary bg-page pb-2 shadow-[0_0_0_4px_var(--color-primary-soft),0_16px_32px_rgba(0,0,0,0.08)]">
              {section(null, typed)}
              {section(found.length > 1 ? "People" : null, people)}
              {section(found[0] ? `Ask about ${found[0].first}` : null, asks)}
              {section("Try asking", starters)}
            </div>
          )}
        </div>
        <p className="mt-5 text-center text-[13px] text-muted-foreground">Type a client, a caregiver, or a question. Answers link to the records they come from.</p>
      </div>
    </div>
  );
}

function initials(name: string) {
  return name.split(/\s+/).map((w) => w[0]).filter(Boolean).slice(0, 2).join("").toUpperCase();
}

function greeting(now: number) {
  const h = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hour12: false, timeZone: "America/Chicago" }).format(now));
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}
