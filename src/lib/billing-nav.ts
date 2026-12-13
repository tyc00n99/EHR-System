/**
 * Billing stage navigation (Dec 13, 2026). The sidebar owns stage switching; the Billing workspace
 * reads the stage from the URL. On /billing every stage is already loaded, so switching only
 * rewrites the URL with history.pushState (Next keeps useSearchParams in step) and nothing waits
 * on the server.
 */
export type BillingTab = "queue" | "sent" | "denials" | "paid";

export const BILLING_TABS: readonly BillingTab[] = ["queue", "sent", "denials", "paid"];

/** Window event a keyboard switch sends first, so the sidebar indicator jumps with no glide. */
export const INSTANT_NAV_EVENT = "evvora:nav-instant";

export function parseBillingTab(t: string | null | undefined): BillingTab {
  return t === "sent" || t === "denials" || t === "paid" ? t : "queue";
}

/** The stage a path stands on, or null off Billing. Appeal pages under /billing/denials count as Denied. */
export function billingTabOf(path: string, tab: string | null): BillingTab | null {
  if (path.startsWith("/billing/denials")) return "denials";
  if (path === "/billing") return parseBillingTab(tab);
  return null;
}

/** Switch stage in place; returns false when the caller should let the link navigate normally. */
export function switchBillingTab(t: BillingTab, opts: { instant?: boolean } = {}): boolean {
  if (typeof window === "undefined" || window.location.pathname !== "/billing") return false;
  if (opts.instant) window.dispatchEvent(new Event(INSTANT_NAV_EVENT));
  const q = new URLSearchParams(window.location.search);
  if (q.get("tab") === t || (!q.get("tab") && t === "queue")) return true;
  q.set("tab", t);
  window.history.pushState(null, "", `/billing?${q.toString()}`);
  return true;
}

/** A plain left click with no modifier: the only click a link handler may take over. */
export function isPlainClick(e: { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }) {
  return e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
}

/** $190.10 under a thousand, $1.9k and $3.8k above, for the narrow sidebar column. */
export function compactMoney(cents: number): string {
  const d = cents / 100;
  if (Math.abs(d) < 1000) return `$${d.toFixed(2)}`;
  if (Math.abs(d) < 1_000_000) return `$${(d / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  return `$${(d / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
}
