"use client";

/**
 * The pinned reference, kept outside React so the shell, the record pages and the pane read one
 * value without setting state from an effect (the compiler lint forbids that). It lives in
 * sessionStorage: only `{ type, id }` and a width in pixels, so closing the tab forgets it and no
 * name, PMI or note text is ever written to the browser's storage.
 */
import { PIN_STORAGE_KEY, PIN_WIDTH_KEY, parsePinParam, readStoredPin, storedPin, type PinRef } from "@/lib/pinned";

export interface PinState {
  ref: PinRef | null;
  /** The width the person chose, or null for the default share of the window. */
  widthPx: number | null;
  /** Playing the 160ms exit before the reference is dropped. */
  closing: boolean;
  /** The last change came from the keyboard: draw it with no motion. */
  instant: boolean;
}

const EMPTY: PinState = { ref: null, widthPx: null, closing: false, instant: false };
let state: PinState = EMPTY;
let loaded = false;
const listeners = new Set<() => void>();

function safeSession(): Storage | null {
  try { return typeof window === "undefined" ? null : window.sessionStorage; } catch { return null; }
}

function load() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  const s = safeSession();
  // A `?pin=client:<id>` deep link wins over what the tab remembered.
  const fromUrl = parsePinParam(new URLSearchParams(window.location.search).get("pin"));
  const ref = fromUrl ?? readStoredPin(s?.getItem(PIN_STORAGE_KEY) ?? null);
  const w = Number(s?.getItem(PIN_WIDTH_KEY));
  state = { ref, widthPx: Number.isFinite(w) && w > 0 ? Math.round(w) : null, closing: false, instant: true };
  if (fromUrl) s?.setItem(PIN_STORAGE_KEY, storedPin(fromUrl));
}

function emit(next: PinState) {
  state = next;
  const s = safeSession();
  if (s) {
    if (next.ref && !next.closing) s.setItem(PIN_STORAGE_KEY, storedPin(next.ref));
    else if (!next.ref) s.removeItem(PIN_STORAGE_KEY);
    if (next.widthPx) s.setItem(PIN_WIDTH_KEY, String(Math.round(next.widthPx)));
  }
  for (const l of listeners) l();
}

export const pinStore = {
  subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
  get(): PinState { load(); return state; },
  server(): PinState { return EMPTY; },
  set(patch: Partial<PinState>) { load(); emit({ ...state, ...patch }); },
};
