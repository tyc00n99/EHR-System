"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { createContext, Suspense, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ComponentType, type CSSProperties, type ReactNode } from "react";
import { Compass, FileText, LogOut, Menu, PanelLeft, Settings, User } from "lucide-react";
import { SIDEBAR_COOKIE, type DockPref } from "@/lib/sidebar-pref";
import { Avatar, cx } from "@/components/kit";
import { Icon } from "@/components/icons";
import { LoonaMark } from "@/components/assistant/loona-mark";
import { ClientsIcon, DenialsIcon, EvvIcon, NotesIcon, PayrollIcon, ScheduleIcon, TeamIcon, WaystarIcon } from "@/components/pipeline-icons";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import type { GearGroup } from "@/lib/nav";

/**
 * The office navigation (Dec 12, 2026): a 260px spine down the left, in place of the top strip and
 * the corner hub. It reads as the agency's pipeline in three colour-coded stages: care delivery
 * (clay), documentation (slate blue), revenue cycle (sage). Every number on it comes from the
 * layout's server queries, so nothing moves after the page draws. Phones get the same spine in a
 * slide-over drawer. Caregivers never see it: their phone keeps its own tab bar.
 */

export interface PipelineCounts {
  clients: number;
  team: number | null;
  /** Visits clocked in right now. */
  live: number;
  /** Shifts on today's schedule, shown when nobody is live. */
  scheduledToday: number;
  /** Notes held for a signature or sent back; null when this login cannot see the queue. */
  noteHolds: number | null;
  /** Estimated EVV compliance for the pay period; null when unknown or not allowed. */
  evvPercent: number | null;
  /** Ready-to-bill total, preformatted; null without billing. */
  readyToBill: string | null;
  denials: number | null;
}

export interface PayPeriodCard { day: number; days: number; label: string }

type Stage = 1 | 2 | 3;
const STAGE: Record<Stage, { name: string; chip: string; title: string; rail: string; icon: string; tick: string; ring: string }> = {
  1: { name: "Care delivery", chip: "bg-[#FDF2EE] text-[#9A4329]", title: "text-[#8F3F29]", rail: "rgba(184,90,63,0.30)", icon: "rgba(143,63,41,0.76)", tick: "#B85A3F", ring: "ring-[rgba(184,90,63,0.28)]" },
  2: { name: "Documentation", chip: "bg-[#EEF4F9] text-[#2D5A7B]", title: "text-[#244B68]", rail: "rgba(45,90,123,0.28)", icon: "rgba(45,90,123,0.78)", tick: "#2D5A7B", ring: "ring-[rgba(45,90,123,0.26)]" },
  3: { name: "Revenue cycle", chip: "bg-[#ECF6F0] text-[#24573F]", title: "text-[#24573F]", rail: "rgba(47,107,79,0.28)", icon: "rgba(36,87,63,0.78)", tick: "#2F6B4F", ring: "ring-[rgba(47,107,79,0.26)]" },
};
const FULL: Record<Stage, string> = { 1: "#8F3F29", 2: "#2D5A7B", 3: "#24573F" };

interface Item { key: string; href: string; label: ReactNode; title: string; icon: ComponentType<{ size?: number; style?: CSSProperties }>; iconColor?: string; value?: ReactNode; active: (path: string, tab: string | null) => boolean }

const SERIF: CSSProperties = { fontFamily: "var(--font-display)", fontOpticalSizing: "auto" };
const ROLE_LABEL = { admin: "Admin", supervisor: "Supervisor", dsp: "Caregiver" } as const;

export interface SidebarProps {
  orgName: string;
  userName: string;
  email: string;
  role: keyof typeof ROLE_LABEL;
  abilities: readonly string[];
  counts: PipelineCounts;
  pay: PayPeriodCard;
  gear: GearGroup[];
  openAccess: boolean;
  logout: (() => Promise<void>) | null;
}

function stages(abilities: readonly string[], c: PipelineCounts): { stage: Stage; items: Item[] }[] {
  const has = (a: string) => abilities.includes(a);
  const num = (n: number) => <span className="[font-variant-numeric:tabular-nums]">{n.toLocaleString("en-US")}</span>;
  const care: Item[] = [
    { key: "clients", href: "/clients", label: "Clients", title: "Clients", icon: ClientsIcon, value: <span className="text-[#68625A]">{num(c.clients)}</span>, active: (p) => p.startsWith("/clients") || p.startsWith("/agreements") },
    ...(c.team !== null && has("view_team") ? [{ key: "team", href: "/staff", label: "Team", title: "Team", icon: TeamIcon, value: <span className="text-[#68625A]">{num(c.team)}</span>, active: (p: string) => p.startsWith("/staff") } as Item] : []),
    {
      key: "schedule", href: "/scheduling", label: "Schedule", title: "Schedule", icon: ScheduleIcon,
      value: c.live > 0
        ? <span className="inline-flex items-center gap-1 font-medium text-[#8F3F29]"><span className="size-[5px] rounded-full bg-[#B85A3F]" />{num(c.live)} live</span>
        : <span className="text-[#68625A]">{num(c.scheduledToday)}</span>,
      active: (p) => p.startsWith("/scheduling"),
    },
  ];
  const docs: Item[] = [
    {
      key: "notes", href: "/visits", label: "Notes", title: "Notes", icon: NotesIcon,
      value: c.noteHolds ? <span className="font-medium text-[#9A5B13]">{num(c.noteHolds)} hold</span> : null,
      active: (p) => p.startsWith("/visits") || p.startsWith("/notes"),
    },
    ...(has("review") ? [{
      key: "evv", href: "/evv", label: <span className="block leading-[1.22]">Electronic Visit<br />Verification</span>, title: "Electronic Visit Verification", icon: EvvIcon,
      value: c.evvPercent !== null ? <span className="text-[#68625A] [font-variant-numeric:tabular-nums]">{c.evvPercent.toFixed(1)}%</span> : null,
      active: (p: string) => p.startsWith("/evv"),
    } as Item] : []),
  ];
  const revenue: Item[] = has("billing") ? [
    { key: "waystar", href: "/billing?tab=queue", label: "Waystar Queue", title: "Waystar Queue", icon: WaystarIcon, value: c.readyToBill ? <span className="font-medium text-[#24573F] [font-variant-numeric:tabular-nums]">{c.readyToBill}</span> : null, active: (p, t) => p.startsWith("/billing") && t !== "denials" },
    { key: "denials", href: "/billing?tab=denials", label: "Denials", title: "Denials", icon: DenialsIcon, iconColor: "#A62B2B", value: c.denials ? <span className="font-medium text-[#A62B2B] [font-variant-numeric:tabular-nums]">{c.denials}</span> : null, active: (p, t) => p.startsWith("/billing") && t === "denials" },
  ] : [];
  if (has("view_pay")) revenue.push({ key: "payroll", href: "/reports/payroll", label: "Payroll", title: "Payroll", icon: PayrollIcon, active: (p) => p.startsWith("/reports/payroll") });
  return [{ stage: 1 as Stage, items: care }, { stage: 2 as Stage, items: docs }, { stage: 3 as Stage, items: revenue }].filter((s) => s.items.length > 0);
}

/**
 * Three states (Dec 12, 2026, Tycoon's fluid-peek reference in docs/design-refs/sidebar/):
 * docked reserves a 248px slot; collapsed shrinks the slot to 0 while the panel, still 248px wide,
 * slides off to the left, so no label ever wraps mid-motion; peeking floats the panel back over the
 * workspace as a frosted sheet when the pointer rests on the left edge, without moving the page.
 * Docked or collapsed is remembered in a cookie that the server layout reads, so a reload while
 * collapsed never flashes the sidebar open.
 */
type Mode = "docked" | "collapsed" | "peeking";

interface SidebarCtx { mode: Mode; dock: () => void }
const Ctx = createContext<SidebarCtx | null>(null);

const ENTER_DELAY = 65;
const LEAVE_GRACE = 180;
/** After Collapse, the edge stays quiet this long, or until the pointer has moved right of REARM_X. */
const REARM_MS = 350;
const REARM_X = 48;

function savePref(p: DockPref) {
  document.cookie = `${SIDEBAR_COOKIE}=${p}; path=/; max-age=31536000; samesite=lax`;
}

export function PipelineSidebarProvider({ initial, children }: { initial: DockPref; children: ReactNode }) {
  const [mode, setModeState] = useState<Mode>(initial);
  /** The panel keeps its floating shape while it slides out after a peek, so only the transform moves. */
  const [float, setFloat] = useState(false);
  const [instant, setInstant] = useState(false);
  const modeRef = useRef(mode);
  const enterT = useRef<number | undefined>(undefined);
  const leaveT = useRef<number | undefined>(undefined);
  const armedAt = useRef(0);
  const armed = useRef(true);
  const dragging = useRef(false);
  const panelRef = useRef<HTMLElement | null>(null);

  const setMode = useCallback((next: Mode, opts: { instant?: boolean } = {}) => {
    window.clearTimeout(enterT.current);
    window.clearTimeout(leaveT.current);
    const prev = modeRef.current;
    modeRef.current = next;
    if (opts.instant) {
      setInstant(true);
      requestAnimationFrame(() => requestAnimationFrame(() => setInstant(false)));
    }
    if (next === "peeking") setFloat(true);
    else if (next === "docked") setFloat(false);
    else if (prev === "docked") setFloat(false);
    if (next === "collapsed" && prev === "docked") { armed.current = false; armedAt.current = performance.now(); }
    if (next !== "peeking") savePref(next === "docked" ? "docked" : "collapsed");
    setModeState(next);
  }, []);

  const dock = useCallback(() => setMode("docked"), [setMode]);
  const collapse = useCallback(() => setMode("collapsed"), [setMode]);

  // ⌘\ / Ctrl+\ toggles docked and collapsed with no animation; Escape dismisses a peek.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "\\") {
        e.preventDefault();
        setMode(modeRef.current === "docked" ? "collapsed" : "docked", { instant: true });
      } else if (e.key === "Escape" && modeRef.current === "peeking" && !panelRef.current?.querySelector('[aria-expanded="true"]')) {
        setMode("collapsed");
      }
    };
    // The edge re-arms once the pointer has left it after a collapse.
    const onMove = (e: PointerEvent) => { if (!armed.current && e.clientX > REARM_X) armed.current = true; };
    const onDragStart = () => { dragging.current = true; window.clearTimeout(enterT.current); };
    const onDragEnd = () => { dragging.current = false; };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("dragstart", onDragStart);
    window.addEventListener("dragend", onDragEnd);
    window.addEventListener("drop", onDragEnd);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("dragstart", onDragStart);
      window.removeEventListener("dragend", onDragEnd);
      window.removeEventListener("drop", onDragEnd);
      window.clearTimeout(enterT.current);
      window.clearTimeout(leaveT.current);
    };
  }, [setMode]);

  const edge = {
    enter: (e: React.PointerEvent) => {
      window.clearTimeout(leaveT.current);
      if (modeRef.current !== "collapsed" || e.pointerType !== "mouse" || e.buttons !== 0 || dragging.current) return;
      if (!armed.current && performance.now() - armedAt.current < REARM_MS) return;
      armed.current = true;
      enterT.current = window.setTimeout(() => { if (modeRef.current === "collapsed" && !dragging.current) setMode("peeking"); }, ENTER_DELAY);
    },
    move: (e: React.PointerEvent) => {
      // A held button means a drag (a shift card heading for the edge): never peek under it.
      if (e.buttons !== 0) window.clearTimeout(enterT.current);
    },
    leave: () => { window.clearTimeout(enterT.current); if (modeRef.current === "peeking") panel.leave(); },
  };
  const panel = {
    enter: () => window.clearTimeout(leaveT.current),
    leave: () => {
      if (modeRef.current !== "peeking") return;
      window.clearTimeout(leaveT.current);
      leaveT.current = window.setTimeout(() => {
        // An open menu (account, setup) is portaled outside the panel; stay out while it is open.
        if (panelRef.current?.querySelector('[aria-expanded="true"]')) return;
        if (modeRef.current === "peeking") setMode("collapsed");
      }, LEAVE_GRACE);
    },
  };

  return (
    <Ctx.Provider value={{ mode, dock }}>
      <InternalCtx.Provider value={{ mode, float, instant, dock, collapse, edge, panel, panelRef }}>
        {children}
      </InternalCtx.Provider>
    </Ctx.Provider>
  );
}

interface Internal {
  mode: Mode; float: boolean; instant: boolean; dock: () => void; collapse: () => void;
  edge: { enter: (e: React.PointerEvent) => void; move: (e: React.PointerEvent) => void; leave: () => void };
  panel: { enter: () => void; leave: () => void };
  panelRef: React.RefObject<HTMLElement | null>;
}
const InternalCtx = createContext<Internal | null>(null);

/** The desktop spine. Hidden below `md`, where `PipelineDrawer` carries the same body. */
export function PipelineSidebar(props: SidebarProps) {
  const c = useContext(InternalCtx);
  if (!c) throw new Error("PipelineSidebar needs PipelineSidebarProvider");
  const { mode, float, instant, dock, collapse, edge, panel, panelRef } = c;
  return (
    <>
      <div aria-hidden className="psb-slot hidden md:block" data-state={mode} data-instant={instant ? "" : undefined} />
      {mode !== "docked" && (
        <div aria-hidden className="psb-edge" data-state={mode} onPointerEnter={edge.enter} onPointerMove={edge.move} onPointerLeave={edge.leave}>
          <span className="psb-lip" />
        </div>
      )}
      <aside
        ref={panelRef}
        aria-label="Agency navigation"
        className="psb-panel hidden md:flex"
        data-state={mode}
        data-float={float ? "" : undefined}
        data-instant={instant ? "" : undefined}
        inert={mode === "collapsed"}
        onPointerEnter={panel.enter}
        onPointerLeave={panel.leave}
      >
        <Suspense fallback={<div className="flex-1" />}>
          <SidebarBody {...props} mode={mode} onToggle={mode === "peeking" ? dock : collapse} onNavigate={mode === "peeking" ? collapse : undefined} />
        </Suspense>
      </aside>
    </>
  );
}

/** The quiet "Sidebar" button a page's top bar carries while the sidebar is collapsed. */
export function SidebarReopen({ className }: { className?: string }) {
  const c = useContext(Ctx);
  if (!c || c.mode === "docked") return null;
  return (
    <button type="button" onClick={c.dock} aria-label="Show sidebar" title="Show sidebar (⌘\)"
      className={cx("psb-press hidden h-8 shrink-0 items-center gap-1.5 rounded-[8px] px-2 text-[13px] font-medium text-[#68625A] ring-1 ring-[#181615]/8 hover:bg-[#F6F6F7] hover:text-[#1A1816] md:inline-flex", className)}>
      <PanelLeft className="size-[15px]" strokeWidth={1.65} aria-hidden /> Sidebar
    </button>
  );
}

/** For pages without a top bar: a slim row holding the reopen button, hidden where a top bar exists. */
export function SidebarReopenRow() {
  const c = useContext(Ctx);
  if (!c || c.mode === "docked") return null;
  return <div data-sidebar-reopen-row className="-mt-2 mb-2 hidden shrink-0 md:flex"><SidebarReopen /></div>;
}

/** Phones: a top bar with the drawer trigger, and the spine sliding over from the left. */
export function PipelineDrawer(props: SidebarProps) {
  const [open, setOpen] = useState(false);
  return (
    <header className="app-strip safe-top box-content flex h-[52px] shrink-0 items-center gap-2 border-b border-[#ECEAE6] bg-white px-3 md:hidden">
      <button type="button" onClick={() => setOpen(true)} aria-label="Open navigation" className="flex size-10 items-center justify-center rounded-[10px] text-[#1A1816] hover:bg-[#F6F6F7]"><Menu className="size-5" /></button>
      <Link href="/" className="truncate text-[18px] font-medium tracking-[-0.02em] text-[#1A1816]" style={SERIF}>{props.orgName}</Link>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="left" showCloseButton={false} className="w-[280px] gap-0 border-[#ECEAE6] bg-[#FAFAFA] p-0 data-[side=left]:sm:max-w-[280px]">
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <Suspense fallback={null}>
            <SidebarBody {...props} mode="docked" onToggle={() => setOpen(false)} onNavigate={() => setOpen(false)} drawer />
          </Suspense>
        </SheetContent>
      </Sheet>
    </header>
  );
}

/** Spine bead colours, one per stage, matching the reference. */
const BEAD: Record<Stage, string> = { 1: "#B85A3F", 2: "#2563EB", 3: "#156B45" };

function SidebarBody({ orgName, userName, email, role, abilities, counts, pay, gear, openAccess, logout, mode, onToggle, onNavigate, drawer = false }: SidebarProps & { mode: Mode; onToggle: () => void; onNavigate?: () => void; drawer?: boolean }) {
  const path = usePathname();
  const tab = useSearchParams().get("tab");
  const onHome = path === "/";
  // The card opens payroll close for anyone who may see pay; otherwise the payroll-to-billing bridge.
  const payHref = abilities.includes("view_pay") ? "/reports/payroll" : abilities.includes("billing") ? "/pay-period" : null;
  const onPay = path.startsWith("/pay-period") || (payHref === "/reports/payroll" && path.startsWith("/reports/payroll"));
  const canPay = payHref !== null;
  const pct = Math.min(100, Math.round((pay.day / Math.max(1, pay.days)) * 100));
  const groups = stages(abilities, counts);
  const peeking = mode === "peeking";

  // One hover pill, one active pill and the bead glide between rows; they are placed by writing
  // their style from refs, so hovering never re-renders the spine.
  const navRef = useRef<HTMLElement | null>(null);
  const hoverRef = useRef<HTMLSpanElement | null>(null);
  const activeRef = useRef<HTMLSpanElement | null>(null);
  const beadRef = useRef<HTMLSpanElement | null>(null);

  const place = useCallback((pill: HTMLElement | null, row: HTMLElement | null, inset = 0) => {
    const nav = navRef.current;
    if (!pill || !nav) return;
    if (!row) { pill.dataset.on = "false"; return; }
    const n = nav.getBoundingClientRect();
    const r = row.getBoundingClientRect();
    const snap = pill.dataset.on !== "true";
    if (snap) pill.style.transition = "none";
    pill.style.height = `${Math.max(12, r.height - inset * 2)}px`;
    pill.style.transform = `translateY(${r.top - n.top + nav.scrollTop + inset}px)`;
    if (pill !== beadRef.current) { pill.style.left = `${r.left - n.left}px`; pill.style.width = `${r.width}px`; }
    if (snap) { void pill.offsetHeight; pill.style.transition = ""; }
    pill.dataset.on = "true";
  }, []);

  const placeActive = useCallback(() => {
    const nav = navRef.current;
    if (!nav) return;
    const row = nav.querySelector<HTMLElement>('a[data-row][aria-current="page"]');
    place(activeRef.current, row);
    const bead = beadRef.current;
    if (!bead) return;
    const rail = row?.closest<HTMLElement>("ul[data-rail]");
    if (!row || !rail) { bead.dataset.on = "false"; return; }
    const n = nav.getBoundingClientRect();
    bead.style.left = `${rail.getBoundingClientRect().left - n.left - 1}px`;
    bead.style.backgroundColor = rail.dataset.bead ?? "#231F1D";
    place(bead, row, 5);
  }, [place]);

  useLayoutEffect(() => {
    placeActive();
    const ro = new ResizeObserver(() => placeActive());
    if (navRef.current) ro.observe(navRef.current);
    return () => ro.disconnect();
  }, [placeActive, path, tab, mode]);

  const hoverTo = (row: HTMLElement) => place(hoverRef.current, row);
  const hoverOff = () => { if (hoverRef.current) hoverRef.current.dataset.on = "false"; };

  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      {/* Agency first: the name the office works under, EVVora quietly beneath it. */}
      <div className="flex shrink-0 items-start gap-2 px-4 pb-3 pt-4">
        <Link href="/" onClick={onNavigate} className="min-w-0 flex-1">
          <span className="block truncate text-[19px] font-medium leading-[1.2] tracking-[-0.02em] text-[#1A1816]" style={SERIF}>{orgName}</span>
          <span className="mt-0.5 block text-[11.5px] font-medium text-[#8C857D]">EVVora</span>
        </Link>
        {peeking ? (
          <button type="button" onClick={onToggle} aria-label="Pin sidebar open" title="Pin open (⌘\)"
            className="psb-press mt-0.5 inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[8px] bg-white px-2.5 text-[12.5px] font-semibold text-[#1A1816] shadow-xs ring-1 ring-[#181615]/12 hover:bg-[#FAFAFA]">
            <PanelLeft className="size-[14px]" strokeWidth={1.75} aria-hidden /> Pin
          </button>
        ) : (
          <button type="button" onClick={onToggle} aria-label={drawer ? "Close navigation" : "Collapse sidebar"} title={drawer ? "Close" : "Collapse (⌘\)"}
            className="psb-press mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-[8px] text-[#8C857D] hover:bg-[#F0EEEA] hover:text-[#1A1816]">
            <PanelLeft className="size-[17px]" strokeWidth={1.65} />
          </button>
        )}
      </div>

      <div className="shrink-0 px-3">
        <Link href="/" onClick={onNavigate} aria-current={onHome ? "page" : undefined} title="EVVora AI"
          className={cx("loona-press flex h-10 items-center gap-2.5 rounded-[10px] px-3 text-[14px] transition-colors",
            onHome ? "bg-white font-semibold text-[#1A1816] shadow-xs ring-1 ring-[#181615]/8" : "font-medium text-[#68625A] ring-1 ring-[#181615]/6 hover:bg-white hover:text-[#1A1816]")}>
          <LoonaMark size={22} />
          <span>EVVora AI</span>
        </Link>
      </div>

      <nav ref={navRef} className="relative mt-4 min-h-0 flex-1 overflow-y-auto px-3 pb-4" onPointerLeave={hoverOff}
        onFocus={(e) => { const row = (e.target as HTMLElement).closest<HTMLElement>("a[data-row]"); if (row?.matches(":focus-visible")) hoverTo(row); }}
        onBlur={hoverOff}>
        <span ref={hoverRef} aria-hidden className="psb-glide psb-hover" data-on="false" />
        <span ref={activeRef} aria-hidden className="psb-glide psb-active" data-on="false" />
        <span ref={beadRef} aria-hidden className="psb-glide psb-bead" data-on="false" />
        <div className="space-y-4">
        {groups.map(({ stage, items }) => {
          const s = STAGE[stage];
          return (
            <section key={stage} aria-label={s.name}>
              <div className="mb-1.5 flex items-center gap-2 px-1">
                <span className={cx("rounded-[5px] px-1.5 py-px font-[family-name:var(--font-plex-mono)] text-[10.5px] font-semibold", s.chip)}>0{stage}</span>
                <span className={cx("text-[11.5px] font-semibold uppercase tracking-[0.08em]", s.title)}>{s.name}</span>
              </div>
              <ul data-rail data-bead={BEAD[stage]} className="ml-[13px] space-y-0.5 border-l-2 pl-2" style={{ borderColor: s.rail }}>
                {items.map((it) => {
                  const on = it.active(path, tab);
                  const Ic = it.icon;
                  const iconColor = on ? (it.iconColor ?? FULL[stage]) : (it.iconColor ?? s.icon);
                  return (
                    <li key={it.key}>
                      <Link href={it.href} onClick={onNavigate} aria-current={on ? "page" : undefined} data-row
                        onPointerEnter={(e) => hoverTo(e.currentTarget)}
                        className={cx("relative z-[1] flex min-h-9 items-center gap-2.5 rounded-[9px] px-2.5 py-1.5 text-[13.5px] whitespace-nowrap outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-[#B85A3F]/35",
                          on ? "font-semibold text-[#1A1816]" : "text-[#46413C] hover:text-[#1A1816]")}>
                        <span className="flex shrink-0" style={{ color: iconColor }}><Ic size={16} /></span>
                        <span className="min-w-0 flex-1">{it.label}</span>
                        {it.value && <span className="shrink-0 text-[12.5px]">{it.value}</span>}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
        </div>
      </nav>

      {/* The pay period, always in view: where the two weeks stand, and the bridge behind it. */}
      <div className="shrink-0 px-3 pb-2">
          {(() => {
            const card = (
              <div className={cx("rounded-[12px] px-3.5 py-3 transition-colors", onPay ? "bg-white shadow-sm ring-[1.5px] ring-[#231F1D]/25" : "bg-[#F2F1EE]", canPay && !onPay && "hover:bg-[#ECEAE6]")}>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-[12.5px] font-semibold text-[#1A1816]">Pay period</span>
                  <span className="text-[12px] text-[#68625A] [font-variant-numeric:tabular-nums]">Day {pay.day} of {pay.days}</span>
                </div>
                <div className="mt-2 h-1 overflow-hidden rounded-full bg-[#E4E1DC]" role="progressbar" aria-valuemin={0} aria-valuemax={pay.days} aria-valuenow={pay.day} aria-label="Pay period progress">
                  <div className={cx("h-full rounded-full", onPay ? "bg-[#B85A3F]" : "bg-[#231F1D]")} style={{ width: `${pct}%` }} />
                </div>
                <div className="mt-2 text-[12px] text-[#68625A] [font-variant-numeric:tabular-nums]">{pay.label}</div>
                {payHref === "/reports/payroll" && <div className="mt-1 text-[12px] font-semibold text-[#156B45]">Close &amp; push &rarr;</div>}
              </div>
            );
            return canPay ? <Link href={payHref} onClick={onNavigate} aria-current={onPay ? "page" : undefined} className="block">{card}</Link> : card;
          })()}
        </div>

      <div className="flex shrink-0 items-center gap-1 px-3 pb-3 pt-1">
        <DropdownMenu>
          <DropdownMenuTrigger render={<button type="button" aria-label="Account" className="psb-press flex min-w-0 flex-1 items-center gap-2.5 rounded-[10px] p-1.5 text-left hover:bg-[#F0EEEA]" />}>
            <Avatar name={userName} size={30} />
            <span className="min-w-0 flex-1 leading-[1.2]">
              <span className="block truncate text-[13.5px] font-semibold text-[#1A1816]">{userName.split(" ")[0]}</span>
              <span className="block text-[12px] text-[#8C857D]">{ROLE_LABEL[role]}</span>
            </span>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="top" className="w-60">
            <DropdownMenuGroup><DropdownMenuLabel><div className="truncate text-[13px] font-medium text-text-strong">{userName}</div><div className="truncate text-[13px] font-normal text-muted-foreground">{email}</div></DropdownMenuLabel></DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem render={<Link href="/me" onClick={onNavigate} />}><User className="size-4" /> My profile</DropdownMenuItem>
            <DropdownMenuItem render={<Link href="/services" onClick={onNavigate} />}><FileText className="size-4" /> 245D service types</DropdownMenuItem>
            <DropdownMenuItem render={<Link href="/?tour=1" onClick={onNavigate} />}><Compass className="size-4" /> Take the tour</DropdownMenuItem>
            <DropdownMenuSeparator />
            {logout
              ? <form action={logout}><DropdownMenuItem render={<button type="submit" className="w-full" />}><LogOut className="size-4" /> Log out</DropdownMenuItem></form>
              : <DropdownMenuItem render={<Link href="/login" />}><LogOut className="size-4" /> Sign in as someone else</DropdownMenuItem>}
          </DropdownMenuContent>
        </DropdownMenu>
        {openAccess && (
          <span title="This link opens without a password, so anyone who has it can read every record. Set REQUIRE_LOGIN=1 to turn the login back on." aria-label="No password set on this deployment" className="flex size-8 items-center justify-center">
            <span className="size-2.5 rounded-full bg-warn" />
          </span>
        )}
        {gear.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger render={<button type="button" aria-label="Agency setup and reports" title="Setup & reports" className="psb-press flex size-8 shrink-0 items-center justify-center rounded-[8px] text-[#68625A] hover:bg-[#F0EEEA] hover:text-[#1A1816]" />}><Settings className="size-[17px]" strokeWidth={1.65} /></DropdownMenuTrigger>
            <DropdownMenuContent align="end" side="top" className="w-60">
              {gear.map((g, i) => (
                <DropdownMenuGroup key={g.label}>
                  {i > 0 && <DropdownMenuSeparator />}
                  <DropdownMenuLabel className="text-[12px] font-medium uppercase tracking-[0.11em] text-hint">{g.label}</DropdownMenuLabel>
                  {g.items.map((it) => {
                    const Ic = Icon[it.icon];
                    return <DropdownMenuItem key={it.href} render={<Link href={it.href} onClick={onNavigate} />}><Ic size={16} /> {it.label}</DropdownMenuItem>;
                  })}
                </DropdownMenuGroup>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </div>
  );
}
