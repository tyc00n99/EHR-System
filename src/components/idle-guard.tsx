"use client";

/**
 * Automatic logoff in the browser (src/lib/session-policy.ts). Watches for activity (keys, clicks,
 * touches, scrolling, navigation), shares the last activity time across tabs, and pings the server
 * at most every 30 seconds while someone is working, so typing a long note never counts as idle.
 * Two minutes before the limit a banner offers "Stay signed in"; at the limit the page goes to
 * /login with the reason. The server enforces the same limits on its own.
 */
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

const KEY = "evvora.lastActivity";
const PING_EVERY_MS = 30_000;

export function IdleGuard({ idleMs, warnBeforeMs, onIdle }: { idleMs: number; warnBeforeMs: number; onIdle: "expire" | "lock" }) {
  const pathname = usePathname();
  const lastPing = useRef(0);
  const [left, setLeft] = useState<number | null>(null);

  const leave = useCallback((reason: string) => {
    // A full page load, not router.push: the expired session must drop every client-side cache.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign(`/login?reason=${reason}&next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
  }, []);

  const ping = useCallback(async () => {
    lastPing.current = Date.now();
    try {
      const res = await fetch("/api/session/ping", { method: "POST", cache: "no-store" });
      if (res.status === 401) {
        const body = (await res.json().catch(() => ({}))) as { reason?: string };
        leave(body.reason === "locked" ? "locked" : "timeout");
      }
    } catch {
      // Offline: the caregiver's queue keeps working; the server decides when the network returns.
    }
  }, [leave]);

  const markActive = useCallback(() => {
    const now = Date.now();
    try { localStorage.setItem(KEY, String(now)); } catch { /* private mode */ }
    if (now - lastPing.current >= PING_EVERY_MS) void ping();
  }, [ping]);

  useEffect(() => {
    markActive();
  }, [pathname, markActive]);

  useEffect(() => {
    const events = ["keydown", "pointerdown", "touchstart", "wheel", "scroll"] as const;
    const on = () => {
      // While the warning shows, only the button keeps the session (a stray scroll should not).
      if (document.querySelector("[data-idle-warning]")) return;
      markActive();
    };
    for (const e of events) window.addEventListener(e, on, { passive: true, capture: true });
    const tick = window.setInterval(() => {
      let last = 0;
      try { last = Number(localStorage.getItem(KEY)) || 0; } catch { /* ignore */ }
      if (!last) last = lastPing.current || Date.now();
      const remaining = last + idleMs - Date.now();
      if (remaining <= 0) leave(onIdle === "lock" ? "locked" : "timeout");
      else setLeft(remaining <= warnBeforeMs ? remaining : null);
    }, 1000);
    return () => {
      for (const e of events) window.removeEventListener(e, on, { capture: true });
      window.clearInterval(tick);
    };
  }, [idleMs, warnBeforeMs, onIdle, markActive, leave]);

  if (left === null) return null;
  const secs = Math.max(0, Math.ceil(left / 1000));
  const clock = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
  return (
    <div data-idle-warning role="alertdialog" aria-live="assertive" aria-label="Session about to end" className="fixed inset-x-0 top-3 z-[1000] flex justify-center px-3">
      <div className="flex max-w-[560px] flex-wrap items-center gap-3 rounded-[14px] bg-card px-4 py-3 shadow-card">
        <span className="size-1.5 shrink-0 rounded-full bg-warn" aria-hidden />
        <p className="min-w-0 flex-1 text-[14px] leading-5 text-text">
          {onIdle === "lock" ? "Your shift session locks" : "You will be signed out"} in <span className="tabular-nums font-semibold">{clock}</span> with no activity.
        </p>
        <button
          type="button"
          onClick={() => { setLeft(null); lastPing.current = 0; try { localStorage.setItem(KEY, String(Date.now())); } catch { /* ignore */ } void ping(); }}
          className="rounded-full bg-primary px-3.5 py-1.5 text-[13px] font-medium text-primary-foreground hover:bg-primary-hover"
        >
          Stay signed in
        </button>
      </div>
    </div>
  );
}
