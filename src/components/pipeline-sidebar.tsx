"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useState, type ComponentType, type CSSProperties, type ReactNode } from "react";
import { Compass, FileText, LogOut, Menu, PanelLeft, Settings, User } from "lucide-react";
import { Avatar, cx } from "@/components/kit";
import { Icon } from "@/components/icons";
import { LoonaMark } from "@/components/assistant/loona-mark";
import { ClientsIcon, DenialsIcon, EvvIcon, NotesIcon, ScheduleIcon, TeamIcon, WaystarIcon } from "@/components/pipeline-icons";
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
  return [{ stage: 1 as Stage, items: care }, { stage: 2 as Stage, items: docs }, { stage: 3 as Stage, items: revenue }].filter((s) => s.items.length > 0);
}

/** The desktop spine. Hidden below `md`, where `PipelineDrawer` carries the same body. */
export function PipelineSidebar(props: SidebarProps) {
  const [collapsed, setCollapsed] = useState(false);
  return (
    <aside aria-label="Agency navigation" className={cx("hidden h-screen shrink-0 flex-col border-r border-[#ECEAE6] bg-[#FAFAFA] transition-[width] duration-200 ease-[var(--ease-out)] md:flex", collapsed ? "w-[64px]" : "w-[260px]")}>
      <Suspense fallback={<div className="flex-1" />}>
        <SidebarBody {...props} collapsed={collapsed} onToggle={() => setCollapsed((c) => !c)} />
      </Suspense>
    </aside>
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
            <SidebarBody {...props} collapsed={false} onToggle={() => setOpen(false)} onNavigate={() => setOpen(false)} drawer />
          </Suspense>
        </SheetContent>
      </Sheet>
    </header>
  );
}

function SidebarBody({ orgName, userName, email, role, abilities, counts, pay, gear, openAccess, logout, collapsed, onToggle, onNavigate, drawer = false }: SidebarProps & { collapsed: boolean; onToggle: () => void; onNavigate?: () => void; drawer?: boolean }) {
  const path = usePathname();
  const tab = useSearchParams().get("tab");
  const onHome = path === "/";
  const onPay = path.startsWith("/pay-period");
  const canPay = abilities.includes("billing");
  const pct = Math.min(100, Math.round((pay.day / Math.max(1, pay.days)) * 100));

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Agency first: the name the office works under, EVVora quietly beneath it. */}
      <div className={cx("flex shrink-0 items-start gap-2 pb-3 pt-4", collapsed ? "justify-center px-2" : "px-4")}>
        {!collapsed && (
          <Link href="/" onClick={onNavigate} className="min-w-0 flex-1">
            <span className="block truncate text-[19px] font-medium leading-[1.2] tracking-[-0.02em] text-[#1A1816]" style={SERIF}>{orgName}</span>
            <span className="mt-0.5 block text-[11.5px] font-medium text-[#8C857D]">EVVora</span>
          </Link>
        )}
        <button type="button" onClick={onToggle} aria-label={drawer ? "Close navigation" : collapsed ? "Expand sidebar" : "Collapse sidebar"} title={drawer ? "Close" : collapsed ? "Expand" : "Collapse"}
          className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-[8px] text-[#8C857D] transition-colors hover:bg-[#F0EEEA] hover:text-[#1A1816]">
          <PanelLeft className="size-[17px]" strokeWidth={1.65} />
        </button>
      </div>

      <div className={cx("shrink-0", collapsed ? "px-2" : "px-3")}>
        <Link href="/" onClick={onNavigate} aria-current={onHome ? "page" : undefined} title="EVVora AI"
          className={cx("loona-press flex h-10 items-center gap-2.5 rounded-[10px] text-[14px] transition-colors", collapsed ? "justify-center" : "px-3",
            onHome ? "bg-white font-semibold text-[#1A1816] shadow-xs ring-1 ring-[#181615]/8" : "font-medium text-[#68625A] ring-1 ring-[#181615]/6 hover:bg-white hover:text-[#1A1816]")}>
          <LoonaMark size={22} />
          {!collapsed && <span>EVVora AI</span>}
        </Link>
      </div>

      <nav className={cx("mt-4 min-h-0 flex-1 space-y-4 overflow-y-auto pb-4", collapsed ? "px-2" : "px-3")}>
        {stages(abilities, counts).map(({ stage, items }) => {
          const s = STAGE[stage];
          return (
            <section key={stage} aria-label={s.name}>
              {!collapsed && (
                <div className="mb-1.5 flex items-center gap-2 px-1">
                  <span className={cx("rounded-[5px] px-1.5 py-px font-[family-name:var(--font-plex-mono)] text-[10.5px] font-semibold", s.chip)}>0{stage}</span>
                  <span className={cx("text-[11.5px] font-semibold uppercase tracking-[0.08em]", s.title)}>{s.name}</span>
                </div>
              )}
              <ul className={cx("space-y-0.5", !collapsed && "ml-[13px] border-l-2 pl-2")} style={collapsed ? undefined : { borderColor: s.rail }}>
                {items.map((it) => {
                  const on = it.active(path, tab);
                  const Ic = it.icon;
                  const iconColor = on ? (it.iconColor ?? FULL[stage]) : (it.iconColor ?? s.icon);
                  return (
                    <li key={it.key} className="relative">
                      {on && !collapsed && <span aria-hidden className="absolute -left-[10px] top-1 bottom-1 w-[2px] rounded-full" style={{ background: s.tick }} />}
                      <Link href={it.href} onClick={onNavigate} aria-current={on ? "page" : undefined} title={collapsed ? it.title : undefined}
                        className={cx("flex min-h-9 items-center gap-2.5 rounded-[9px] py-1.5 text-[13.5px] transition-colors", collapsed ? "justify-center px-0" : "px-2.5",
                          on ? cx("bg-white font-semibold text-[#1A1816] ring-1", s.ring) : "text-[#46413C] hover:bg-[#F0EEEA] hover:text-[#1A1816]")}>
                        <span className="flex shrink-0" style={{ color: iconColor }}><Ic size={16} /></span>
                        {!collapsed && <span className="min-w-0 flex-1">{it.label}</span>}
                        {!collapsed && it.value && <span className="shrink-0 text-[12.5px]">{it.value}</span>}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </nav>

      {/* The pay period, always in view: where the two weeks stand, and the bridge behind it. */}
      {!collapsed && (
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
              </div>
            );
            return canPay ? <Link href="/pay-period" onClick={onNavigate} aria-current={onPay ? "page" : undefined} className="block">{card}</Link> : card;
          })()}
        </div>
      )}

      <div className={cx("flex shrink-0 items-center gap-1 pb-3 pt-1", collapsed ? "flex-col px-2" : "px-3")}>
        <DropdownMenu>
          <DropdownMenuTrigger render={<button type="button" aria-label="Account" className={cx("flex min-w-0 items-center gap-2.5 rounded-[10px] p-1.5 text-left hover:bg-[#F0EEEA]", !collapsed && "flex-1")} />}>
            <Avatar name={userName} size={30} />
            {!collapsed && (
              <span className="min-w-0 flex-1 leading-[1.2]">
                <span className="block truncate text-[13.5px] font-semibold text-[#1A1816]">{userName.split(" ")[0]}</span>
                <span className="block text-[12px] text-[#8C857D]">{ROLE_LABEL[role]}</span>
              </span>
            )}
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
            <DropdownMenuTrigger render={<button type="button" aria-label="Agency setup and reports" title="Setup & reports" className="flex size-8 shrink-0 items-center justify-center rounded-[8px] text-[#68625A] hover:bg-[#F0EEEA] hover:text-[#1A1816]" />}><Settings className="size-[17px]" strokeWidth={1.65} /></DropdownMenuTrigger>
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
