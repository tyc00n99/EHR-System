import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { Compass, LogOut, Settings, User, FileText } from "lucide-react";
import { CommandPalette, type PaletteEntry } from "@/components/command-palette";
import { CornerHub, HereChip, HomeLink, HubProvider } from "@/components/corner-hub";
import { Icon } from "@/components/icons";
import { SectionNav } from "@/components/top-nav";
import { ModulePanelProvider } from "@/components/module-panel";
import { Avatar } from "@/components/kit";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { MessagesPill } from "@/components/messages-pill";
import { PinnedMobileBar, PinnedWorkspacePane, PinnedWorkspaceProvider } from "@/components/pinned-workspace";
import { DspTabBar } from "@/components/dsp-tab-bar";
import { OfflineSyncProvider } from "@/components/offline-sync-provider";
import { HistoryPill } from "@/components/assistant/history-pill";
import { aiConfigured } from "@/lib/ai/extract-agreement";
import { NotePreview } from "@/components/note-preview";
import { Toaster } from "@/components/ui/sonner";
import { gearGroups, type NavCounts } from "@/lib/nav";
import { PipelineDrawer, PipelineSidebar, PipelineSidebarProvider, type PayPeriodCard, type PipelineCounts } from "@/components/pipeline-sidebar";
import { cookies } from "next/headers";
import { SIDEBAR_COOKIE, readDockPref } from "@/lib/sidebar-pref";
import { loginRequired, signOut, type CurrentUser } from "@/lib/auth";

async function logout() {
  "use server";
  await signOut();
  redirect("/"); // signed out, "/" serves the public site (next.config.ts rewrite); the phone app is sent on to sign-in
}

const ROLE_LABEL = { admin: "Admin", supervisor: "Supervisor", dsp: "Caregiver" } as const;

/**
 * The shell (Sept 20, 2026): no sidebar. A slim strip on top carries the logo, the centred
 * "you are here" control (which is also the way back from a record), the setup menu and the
 * account; the section row sits under it; the corner hub in the bottom-right is the whole primary
 * navigation. The page gets every pixel of width.
 */
export function AppShell({ user, orgName, counts, unread, palette, pipeline, children }: { user: CurrentUser; orgName: string; counts: NavCounts; unread: number; palette: PaletteEntry[]; pipeline: { counts: PipelineCounts; pay: PayPeriodCard } | null; children: ReactNode }) {
  const gear = gearGroups(user.abilities);
  // EVVora platform staff get the founder console; an agency's own logins never see it.
  if (user.isPlatformAdmin) gear.push({ label: "EVVora platform", items: [{ href: "/admin/agencies", label: "Agencies", icon: "sites" }] });
  if (pipeline) return <OfficeShell user={user} orgName={orgName} unread={unread} palette={palette} pipeline={pipeline} gear={gear}>{children}</OfficeShell>;
  const names = palette.map((p) => ({ href: p.href, label: p.label }));
  // Caregivers on a phone get the three-tab bar (Shift, My Hub, Messages) in place of the hub and the pill.
  const caregiver = !user.abilities.includes("edit_visits") && user.staffId !== null;
  return (
    <OfflineSyncProvider>
    <ModulePanelProvider>
    <HubProvider homeOpen={!(aiConfigured() && user.abilities.includes("all_clients"))}>
    <div className="app-frame flex h-screen flex-col overflow-hidden bg-page-bg">
      <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-page focus:p-3 focus:text-primary">Skip to content</a>

      <header className="app-strip safe-top relative box-content flex h-[56px] shrink-0 items-center gap-3 border-b border-line-soft px-4 md:px-5">
        {/* A home button, not a logo (user, Sept 21): the product's mark lives on the login page and
            the app icon. The agency's name sits beside it on desktop; phones keep only the icon. */}
        <HomeLink orgName={orgName} />
        {/* Centred on desktop, where it is the first thing the eye lands on; inline beside the logo on phones. */}
        <div className="flex min-w-0 flex-1 items-center md:absolute md:left-1/2 md:top-1/2 md:max-w-[min(60vw,720px)] md:-translate-x-1/2 md:-translate-y-1/2">
          <Suspense fallback={null}><HereChip abilities={user.abilities} names={names} /></Suspense>
        </div>
        <div className="hidden min-w-0 flex-1 md:block" />

        {!loginRequired() && (
          <span title="This link opens without a password, so anyone who has it can read every record. Set REQUIRE_LOGIN=1 to turn the login back on." className="hidden items-center gap-2 text-[13px] text-warn sm:flex" aria-label="No password set on this deployment">
            <span className="flex size-2.5 rounded-full bg-warn" /> No password on this link
          </span>
        )}
        {/* Messages are the bottom-left pill (MessagesPill); the strip carries no chat icon (user, Oct 16, 2026)
            and no Assistant button (user, Oct 18, 2026: the assistant lives on the home screen only). */}
        {/* EVVora AI's saved summaries; the pill shows itself on the home workspace only. */}
        {aiConfigured() && user.abilities.includes("all_clients") && <HistoryPill />}
        {gear.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger render={<button aria-label="Agency setup and reports" title="Setup & reports" className="flex size-9 items-center justify-center rounded-lg text-text hover:bg-tab-hover hover:text-text-strong" />}><Settings className="size-[19px]" /></DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              {gear.map((g, i) => (
                <DropdownMenuGroup key={g.label}>
                  {i > 0 && <DropdownMenuSeparator />}
                  <DropdownMenuLabel className="text-[13px] font-medium uppercase tracking-[0.11em] text-hint">{g.label}</DropdownMenuLabel>
                  {g.items.map((it) => {
                    const Ic = Icon[it.icon];
                    return <DropdownMenuItem key={it.href} render={<Link href={it.href} />}><Ic size={16} /> {it.label}</DropdownMenuItem>;
                  })}
                </DropdownMenuGroup>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger render={<button aria-label="Account" className="flex size-9 items-center justify-center rounded-full hover:bg-tab-hover" />}>
            <Avatar name={user.staffName ?? user.email} size={32} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            <DropdownMenuGroup><DropdownMenuLabel><div className="truncate text-[13px] font-medium text-text-strong">{user.staffName ?? user.email}</div><div className="truncate text-[13px] font-normal text-muted-foreground">{user.email}, {ROLE_LABEL[user.role]}</div></DropdownMenuLabel></DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem render={<Link href="/me" />}><User className="size-4" /> My profile</DropdownMenuItem>
            <DropdownMenuItem render={<Link href="/services" />}><FileText className="size-4" /> 245D service types</DropdownMenuItem>
            <DropdownMenuItem render={<Link href="/?tour=1" />}><Compass className="size-4" /> Take the tour</DropdownMenuItem>
            <DropdownMenuSeparator />
            {loginRequired()
              ? <form action={logout}><DropdownMenuItem render={<button type="submit" className="w-full" />}><LogOut className="size-4" /> Log out</DropdownMenuItem></form>
              : <DropdownMenuItem render={<Link href="/login" />}><LogOut className="size-4" /> Sign in as someone else</DropdownMenuItem>}
          </DropdownMenuContent>
        </DropdownMenu>
      </header>

      {/* ⌘K still works — the palette stays mounted, just not drawn. */}
      <div className="sr-only"><CommandPalette entries={palette} office={user.abilities.includes("all_clients")} /></div>

      <Suspense fallback={null}><SectionNav abilities={user.abilities} /></Suspense>

      <main id="main-content" tabIndex={-1} className={`flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pt-5 md:px-8 md:pb-28 md:pt-6 ${caregiver ? "pb-[calc(96px+env(safe-area-inset-bottom))]" : "pb-28"}`}>
        {/* One gutter for every page and no width cap (Oct 20, 2026, user: too much open space at the sides). */}
        <div className="flex min-h-0 w-full flex-1 flex-col">{children}</div>
      </main>

      <div className={caregiver ? "hidden md:contents" : "contents"}>
        <CornerHub abilities={user.abilities} counts={counts} />
        <MessagesPill unread={unread} side="left" />
      </div>
      {caregiver && <DspTabBar unread={unread} />}
      <Suspense fallback={null}><NotePreview /></Suspense>
      {/* Toasts sit above the Messages pill rather than under it. */}
      <Toaster position="bottom-left" offset={{ bottom: 104, left: 28 }} richColors closeButton />
    </div>
    </HubProvider>
    </ModulePanelProvider>
    </OfflineSyncProvider>
  );
}

/**
 * The office shell (Dec 12, 2026): the pipeline spine on the left and a pure white workspace beside
 * it. No top strip, no corner hub. Each page draws its own 52px top bar; phones get the spine in a
 * drawer from a slim bar. The Messages pill sits bottom-right, so toasts open top-right.
 */
async function OfficeShell({ user, orgName, unread, palette, pipeline, gear, children }: { user: CurrentUser; orgName: string; unread: number; palette: PaletteEntry[]; pipeline: { counts: PipelineCounts; pay: PayPeriodCard }; gear: ReturnType<typeof gearGroups>; children: ReactNode }) {
  const sidebar = {
    orgName, userName: user.staffName ?? user.email, email: user.email, role: user.role, abilities: user.abilities,
    counts: pipeline.counts, pay: pipeline.pay, gear, openAccess: !loginRequired(), logout: loginRequired() ? logout : null,
  };
  const dock = readDockPref((await cookies()).get(SIDEBAR_COOKIE)?.value);
  return (
    <OfflineSyncProvider>
    <ModulePanelProvider>
    <HubProvider homeOpen={false}>
    <PipelineSidebarProvider initial={dock}>
    <PinnedWorkspaceProvider>
    <div className="app-frame flex h-screen overflow-hidden bg-white">
      <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-page focus:p-3 focus:text-primary">Skip to content</a>
      <PipelineSidebar {...sidebar} />
      <div className="flex min-w-0 flex-1 flex-col">
        <PipelineDrawer {...sidebar} />
        {/* Below lg a pinned record is a slim frosted bar here; lg and up it is the split on the right. */}
        <PinnedMobileBar />
        {/* ⌘K still opens the palette; nothing on screen advertises it. */}
        <div className="sr-only"><CommandPalette entries={palette} office /></div>
        <main id="main-content" tabIndex={-1} className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-white px-4 pb-24 pt-5 md:px-8 md:pt-6">
          <div className="flex min-h-0 w-full flex-1 flex-col">{children}</div>
        </main>
      </div>
      {/* The pinned reference pane: its own scroll, kept across every route change on the left. */}
      <PinnedWorkspacePane />
      <MessagesPill unread={unread} />
      <Suspense fallback={null}><NotePreview /></Suspense>
      <Toaster position="top-right" richColors closeButton />
    </div>
    </PinnedWorkspaceProvider>
    </PipelineSidebarProvider>
    </HubProvider>
    </ModulePanelProvider>
    </OfflineSyncProvider>
  );
}
