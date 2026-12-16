"use client";

import { sidebarBadge } from "@/lib/compliance-matrix";
import Link from "next/link";
import { createContext, Suspense, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ComponentType, type CSSProperties, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Compass, LogOut, Menu, PanelLeft, Settings, User } from "lucide-react";
import { SIDEBAR_COOKIE, type DockPref } from "@/lib/sidebar-pref";
import { billingTabOf, INSTANT_NAV_EVENT, isPlainClick, switchBillingTab, type BillingTab } from "@/lib/billing-nav";
import { Avatar, cx } from "@/components/kit";
import { GearMenu as SharedGearMenu } from "@/components/gear-menu";
import { VoraMark } from "@/components/assistant/vora-mark";
import { openPalette } from "@/components/palette-bus";
import { ClientsIcon, ComplianceIcon, EvvIcon, NotesIcon, PayrollIcon, ScheduleIcon, TeamIcon, WaystarIcon } from "@/components/pipeline-icons";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import type { GearGroup } from "@/lib/nav";
import { HOT_ROUTES, PRESS_TTL_MS, useIdlePrefetch, useIntentPrefetch, useNavLocation, useNavPending } from "@/components/nav-pending";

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
  /** Staff with an overdue compliance item (the review queue's danger rows); null without review. */
  complianceLate?: number | null;
  /** Compliance items coming due (the review queue's other compliance rows); null without review. */
  complianceDue?: number | null;
  /** Estimated EVV compliance for the pay period; null when unknown or not allowed. */
  evvPercent: number | null;
  /** Ready-to-bill total, preformatted; null without billing. */
  readyToBill: string | null;
  denials: number | null;
  /** In-flight total at Waystar, compact ($1.9k); null when nothing is out or without billing. */
  sentBill: string | null;
  /** Paid in the last 30 days, compact ($3.8k); null when none or without billing. */
  paidBill: string | null;
}

export interface PayPeriodCard {
  day: number; days: number; label: string;
  /** A locked period with caregivers cleared since and not yet in payroll (Dec 14, 2026). */
  catchUp?: { period: string; count: number } | null;
}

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
      key: "compliance", href: "/compliance", label: "Compliance", title: "Compliance", icon: ComplianceIcon,
      value: c.complianceLate == null ? null : <ComplianceBadge late={c.complianceLate} due={c.complianceDue ?? 0} />,
      active: (p: string) => p.startsWith("/compliance"),
    } as Item, {
      key: "evv", href: "/evv", label: "EVV Sync", title: "EVV Sync", icon: EvvIcon,
      value: c.evvPercent !== null ? <span className="text-[#68625A] [font-variant-numeric:tabular-nums]">{c.evvPercent.toFixed(1)}%</span> : null,
      active: (p: string) => p.startsWith("/evv"),
    } as Item] : []),
  ];
  // Waystar Queue is the parent row; SidebarBody draws Sent, Denied and Paid beneath it.
  const revenue: Item[] = has("billing") ? [
    { key: "waystar", href: "/billing?tab=queue", label: "Waystar Queue", title: "Waystar Queue", icon: WaystarIcon, active: (p) => p.startsWith("/billing") },
  ] : [];
  if (has("view_pay")) revenue.push({ key: "payroll", href: "/reports/payroll", label: "Payroll", title: "Payroll", icon: PayrollIcon, active: (p) => p.startsWith("/reports/payroll") });
  return [{ stage: 1 as Stage, items: care }, { stage: 2 as Stage, items: docs }, { stage: 3 as Stage, items: revenue }].filter((s) => s.items.length > 0);
}

/**
 * Two states (Dec 13, 2026, Tycoon's billing sidebar references): docked is the 248px spine;
 * collapsed is a 64px icon rail that keeps every area one click away, with the Waystar icon
 * opening a quick-jump flyout of the four billing stages. The panel never changes width while it
 * slides, so no label wraps mid-motion. ⌘\ / Ctrl+\ toggles with no animation. Docked or collapsed
 * is remembered in a cookie the server layout reads, so a reload never flashes the wrong state.
 * (The Dec 12 left-edge peek retired with the rail: the rail now sits on that edge.)
 */
type Mode = DockPref;

interface SidebarCtx { mode: Mode; instant: boolean; dock: () => void; collapse: () => void }
const Ctx = createContext<SidebarCtx | null>(null);

function savePref(p: DockPref) {
  document.cookie = `${SIDEBAR_COOKIE}=${p}; path=/; max-age=31536000; samesite=lax`;
}

function typingTarget(t: EventTarget | null) {
  const el = t as HTMLElement | null;
  if (!el || !el.closest) return false;
  return el.isContentEditable || !!el.closest("input, textarea, select, [contenteditable=''], [contenteditable='true'], [role='textbox'], [role='combobox']");
}

export function PipelineSidebarProvider({ initial, children }: { initial: DockPref; children: ReactNode }) {
  const [mode, setModeState] = useState<Mode>(initial);
  const [instant, setInstant] = useState(false);
  const modeRef = useRef(mode);

  const setMode = useCallback((next: Mode, opts: { instant?: boolean } = {}) => {
    modeRef.current = next;
    if (opts.instant) {
      setInstant(true);
      requestAnimationFrame(() => requestAnimationFrame(() => setInstant(false)));
    }
    savePref(next);
    setModeState(next);
  }, []);

  const dock = useCallback(() => setMode("docked"), [setMode]);
  const collapse = useCallback(() => setMode("collapsed"), [setMode]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "\\") {
        e.preventDefault();
        setMode(modeRef.current === "docked" ? "collapsed" : "docked", { instant: true });
        return;
      }
      // "[" alone toggles too, as in Linear; never while typing or with a dialog or menu open.
      if (e.key === "[" && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.repeat && !typingTarget(e.target)) {
        if (document.querySelector('[role="dialog"], [role="menu"][data-open]:not([data-open="false"])')) return;
        e.preventDefault();
        setMode(modeRef.current === "docked" ? "collapsed" : "docked", { instant: true });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setMode]);

  return <Ctx.Provider value={{ mode, instant, dock, collapse }}>{children}</Ctx.Provider>;
}

/** The desktop spine. Hidden below `md`, where `PipelineDrawer` carries the same body. */
export function PipelineSidebar(props: SidebarProps) {
  const c = useContext(Ctx);
  if (!c) throw new Error("PipelineSidebar needs PipelineSidebarProvider");
  const { mode, instant, dock, collapse } = c;
  return (
    <>
      <div aria-hidden className="psb-slot hidden md:block" data-state={mode} data-instant={instant ? "" : undefined} />
      <aside aria-label="Agency navigation" className="psb-panel hidden md:flex" data-state={mode} data-instant={instant ? "" : undefined} inert={mode === "collapsed"}>
        <Suspense fallback={<div className="flex-1" />}>
          <SidebarBody {...props} onToggle={collapse} />
        </Suspense>
      </aside>
      <aside aria-label="Agency navigation" className="psb-rail hidden md:flex" data-state={mode} data-instant={instant ? "" : undefined} inert={mode !== "collapsed"}>
        <Suspense fallback={<div className="flex-1" />}>
          <SidebarRail {...props} onExpand={dock} />
        </Suspense>
      </aside>
    </>
  );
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
            <SidebarBody {...props} onToggle={() => setOpen(false)} onNavigate={() => setOpen(false)} drawer />
          </Suspense>
        </SheetContent>
      </Sheet>
    </header>
  );
}

/** Spine bead colours, one per stage. Revenue cycle is Forest Green, the billing indicator. */
const BEAD: Record<Stage, string> = { 1: "#B85A3F", 2: "#2563EB", 3: "#2F6B4F" };

/** The four billing stages under Waystar Queue, with the figure each one carries. */
interface BillingStage { tab: BillingTab; label: string; value: ReactNode; flyValue: ReactNode }
function billingStages(c: PipelineCounts): BillingStage[] {
  const amount = (v: string | null) => v ? <span className="psb-amt [font-variant-numeric:tabular-nums]">{v}</span> : null;
  const denied = c.denials ? <span className="psb-denied" aria-label={`${c.denials} denied`}>{c.denials}</span> : null;
  return [
    { tab: "queue", label: "Waystar Queue", value: amount(c.readyToBill), flyValue: amount(c.readyToBill) },
    { tab: "sent", label: "Sent", value: amount(c.sentBill), flyValue: amount(c.sentBill) },
    { tab: "denials", label: "Denied", value: denied, flyValue: c.denials ? <span className="font-semibold text-[#A62B2B] [font-variant-numeric:tabular-nums]">{c.denials}</span> : null },
    { tab: "paid", label: "Paid", value: amount(c.paidBill), flyValue: amount(c.paidBill) },
  ];
}
const billingHref = (t: BillingTab) => `/billing?tab=${t}`;

/** On /billing a stage link switches in place (every stage is already loaded); elsewhere it navigates. */
function onStageClick(e: React.MouseEvent, t: BillingTab, after?: () => void) {
  if (isPlainClick(e) && switchBillingTab(t)) e.preventDefault();
  after?.();
}

/**
 * Press and intent handlers for a nav row (Dec 16, 2026): the destination counts as current on the
 * press itself (mouse and pen; a finger press may be the start of a scroll, so touch waits for the
 * click), and hovering or focusing the row warms its page.
 */
function useRowIntent() {
  const { start } = useNavPending();
  const prefetch = useIntentPrefetch();
  return useCallback((href: string) => ({
    onPointerDown: (e: React.PointerEvent) => { if (e.pointerType !== "touch" && isPlainClick(e)) start(href, PRESS_TTL_MS); },
    onFocus: () => prefetch(href),
    onPointerEnter: () => prefetch(href),
  }), [start, prefetch]);
}

function SidebarBody({ orgName, userName, email, role, abilities, counts, pay, gear, openAccess, logout, onToggle, onNavigate, drawer = false }: SidebarProps & { onToggle: () => void; onNavigate?: () => void; drawer?: boolean }) {
  // The pending destination while a switch is in flight, so the active pill moves on the press.
  const { path, tab } = useNavLocation();
  const intent = useRowIntent();
  const billTab = billingTabOf(path, tab);
  const onHome = path === "/";
  // The card opens payroll close for anyone who may see pay; otherwise the payroll-to-billing bridge.
  const payHref = abilities.includes("view_pay") ? "/reports/payroll" : abilities.includes("billing") ? "/pay-period" : null;
  const onPay = path.startsWith("/pay-period") || (payHref === "/reports/payroll" && path.startsWith("/reports/payroll"));
  const canPay = payHref !== null;
  const pct = Math.min(100, Math.round((pay.day / Math.max(1, pay.days)) * 100));
  const groups = stages(abilities, counts);
  // Warm the four busiest areas once the browser is idle after the shell hydrates.
  const hrefs = new Set(groups.flatMap((g) => g.items.map((i) => i.href)));
  useIdlePrefetch(HOT_ROUTES.filter((h) => hrefs.has(h)));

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
    if (activeRef.current) activeRef.current.dataset.tone = row?.dataset.tone ?? "";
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

  // A keyboard stage switch (1 to 4 on Billing) moves the indicator with no glide: the nav carries
  // data-instant until the move has landed.
  useEffect(() => {
    let t: number | undefined;
    const on = () => {
      const nav = navRef.current;
      if (!nav) return;
      nav.dataset.instant = "true";
      // Fallback for a key that changed nothing: the flag never outlives a moment.
      window.clearTimeout(t);
      t = window.setTimeout(() => { delete nav.dataset.instant; }, 600);
    };
    window.addEventListener(INSTANT_NAV_EVENT, on);
    return () => { window.removeEventListener(INSTANT_NAV_EVENT, on); window.clearTimeout(t); };
  }, []);

  useLayoutEffect(() => {
    placeActive();
    const nav = navRef.current;
    let raf = 0;
    if (nav?.dataset.instant === "true") {
      raf = requestAnimationFrame(() => { raf = requestAnimationFrame(() => { delete nav.dataset.instant; }); });
    }
    const ro = new ResizeObserver(() => placeActive());
    if (nav) ro.observe(nav);
    return () => { ro.disconnect(); cancelAnimationFrame(raf); };
  }, [placeActive, path, tab]);

  const hoverTo = (row: HTMLElement) => place(hoverRef.current, row);
  const hoverOff = () => { if (hoverRef.current) hoverRef.current.dataset.on = "false"; };

  const rowClass = (on: boolean) => cx("psb-tap relative z-[1] flex min-h-9 items-center gap-2.5 rounded-[9px] px-2.5 py-1.5 text-[13.5px] whitespace-nowrap outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-[#B85A3F]/35",
    on ? "font-semibold text-[#1A1816]" : "text-[#46413C] psb-hoverable");

  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      {/* Agency first: the name the office works under, EVVora quietly beneath it. */}
      <div className="flex shrink-0 items-start gap-2 px-4 pb-3 pt-4">
        <Link href="/" onClick={onNavigate} className="min-w-0 flex-1">
          <span className="block truncate text-[19px] font-medium leading-[1.2] tracking-[-0.02em] text-[#1A1816]" style={SERIF}>{orgName}</span>
          <span className="mt-0.5 block text-[12px] font-medium text-[#8C857D]">EVVora</span>
        </Link>
        <button type="button" onClick={onToggle} aria-label={drawer ? "Close navigation" : "Collapse sidebar"} title={drawer ? "Close" : "Collapse (⌘\\)"}
          className="psb-press mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-[8px] text-[#8C857D] hover:bg-[#F0EEEA] hover:text-[#1A1816]">
          <PanelLeft className="size-[17px]" strokeWidth={1.65} />
        </button>
      </div>

      <div className="shrink-0 px-3">
        {/* 1A (Dec 14, 2026): Ask Vora opens the ⌘K command palette, which now carries Ask Vora's
            direct actions beside search and navigation, so the shortcut it shows is the truth. */}
        <button type="button" onClick={() => { onNavigate?.(); openPalette(); }} aria-keyshortcuts="Meta+K" title="Ask Vora or jump anywhere (⌘K)"
          className={cx("vora-trigger flex h-10 w-full items-center gap-2.5 rounded-[10px] px-3 text-left text-[14px] transition-colors",
            onHome ? "bg-white font-semibold text-[#1A1816] shadow-xs ring-1 ring-[#181615]/8" : "font-medium text-[#68625A] ring-1 ring-[#181615]/6 hover:bg-white hover:text-[#1A1816]")}>
          <VoraMark size={18} state="idle" />
          <span className="flex-1">Ask Vora</span>
          <kbd className="rounded-[6px] border border-[#E4E1DC] bg-white px-1.5 text-[12px] font-medium text-[#8C857D] [font-variant-numeric:tabular-nums]">⌘K</kbd>
        </button>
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
                <span className={cx("rounded-[5px] px-1.5 py-px font-[family-name:var(--font-plex-mono)] text-[12px] font-semibold", s.chip)}>0{stage}</span>
                <span className={cx("text-[12px] font-semibold uppercase tracking-[0.06em]", s.title)}>{s.name}</span>
              </div>
              <ul data-rail data-bead={BEAD[stage]} className="ml-[13px] space-y-0.5 border-l-2 pl-2" style={{ borderColor: s.rail }}>
                {items.map((it) => {
                  const Ic = it.icon;
                  if (it.key === "waystar") {
                    const [head, ...subs] = billingStages(counts);
                    const on = billTab === "queue";
                    return (
                      <li key={it.key}>
                        <Link href={billingHref("queue")} {...intent(billingHref("queue"))} onClick={(e) => onStageClick(e, "queue", onNavigate)} aria-current={on ? "page" : undefined} data-row data-tone="rev"
                          onPointerEnter={(e) => { hoverTo(e.currentTarget); intent(billingHref("queue")).onPointerEnter(); }} className={rowClass(on)}>
                          <span className="flex shrink-0" style={{ color: on ? FULL[stage] : s.icon }}><Ic size={16} /></span>
                          <span className="min-w-0 flex-1">{head.label}</span>
                          {head.value && <span className={cx("shrink-0 text-[12.5px]", on && "psb-on")}>{head.value}</span>}
                        </Link>
                        <ul aria-label="Waystar stages" className="ml-3.5 mt-0.5 space-y-0.5 border-l border-[#E9E8E6] pl-3">
                          {subs.map((b) => {
                            const bon = billTab === b.tab;
                            return (
                              <li key={b.tab}>
                                <Link href={billingHref(b.tab)} {...intent(billingHref(b.tab))} onClick={(e) => onStageClick(e, b.tab, onNavigate)} aria-current={bon ? "page" : undefined} data-row data-tone="rev"
                                  onPointerEnter={(e) => { hoverTo(e.currentTarget); intent(billingHref(b.tab)).onPointerEnter(); }} className={cx(rowClass(bon), "min-h-8 py-1 text-[13px]")}>
                                  <span className="min-w-0 flex-1">{b.label}</span>
                                  {b.value && <span className={cx("shrink-0 text-[12px]", bon && "psb-on")}>{b.value}</span>}
                                </Link>
                              </li>
                            );
                          })}
                        </ul>
                      </li>
                    );
                  }
                  const on = it.active(path, tab);
                  const iconColor = on ? (it.iconColor ?? FULL[stage]) : (it.iconColor ?? s.icon);
                  return (
                    <li key={it.key}>
                      <Link href={it.href} {...intent(it.href)} onClick={onNavigate} aria-current={on ? "page" : undefined} data-row
                        onPointerEnter={(e) => { hoverTo(e.currentTarget); intent(it.href).onPointerEnter(); }} className={rowClass(on)}>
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
                {payHref === "/reports/payroll" && (pay.catchUp
                  ? <div className="mt-1 flex items-center gap-1.5 text-[12px] font-semibold text-warn [font-variant-numeric:tabular-nums]"><span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-warn" />{pay.catchUp.count} cleared, not pushed &rarr;</div>
                  : <div className="mt-1 text-[12px] font-semibold text-[#156B45]">Close &amp; push &rarr;</div>)}
              </div>
            );
            return canPay ? <Link href={pay.catchUp && payHref === "/reports/payroll" ? `/reports/payroll?period=${pay.catchUp.period}` : payHref} onClick={onNavigate} aria-current={onPay ? "page" : undefined} className="block">{card}</Link> : card;
          })()}
        </div>

      <div className="flex shrink-0 items-center gap-1 px-3 pb-3 pt-1">
        <AccountMenu userName={userName} email={email} role={role} logout={logout} onNavigate={onNavigate} />
        {openAccess && <OpenAccessDot />}
        <GearMenu gear={gear} onNavigate={onNavigate} />
      </div>
    </div>
  );
}

const OPEN_ACCESS = "This link opens without a password, so anyone who has it can read every record. Set REQUIRE_LOGIN=1 to turn the login back on.";

function OpenAccessDot({ compact = false }: { compact?: boolean }) {
  const dot = (
    <span title={compact ? undefined : OPEN_ACCESS} aria-label="No password set on this deployment" className="flex size-8 shrink-0 items-center justify-center">
      <span className="size-2.5 rounded-full bg-warn" />
    </span>
  );
  if (!compact) return dot;
  return <RailTip label="No password" detail={<span className="block max-w-[15rem] whitespace-normal text-[12.5px] font-normal leading-[1.4] text-white/70">{OPEN_ACCESS}</span>} stack>{dot}</RailTip>;
}

function AccountMenu({ userName, email, role, logout, onNavigate, compact = false }: Pick<SidebarProps, "userName" | "email" | "role" | "logout"> & { onNavigate?: () => void; compact?: boolean }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={railTrigger(compact, <button type="button" aria-label="Account"
        className={cx("psb-press flex items-center rounded-[10px] text-left hover:bg-[#F0EEEA] data-[popup-open]:bg-[#F6F6F7]", compact ? "size-11 justify-center" : "min-w-0 flex-1 gap-2.5 p-1.5")} />, userName.split(" ")[0], ROLE_LABEL[role] ? <TipMeta>{ROLE_LABEL[role]}</TipMeta> : null)}>
        <Avatar name={userName} size={compact ? 34 : 30} />
        {!compact && (
          <span className="min-w-0 flex-1 leading-[1.2]">
            <span className="block truncate text-[13.5px] font-semibold text-[#1A1816]">{userName.split(" ")[0]}</span>
            <span className="block text-[12px] text-[#8C857D]">{ROLE_LABEL[role]}</span>
          </span>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side={compact ? "right" : "top"} className="w-60">
        <DropdownMenuGroup><DropdownMenuLabel><div className="truncate text-[13px] font-medium text-text-strong">{userName}</div><div className="truncate text-[13px] font-normal text-muted-foreground">{email}</div></DropdownMenuLabel></DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem render={<Link href="/me" onClick={onNavigate} />}><User className="size-4" /> My profile</DropdownMenuItem>
        <DropdownMenuItem render={<Link href="/?tour=1" onClick={onNavigate} />}><Compass className="size-4" /> Take the tour</DropdownMenuItem>
        <DropdownMenuSeparator />
        {logout
          ? <form action={logout}><DropdownMenuItem render={<button type="submit" className="w-full" />}><LogOut className="size-4" /> Log out</DropdownMenuItem></form>
          : <DropdownMenuItem render={<Link href="/login" />}><LogOut className="size-4" /> Sign in as someone else</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function GearMenu({ gear, onNavigate, compact = false }: { gear: GearGroup[]; onNavigate?: () => void; compact?: boolean }) {
  return (
    <SharedGearMenu gear={gear} onNavigate={onNavigate} align={compact ? "start" : "end"} side={compact ? "right" : "top"}
      trigger={railTrigger(compact, <button type="button" aria-label="Agency setup and reports" title={compact ? undefined : "Setup & reports"} className="psb-press flex size-8 shrink-0 items-center justify-center rounded-[8px] text-[#68625A] hover:bg-[#F0EEEA] hover:text-[#1A1816] data-[popup-open]:bg-[#F6F6F7] data-[popup-open]:text-[#1A1816]"><Settings className="size-[17px]" strokeWidth={1.65} /></button>, "Settings", <TipMeta>Setup &amp; reports</TipMeta>)} />
  );
}

/**
 * The collapsed sidebar: a 64px icon rail. Every area keeps its icon and its exception marks (a
 * live dot on Schedule, a hold dot on Notes, the denied count on Waystar); the Waystar icon opens
 * the billing quick-jump flyout.
 */
function SidebarRail({ abilities, counts, userName, email, role, gear, openAccess, logout, onExpand }: SidebarProps & { onExpand: () => void }) {
  const { path, tab } = useNavLocation();
  const intent = useRowIntent();
  const groups = stages(abilities, counts);
  const onHome = path === "/";
  return (
    <TooltipProvider delay={180} closeDelay={100}>
    <div className="flex h-full min-h-0 w-full flex-col items-center">
      <div className="flex shrink-0 flex-col items-center gap-2 pb-3 pt-4">
        <button type="button" onClick={onExpand} aria-label="Expand sidebar" aria-keyshortcuts="["
          className="psb-press flex size-9 items-center justify-center rounded-[9px] text-[#8C857D] hover:bg-[#F0EEEA] hover:text-[#1A1816]">
          <PanelLeft className="size-[17px]" strokeWidth={1.65} />
        </button>
        <RailTip label="Ask Vora">
          <button type="button" onClick={openPalette} aria-label="Ask Vora" aria-keyshortcuts="Meta+K"
            className={cx("vora-trigger psb-tap flex size-10 items-center justify-center rounded-[10px]", onHome ? "bg-white shadow-xs ring-1 ring-[#181615]/8" : "bg-[#FDF2EE]/70 ring-1 ring-[#181615]/6 hover:bg-white data-[popup-open]:bg-white")}>
            <VoraMark size={18} state="idle" />
          </button>
        </RailTip>
      </div>
      <nav aria-label="Areas" className="flex min-h-0 w-full flex-1 flex-col items-center overflow-y-auto overflow-x-hidden pb-3">
        {groups.map(({ stage, items }) => (
          <div key={stage} className="flex w-full flex-col items-center">
            <span aria-hidden className="my-2 h-px w-8 bg-[#E6E3DE]" />
            <ul className="flex flex-col items-center gap-1" aria-label={STAGE[stage].name}>
              {items.map((it) => {
                if (it.key === "waystar") return <li key={it.key}><WaystarRailItem counts={counts} path={path} tab={tab} /></li>;
                const on = it.active(path, tab);
                const Ic = it.icon;
                const mark = it.key === "schedule" && counts.live > 0 ? "#B85A3F" : it.key === "notes" && counts.noteHolds ? "#B45309" : null;
                return (
                  <li key={it.key}>
                    <RailTip label={it.title} detail={railDetail(it.key, counts)}>
                    <Link href={it.href} {...intent(it.href)} aria-label={it.title} aria-current={on ? "page" : undefined}
                      className={cx("psb-tap relative flex size-10 items-center justify-center rounded-[10px] outline-none focus-visible:ring-2 focus-visible:ring-[#B85A3F]/35",
                        on ? "bg-white shadow-xs ring-1 ring-[#181615]/8" : "psb-hoverable data-[popup-open]:bg-[#F6F6F7] data-[popup-open]:text-[#1A1816]")}
                      style={{ color: on ? (it.iconColor ?? FULL[stage]) : (it.iconColor ?? STAGE[stage].icon) }}>
                      <Ic size={18} />
                      {mark && <span aria-hidden className="absolute right-[7px] top-[7px] size-[7px] rounded-full ring-2 ring-[#FAF9F7]" style={{ backgroundColor: mark }} />}
                    </Link>
                    </RailTip>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
      <div className="flex shrink-0 flex-col items-center gap-1.5 pb-3 pt-2">
        {openAccess && <OpenAccessDot compact />}
        <GearMenu gear={gear} compact />
        <AccountMenu userName={userName} email={email} role={role} logout={logout} compact />
      </div>
    </div>
    </TooltipProvider>
  );
}

/**
 * Rail tooltips (Dec 13, 2026): Base UI, not the native title box, so Safari never draws its OS
 * tooltip. Read-only labels are espresso; the clickable Waystar flyout stays a white card, so the
 * surface says which is which. The first hover waits 180ms and grows in over 125ms; moving to the
 * next icon inside the provider window opens with data-instant, which drops the transition so
 * labels swap in 0ms. A press, or entering the Waystar icon, closes any open label at once
 * (`data-snap` skips the exit fade). Motion is in `.psb-tip` (globals.css).
 */
const RAIL_TIP = "psb-tip gap-2.5 rounded-[9px] border border-[#231F1D] bg-[#231F1D] px-2.5 py-1.5 text-[13px] font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_10px_24px_-6px_rgba(24,22,21,0.28)] data-[instant]:transition-none data-[instant]:animate-none";
const RAIL_ARROW = "size-2 bg-[#231F1D] fill-[#231F1D] data-[side=right]:-left-[4px]";
const TIPS_CLOSE_EVENT = "evvora:rail-tips-close";

/** Closes every open rail label in 0ms (the Waystar icon calls this as the pointer enters it). */
function closeRailTips() { window.dispatchEvent(new Event(TIPS_CLOSE_EVENT)); }

function useRailTip() {
  const [open, setOpen] = useState(false);
  const [snap, setSnap] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = () => { setSnap(true); setOpen(false); };
    window.addEventListener(TIPS_CLOSE_EVENT, close);
    window.addEventListener("pointerdown", close, true);
    return () => { window.removeEventListener(TIPS_CLOSE_EVENT, close); window.removeEventListener("pointerdown", close, true); };
  }, [open]);
  const onOpenChange = (next: boolean) => { if (next) setSnap(false); setOpen(next); };
  return { open, snap, onOpenChange };
}

function RailTip({ label, detail, stack = false, children }: { label: ReactNode; detail?: ReactNode; stack?: boolean; children: ReactElement }) {
  const { open, snap, onOpenChange } = useRailTip();
  return (
    <Tooltip open={open} onOpenChange={onOpenChange}>
      <TooltipTrigger render={children} />
      <TooltipContent side="right" sideOffset={10} arrowClassName={RAIL_ARROW} data-snap={snap ? "" : undefined} className={cx(RAIL_TIP, stack && "flex-col items-start gap-1")}>
        <span>{label}</span>
        {detail}
      </TooltipContent>
    </Tooltip>
  );
}

/** A menu trigger that also carries a rail tooltip when the sidebar is collapsed. */
function railTrigger(compact: boolean, el: ReactElement, label: ReactNode, detail?: ReactNode): ReactElement {
  if (!compact) return el;
  return <TooltipTriggerWithTip el={el} label={label} detail={detail} />;
}

function TooltipTriggerWithTip({ el, label, detail, ...rest }: { el: ReactElement; label: ReactNode; detail?: ReactNode }) {
  const { open, snap, onOpenChange } = useRailTip();
  return (
    <Tooltip open={open} onOpenChange={onOpenChange}>
      <TooltipTrigger render={el} {...rest} />
      <TooltipContent side="right" sideOffset={10} arrowClassName={RAIL_ARROW} data-snap={snap ? "" : undefined} className={RAIL_TIP}>
        <span>{label}</span>
        {detail}
      </TooltipContent>
    </Tooltip>
  );
}

/** A quiet figure beside the label: muted white, tabular, no block behind it. */
function TipMeta({ children }: { children: ReactNode }) {
  return <span className="text-[12.5px] font-normal text-white/60 [font-variant-numeric:tabular-nums]">{children}</span>;
}

/** Only a real exception gets colour, and only as a 6px dot. */
function TipException({ color, children }: { color: string; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[12.5px] font-normal text-white/90 [font-variant-numeric:tabular-nums]">
      <span aria-hidden className="size-1.5 rounded-full" style={{ backgroundColor: color }} />{children}
    </span>
  );
}

function railDetail(key: string, c: PipelineCounts): ReactNode {
  switch (key) {
    case "clients": return <TipMeta>{c.clients}</TipMeta>;
    case "team": return c.team !== null ? <TipMeta>{c.team}</TipMeta> : null;
    case "schedule":
      if (c.live > 0) return <TipException color="#E58E73">{c.live} live</TipException>;
      return c.scheduledToday > 0 ? <TipMeta>{c.scheduledToday} today</TipMeta> : null;
    case "notes": return c.noteHolds ? <TipException color="#E6A94D">{c.noteHolds} hold</TipException> : null;
    case "evv": return c.evvPercent !== null ? <TipMeta>{c.evvPercent.toFixed(1)}%</TipMeta> : null;
    default: return null;
  }
}

const FLY_CLOSE_GRACE = 110;
const finePointer = () => typeof window !== "undefined" && window.matchMedia("(hover: hover) and (pointer: fine)").matches;

/**
 * The Waystar icon on the rail and its quick-jump flyout: hover (fine pointers, with a short close
 * grace so the pointer can cross the gap), click or keyboard focus opens it beside the icon. It is
 * portaled to the body with fixed coordinates, so nothing in the rail can clip it.
 */
function WaystarRailItem({ counts, path, tab }: { counts: PipelineCounts; path: string; tab: string | null }) {
  const intent = useRowIntent();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const flyRef = useRef<HTMLDivElement | null>(null);
  const closeT = useRef<number | undefined>(undefined);
  const billTab = billingTabOf(path, tab);
  const items = billingStages(counts);
  const id = "psb-waystar-flyout";

  const measure = useCallback(() => {
    const b = btnRef.current?.getBoundingClientRect();
    if (!b) return;
    const h = flyRef.current?.offsetHeight ?? 220;
    setPos({ left: b.right + 10, top: Math.max(8, Math.min(window.innerHeight - h - 8, b.top - 14)) });
  }, []);
  const show = useCallback(() => {
    window.clearTimeout(closeT.current);
    measure();
    // First open mounts the flyout closed, then opens it a frame later so it grows in.
    if (flyRef.current) setOpen(true);
    else requestAnimationFrame(() => requestAnimationFrame(() => setOpen(true)));
  }, [measure]);
  const hide = useCallback(() => { window.clearTimeout(closeT.current); setOpen(false); }, []);
  const hideSoon = useCallback(() => { window.clearTimeout(closeT.current); closeT.current = window.setTimeout(() => setOpen(false), FLY_CLOSE_GRACE); }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { hide(); btnRef.current?.focus(); } };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!btnRef.current?.contains(t) && !flyRef.current?.contains(t)) hide();
    };
    const onResize = () => measure();
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("resize", onResize);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("pointerdown", onDown); window.removeEventListener("resize", onResize); };
  }, [open, hide, measure]);
  useEffect(() => () => window.clearTimeout(closeT.current), []);

  const on = billTab !== null;
  return (
    <>
      <button ref={btnRef} type="button" aria-label={`Waystar${counts.denials ? `, ${counts.denials} denied` : ""}`} aria-haspopup="menu" aria-expanded={open} aria-controls={id}
        onClick={() => (open ? hide() : show())}
        onFocus={(e) => { if (e.currentTarget.matches(":focus-visible")) show(); }}
        onPointerEnter={() => { closeRailTips(); if (finePointer()) show(); }}
        onPointerLeave={() => { if (finePointer()) hideSoon(); }}
        className={cx("psb-tap relative flex size-10 items-center justify-center rounded-[10px] outline-none focus-visible:ring-2 focus-visible:ring-[#2F6B4F]/35",
          on ? "bg-[#EBF4EF]" : "psb-hoverable")}
        style={{ color: on ? FULL[3] : STAGE[3].icon }}>
        <WaystarIcon size={18} />
        {counts.denials ? <span aria-hidden className="psb-rail-badge">{counts.denials > 99 ? "99+" : counts.denials}</span> : null}
      </button>
      {/* Portaled only once it has been asked for, so the server and first client render agree. */}
      {pos && createPortal(
        <div ref={flyRef} id={id} role="menu" aria-label="Waystar stages" data-open={open ? "true" : "false"} className="psb-fly"
          style={{ top: pos.top, left: pos.left }}
          onPointerEnter={() => window.clearTimeout(closeT.current)}
          onPointerLeave={() => { if (finePointer()) hideSoon(); }}>
          <div className="px-3 pb-1.5 pt-2.5 text-[12px] font-semibold uppercase tracking-[0.06em] text-[#8C857D]">03 Revenue cycle, Waystar</div>
          {items.map((b) => {
            const bon = billTab === b.tab;
            return (
              <Link key={b.tab} role="menuitem" href={billingHref(b.tab)} {...intent(billingHref(b.tab))} tabIndex={open ? 0 : -1} aria-current={bon ? "page" : undefined}
                onClick={(e) => onStageClick(e, b.tab, hide)}
                className={cx("psb-tap flex h-9 items-center justify-between gap-4 rounded-[8px] px-3 text-[13.5px] outline-none focus-visible:ring-2 focus-visible:ring-[#2F6B4F]/35",
                  bon ? "bg-[#EBF4EF] font-semibold text-[#1A1816]" : "text-[#46413C] psb-hoverable")}>
                <span>{b.label}</span>
                {b.flyValue && <span className={cx("text-[12.5px]", bon && "psb-on")}>{b.flyValue}</span>}
              </Link>
            );
          })}
        </div>,
        document.body,
      )}
    </>
  );
}

/** Live Compliance badge: late in crimson, else due in amber, else "All current" in green. */
function ComplianceBadge({ late, due }: { late: number; due: number }) {
  const b = sidebarBadge(late, due);
  const color = b.tone === "danger" ? "text-[#A62B2B]" : b.tone === "warn" ? "text-[#9A5B13]" : "text-[#2F6B4F]";
  return <span className={`font-medium [font-variant-numeric:tabular-nums] ${color}`}>{b.text}</span>;
}
