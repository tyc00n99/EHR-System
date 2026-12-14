"use client";

import { Activity, Building, Building2, Clock, FileText, History, LayoutGrid, MessageSquare, Receipt, Search, ShieldCheck, Wallet, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useDirtySections } from "./dirty";
import { GROUPS, SECTIONS, SERVICE_OF, searchSettings, sectionOf, type Health, type SectionKey, type ServiceKey } from "./sections";
import { Dot, cx } from "./ui";

const ICONS = { building: Building2, shield: ShieldCheck, file: FileText, clock: Clock, pulse: Activity, receipt: Receipt, wallet: Wallet, message: MessageSquare, sites: Building, services: LayoutGrid, history: History };

/**
 * The Settings rail (Dec 14, 2026): the agency card, a field-level search ("/" focuses it), and the
 * sections in their groups (only the ones this login may open). Connected services carry their live dot; a section with unsaved
 * edits carries an amber one. Below lg the groups fold into one scrolling pill row.
 */
export function SettingsSidebar({ current, org, health, allowed }: { current: SectionKey; org: { name: string; license: string | null; userName: string }; health: Record<ServiceKey, Health> | null; allowed: SectionKey[] }) {
  const shown = SECTIONS.filter((s) => allowed.includes(s.key));
  // On phones the sections are one scrolling row: bring the open one into view.
  const pills = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = pills.current?.querySelector<HTMLElement>('[aria-current="page"]');
    // Only the phone row scrolls sideways; on desktop the pill row is hidden and nothing moves.
    if (el && el.offsetParent) el.scrollIntoView({ inline: "center", block: "nearest", behavior: "instant" });
  }, [current]);
  const dirty = useDirtySections();
  const dotFor = (key: SectionKey): Health | "dirty" | null => {
    if (dirty.has(sectionOf(key).label)) return "dirty";
    const svc = SERVICE_OF[key];
    return svc && health ? health[svc] : null;
  };
  return (
    <div className="min-w-0 max-w-full rounded-2xl bg-[var(--st-rail)] p-3 ring-1 ring-inset ring-[var(--st-line)]">
      <div className="flex items-center gap-3 rounded-xl bg-[var(--st-sheet)] p-3 ring-1 ring-[var(--st-line)]">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-[var(--st-green-soft)] text-[var(--st-green)]"><Building2 size={18} /></span>
        <div className="min-w-0">
          <div className="truncate text-[14.5px] font-semibold text-[var(--st-ink)]">{org.name}</div>
          <div className="truncate text-[12.5px] text-[var(--st-ink2)]">{org.license ? <>245D #<span className="st-mono">{org.license}</span>, </> : null}{org.userName}</div>
        </div>
      </div>
      <SettingsSearch allowed={allowed} />
      <nav aria-label="Settings sections" className="mt-1 hidden lg:block">
        {GROUPS.filter((g) => shown.some((s) => s.group === g)).map((g) => (
          <div key={g} className="mt-3">
            <div className="px-2 pb-1 text-[11.5px] font-semibold uppercase tracking-[0.07em] text-[var(--st-hint)]">{g}</div>
            {shown.filter((s) => s.group === g).map((s) => {
              const Icon = ICONS[s.icon];
              const on = s.key === current;
              const dot = dotFor(s.key);
              return (
                <Link key={s.key} href={`/settings?tab=${s.key}`} aria-current={on ? "page" : undefined}
                  className={cx("flex h-9 items-center gap-2.5 rounded-lg px-2 text-[14px] transition-[background-color,color] duration-150", on ? "bg-[var(--st-sheet)] font-medium text-[var(--st-ink)] shadow-[0_1px_2px_rgba(26,24,22,0.05)] ring-1 ring-[var(--st-line2)]" : "text-[var(--st-ink)] hover:bg-black/[0.04]")}>
                  <span className={cx("flex size-6 shrink-0 items-center justify-center rounded-md", on ? "bg-[var(--st-green)] text-white" : "text-[var(--st-ink2)]")}><Icon size={15} /></span>
                  <span className="min-w-0 flex-1 truncate">{s.label}</span>
                  {dot && <Dot tone={dot} />}
                  {dot === "dirty" && <span className="sr-only">Unsaved changes</span>}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>
      <nav ref={pills} aria-label="Settings sections" className="no-scrollbar -mx-1 mt-2 flex min-w-0 max-w-full gap-1 overflow-x-auto px-1 pb-0.5 lg:hidden">
        {shown.map((s) => {
          const Icon = ICONS[s.icon];
          const on = s.key === current;
          const dot = dotFor(s.key);
          return (
            <Link key={s.key} href={`/settings?tab=${s.key}`} aria-current={on ? "page" : undefined}
              className={cx("flex h-9 shrink-0 items-center gap-2 rounded-lg px-2.5 text-[14px]", on ? "bg-[var(--st-sheet)] font-medium text-[var(--st-ink)] ring-1 ring-[var(--st-line2)]" : "text-[var(--st-ink2)]")}>
              <span className={cx("flex size-6 items-center justify-center rounded-md", on ? "bg-[var(--st-green)] text-white" : "")}><Icon size={15} /></span>
              {s.label}
              {dot && <Dot tone={dot} />}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

function SettingsSearch({ allowed }: { allowed: SectionKey[] }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const listId = useId();
  const results = useMemo(() => searchSettings(q, allowed), [q, allowed]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      e.preventDefault();
      // A pane with its own filter (245D services, Audit log) takes "/" first; the rail search is the fallback.
      const own = document.querySelector<HTMLInputElement>("[data-st-slash]");
      (own ?? input.current)?.focus();
    };
    const onDown = (e: PointerEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => { document.removeEventListener("keydown", onKey); document.removeEventListener("pointerdown", onDown); };
  }, []);

  const go = (i: number) => {
    const r = results[i];
    if (!r) return;
    setOpen(false);
    setQ("");
    input.current?.blur();
    router.push(`/settings?tab=${r.section}&focus=${r.anchor}`, { scroll: false });
  };

  return (
    <div ref={box} className="relative mt-2.5">
      <Search size={15} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--st-hint)]" />
      <input ref={input} value={q} role="combobox" aria-expanded={open && results.length > 0} aria-controls={listId} aria-label="Search settings or fields"
        onChange={(e) => { setQ(e.target.value); setOpen(true); setActive(0); }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, results.length - 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
          else if (e.key === "Enter") { e.preventDefault(); go(active); }
          else if (e.key === "Escape") { setOpen(false); input.current?.blur(); }
        }}
        placeholder="Search settings or fields…"
        className="own-focus h-10 w-full rounded-xl bg-[var(--st-sheet)] pl-9 pr-9 text-[16px] text-[var(--st-ink)] ring-1 ring-inset ring-[var(--st-line2)] placeholder:text-[var(--st-hint)] focus:outline-none focus:ring-[var(--st-green)] sm:text-[14px]" />
      {q ? (
        <button type="button" aria-label="Clear search" onClick={() => { setQ(""); input.current?.focus(); }} className="absolute right-2 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-[var(--st-hint)] hover:text-[var(--st-ink)]"><X size={14} /></button>
      ) : (
        <kbd aria-hidden className="pointer-events-none absolute right-2.5 top-1/2 flex h-5 min-w-5 -translate-y-1/2 items-center justify-center rounded border border-[var(--st-line2)] px-1 text-[11.5px] text-[var(--st-hint)]">/</kbd>
      )}
      {open && q.trim() && (
        <div id={listId} role="listbox" className="st-pop absolute left-0 top-[calc(100%+6px)] z-30 w-full origin-top-left overflow-hidden rounded-xl bg-[var(--st-sheet)] p-1 shadow-[0_12px_32px_rgba(26,24,22,0.14)] ring-1 ring-[var(--st-line2)] md:w-[380px]">
          {results.length === 0 ? <div className="px-3 py-2.5 text-[13.5px] text-[var(--st-ink2)]">No setting matches “{q.trim()}”.</div> : results.map((r, i) => (
            <button key={`${r.section}-${r.title}`} type="button" role="option" aria-selected={i === active} onMouseEnter={() => setActive(i)} onClick={() => go(i)}
              className={cx("flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left", i === active && "bg-[var(--st-canvas)]")}>
              <span className="min-w-0 flex-1 truncate text-[14px] text-[var(--st-ink)]">{r.title}</span>
              <span className="shrink-0 rounded-md bg-[var(--st-canvas)] px-1.5 py-0.5 text-[12px] text-[var(--st-ink2)] ring-1 ring-inset ring-[var(--st-line)]">{sectionOf(r.section).label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
