"use client";

import { useRef, useState, type KeyboardEvent } from "react";
import { BorderBeam } from "border-beam";
import { ArrowUp, AtSign, Plus, Slash, Square, X } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cx } from "@/components/kit";
import { Dictation } from "./dictation";
import { VoiceGlowArea } from "@/components/voice-glow";
import { LoonaMark } from "./loona-mark";

/**
 * The EVVora AI composer (Dec 10, 2026, Tycoon's approved design; the pill refined Dec 14, 2026): a borderless white card with a
 * soft ambient shadow. "@" (typed or pressed) attaches a client or team member as a chip, which
 * scopes the lookups to that chart; "/" opens the 245D workflows; the microphone dictates. The
 * right side carries only the EVVora AI mark and the send square, never a model name.
 */

/** A person the composer can attach: a client this login may open, or an active team member. */
export interface DirectoryEntry { kind: "client" | "staff"; id: string; name: string; first: string; href: string; title?: string | null; /** Every name they go by, for matching. */ search?: string }

export interface Workflow { key: string; label: string; detail: string; /** What "/" matches besides the label ("cover" for /cover). */ command?: string; /** A short quiet tag at the row's right ("Daily", "245D"). */ tag?: string; /** Built from the attached chips; null when the workflow needs a client first. */ prompt: (chips: DirectoryEntry[]) => string | null }

const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

export function matchDirectory(directory: readonly DirectoryEntry[], q: string, limit = 6) {
  const words = fold(q).split(/\s+/).filter(Boolean);
  if (!words.length) return directory.slice(0, limit);
  return directory
    .filter((e) => { const n = fold(`${e.name} ${e.search ?? ""}`).split(/\s+/); return words.every((w) => n.some((part) => part.startsWith(w))); })
    .slice(0, limit);
}

export function initials(name: string) {
  return name.split(/\s+/).map((w) => w[0]).filter(Boolean).slice(0, 2).join("").toUpperCase();
}

const MENTION = /(^|\s)@([^\s@]{0,40})$/;

export function Composer({ placeholder, directory, workflows, busy, onSubmit, onStop, autoFocus, dock = false, variant = "card", seed }: {
  placeholder: string;
  directory: readonly DirectoryEntry[];
  workflows: Workflow[];
  busy?: boolean;
  onSubmit: (text: string, chips: DirectoryEntry[]) => void;
  onStop?: () => void;
  autoFocus?: boolean;
  /** Docked at the foot of a conversation: popovers open upward. */
  dock?: boolean;
  /** "pill" (Dec 12, 2026): one 50px line, a + menu on the left, the mark, mic and a clay send on the right. */
  variant?: "card" | "pill";
  /** Text to drop into the box from outside (a status trigger); a new `id` replaces what is there. */
  seed?: { id: string; text: string } | null;
}) {
  const [text, setText] = useState("");
  const [chips, setChips] = useState<DirectoryEntry[]>([]);
  const [mode, setMode] = useState<null | "mention" | "slash">(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  /** A workflow waiting for its client to be picked. */
  const [pendingFlow, setPendingFlow] = useState<Workflow | null>(null);
  const box = useRef<HTMLTextAreaElement & HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  // The mark listens (a steady tilt) while the box has focus or text, and stays calm while an answer
  // runs: only the status pill in the conversation moves then.
  const markState = !busy && (focused || text.trim()) ? "listening" : "idle";
  // A trigger outside the box set new text: take it once, the render it arrives in.
  const [seen, setSeen] = useState<string | null>(null);
  if (seed && seed.id !== seen) { setSeen(seed.id); setText(seed.text); }

  const people = mode === "mention" ? matchDirectory(directory.filter((d) => !chips.some((c) => c.id === d.id)), query) : [];
  const flows = mode === "slash" ? workflows.filter((w) => fold(`${w.label} ${w.command ?? ""}`).includes(fold(query))) : [];
  const count = mode === "mention" ? people.length : flows.length;
  const cur = Math.min(active, Math.max(0, count - 1));

  const grow = (el: HTMLTextAreaElement | HTMLInputElement | null) => { if (!el || el.tagName !== "TEXTAREA") return; el.style.height = "auto"; el.style.height = `${Math.min(el.scrollHeight, 200)}px`; };
  const focus = () => setTimeout(() => { box.current?.focus(); grow(box.current); }, 0);

  const read = (value: string) => {
    setText(value);
    setActive(0);
    const m = MENTION.exec(value);
    if (m && directory.length) { setMode("mention"); setQuery(m[2]); return; }
    const s = /^\/(\S*)$/.exec(value);
    if (s && workflows.length) { setMode("slash"); setQuery(s[1]); return; }
    if (mode) setMode(null);
  };

  const attach = (e: DirectoryEntry) => {
    setChips((c) => [...c, e]);
    setText((t) => t.replace(MENTION, "$1").replace(/\s+$/, (w) => (w ? " " : "")));
    setMode(null);
    focus();
  };

  const runFlow = (w: Workflow) => {
    setMode(null);
    const prompt = w.prompt(chips);
    if (prompt) { send(prompt); return; }
    // Needs a client: ask for one with the mention list already open.
    setText("");
    setMode("mention");
    setQuery("");
    setPendingFlow(w);
    focus();
  };

  const send = (value = text) => {
    const v = value.replace(/^\/\S*$/, "").trim();
    if (busy || !v) return;
    onSubmit(v, chips);
    setText("");
    setChips([]);
    setMode(null);
    setPendingFlow(null);
    setTimeout(() => grow(box.current), 0);
  };

  const pickMention = (e: DirectoryEntry) => {
    const flow = pendingFlow;
    if (flow) {
      setPendingFlow(null);
      const prompt = flow.prompt([...chips, e]);
      setMode(null);
      if (prompt) { onSubmit(prompt, [...chips, e]); setText(""); setChips([]); return; }
    }
    attach(e);
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement | HTMLInputElement>) => {
    if (mode && count) {
      if (e.key === "ArrowDown") { e.preventDefault(); setActive((cur + 1) % count); return; }
      if (e.key === "ArrowUp") { e.preventDefault(); setActive((cur - 1 + count) % count); return; }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); if (mode === "mention") pickMention(people[cur]); else runFlow(flows[cur]); return; }
    }
    if (e.key === "Escape" && mode) { e.preventDefault(); setMode(null); setPendingFlow(null); return; }
    if (e.key === "Backspace" && !text && chips.length) { setChips((c) => c.slice(0, -1)); return; }
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
  };

  const toggle = (m: "mention" | "slash") => {
    if (mode === m) { setMode(null); setPendingFlow(null); return; }
    setMode(m); setQuery(""); setActive(0); focus();
  };

  const open = mode !== null;
  const switchTo = (m: "mention" | "slash") => { setMode(m); setQuery(""); setActive(0); setPendingFlow(null); setText((t) => t.replace(/^\/\S*$/, "").replace(MENTION, "$1")); focus(); };
  const canSwitch = !pendingFlow && (mode === "slash" ? directory.length > 0 : workflows.length > 0);
  const menu = open && (
    <div id="evvora-ai-menu" role="listbox" data-side={dock ? "top" : "bottom"} className={cx("ai-pop absolute inset-x-0 z-30 max-h-[min(380px,44vh)] overflow-y-auto rounded-[20px] bg-white p-1.5 shadow-[0_0_0_1px_rgba(24,22,21,0.07),0_18px_48px_-14px_rgba(24,22,21,0.2)]", dock ? "bottom-full mb-2" : "top-full mt-3")}>
      <div className="flex items-center justify-between gap-3 px-4 pb-2 pt-3">
        <span className="text-[11.5px] font-medium uppercase tracking-[0.1em] text-[#8C857D]">
          {mode === "mention" ? (pendingFlow ? `${pendingFlow.label}: choose a client` : "Clients and team") : "245D agency workflows"}
        </span>
        {canSwitch && (
          <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => switchTo(mode === "slash" ? "mention" : "slash")} className="ai-press shrink-0 rounded-full text-[13px] font-medium text-[#2F6B4F] hover:text-[#275A42]">
            {mode === "slash" ? "Switch to @ Clients" : "Switch to / Workflows"} <span aria-hidden>&rarr;</span>
          </button>
        )}
      </div>
      {mode === "mention" && (people.length ? people.map((p, i) => (
        <button key={p.id} id={`evvora-ai-opt-${i}`} type="button" role="option" aria-selected={i === cur} onMouseEnter={() => setActive(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => pickMention(p)}
          className={cx("flex w-full items-center gap-3 rounded-[14px] px-3 py-2.5 text-left", i === cur && "bg-[#F6F5F3]")}>
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[#FDF2EE] text-[11.5px] font-semibold text-[#8F3F29]">{initials(p.name)}</span>
          <span className="min-w-0 flex-1 truncate text-[15px] font-medium text-[#1A1816]">{p.name}</span>
          <span className="shrink-0 rounded-full bg-[#F1EFEC] px-2.5 py-0.5 text-[12.5px] font-medium text-[#46413C]">{p.kind === "client" ? "Client" : p.title || "Team"}</span>
        </button>
      )) : <div className="px-4 py-3 text-[14px] text-[#68625A]">Nobody by that name.</div>)}
      {mode === "slash" && (flows.length ? flows.map((w, i) => (
        <button key={w.key} id={`evvora-ai-opt-${i}`} type="button" role="option" aria-selected={i === cur} onMouseEnter={() => setActive(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => runFlow(w)}
          className={cx("flex w-full items-center gap-3.5 rounded-[14px] px-3 py-3 text-left", i === cur && "bg-[#F6F5F3]")}>
          <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-[9px] bg-white text-[14px] font-medium text-[#2F6B4F] shadow-[0_0_0_1px_rgba(24,22,21,0.10)]">/</span>
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-medium leading-5 text-[#1A1816]">{w.label}</span>
            <span className="block truncate text-[13.5px] leading-5 text-[#68625A]">{w.detail}</span>
          </span>
          {w.tag && <span className="shrink-0 rounded-full bg-[#F1EFEC] px-2.5 py-0.5 text-[12.5px] font-medium text-[#46413C]">{w.tag}</span>}
        </button>
      )) : <div className="px-4 py-3 text-[14px] text-[#68625A]">No workflow by that name.</div>)}
    </div>
  );

  if (variant === "pill") {
    return (
      <div className="relative w-full">
        {/* The luminous ring (Dec 14, 2026): a level 90deg mint-to-blush border with a symmetric
            ambient bloom, drawn in globals.css (.ai-pill). The bloom sits outside the voice glow,
            which clips its own box. It brightens while the box has focus. */}
        <div className="ai-pill-wrap relative rounded-full">
        <span aria-hidden className="ai-pill-glow" />
        <VoiceGlowArea borderRadius={27} className="relative w-full">
        <div className="ai-pill own-focus relative flex h-[54px] items-center gap-1.5 rounded-full pl-2.5 pr-[9px]">
          <DropdownMenu>
            <DropdownMenuTrigger render={<button type="button" aria-label="Attach or run a workflow" title="Attach or run a workflow" className="ai-press flex size-9 shrink-0 items-center justify-center rounded-full text-[#46413C] transition-colors hover:bg-[#F6F6F7] hover:text-[#1A1816]" />}>
              <Plus className="size-[18px]" strokeWidth={1.75} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" side={dock ? "top" : "bottom"} className="w-64">
              <DropdownMenuGroup>
                <DropdownMenuItem disabled={!directory.length} onClick={() => toggle("mention")}><AtSign className="size-4" /> Attach a client or team member</DropdownMenuItem>
                <DropdownMenuItem disabled={!workflows.length} onClick={() => toggle("slash")}><Slash className="size-4" /> Run a workflow</DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          {chips.map((c) => (
            <span key={c.id} className="inline-flex h-7 max-w-[11rem] shrink-0 items-center gap-1 rounded-full bg-[#FDF2EE] pl-2.5 pr-1 text-[13px] font-medium text-[#8F3F29]">
              <span className="truncate">@{c.name}</span>
              <button type="button" aria-label={`Remove ${c.name}`} onClick={() => setChips((x) => x.filter((y) => y.id !== c.id))} className="flex size-5 items-center justify-center rounded-full hover:bg-[#F7E2DA]"><X className="size-3" /></button>
            </span>
          ))}
          <input
            ref={box}
            value={text}
            onChange={(e) => read(e.target.value)}
            onKeyDown={onKey}
            onFocus={() => setFocused(true)}
            onBlur={() => { setFocused(false); setTimeout(() => { if (document.activeElement !== box.current) { setMode(null); setPendingFlow(null); } }, 150); }}
            autoFocus={autoFocus}
            role="combobox"
            aria-expanded={open}
            aria-controls="evvora-ai-menu"
            aria-activedescendant={open && count ? `evvora-ai-opt-${cur}` : undefined}
            aria-label="Ask EVVora AI"
            placeholder={placeholder}
            className="h-full min-w-0 flex-1 bg-transparent px-1.5 py-0 text-[16px] leading-none text-[#1A1816] placeholder:text-[#8C857D] focus:outline-none"
          />
          <span className="hidden shrink-0 items-center gap-1.5 pr-1 text-[13px] font-medium text-[#46413C] sm:inline-flex"><LoonaMark size={20} state={markState} />EVVora AI</span>
          <Dictation variant="icon" disabled={busy} className="ai-press !size-9 !rounded-full !bg-transparent hover:!bg-[#F6F6F7]" onText={(t) => { const v = text ? `${text.replace(/\s+$/, "")} ${t}` : t; setText(v); focus(); }} />
          {busy
            ? <button type="button" onClick={onStop} aria-label="Stop" className="ai-press flex size-9 shrink-0 items-center justify-center rounded-full bg-[#231F1D] text-white transition-colors hover:bg-[#352F2C]"><Square className="size-3 fill-current" /></button>
            : <button type="button" onClick={() => send()} disabled={!text.trim()} aria-label="Send" className="ai-press flex size-9 shrink-0 items-center justify-center rounded-full bg-[#2F6B4F] text-white transition-[background-color,opacity] hover:bg-[#275A42] disabled:cursor-default disabled:hover:bg-[#2F6B4F]"><ArrowUp className="size-[18px]" strokeWidth={2} /></button>}
        </div>
        </VoiceGlowArea>
        </div>
        {menu}
      </div>
    );
  }

  const tool = "flex size-[30px] items-center justify-center rounded-[8px] bg-[#F6F6F7] text-[14px] font-medium text-[#4b5563] transition-colors hover:bg-[#e9e7e1] hover:text-[#1A1816] disabled:opacity-40";

  return (
    <div className="relative w-full">
      <VoiceGlowArea borderRadius={24} className="w-full">
      <BorderBeam size="md" colorVariant="colorful" theme="light" strength={0.7} className="w-full">
      <div className="own-focus rounded-[24px] bg-white px-5 pb-3 pt-4 shadow-[0_1px_2px_rgba(17,24,39,0.04),0_12px_40px_-12px_rgba(17,24,39,0.14)] transition-shadow focus-within:shadow-[0_1px_2px_rgba(17,24,39,0.05),0_16px_48px_-12px_rgba(17,24,39,0.2)]">
        {chips.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {chips.map((c) => (
              <span key={c.id} className="inline-flex h-7 items-center gap-1.5 rounded-full bg-[#FDF2EE] pl-1 pr-1.5 text-[13px] font-medium text-[#8F3F29]">
                <span className="flex size-5 items-center justify-center rounded-full bg-[#FDF2EE] text-[10px] font-semibold">{initials(c.name)}</span>
                @{c.name}
                <button type="button" aria-label={`Remove ${c.name}`} onClick={() => setChips((x) => x.filter((y) => y.id !== c.id))} className="flex size-4 items-center justify-center rounded-full text-[#8F3F29] hover:bg-[#FDF2EE]"><X className="size-3" /></button>
              </span>
            ))}
          </div>
        )}
        <textarea
          ref={box}
          value={text}
          onChange={(e) => { read(e.target.value); grow(e.target); }}
          onKeyDown={onKey}
          onFocus={() => setFocused(true)}
            onBlur={() => { setFocused(false); setTimeout(() => { if (document.activeElement !== box.current) { setMode(null); setPendingFlow(null); } }, 150); }}
          autoFocus={autoFocus}
          rows={1}
          role="combobox"
          aria-expanded={open}
          aria-controls="evvora-ai-menu"
          aria-activedescendant={open && count ? `evvora-ai-opt-${cur}` : undefined}
          aria-label="Ask EVVora AI"
          placeholder={placeholder}
          className="block max-h-[200px] min-h-[28px] w-full resize-none bg-transparent text-[16px] leading-7 text-[#1A1816] placeholder:text-[#8C857D] focus:outline-none"
        />
        <div className="mt-3 flex items-center gap-1.5">
          <button type="button" aria-label="Attach a client or team member" title="Attach a client or team member" onMouseDown={(e) => e.preventDefault()} onClick={() => toggle("mention")} disabled={!directory.length} className={cx(tool, mode === "mention" && "bg-[#FDF2EE] text-[#8F3F29]")}>@</button>
          <button type="button" aria-label="Workflows" title="Workflows" onMouseDown={(e) => e.preventDefault()} onClick={() => toggle("slash")} disabled={!workflows.length} className={cx(tool, mode === "slash" && "bg-[#FDF2EE] text-[#8F3F29]")}>/</button>
          <Dictation variant="icon" disabled={busy} onText={(t) => { const v = text ? `${text.replace(/\s+$/, "")} ${t}` : t; setText(v); focus(); }} />
          <span className="flex-1" />
          <span className="mr-1.5 inline-flex items-center gap-1.5 text-[13px] font-medium text-[#46413C]"><LoonaMark size={20} state={markState} />EVVora AI</span>
          {busy
            ? <button type="button" onClick={onStop} aria-label="Stop" className="flex size-[30px] items-center justify-center rounded-[10px] bg-[#1A1816] text-white hover:bg-black"><Square className="size-3 fill-current" /></button>
            : <button type="button" onClick={() => send()} disabled={!text.trim()} aria-label="Send" className="flex size-[30px] items-center justify-center rounded-[10px] bg-[#1A1816] text-white hover:bg-black disabled:opacity-25"><ArrowUp className="size-4" /></button>}
        </div>
      </div>
      </BorderBeam>
      </VoiceGlowArea>

      {menu}
    </div>
  );
}
