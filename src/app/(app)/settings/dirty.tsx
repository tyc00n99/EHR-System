"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

/**
 * Unsaved edits on the Settings page (Dec 14, 2026). Every form, matrix and checklist registers how
 * many values differ from what the server loaded; while any do, an espresso dock at the bottom says
 * so and offers Discard (back to the loaded values) and Save changes (submits each dirty form through
 * its own audited action, exactly as its own Save button would).
 */

interface Entry { section: string; count: number; save: () => void; discard: () => void }
interface Ctx { set: (key: string, entry: Entry | null) => void; entries: Record<string, Entry> }

const DirtyCtx = createContext<Ctx | null>(null);

export function DirtyProvider({ children }: { children: ReactNode }) {
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const set = useCallback((key: string, entry: Entry | null) => {
    setEntries((cur) => {
      if (!entry) { if (!(key in cur)) return cur; const next = { ...cur }; delete next[key]; return next; }
      const prev = cur[key];
      if (prev && prev.count === entry.count && prev.section === entry.section && prev.save === entry.save && prev.discard === entry.discard) return cur;
      return { ...cur, [key]: entry };
    });
  }, []);
  const value = useMemo(() => ({ set, entries }), [set, entries]);
  return <DirtyCtx.Provider value={value}>{children}<DirtyDock entries={entries} /></DirtyCtx.Provider>;
}

/** Sections with unsaved edits, for the rail's amber dot. */
export function useDirtySections(): Set<string> {
  const ctx = useContext(DirtyCtx);
  return useMemo(() => new Set(Object.values(ctx?.entries ?? {}).map((e) => e.section)), [ctx?.entries]);
}

/** Registers a value-level dirty count (matrices, checklists). Outside the Settings page it does nothing. */
export function useDirty(key: string, section: string, count: number, save: () => void, discard: () => void) {
  const ctx = useContext(DirtyCtx);
  const set = ctx?.set;
  const saveRef = useRef(save);
  const discardRef = useRef(discard);
  useEffect(() => { saveRef.current = save; discardRef.current = discard; });
  const stableSave = useCallback(() => saveRef.current(), []);
  const stableDiscard = useCallback(() => discardRef.current(), []);
  useEffect(() => {
    if (!set) return;
    set(key, count > 0 ? { section, count, save: stableSave, discard: stableDiscard } : null);
  }, [set, key, section, count, stableSave, stableDiscard]);
  useEffect(() => () => set?.(key, null), [set, key]);
}

type Snapshot = Map<string, string>;

function snapshot(form: HTMLFormElement): Snapshot {
  const m = new Map<string, string>();
  for (const [k, v] of new FormData(form).entries()) {
    if (k.startsWith("$ACTION") || typeof v !== "string") continue;
    m.set(k, m.has(k) ? `${m.get(k)}\u0000${v}` : v);
  }
  // An unticked checkbox leaves FormData entirely; record it so ticking it counts as a change.
  for (const el of Array.from(form.elements)) {
    if (el instanceof HTMLInputElement && el.type === "checkbox" && el.name && !m.has(el.name)) m.set(el.name, "");
  }
  return m;
}

function diff(a: Snapshot, b: Snapshot): number {
  let n = 0;
  for (const k of new Set([...a.keys(), ...b.keys()])) if ((a.get(k) ?? "") !== (b.get(k) ?? "")) n++;
  return n;
}

/**
 * For a plain form: counts fields that differ from the loaded values. Put `ref` on the <form> and
 * `key={formKey}` on it too, so Discard remounts the form (custom selects and date fields included)
 * with the loaded defaults. Call `markClean()` after a successful save.
 */
export function useFormDirty(key: string, section: string) {
  const ctx = useContext(DirtyCtx);
  const formRef = useRef<HTMLFormElement | null>(null);
  const base = useRef<Snapshot | null>(null);
  const [count, setCount] = useState(0);
  const [formKey, setFormKey] = useState(0);

  const recompute = useCallback(() => {
    const f = formRef.current;
    if (!f || !base.current) return;
    setCount(diff(base.current, snapshot(f)));
  }, []);

  const ref = useCallback((el: HTMLFormElement | null) => {
    formRef.current = el;
    if (el) { base.current = snapshot(el); setCount(0); }
  }, []);

  useEffect(() => {
    if (!ctx) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const later = () => { clearTimeout(t); t = setTimeout(recompute, 0); };
    const evs = ["input", "change", "click", "keyup", "focusout"] as const;
    evs.forEach((e) => document.addEventListener(e, later, true));
    return () => { clearTimeout(t); evs.forEach((e) => document.removeEventListener(e, later, true)); };
  }, [ctx, recompute]);

  const markClean = useCallback(() => {
    if (formRef.current) base.current = snapshot(formRef.current);
    setCount(0);
  }, []);
  const save = useCallback(() => formRef.current?.requestSubmit(), []);
  const discard = useCallback(() => { setFormKey((k) => k + 1); setCount(0); }, []);
  useDirty(key, section, count, save, discard);
  return { ref, formKey, markClean, count };
}

function DirtyDock({ entries }: { entries: Record<string, Entry> }) {
  const list = Object.values(entries);
  if (!list.length) return null;
  const total = list.reduce((n, e) => n + e.count, 0);
  const sections = [...new Set(list.map((e) => e.section))];
  return (
    <div role="status" aria-live="polite" className="st-dock fixed bottom-5 left-1/2 z-50 flex w-[min(560px,calc(100vw-24px))] -translate-x-1/2 items-center gap-3 rounded-2xl bg-[var(--st-ink)] py-2.5 pl-4 pr-2.5 text-[var(--st-canvas)] shadow-[0_12px_32px_rgba(26,24,22,0.28)]">
      <span aria-hidden className="size-2 shrink-0 rounded-full bg-[var(--st-dirty)]" />
      <span className="min-w-0 flex-1 truncate text-[14px]"><span className="st-mono">{total}</span> unsaved change{total === 1 ? "" : "s"} in {sections.join(", ")}</span>
      <button type="button" onClick={() => list.forEach((e) => e.discard())} className="h-8 shrink-0 rounded-lg px-3 text-[13.5px] font-medium text-[var(--st-canvas)] ring-1 ring-white/20 transition-[background-color,transform] duration-150 hover:bg-white/10 active:scale-[0.97]">Discard</button>
      <button type="button" onClick={() => list.forEach((e) => e.save())} className="h-8 shrink-0 rounded-lg bg-[var(--st-green)] px-3.5 text-[13.5px] font-medium text-white transition-[background-color,transform] duration-150 hover:bg-[var(--st-green-hover)] active:scale-[0.97]">Save changes</button>
    </div>
  );
}
