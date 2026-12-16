"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

/**
 * Instant navigation feedback for the office shell (Dec 16, 2026).
 *
 * The moment a sidebar row is pressed, `pendingHref` names where we are going, so the active pill
 * moves on that frame instead of when the server answers. If the switch is still pending after
 * 150ms (a cold load), the outgoing pane dims and a 2px hairline runs along its top edge; a cached
 * or prefetched switch lands first and shows neither. Pending is derived against the location it
 * started from, so any change of pathname or query clears it with no effect and no setState.
 */
interface Pending { href: string; from: string; id: number }
interface NavPendingValue {
  /** The href we are navigating to, or null. */
  pendingHref: string | null;
  /** True once a pending switch has taken longer than 150ms. */
  slow: boolean;
  /** Mark a navigation as started. `ttl` is how long it may stay pending without the location changing. */
  start: (href: string, ttl?: number) => void;
}

const NavPendingContext = createContext<NavPendingValue>({ pendingHref: null, slow: false, start: () => {} });

export const SLOW_AFTER_MS = 150;
/** A press that never turns into a click (dragged off the row) lets go quickly. */
export const PRESS_TTL_MS = 900;
const CLICK_TTL_MS = 10_000;

function sameLocation(href: string, current: string): boolean {
  try {
    const u = new URL(href, window.location.origin);
    return u.pathname + u.search === current;
  } catch {
    return false;
  }
}

/** A same-origin, in-app page navigation the router will handle (not a file, an API route or a hash). */
function appNavigation(a: HTMLAnchorElement): string | null {
  if (a.target && a.target !== "_self") return null;
  if (a.hasAttribute("download")) return null;
  const raw = a.getAttribute("href");
  if (!raw || raw.startsWith("#") || raw.startsWith("mailto:") || raw.startsWith("tel:")) return null;
  let u: URL;
  try { u = new URL(a.href, window.location.href); } catch { return null; }
  if (u.origin !== window.location.origin) return null;
  if (u.pathname.startsWith("/api/") || /\.[a-z0-9]{2,5}$/i.test(u.pathname)) return null;
  if (u.pathname === window.location.pathname && u.search === window.location.search) return null;
  return u.pathname + u.search;
}

export function NavPendingProvider({ children }: { children: ReactNode }) {
  const path = usePathname();
  const search = useSearchParams().toString();
  const here = search ? `${path}?${search}` : path;
  const [pending, setPending] = useState<Pending | null>(null);
  const [slowId, setSlowId] = useState(0);
  const timers = useRef<{ slow?: number; ttl?: number; seq: number; last: Pending | null }>({ seq: 0, last: null });

  // The location as the router sees it. Pages that rewrite their own query with history.replaceState
  // can leave window.location a step apart from it, so pending is keyed on the router's view.
  const hereRef = useRef(here);
  useEffect(() => { hereRef.current = here; }, [here]);

  const start = useCallback((href: string, ttl = CLICK_TTL_MS) => {
    const current = hereRef.current;
    if (sameLocation(href, current)) return;
    const t = timers.current;
    // A click that follows its own press keeps the slow timer already running.
    const prev = t.last;
    const same = !!prev && prev.href === href && prev.from === current;
    const id = same ? prev.id : ++t.seq;
    if (!same) {
      window.clearTimeout(t.slow);
      t.slow = window.setTimeout(() => setSlowId(id), SLOW_AFTER_MS);
    }
    window.clearTimeout(t.ttl);
    t.ttl = window.setTimeout(() => setPending((p) => (p?.id === id ? null : p)), ttl);
    const next = { href, from: current, id };
    t.last = next;
    setPending(next);
  }, []);

  // Every in-app link click anywhere in the office pages counts, not only the sidebar's, so a row
  // that opens a record dims the list it leaves in the same way. Bubble phase: a handler that took
  // the click over (preventDefault, as Billing's stage switch and the note preview do) is skipped.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]");
      if (!(a instanceof HTMLAnchorElement)) return;
      const href = appNavigation(a);
      if (href) start(href);
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [start]);

  useEffect(() => () => { window.clearTimeout(timers.current.slow); window.clearTimeout(timers.current.ttl); }, []);

  const live = pending && pending.from === here ? pending : null;
  const value = useMemo<NavPendingValue>(() => ({
    pendingHref: live?.href ?? null,
    slow: !!live && slowId === live.id,
    start,
  }), [live, slowId, start]);
  return <NavPendingContext.Provider value={value}>{children}</NavPendingContext.Provider>;
}

export function useNavPending(): NavPendingValue {
  return useContext(NavPendingContext);
}

/**
 * Where the sidebar should show us: the pending destination while a switch is in flight, the
 * real location otherwise. Same shape as usePathname() + the `tab` query parameter.
 */
export function useNavLocation(): { path: string; tab: string | null } {
  const path = usePathname();
  const tab = useSearchParams().get("tab");
  const { pendingHref } = useNavPending();
  if (pendingHref) {
    try {
      const u = new URL(pendingHref, "http://x");
      return { path: u.pathname, tab: u.searchParams.get("tab") };
    } catch { /* fall through */ }
  }
  return { path, tab };
}

/** Routes worth having warm the moment the office opens (Dec 16, 2026). */
export const HOT_ROUTES = ["/clients", "/staff", "/scheduling", "/visits"] as const;
const PREFETCH_TTL_MS = 30_000;
const prefetched = new Map<string, number>();

/**
 * Intent prefetch: hovering or focusing a sidebar row fetches its page in the background, once per
 * 30 seconds per href, so the click lands on a warm cache. Next skips prefetching in development.
 */
export function useIntentPrefetch(): (href: string) => void {
  const router = useRouter();
  return useCallback((href: string) => {
    const now = Date.now();
    const at = prefetched.get(href);
    if (at && now - at < PREFETCH_TTL_MS) return;
    prefetched.set(href, now);
    try { router.prefetch(href); } catch { prefetched.delete(href); }
  }, [router]);
}

/** Warms the given routes once the browser is idle after hydration. */
export function useIdlePrefetch(hrefs: readonly string[]) {
  const prefetch = useIntentPrefetch();
  const key = hrefs.join("|");
  useEffect(() => {
    const list = key ? key.split("|") : [];
    if (!list.length) return;
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    const run = () => list.forEach(prefetch);
    if (w.requestIdleCallback) {
      const id = w.requestIdleCallback(run, { timeout: 2500 });
      return () => w.cancelIdleCallback?.(id);
    }
    const id = window.setTimeout(run, 1200);
    return () => window.clearTimeout(id);
  }, [key, prefetch]);
}

/** The 2px hairline along the top of the workspace while a switch is slow. */
export function NavProgress() {
  const { slow } = useNavPending();
  return <div aria-hidden className="nav-progress" data-on={slow ? "true" : "false"}><span /></div>;
}

/** The workspace pane: dims softly while a slow switch is in flight, instead of wiping to white. */
export function NavPane({ children }: { children: ReactNode }) {
  const { slow } = useNavPending();
  return <div className="nav-pane flex min-h-0 w-full flex-1 flex-col" data-pending={slow ? "slow" : undefined} aria-busy={slow || undefined}>{children}</div>;
}
