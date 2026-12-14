"use client";

import { Dialog } from "@base-ui/react/dialog";
import { Command } from "cmdk";
import { CornerDownLeft, Search } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { VoraMark } from "@/components/assistant/vora-mark";
import { askVora, OPEN_PALETTE_EVENT } from "@/components/palette-bus";
import { usePinnedWorkspace } from "@/components/pinned-workspace";
import { pinAllowed, type PinType } from "@/lib/pinned";

export interface PaletteEntry { id: string; label: string; hint?: string; href: string; group: "Clients" | "Staff" }

/**
 * The ⌘K Command + Ask Vora palette (1A, Dec 14, 2026, Tycoon's workspace kit).
 *
 * It opens and closes in 0ms: no fade, no slide, no scale. Office staff press ⌘K a hundred times
 * a day, and any animation on something that frequent reads as lag. Three groups:
 * - Ask Vora, direct action: hands the typed question to Vora on Home (never through the URL).
 * - Pin: any matching client or caregiver into the side dock, without leaving the page.
 * - Quick navigation, each with its G-then-key shortcut, which also works with the palette closed.
 */

interface NavItem { label: string; href: string; keys: string; ability?: string; anyOf?: string[] }

const NAV: NavItem[] = [
  { label: "Home", href: "/", keys: "G H" },
  { label: "Clients", href: "/clients", keys: "G L", anyOf: ["all_clients"] },
  { label: "Team", href: "/staff", keys: "G T", ability: "view_team" },
  { label: "Schedule", href: "/scheduling", keys: "G S", ability: "schedule" },
  { label: "Notes", href: "/visits", keys: "G N" },
  { label: "Compliance matrix", href: "/compliance", keys: "G C", ability: "review" },
  { label: "EVV Sync", href: "/evv", keys: "G E", ability: "review" },
  { label: "Waystar claim queue", href: "/billing?tab=queue", keys: "G B", ability: "billing" },
  { label: "Payroll", href: "/reports/payroll", keys: "G P", ability: "view_pay" },
  { label: "Messages", href: "/messages", keys: "G M" },
  { label: "Settings", href: "/settings", keys: "G ,", ability: "settings" },
];

const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const words = (s: string) => fold(s).split(/[^a-z0-9]+/).filter(Boolean);

/** How many query words start one of the label's words. Two-letter minimum, so "a" matches nothing. */
function score(label: string, q: string[]) {
  const w = words(label);
  return q.filter((x) => x.length >= 2 && w.some((y) => y.startsWith(x))).length;
}

const typingTarget = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  return Boolean(el && (el.isContentEditable || el.closest?.("input, textarea, select, [contenteditable='true'], [role='textbox']")));
};

export function CommandPalette({ entries, office, abilities = [], vora = false }: { entries: PaletteEntry[]; office: boolean; abilities?: readonly string[]; vora?: boolean }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const router = useRouter();
  const path = usePathname();
  const pins = usePinnedWorkspace();
  const gAt = useRef(0);

  const nav = useMemo(() => NAV.filter((n) => (!n.ability || abilities.includes(n.ability)) && (!n.anyOf || n.anyOf.some((a) => abilities.includes(a)))), [abilities]);

  const show = (o: boolean) => { setOpen(o); if (!o) setQ(""); };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setOpen((o) => { if (o) setQ(""); return !o; }); return; }
      if (e.metaKey || e.ctrlKey || e.altKey || typingTarget(e.target) || document.querySelector('[role="dialog"]')) return;
      // G then a key: quick navigation without opening anything.
      const k = e.key.toLowerCase();
      if (k === "g" && !e.shiftKey) { gAt.current = e.timeStamp; return; }
      if (gAt.current && e.timeStamp - gAt.current < 900) {
        gAt.current = 0;
        const hit = nav.find((n) => n.keys.toLowerCase() === `g ${k}`);
        if (hit) { e.preventDefault(); router.push(hit.href); }
      }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_PALETTE_EVENT, onOpen);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener(OPEN_PALETTE_EVENT, onOpen); };
  }, [nav, router]);

  const qw = words(q);
  const people = office && qw.length
    ? entries.map((e) => ({ e, s: score(`${e.label} ${e.hint ?? ""}`, qw) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s || a.e.label.localeCompare(b.e.label)).slice(0, 6).map((x) => x.e)
    : [];
  const navShown = qw.length ? nav.filter((n) => score(n.label, qw) > 0) : nav;
  const pinRef = (e: PaletteEntry): { type: PinType; id: string } | null => {
    const m = /^\/(clients|staff)\/([0-9a-f-]{36})/i.exec(e.href);
    if (!m || !pins) return null;
    const type: PinType = m[1] === "clients" ? "client" : "staff";
    return pinAllowed(abilities, type) ? { type, id: m[2] } : null;
  };
  const pinnable = people.map((e) => ({ e, ref: pinRef(e) })).filter((x) => x.ref).slice(0, 2);

  const go = (href: string) => { show(false); router.push(href); };
  const ask = () => {
    const text = q.trim();
    if (!text) return;
    show(false);
    askVora(text);
    if (path !== "/") router.push("/");
  };
  const pinIt = (ref: { type: PinType; id: string }) => { show(false); pins?.pin(ref, { instant: true }); };

  return (
    <Dialog.Root open={open} onOpenChange={show}>
      <Dialog.Portal>
        <Dialog.Backdrop className="cmdk-backdrop fixed inset-0 z-50 bg-[rgba(26,24,22,0.18)]" />
        <Dialog.Popup aria-label="Command palette" className="cmdk-pop fixed left-1/2 top-[14vh] z-50 w-[min(640px,calc(100vw-24px))] -translate-x-1/2 overflow-hidden rounded-2xl bg-white text-[#1A1816] outline-none">
          <Dialog.Title className="sr-only">Ask Vora or jump anywhere</Dialog.Title>
          <Command shouldFilter={false} loop label="Ask Vora or jump anywhere"
            onKeyDown={(e) => {
              // ⌘P pins the best match straight from the palette.
              if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "p" && pinnable[0]?.ref) { e.preventDefault(); pinIt(pinnable[0].ref); }
            }}>
            <div className="flex items-center gap-3 border-b border-[#F0EEEA] px-4">
              {vora ? <VoraMark size={18} state="idle" /> : <Search className="size-[18px] text-[#8C857D]" aria-hidden />}
              <Command.Input autoFocus value={q} onValueChange={setQ} placeholder={vora ? "Ask Vora, find a client or caregiver, or jump to a page…" : "Find a client, caregiver or page…"}
                className="own-focus h-14 min-w-0 flex-1 bg-transparent text-base text-[#1A1816] outline-none placeholder:text-[#8C857D] sm:text-[0.9375rem]" />
              <kbd className="rounded-md border border-[#E4E1DC] px-1.5 py-0.5 text-[12px] font-medium text-[#8C857D]">Esc</kbd>
            </div>
            <Command.List className="max-h-[min(60vh,460px)] overflow-y-auto overscroll-contain p-2">
              <Command.Empty className="px-3 py-6 text-center text-[0.875rem] text-[#68625A]">Nothing matches “{q}”.</Command.Empty>

              {(vora && q.trim()) || pinnable.length > 0 ? (
                <Command.Group heading={vora ? "Ask Vora, direct action" : "Pin"} className="cmdk-group">
                  {vora && q.trim() && (
                    <Command.Item value="ask" onSelect={ask} className="cmdk-item">
                      <VoraMark size={16} state="idle" />
                      <span className="min-w-0 flex-1 truncate"><b className="font-semibold">Ask Vora:</b> {q.trim()}</span>
                      <span className="cmdk-key cmdk-key-accent">Enter <CornerDownLeft className="size-3" aria-hidden /></span>
                    </Command.Item>
                  )}
                  {pinnable.map(({ e, ref }, i) => (
                    <Command.Item key={`pin-${e.id}`} value={`pin-${e.id}`} onSelect={() => pinIt(ref!)} className="cmdk-item">
                      <span className="min-w-0 flex-1 truncate">Pin <b className="font-semibold">{e.label}</b> to the side dock</span>
                      {i === 0 && <span className="cmdk-key">⌘P</span>}
                    </Command.Item>
                  ))}
                </Command.Group>
              ) : null}

              {people.length > 0 && (
                <Command.Group heading="Clients and team" className="cmdk-group">
                  {people.map((e) => (
                    <Command.Item key={e.id} value={`open-${e.id}`} onSelect={() => go(e.href)} className="cmdk-item">
                      <span className="min-w-0 flex-1 truncate">{e.label}</span>
                      <span className="shrink-0 text-[0.8125rem] text-[#8C857D] [font-variant-numeric:tabular-nums]">{e.group === "Clients" ? "Client" : "Team"}{e.hint ? `, ${e.hint}` : ""}</span>
                    </Command.Item>
                  ))}
                </Command.Group>
              )}

              {navShown.length > 0 && (
                <Command.Group heading="Quick navigation" className="cmdk-group">
                  {navShown.map((n) => (
                    <Command.Item key={n.href} value={`go-${n.href}`} onSelect={() => go(n.href)} className="cmdk-item">
                      <span className="min-w-0 flex-1 truncate">{n.label}</span>
                      <span className="cmdk-key">{n.keys}</span>
                    </Command.Item>
                  ))}
                </Command.Group>
              )}
            </Command.List>
          </Command>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
