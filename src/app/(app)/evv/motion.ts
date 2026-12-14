"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

/**
 * Drawer motion for the EVV inspector and the caregiver roster: a 200ms slide-in the first time a
 * drawer opens, a 160ms slide-out when it is closed with the pointer, and 0ms whenever the keyboard
 * drove the change (↑ ↓ Esc) or a drawer is simply swapping its visit. The drawers are server
 * rendered from the URL, so whether one is "already open" lives here, between mounts.
 */
let openNow = false;
let keyDriven = false;
let clearTimer: ReturnType<typeof setTimeout> | null = null;

/** Call before a keyboard-driven navigation so the next drawer arrives at 0ms. */
export function markKeyboardNav() { keyDriven = true; }

export function useDrawerMotion(closeHref: string) {
  const router = useRouter();
  const ref = useRef<HTMLElement | null>(null);
  // Decided once per mount: slide in only when no drawer was showing and the pointer opened it.
  const [instant] = useState(() => openNow || keyDriven);
  useEffect(() => {
    if (clearTimer) { clearTimeout(clearTimer); clearTimer = null; }
    openNow = true;
    keyDriven = false;
    return () => { clearTimer = setTimeout(() => { openNow = false; clearTimer = null; }, 0); };
  }, []);
  const close = (viaKeyboard = false) => {
    const el = ref.current;
    const reduce = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (viaKeyboard || !el) { router.push(closeHref, { scroll: false }); return; }
    el.dataset.state = "exit";
    setTimeout(() => router.push(closeHref, { scroll: false }), reduce ? 120 : 160);
  };
  const go = (href: string, viaKeyboard = false) => { if (viaKeyboard) keyDriven = true; router.push(href, { scroll: false }); };
  return { drawerRef: ref, instant, close, go };
}
