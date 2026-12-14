"use client";

/**
 * The ⌘K palette and Ask Vora talk through two tiny in-memory channels (1A, Dec 14, 2026):
 * - `openPalette()` lets any button (the sidebar's Ask Vora row) open the palette.
 * - `askVora(text)` hands a question to the Home composer. It never goes in the URL, so a client's
 *   name typed into the palette is not written to the address bar, history or server logs. The
 *   text lives in this module's memory, which survives a client-side navigation to "/", and is
 *   taken exactly once.
 */

export const OPEN_PALETTE_EVENT = "evvora:open-palette";
export const ASK_VORA_EVENT = "evvora:ask-vora";

export function openPalette() {
  window.dispatchEvent(new Event(OPEN_PALETTE_EVENT));
}

let pending: string | null = null;

/** Queue a question for Vora; Home picks it up on mount or, if already open, from the event. */
export function askVora(text: string) {
  pending = text.slice(0, 500);
  window.dispatchEvent(new Event(ASK_VORA_EVENT));
}

/** The queued question, once. */
export function takeVoraAsk(): string | null {
  const t = pending;
  pending = null;
  return t;
}
